import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException, Body, type CanActivate, Controller, type ExecutionContext, ForbiddenException, Get, Headers, HttpCode, Injectable, Logger,
  NotFoundException, type OnApplicationBootstrap, Param, ParseUUIDPipe, Post, Put, Query, Res, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { conferirArquivoIntegridade } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { texto } from '../validacao.js';
import { disco, hospedado, lerJson, pastaBackups, type SituacaoBackupLocal, type TesteRestauracao } from './infra.service.js';
import { lerRegistro, type Nivel, pastaRegistro } from './registro.js';
import {
  decidirAtualizacao, type EstadoAtualizacao, type JanelaAtualizacao, JANELA_PADRAO,
} from './servidor-operacao.js';
import { ROTINAS } from './rotinas.service.js';

// Operação e confiabilidade (backlog 221 a 230): registro, reinícios automáticos, histórico das
// rotinas, integridade do banco, modo manutenção, métricas, limites por escritório e o relatório
// mensal da saúde da instalação.

const UM_DIA = 24 * 60 * 60 * 1000;
const INTERVALO_INTEGRIDADE = Number(process.env.SCIADV_INTEGRIDADE_INTERVALO_MS) || 7 * UM_DIA;

// --- 227: métricas dos pedidos (memória do processo) ----------------------------------------------

const LIMITES_MS = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
const pedidos = new Map<string, number>();
const duracoes = { baldes: LIMITES_MS.map(() => 0), soma: 0, total: 0 };

/** Chamado a cada resposta (main.ts). */
export function medirPedido(metodo: string, status: number, ms: number) {
  const chave = `${metodo}|${Math.floor(status / 100)}xx`;
  pedidos.set(chave, (pedidos.get(chave) ?? 0) + 1);
  LIMITES_MS.forEach((l, i) => { if (ms <= l) duracoes.baldes[i]!++; });
  duracoes.soma += ms / 1000;
  duracoes.total++;
}

// --- 226: modo manutenção --------------------------------------------------------------------------

export interface Manutencao { aviso: { em: string; mensagem: string } | null; bloqueada: boolean; origem: 'socio' | 'atualizacao' | null; desde: string | null }
const SEM_MANUTENCAO: Manutencao = { aviso: null, bloqueada: false, origem: null, desde: null };
const LIVRES = [/^\/auth\//, /^\/servidor\/manutencao/, /^\/saude/, /^\/metricas/, /^\/onboarding\//];

@Injectable()
export class OperacaoService implements OnApplicationBootstrap {
  private readonly log = new Logger('Operação');
  private cache: { em: number; v: Manutencao } | null = null;
  private ultimaIntegridade = 0;
  private ultimaIntegridadeArquivos = 0;

  constructor(private readonly banco: BancoService, private readonly email: EmailService) {}

  async onApplicationBootstrap() {
    // Bloqueio pedido pela atualização: a API nova subiu, a atualização acabou.
    const m = await this.manutencao().catch(() => SEM_MANUTENCAO);
    if (m.bloqueada && m.origem === 'atualizacao') {
      await this.gravarManutencao({ ...m, bloqueada: false, origem: null, desde: null, aviso: null });
      this.log.log('Atualização concluída: gravação liberada');
    }
  }

  async manutencao(): Promise<Manutencao> {
    if (this.cache && Date.now() - this.cache.em < 3000) return this.cache.v;
    const v = await this.banco.comoSistema(async (c) => (await c.query<{ valor: Manutencao }>(
      `select valor from app.config_instalacao where chave = 'manutencao'`)).rows[0]?.valor ?? SEM_MANUTENCAO);
    this.cache = { em: Date.now(), v };
    return v;
  }

  async gravarManutencao(v: Manutencao, usuario: string | null = null) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor, atualizado_por) values ('manutencao', $1, $2)
       on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
      [JSON.stringify(v), usuario]));
    this.cache = { em: Date.now(), v };
  }

  /** Lê uma configuração da instalação (não é de escritório: é da máquina onde o SciAdv roda). */
  async configInstalacao<T>(chave: string, padrao: T): Promise<T> {
    const r = await this.banco.comoSistema(async (c) =>
      (await c.query<{ valor: T }>('select valor from app.config_instalacao where chave = $1', [chave])).rows[0]);
    return r ? r.valor : padrao;
  }

  async salvarConfigInstalacao(chave: string, valor: unknown) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor, atualizado_em) values ($1, $2::jsonb, now())
       on conflict (chave) do update set valor = $2::jsonb, atualizado_em = now()`,
      [chave, JSON.stringify(valor)]));
  }

  /** Bloqueia gravações durante a manutenção (leituras, login e a própria manutenção seguem). */
  async gravacaoLiberada(metodo: string, caminho: string) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(metodo) || LIVRES.some((r) => r.test(caminho))) return true;
    return !(await this.manutencao()).bloqueada;
  }

  private async avisarSocios(nivel: 'critico' | 'alto' | 'medio', tipo: string, titulo: string, corpo: string, chave: string, escritorioId?: string) {
    if (hospedado() && !escritorioId) return 0;
    return this.banco.comoSistema(async (c) => (await c.query(
      `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
       select u.escritorio_id, u.id, $1::app.nivel_alerta, $2, $3, $4, $5
         from app.usuarios u where u.ativo and u.papel = 'socio_admin' and ($6::uuid is null or u.escritorio_id = $6)
       on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
      [nivel, tipo, titulo, corpo, chave, escritorioId ?? null])).rowCount ?? 0);
  }

  // --- 224: integridade do banco ----------------------------------------------------------------

  /**
   * Lê todas as tabelas de ponta a ponta (página corrompida aparece como erro de leitura), confere
   * índices inválidos e se as chaves estrangeiras apontam para registros que existem. Uma vez por
   * semana; falhou, os sócios recebem um alerta crítico.
   */
  async integridade(forcar = false) {
    if (!forcar && Date.now() - this.ultimaIntegridade < INTERVALO_INTEGRIDADE) return null;
    this.ultimaIntegridade = Date.now();
    const inicio = Date.now();
    const erros: string[] = [];
    const rel = await this.banco.comoSistema(async (c) => (await c.query<{ tabela: string; linhas: string | null; erro: string | null }>(
      'select tabela, linhas::text linhas, erro from app.conferir_integridade()')).rows);
    for (const r of rel) if (r.erro) erros.push(`${r.tabela}: ${r.erro}`);
    const tabelas = rel.filter((r) => r.erro !== 'índice inválido').length;
    const linhas = rel.reduce((t, r) => t + Number(r.linhas ?? 0), 0);
    const r = { em: new Date().toISOString(), ok: erros.length === 0, tabelas, linhas, erros, duracaoMs: Date.now() - inicio };
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor) values ('integridade', $1)
       on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`, [JSON.stringify(r)]));
    if (!r.ok) {
      this.log.error(`Integridade do banco: ${erros.join('; ')}`);
      await this.avisarSocios('critico', 'integridade_banco', 'Problema na integridade do banco de dados',
        `A verificação semanal achou: ${erros.slice(0, 3).join('; ')}. Não apague nada: faça um backup agora e fale com o suporte.`, `integridade:${r.em.slice(0, 10)}`);
    }
    return r;
  }

  // --- 427: integridade dos documentos (hash SHA-256 e autenticação AES-GCM) --------------------

  /**
   * Relê os arquivos ativos do acervo, decifra (testando a tag AES-GCM) e compara com o sha256
   * registrado em app.documentos. Uma vez por semana ou sob demanda; se houver arquivo ausente ou
   * corrompido, avisa os sócios com alerta crítico.
   */
  async integridadeArquivos(forcar = false, escritorioId?: string) {
    if (!forcar && !escritorioId && Date.now() - this.ultimaIntegridadeArquivos < INTERVALO_INTEGRIDADE) return null;
    if (!escritorioId) this.ultimaIntegridadeArquivos = Date.now();
    const inicio = Date.now();
    const docs = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; nome_arquivo: string; storage_key: string; sha256: string;
    }>(
      `select id, escritorio_id, nome_arquivo, storage_key, sha256
         from app.documentos
        where excluido_em is null and ($1::uuid is null or escritorio_id = $1)
        order by criado_em desc`,
      [escritorioId ?? null])).rows);

    const problemas: { id: string; escritorio_id: string; nome: string; motivo: string; detalhe: string }[] = [];
    for (const d of docs) {
      const check = await conferirArquivoIntegridade(d.storage_key, d.sha256);
      if (!check.ok) {
        problemas.push({ id: d.id, escritorio_id: d.escritorio_id, nome: d.nome_arquivo, motivo: check.motivo, detalhe: check.detalhe });
      }
    }
    const r = {
      em: new Date().toISOString(),
      ok: problemas.length === 0,
      verificados: docs.length,
      problemas: problemas.map(({ id, nome, motivo, detalhe }) => ({ id, nome, motivo, detalhe })),
      duracaoMs: Date.now() - inicio,
    };
    if (!escritorioId) {
      await this.banco.comoSistema((c) => c.query(
        `insert into app.config_instalacao (chave, valor) values ('integridade_arquivos', $1)
         on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`,
        [JSON.stringify(r)]));
    }
    const porEscritorio = new Map<string, typeof problemas>();
    for (const p of problemas) {
      const lista = porEscritorio.get(p.escritorio_id) ?? [];
      lista.push(p);
      porEscritorio.set(p.escritorio_id, lista);
    }
    for (const [escId, lista] of porEscritorio) {
      const resumo = lista.slice(0, 3).map((x) => `${x.nome} (${x.motivo})`).join('; ');
      await this.avisarSocios(
        'critico',
        'integridade_arquivos',
        `Arquivo corrompido ou ausente no acervo (${lista.length})`,
        `A conferência de integridade encontrou ${lista.length} problema(s): ${resumo}. Restaure o arquivo a partir de uma cópia de segurança antes que seja sobrescrito.`,
        `integridade_arquivos:${escId}:${r.em.slice(0, 10)}`,
        escId,
      );
    }
    return r;
  }

  async ultimaConferenciaArquivos() {
    return this.banco.comoSistema(async (c) => (await c.query<{ valor: unknown }>(
      `select valor from app.config_instalacao where chave = 'integridade_arquivos'`)).rows[0]?.valor ?? null);
  }

  // --- 228: limites por escritório -------------------------------------------------------------

  async uso(escritorioId: string) {
    return this.banco.comoSistema(async (c) => (await c.query<{
      max_usuarios: number | null; max_armazenamento_mb: number | null; max_ia_mes: number | null; usuarios: number; armazenamento_mb: number; ia_mes: number;
    }>(
      `select l.max_usuarios, l.max_armazenamento_mb, l.max_ia_mes,
              (select count(*)::int from app.usuarios u where u.escritorio_id = $1 and u.ativo) usuarios,
              (select round(coalesce(sum(tamanho_bytes), 0) / 1048576.0, 1)::float8 from app.documentos d where d.escritorio_id = $1) armazenamento_mb,
              coalesce((select chamadas from app.ia_uso where escritorio_id = $1 and mes = date_trunc('month', now())::date), 0) ia_mes
         from (select 1) x left join app.limites_escritorio l on l.escritorio_id = $1`, [escritorioId])).rows[0]!);
  }

  /** Avisa os sócios quando um limite passa de 80% (uma vez por mês e por limite). */
  async conferirLimites() {
    const escritorios = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string }>(
      'select escritorio_id from app.limites_escritorio')).rows);
    const mes = new Date().toISOString().slice(0, 7);
    let avisos = 0;
    for (const { escritorio_id } of escritorios) {
      const u = await this.uso(escritorio_id);
      const itens: [string, number, number | null, string][] = [
        ['usuarios', u.usuarios, u.max_usuarios, 'pessoas'], ['armazenamento', u.armazenamento_mb, u.max_armazenamento_mb, 'MB de documentos'],
        ['ia', u.ia_mes, u.max_ia_mes, 'pedidos ao assistente de IA neste mês'],
      ];
      for (const [chave, usado, max, rotulo] of itens) {
        if (!max || usado < max * 0.8) continue;
        avisos += await this.avisarSocios('medio', 'limite_plano', `Limite do plano: ${Math.round(usado / max * 100)}% usado`,
          `${usado} de ${max} ${rotulo}. Ao chegar no limite, o SciAdv recusa novos ${chave === 'usuarios' ? 'cadastros de pessoas' : chave === 'ia' ? 'pedidos à IA' : 'documentos'}.`,
          `limite:${chave}:${mes}`, escritorio_id);
      }
    }
    return avisos;
  }

  // --- 230: relatório mensal da saúde ------------------------------------------------------------

  async resumoSaude(dias = 30) {
    const desde = new Date(Date.now() - dias * UM_DIA).toISOString();
    const pasta = pastaBackups();
    const backups = pasta && existsSync(pasta)
      ? (await import('node:fs')).readdirSync(pasta).filter((n) => /^sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual)?\.tar\.gz$/.test(n)).length : null;
    const situacao = pasta ? lerJson<SituacaoBackupLocal>(join(pasta, 'situacao.json')) : null;
    const restauracao = pasta ? lerJson<TesteRestauracao>(join(pasta, 'teste-restauracao.json')) : null;
    const { rotinas, integridade, copia } = await this.banco.comoSistema(async (c) => ({
      rotinas: (await c.query<{ nome: string; execucoes: number; falhas: number }>(
        `select nome, count(*)::int execucoes, count(*) filter (where not ok)::int falhas from app.rotinas_execucoes
          where iniciada_em >= $1 group by nome having count(*) filter (where not ok) > 0 order by falhas desc`, [desde])).rows,
      integridade: (await c.query<{ valor: { em: string; ok: boolean; erros: string[] } }>(`select valor from app.config_instalacao where chave = 'integridade'`)).rows[0]?.valor ?? null,
      copia: (await c.query<{ valor: { ok: boolean; ultimoSucessoEm?: string } }>(`select valor from app.config_instalacao where chave = 'copia_externa_situacao'`)).rows[0]?.valor ?? null,
    }));
    const d = disco();
    return {
      periodo: { desde, ate: new Date().toISOString() }, versao: process.env.SCIADV_VERSAO ?? null,
      backups: { guardados: backups, ultimoErro: situacao?.erro ?? null, testeRestauracao: restauracao ? { em: restauracao.em, ok: restauracao.ok } : null },
      copiaExterna: copia ? { ok: copia.ok, ultimoSucessoEm: copia.ultimoSucessoEm ?? null } : null,
      disco: d ? { livreGb: Math.round(d.livre / 1024 ** 3 * 10) / 10, livrePct: Math.round(d.livre / d.total * 100) } : null,
      rotinasComFalha: rotinas, integridade, reinicios: lerReinicios().filter((r) => r.em >= desde).length,
    };
  }

  /** No começo do mês, cada sócio recebe por e-mail o resumo do mês anterior. */
  async relatorioMensal(forcar = false) {
    if (hospedado()) return null;
    const agora = new Date();
    const mes = agora.toISOString().slice(0, 7);
    const ultimo = await this.banco.comoSistema(async (c) => (await c.query<{ valor: string }>(
      `select valor #>> '{}' valor from app.config_instalacao where chave = 'relatorio_saude_mes'`)).rows[0]?.valor);
    if (!forcar && (ultimo === mes || agora.getHours() < 8)) return null;
    if (!forcar && !ultimo) {
      // Primeira vez: só marca o mês, para o primeiro relatório sair completo no mês que vem.
      await this.marcarRelatorio(mes);
      return null;
    }
    const r = await this.resumoSaude(30);
    const problemas = [
      r.backups.ultimoErro && `o último backup falhou (${r.backups.ultimoErro})`,
      r.backups.testeRestauracao && !r.backups.testeRestauracao.ok && 'o teste de restauração falhou',
      r.copiaExterna && !r.copiaExterna.ok && 'a cópia externa está com erro',
      r.integridade && !r.integridade.ok && 'a verificação de integridade do banco achou problemas',
      r.disco && r.disco.livrePct < 15 && `o disco está com ${r.disco.livrePct}% livre`,
      r.reinicios > 0 && `o SciAdv reiniciou sozinho ${r.reinicios} vez(es)`,
    ].filter(Boolean) as string[];
    const linhas = [
      `Resumo dos últimos 30 dias do servidor do SciAdv${r.versao ? ` (versão ${r.versao})` : ''}.`, '',
      problemas.length ? `Pede atenção: ${problemas.join('; ')}.` : 'Tudo em ordem: nenhum problema no período.', '',
      `Backups guardados: ${r.backups.guardados ?? 'não disponível'}.`,
      `Teste de restauração: ${r.backups.testeRestauracao ? (r.backups.testeRestauracao.ok ? 'passou' : 'falhou') : 'ainda não rodou'}.`,
      `Cópia externa: ${r.copiaExterna ? (r.copiaExterna.ok ? 'em dia' : 'com erro') : 'não configurada'}.`,
      `Disco: ${r.disco ? `${r.disco.livreGb} GB livres (${r.disco.livrePct}%)` : 'não disponível'}.`,
      `Integridade do banco: ${r.integridade ? (r.integridade.ok ? 'sem problemas' : 'com problemas') : 'ainda não verificada'}.`,
      `Rotinas com falha: ${r.rotinasComFalha.length ? r.rotinasComFalha.map((x) => `${ROTINAS[x.nome] ?? x.nome} (${x.falhas} de ${x.execucoes})`).join(', ') : 'nenhuma'}.`,
      '', 'Detalhes em Servidor e dados.',
    ];
    const socios = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; email: string }>(
      `select u.escritorio_id, u.email from app.usuarios u where u.ativo and u.papel = 'socio_admin'`)).rows);
    let enviados = 0;
    for (const s of socios) {
      const txt = linhas.join('\n');
      try {
        await this.email.enviar(s.escritorio_id, s.email, `SciAdv: saúde do servidor${problemas.length ? ' (pede atenção)' : ''}`, txt,
          `<p>${txt.replace(/&/g, '&amp;').replace(/</g, '&lt;').split('\n\n').join('</p><p>').replace(/\n/g, '<br>')}</p>`);
        enviados++;
      } catch { /* sem e-mail configurado: o alerta abaixo cobre */ }
    }
    await this.avisarSocios(problemas.length ? 'alto' : 'medio', 'relatorio_saude', `Saúde do servidor no último mês${problemas.length ? ': pede atenção' : ': tudo em ordem'}`,
      problemas.length ? `Pede atenção: ${problemas.join('; ')}.` : 'Backups, cópia externa, disco e rotinas em ordem.', `relatorio_saude:${mes}`);
    await this.marcarRelatorio(mes);
    return { enviados, problemas };
  }

  private async marcarRelatorio(mes: string) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor) values ('relatorio_saude_mes', to_jsonb($1::text))
       on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`, [mes]));
  }

  // --- 227: métricas no formato Prometheus -----------------------------------------------------

  async metricas(): Promise<string> {
    const { rotinas, contagens } = await this.banco.comoSistema(async (c) => ({
      rotinas: (await c.query<{ nome: string; ok: boolean; duracao_ms: number; falhas_seguidas: number; terminada_em: number }>(
        'select nome, ok, duracao_ms, falhas_seguidas, extract(epoch from terminada_em)::float8 terminada_em from app.rotinas')).rows,
      contagens: (await c.query<{ escritorios: number; usuarios: number; processos: number; prazos: number }>(
        `select (select count(*) from app.escritorios)::int escritorios, (select count(*) from app.usuarios where ativo)::int usuarios,
                (select count(*) from app.processos)::int processos, (select count(*) from app.prazos where status = 'aberto')::int prazos`)).rows[0]!,
    }));
    const m = await this.manutencao();
    const l: string[] = [];
    const metrica = (nome: string, tipo: string, ajuda: string) => l.push(`# HELP ${nome} ${ajuda}`, `# TYPE ${nome} ${tipo}`);
    metrica('sciadv_pedidos_total', 'counter', 'Pedidos HTTP respondidos pela API');
    for (const [k, v] of pedidos) { const [metodo, classe] = k.split('|'); l.push(`sciadv_pedidos_total{metodo="${metodo}",status="${classe}"} ${v}`); }
    metrica('sciadv_pedido_segundos', 'histogram', 'Tempo de resposta da API');
    LIMITES_MS.forEach((lim, i) => l.push(`sciadv_pedido_segundos_bucket{le="${lim / 1000}"} ${duracoes.baldes[i]}`));
    l.push(`sciadv_pedido_segundos_bucket{le="+Inf"} ${duracoes.total}`, `sciadv_pedido_segundos_sum ${duracoes.soma.toFixed(3)}`, `sciadv_pedido_segundos_count ${duracoes.total}`);
    metrica('sciadv_rotina_ok', 'gauge', 'Última execução da rotina deu certo (1) ou falhou (0)');
    for (const r of rotinas) l.push(`sciadv_rotina_ok{rotina="${r.nome}"} ${r.ok ? 1 : 0}`);
    metrica('sciadv_rotina_duracao_segundos', 'gauge', 'Duração da última execução da rotina');
    for (const r of rotinas) l.push(`sciadv_rotina_duracao_segundos{rotina="${r.nome}"} ${(r.duracao_ms / 1000).toFixed(3)}`);
    metrica('sciadv_rotina_falhas_seguidas', 'gauge', 'Falhas seguidas da rotina');
    for (const r of rotinas) l.push(`sciadv_rotina_falhas_seguidas{rotina="${r.nome}"} ${r.falhas_seguidas}`);
    metrica('sciadv_rotina_ultima_execucao_timestamp', 'gauge', 'Fim da última execução (segundos desde 1970)');
    for (const r of rotinas) l.push(`sciadv_rotina_ultima_execucao_timestamp{rotina="${r.nome}"} ${Math.round(r.terminada_em)}`);
    for (const [k, v] of Object.entries(contagens)) { metrica(`sciadv_${k}`, 'gauge', `Quantidade de ${k}`); l.push(`sciadv_${k} ${v}`); }
    metrica('sciadv_manutencao', 'gauge', 'Gravação bloqueada pelo modo manutenção');
    l.push(`sciadv_manutencao ${m.bloqueada ? 1 : 0}`);
    metrica('sciadv_memoria_bytes', 'gauge', 'Memória residente do processo da API');
    l.push(`sciadv_memoria_bytes ${process.memoryUsage().rss}`);
    metrica('sciadv_no_ar_segundos', 'gauge', 'Tempo no ar do processo da API');
    l.push(`sciadv_no_ar_segundos ${Math.round(process.uptime())}`);
    return `${l.join('\n')}\n`;
  }
}

/** 222: reinícios automáticos feitos pelo app de desktop (logs/reinicios.jsonl). */
export function lerReinicios(): { em: string; servico: string; motivo: string }[] {
  const arq = pastaRegistro() ? join(pastaRegistro(), 'reinicios.jsonl') : '';
  if (!arq || !existsSync(arq)) return [];
  return readFileSync(arq, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l) as { em: string; servico: string; motivo: string }]; } catch { return []; }
  }).reverse();
}

/** Guarda global: durante a manutenção, a API recusa gravações com 503 e uma mensagem clara. */
@Injectable()
export class ManutencaoGuard implements CanActivate {
  constructor(private readonly operacao: OperacaoService) {}

  async canActivate(contexto: ExecutionContext) {
    const req = contexto.switchToHttp().getRequest<Request>();
    if (await this.operacao.gravacaoLiberada(req.method, req.path)) return true;
    throw new ServiceUnavailableException('O SciAdv está em manutenção (atualização). Salve o que estiver fazendo e tente de novo em alguns minutos.');
  }
}

@Controller()
export class OperacaoController {
  constructor(private readonly banco: BancoService, private readonly servico: OperacaoService) {}

  private async papel(ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p);
  }

  @Get('servidor/registro')
  @UseGuards(ContextoGuard)
  async registro(@Contexto() ctx: ContextoRequisicao, @Query('nivel') nivel?: string, @Query('busca') busca?: string, @Query('limite') limite?: string) {
    exigirGestor(await this.papel(ctx));
    if (hospedado()) throw new ForbiddenException('Na versão hospedada, o registro fica com o provedor.');
    const n = (['erro', 'aviso', 'info', 'depuracao'] as const).find((x) => x === nivel);
    return { disponivel: Boolean(pastaRegistro()), linhas: lerRegistro({ nivel: n as Nivel | undefined, busca: busca?.slice(0, 200), limite: Number(limite) || 200 }) };
  }

  @Get('servidor/reinicios')
  @UseGuards(ContextoGuard)
  async reinicios(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return lerReinicios().slice(0, 100);
  }

  @Get('servidor/rotinas/historico')
  @UseGuards(ContextoGuard)
  async historico(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const linhas = await this.banco.comoSistema(async (c) => (await c.query<{ nome: string; execucoes: { em: string; ms: number; ok: boolean; erro: string | null }[] }>(
      `select nome, jsonb_agg(jsonb_build_object('em', iniciada_em, 'ms', duracao_ms, 'ok', ok, 'erro', erro) order by iniciada_em) execucoes
         from (select *, row_number() over (partition by nome order by iniciada_em desc) n from app.rotinas_execucoes) x
        where n <= 30 group by nome order by nome`)).rows);
    return linhas.map((l) => ({
      nome: l.nome, rotulo: ROTINAS[l.nome] ?? l.nome, execucoes: l.execucoes,
      falhas: l.execucoes.filter((e) => !e.ok).length,
      mediaMs: Math.round(l.execucoes.reduce((t, e) => t + e.ms, 0) / l.execucoes.length),
      maxMs: Math.max(...l.execucoes.map((e) => e.ms)),
    }));
  }

  @Get('servidor/integridade')
  @UseGuards(ContextoGuard)
  async integridade(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.banco.comoSistema(async (c) => (await c.query(`select valor from app.config_instalacao where chave = 'integridade'`)).rows[0]?.valor ?? null);
  }

  @Post('servidor/integridade/agora')
  @HttpCode(200)
  @UseGuards(ContextoGuard)
  async integridadeAgora(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.servico.integridade(true);
  }

  @Get('servidor/resumo-saude')
  @UseGuards(ContextoGuard)
  async resumoSaude(@Contexto() ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
    return this.servico.resumoSaude(30);
  }

  @Post('servidor/resumo-saude/enviar')
  @HttpCode(200)
  @UseGuards(ContextoGuard)
  async enviarResumo(@Contexto() ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
    return this.servico.relatorioMensal(true);
  }

  /** Qualquer pessoa logada lê (para o aviso no topo da tela). */
  @Get('servidor/manutencao')
  @UseGuards(ContextoGuard)
  async manutencao(): Promise<Manutencao> {
    const m = await this.servico.manutencao();
    // O aviso some 2 horas depois do horário marcado, se ninguém encerrar.
    return m.aviso && Date.parse(m.aviso.em) < Date.now() - 2 * 3600_000 ? { ...m, aviso: null } : m;
  }

  /** Sócio: avisa a equipe de uma atualização marcada e, se quiser, já bloqueia as gravações. */
  @Put('servidor/manutencao')
  @UseGuards(ContextoGuard)
  async marcarManutencao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
    const em = typeof b.em === 'string' && !Number.isNaN(Date.parse(b.em)) ? new Date(b.em).toISOString() : null;
    const mensagem = texto(b.mensagem, 'a mensagem', { max: 300, obrigatorio: false });
    if (b.aviso !== false && !em) throw new BadRequestException('Informe quando será a manutenção.');
    const bloquear = b.bloquear === true || b.bloquear === 'true';
    const v: Manutencao = {
      aviso: b.aviso === false ? null : { em: em!, mensagem: mensagem ?? 'O SciAdv será atualizado. Salve o que estiver fazendo antes desse horário.' },
      bloqueada: bloquear, origem: bloquear ? 'socio' : null, desde: bloquear ? new Date().toISOString() : null,
    };
    await this.servico.gravarManutencao(v, ctx.usuarioId);
    return v;
  }

  /** Fim da manutenção: some o aviso e a gravação volta. */
  @Post('servidor/manutencao/encerrar')
  @HttpCode(200)
  @UseGuards(ContextoGuard)
  async encerrarManutencao(@Contexto() ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
    await this.servico.gravarManutencao(SEM_MANUTENCAO, ctx.usuarioId);
    return SEM_MANUTENCAO;
  }

  /** O app de desktop, antes de instalar uma atualização: bloqueia as gravações até a API nova subir. */
  @Post('servidor/manutencao/atualizacao')
  @HttpCode(200)
  async bloquearParaAtualizar(@Headers('x-sciadv-interno') segredo?: string) {
    const esperado = process.env.SCIADV_SEGREDO_INTERNO;
    if (!esperado || segredo !== esperado) throw new NotFoundException();
    const atual = await this.servico.manutencao();
    const v: Manutencao = { ...atual, bloqueada: true, origem: 'atualizacao', desde: new Date().toISOString() };
    await this.servico.gravarManutencao(v);
    return v;
  }

  /**
   * O app de desktop pergunta, antes de baixar e antes de instalar, o que a janela de atualização
   * do escritório permite agora (backlog 484).
   *
   * A decisão fica aqui porque é regra de escritório — se testa sem subir Electron nenhum — e
   * porque o processo principal do app de desktop é JavaScript puro, que não importa estes módulos.
   * Quando chega a hora, esta rota também é que avisa a equipe: grava o aviso de manutenção, que
   * todo mundo vê no alto da tela, e anota o instante do aviso para a contagem não reiniciar a cada
   * pergunta.
   */
  @Post('servidor/manutencao/atualizacao/janela')
  @HttpCode(200)
  async janelaDeAtualizacao(
    @Headers('x-sciadv-interno') segredo?: string,
    @Body() b: Record<string, unknown> = {},
  ) {
    const esperado = process.env.SCIADV_SEGREDO_INTERNO;
    if (!esperado || segredo !== esperado) throw new NotFoundException();

    const janela = await this.servico.configInstalacao<JanelaAtualizacao>('janela_atualizacao', JANELA_PADRAO);
    const baixada = b.baixada === true || b.baixada === 'true';
    const versao = typeof b.versao === 'string' && b.versao.trim() ? b.versao.trim().slice(0, 40) : null;

    const anotado = await this.servico.configInstalacao<{ versao: string | null; avisadaEm: string | null }>(
      'atualizacao_aviso', { versao: null, avisadaEm: null });
    // Versão nova: o aviso da anterior não conta. Se contasse, uma atualização que chegasse depois
    // de um aviso antigo instalaria sem aviso nenhum.
    const estado: EstadoAtualizacao = {
      baixada,
      avisadaEm: anotado.versao && anotado.versao === versao ? anotado.avisadaEm : null,
    };

    const agora = new Date();
    const decisao = decidirAtualizacao(janela, agora, estado);

    if (decisao.avisarEquipe) {
      const minutos = janela.avisarEquipeAntesMin;
      const atual = await this.servico.manutencao();
      await this.servico.gravarManutencao({
        ...atual,
        aviso: {
          em: agora.toISOString(),
          mensagem: `O SciAdv vai fechar e abrir em ${minutos} minuto(s) para instalar a atualização`
            + `${versao ? ` (versão ${versao})` : ''}. Salve o que estiver fazendo.`,
        },
      });
      await this.servico.salvarConfigInstalacao('atualizacao_aviso', { versao, avisadaEm: agora.toISOString() });
    }

    return { ...decisao, janela };
  }

  /**
   * Operador da plataforma (versão hospedada): define os limites de um escritório. Protegido pelo
   * segredo interno da instalação (SCIADV_SEGREDO_INTERNO), fora do login dos escritórios.
   */
  @Put('plataforma/escritorios/:id/limites')
  async definirLimites(@Headers('x-sciadv-interno') segredo: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const esperado = process.env.SCIADV_SEGREDO_INTERNO;
    if (!esperado || segredo !== esperado) throw new NotFoundException();
    const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : (() => { throw new BadRequestException('Limites são números inteiros positivos (ou vazio, sem limite).'); })());
    await this.banco.comoSistema((c) => c.query(
      `insert into app.limites_escritorio (escritorio_id, max_usuarios, max_armazenamento_mb, max_ia_mes) values ($1, $2, $3, $4)
       on conflict (escritorio_id) do update set max_usuarios = excluded.max_usuarios, max_armazenamento_mb = excluded.max_armazenamento_mb,
         max_ia_mes = excluded.max_ia_mes, atualizado_em = now()`,
      [id, n(b.maxUsuarios), n(b.maxArmazenamentoMb), n(b.maxIaMes)]));
    return this.servico.uso(id);
  }

  /** Limites do plano e o uso atual (versão hospedada; sem limites, só o uso). */
  @Get('limites')
  @UseGuards(ContextoGuard)
  async limites(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.servico.uso(ctx.escritorioId);
  }

  @Get('servidor/integridade-arquivos')
  @UseGuards(ContextoGuard)
  async integridadeArquivosLer(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.servico.ultimaConferenciaArquivos();
  }

  @Post('servidor/integridade-arquivos')
  @HttpCode(200)
  @UseGuards(ContextoGuard)
  async integridadeArquivosRodar(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.servico.integridadeArquivos(true, ctx.escritorioId);
  }

  /** Métricas no formato Prometheus. Só com SCIADV_METRICAS_TOKEN definido, e com ele no cabeçalho. */
  @Get('metricas')
  async metricas(@Headers('authorization') auth: string | undefined, @Res() res: Response) {
    const token = process.env.SCIADV_METRICAS_TOKEN;
    if (!token) throw new NotFoundException();
    if (auth !== `Bearer ${token}`) throw new ForbiddenException('Token das métricas inválido.');
    res.setHeader('content-type', 'text/plain; version=0.0.4; charset=utf-8');
    res.end(await this.servico.metricas());
  }
}
