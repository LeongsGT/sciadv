import { createReadStream, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { lerArquivo } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { gerarCsvDeLinhas } from '../equipe/importar-outros.js';
import { ZipEmDisco } from './zip-em-disco.js';

// Tabelas com segredo ou dado só técnico ficam fora da exportação.
/**
 * Colunas que não saem no arquivo, em tabelas que, no resto, são do escritório e devem sair.
 *
 * - `documentos.busca` é índice de texto: não é dado, é peso.
 * - `licencas.chave_offline` é a chave de ativação, e uma chave emitida sem escritório vale em
 *   qualquer um. O arquivo exportado sai do escritório por definição — quem o recebesse ativaria o
 *   mesmo plano, com os mesmos assentos, até o vencimento. O plano, os assentos e a validade
 *   continuam no arquivo, porque isso é informação do escritório; a chave que os concede, não.
 */
const COLUNAS_FORA: Record<string, Set<string>> = {
  documentos: new Set(['busca']),
  licencas: new Set(['chave_offline']),
};

const FORA = new Set(['config_email', 'config_cobranca', 'config_assinatura', 'login_externo', 'push_inscricoes', 'agenda_feeds', 'preferencias_usuario', 'config_whatsapp', 'config_caixa_intimacoes', 'config_atendimento', 'distribuicao_leads', 'config_equipe', 'config_ia',
  // Cliente empresa (backlog 388 e 398). O hash do endereço do canal não "entrega o canal" — um
  // sha-256 de token aleatório não se reverte, e a função sempre compara o hash do que foi digitado.
  // O motivo real é outro: o arquivo exportado sai do escritório, e a lista de canais ativos com os
  // seus identificadores não tem por que viajar junto.
  'config_faturamento', 'canais_denuncia',
  // Financeiro avançado (backlog 401, 408 e 417): a conta bancária guarda o token do Open Finance
  // cifrado e a configuração da NFS-e aponta o certificado — são credenciais. E o livro-caixa é de
  // cada sócio: nem outro sócio lê, então ele não vai no arquivo do escritório.
  'contas_bancarias', 'config_conciliacao', 'config_nfse', 'livro_caixa_socio',
  // Links de documento com senha (backlog 434): guardam hash de token e de senha. Aqui a senha é
  // escolhida por gente, e hash de senha humana se quebra por força bruta fora do sistema — este é
  // o caso em que exportar seria entregar o acesso de verdade, e não só um identificador.
  'documento_links', 'documento_link_acessos',
  // Cofre (backlog 189) e webhooks (backlog 183): senhas dos portais dos tribunais e segredo de
  // assinatura, cifrados com a chave do escritório. É o mesmo caso de contas_bancarias, que já
  // estava de fora — a cifra protege quem rouba o disco, não quem recebe o arquivo exportado com a
  // chave na mesma instalação.
  'cofre', 'webhooks']);
const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2), 'utf8');
const pastaDe = (t: string) => t.replace(/[\\/]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'sem nome';

interface Doc { id: string; nome_arquivo: string; storage_key: string; criado_em: Date; numero: string | null; pessoa: string | null }

async function anexar(zip: ZipEmDisco, docs: Doc[], avisos: string[]) {
  for (const d of docs) {
    const pasta = d.numero ? `processo ${pastaDe(d.numero)}` : d.pessoa ? `cliente ${pastaDe(d.pessoa)}` : 'outros';
    try {
      zip.adicionar(`documentos/${pasta}/${d.nome_arquivo}`, await lerArquivo(d.storage_key), new Date(d.criado_em));
    } catch {
      avisos.push(`Documento "${d.nome_arquivo}" (${d.id}) não estava na pasta de arquivos.`);
    }
  }
}

/** Envia o zip pronto e apaga o temporário. */
function enviarZip(res: Response, caminho: string, pasta: string, nome: string) {
  res.setHeader('content-type', 'application/zip');
  res.setHeader('content-length', String(statSync(caminho).size));
  res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`);
  const s = createReadStream(caminho);
  s.on('close', () => rmSync(pasta, { recursive: true, force: true }));
  s.pipe(res);
}

/**
 * Exportação de dados (backlog 11): o escritório inteiro (portabilidade, só o sócio administrador)
 * ou os dados de um cliente (pedido do titular, LGPD art. 18). JSON legível e os documentos
 * decifrados, num zip.
 */
@Controller()
@UseGuards(ContextoGuard)
export class ExportacaoController {
  constructor(private readonly banco: BancoService) {}

  @Get('exportacao')
  async escritorio(@Contexto() ctx: ContextoRequisicao, @Res() res: Response) {
    const papel = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
    if (papel !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador exporta os dados do escritório.');

    // Lê como sistema, filtrando pelo escritório: inclui processos sigilosos e registros de toda a equipe.
    const dados = await this.banco.comoSistema(async (c) => {
      const tabelas = (await c.query<{ tabela: string }>(
        `select c.table_name tabela from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
          where c.table_schema = 'app' and c.column_name = 'escritorio_id' order by 1`)).rows.map((r) => r.tabela).filter((t) => !FORA.has(t));
      const conteudo: Record<string, Record<string, unknown>[]> = {};
      const dicionario: Record<string, { coluna: string; tipo: string; aceitaNulo: boolean }[]> = {};
      for (const t of tabelas) {
        const nomeSeguro = t.replace(/[^a-z_]/g, '');
        const semColunas = COLUNAS_FORA[t];
        conteudo[t] = (await c.query(`select * from app.${nomeSeguro} where escritorio_id = $1`, [ctx.escritorioId])).rows
          .map((r: Record<string, unknown>) => {
            if (!semColunas) return r;
            const limpa = { ...r };
            for (const coluna of semColunas) delete limpa[coluna];
            return limpa;
          });
        dicionario[t] = (await c.query<{ column_name: string; data_type: string; is_nullable: string }>(
          `select column_name, data_type, is_nullable
             from information_schema.columns
            where table_schema = 'app' and table_name = $1
            order by ordinal_position`,
          [nomeSeguro],
        )).rows
          .filter((col) => !semColunas?.has(col.column_name))
          .map((col) => ({ coluna: col.column_name, tipo: col.data_type, aceitaNulo: col.is_nullable === 'YES' }));
      }
      const escritorio = (await c.query('select id, nome, cnpj, cidade, uf, endereco, fuso_horario, criado_em from app.escritorios where id = $1', [ctx.escritorioId])).rows[0];
      const docs = (await c.query<Doc>(
        `select d.id, d.nome_arquivo, d.storage_key, d.criado_em, app.cnj_formatar(pr.numero_cnj) numero, pe.nome pessoa
           from app.documentos d left join app.processos pr on pr.id = d.processo_id left join app.pessoas pe on pe.id = d.pessoa_id
          where d.escritorio_id = $1 and d.excluido_em is null order by d.criado_em`, [ctx.escritorioId])).rows;
      const data = (await c.query<{ hoje: string }>(`select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') hoje`)).rows[0]!.hoje;
      return { tabelas: conteudo, dicionario, escritorio, docs, data };
    });
    // A trilha de auditoria só é lida pela sessão de quem tem a permissão (o sócio tem).
    const auditoria = await this.banco.comEscritorio(ctx, async (c) => (await c.query('select * from audit.logs order by criado_em')).rows);

    const pasta = mkdtempSync(join(tmpdir(), 'sciadv-exportacao-'));
    const caminho = join(pasta, 'exportacao.zip');
    const zip = new ZipEmDisco(caminho);
    const avisos: string[] = [];
    try {
      zip.adicionar('escritorio.json', json(dados.escritorio));
      for (const [t, linhas] of Object.entries(dados.tabelas)) {
        zip.adicionar(`dados/${t}.json`, json(linhas));
        zip.adicionar(`csv/${t}.csv`, Buffer.from(gerarCsvDeLinhas(linhas), 'utf8'));
      }
      // 476: dicionário dos campos para portabilidade real sem reféns.
      zip.adicionar('dicionario.json', json(dados.dicionario));
      const linhasDoc = [
        `# Dicionário de dados do SciAdv (${dados.data})`,
        '',
        'Cada tabela foi exportada em dois formatos idênticos: JSON (`dados/<tabela>.json`) e CSV UTF-8 (`csv/<tabela>.csv`).',
        'As chaves estrangeiras entre tabelas usam o campo `id` (UUID).',
        '',
      ];
      for (const [t, cols] of Object.entries(dados.dicionario)) {
        linhasDoc.push(`## ${t} (${dados.tabelas[t]?.length ?? 0} registro(s))`, '', '| Coluna | Tipo | Aceita vazio |', '|---|---|---|');
        for (const col of cols) {
          linhasDoc.push(`| \`${col.coluna}\` | ${col.tipo} | ${col.aceitaNulo ? 'sim' : 'não'} |`);
        }
        linhasDoc.push('');
      }
      zip.adicionar('DICIONARIO.md', Buffer.from(linhasDoc.join('\r\n'), 'utf8'));
      zip.adicionar('auditoria.json', json(auditoria));
      await anexar(zip, dados.docs, avisos);
      zip.adicionar('LEIA-ME.txt', Buffer.from([
        `Exportação completa do SciAdv — ${dados.escritorio?.nome ?? ''} — ${dados.data}`,
        '',
        'escritorio.json      dados do escritório',
        'dados/<tabela>.json  cada tabela do sistema (processos, prazos, clientes, financeiro...), em JSON',
        'csv/<tabela>.csv     as mesmas tabelas em CSV (UTF-8 com BOM), prontas para Excel ou outro sistema',
        'dicionario.json      esquema técnico de cada tabela e coluna exportada',
        'DICIONARIO.md        guia legível dos campos para importar em outro sistema sem depender do SciAdv',
        'auditoria.json       quem fez o quê e quando',
        'documentos/          os arquivos anexados, já decifrados, por processo ou cliente',
        '',
        'Senhas, chaves de API e a senha do e-mail do escritório não são exportadas.',
        ...(avisos.length ? ['', 'Avisos:', ...avisos] : []),
      ].join('\r\n'), 'utf8'));
      zip.fechar();
    } catch (erro) {
      rmSync(pasta, { recursive: true, force: true });
      throw erro;
    }
    await this.banco.comEscritorio(ctx, (c) => c.query(
      `select audit.evento(app.tenant_atual(), app.usuario_atual(), 'exportacao_completa', $1::jsonb)`,
      [JSON.stringify({ documentos: dados.docs.length })]));
    enviarZip(res, caminho, pasta, `sciadv-exportacao-${dados.data}.zip`);
  }

  /** Dados de um cliente (titular), para atender pedido de acesso/portabilidade da LGPD. */
  @Get('clientes/:id/exportacao')
  async cliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const dados = await this.banco.comEscritorio(ctx, async (c: pg.PoolClient) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const pessoa = (await c.query('select * from app.pessoas where id = $1', [id])).rows[0];
      if (!pessoa) throw new NotFoundException('Cliente não encontrado.');
      const q = async (sql: string) => (await c.query(sql, [id])).rows;
      return {
        pessoa,
        processos: await q(`select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, pr.assunto, pr.area, pr.status, pr.resultado, pp.polo
                              from app.processo_partes pp join app.processos pr on pr.id = pp.processo_id where pp.pessoa_id = $1`),
        atendimentos: await q('select canal, data_hora, resumo from app.atendimentos where pessoa_id = $1 order by data_hora'),
        contratos: await q(`select tipo, descricao, valor, percentual_exito, assinado_em, status from app.contratos_honorarios
                             where pessoa_id = $1 and app.pode('financeiro')`),
        lancamentos: await q(`select natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago from app.lancamentos
                               where pessoa_id = $1 and app.pode('financeiro') order by vencimento`),
        oportunidades: await q('select titulo, etapa, origem, criado_em, fechado_em from app.oportunidades where pessoa_id = $1'),
        docs: (await c.query<Doc>(
          `select d.id, d.nome_arquivo, d.storage_key, d.criado_em, app.cnj_formatar(pr.numero_cnj) numero, null pessoa
             from app.documentos d left join app.processos pr on pr.id = d.processo_id
            where d.excluido_em is null and (d.pessoa_id = $1 or exists (select 1 from app.processo_partes pp where pp.processo_id = d.processo_id and pp.pessoa_id = $1 and pp.eh_cliente))`,
          [id])).rows,
      };
    });
    const pasta = mkdtempSync(join(tmpdir(), 'sciadv-exportacao-'));
    const caminho = join(pasta, 'cliente.zip');
    const zip = new ZipEmDisco(caminho);
    const avisos: string[] = [];
    try {
      const { docs, ...resto } = dados;
      zip.adicionar('dados.json', json(resto));
      await anexar(zip, docs, avisos);
      if (avisos.length) zip.adicionar('avisos.txt', Buffer.from(avisos.join('\r\n'), 'utf8'));
      zip.fechar();
    } catch (erro) {
      rmSync(pasta, { recursive: true, force: true });
      throw erro;
    }
    await this.banco.comEscritorio(ctx, (c) => c.query(
      `select audit.evento(app.tenant_atual(), app.usuario_atual(), 'exportacao_cliente', $1::jsonb)`,
      [JSON.stringify({ pessoa_id: id, nome: dados.pessoa.nome })]));
    const nome = String(dados.pessoa.nome ?? 'cliente').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    enviarZip(res, caminho, pasta, `dados-${nome}.zip`);
  }

  /** Exportação de um processo inteiro em uma pasta organizada (backlog 433), para mandar a outro advogado ou ao cliente. */
  @Get('exportacao/processos/:id')
  async processo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const dados = await this.banco.comEscritorio(ctx, async (c: pg.PoolClient) => {
      const pr = (await c.query(
        `select pr.*, app.cnj_formatar(pr.numero_cnj) numero_formatado, t.sigla tribunal_sigla, t.nome tribunal_nome, u.nome responsavel_nome
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where pr.id = $1 and pr.excluido_em is null`, [id])).rows[0];
      if (!pr) throw new NotFoundException('Processo não encontrado.');
      const q = async (sql: string) => (await c.query(sql, [id])).rows;
      return {
        processo: pr,
        partes: await q('select nome, polo, eh_cliente, documento, advogados from app.processo_partes where processo_id = $1 order by eh_cliente desc, polo, nome'),
        andamentos: await q('select data_hora, descricao, codigo_tpu, complemento, eh_decisao from app.andamentos where processo_id = $1 order by data_hora desc'),
        prazos: await q('select p.descricao, tp.nome tipo_prazo, p.data_vencimento, p.vencimento_calculado, p.status, p.numero_protocolo, p.protocolo_sistema, p.protocolado_em from app.prazos p left join app.tipos_prazo tp on tp.id = p.tipo_prazo_id where p.processo_id = $1 order by p.data_vencimento'),
        tarefas: await q('select titulo, status, data_interna, concluida_em from app.tarefas where processo_id = $1 order by criado_em'),
        audiencias: await q('select tipo, titulo, inicio, fim, modalidade, endereco, observacoes from app.eventos where processo_id = $1 and cancelado_em is null order by inicio'),
        pecas: await q('select id, titulo, tipo_peca, versao, status, texto, atualizado_em from app.pecas where processo_id = $1 order by atualizado_em desc'),
        financeiro: await q(`select natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago from app.lancamentos
                              where processo_id = $1 and excluido_em is null and cancelado_em is null and app.pode('financeiro') order by vencimento`),
        docs: (await c.query<{ id: string; tipo: string; nome_arquivo: string; storage_key: string; criado_em: Date }>(
          `select id, tipo, nome_arquivo, storage_key, criado_em from app.documentos
            where processo_id = $1 and excluido_em is null order by criado_em`, [id])).rows,
        hoje: (await c.query<{ hoje: string }>(`select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') hoje`)).rows[0]!.hoje,
      };
    });

    const pasta = mkdtempSync(join(tmpdir(), 'sciadv-exportacao-proc-'));
    const caminho = join(pasta, 'processo.zip');
    const zip = new ZipEmDisco(caminho);
    const avisos: string[] = [];
    try {
      const pr = dados.processo;
      const fichaTxt = [
        `PROCESSO ${pr.numero_formatado}`,
        `Tribunal: ${pr.tribunal_sigla ?? '—'} · Vara/Órgão: ${pr.orgao_julgador ?? '—'} · Comarca: ${pr.comarca ?? '—'}`,
        `Classe: ${pr.classe ?? '—'} · Assunto: ${pr.assunto ?? '—'} · Situação: ${pr.status}`,
        `Responsável: ${pr.responsavel_nome ?? '—'} · Exportado em: ${dados.hoje}`,
        '',
        'PARTES:',
        ...dados.partes.map((p: Record<string, unknown>) => `- [${p.polo}] ${p.nome}${p.eh_cliente ? ' (cliente)' : ''}`),
        '',
        `Resumo: ${dados.andamentos.length} andamento(s), ${dados.prazos.length} prazo(s), ${dados.pecas.length} peça(s), ${dados.docs.length} documento(s).`,
      ].join('\r\n');

      zip.adicionar('ficha.txt', Buffer.from(fichaTxt, 'utf8'));
      zip.adicionar('ficha.json', json(pr));
      zip.adicionar('dados/partes.json', json(dados.partes));
      zip.adicionar('dados/andamentos.json', json(dados.andamentos));
      zip.adicionar('dados/prazos.json', json(dados.prazos));
      zip.adicionar('dados/tarefas.json', json(dados.tarefas));
      zip.adicionar('dados/audiencias.json', json(dados.audiencias));
      if (dados.financeiro.length) zip.adicionar('dados/financeiro.json', json(dados.financeiro));

      for (const p of dados.pecas as { titulo: string; texto: string; atualizado_em: Date }[]) {
        zip.adicionar(`pecas/${pastaDe(p.titulo)}.txt`, Buffer.from(p.texto ?? '', 'utf8'), new Date(p.atualizado_em));
      }
      for (const d of dados.docs) {
        try {
          zip.adicionar(`documentos/${pastaDe(d.tipo)}/${pastaDe(d.nome_arquivo)}`, await lerArquivo(d.storage_key), new Date(d.criado_em));
        } catch {
          avisos.push(`Documento "${d.nome_arquivo}" (${d.id}) não pôde ser lido do disco.`);
        }
      }
      zip.adicionar('LEIA-ME.txt', Buffer.from([
        `Exportação do processo ${pr.numero_formatado} — ${dados.hoje}`,
        '',
        'ficha.txt / ficha.json   dados gerais do processo',
        'dados/                   partes, andamentos, prazos, tarefas, audiências e financeiro (em JSON)',
        'pecas/                   peças redigidas no SciAdv (em texto)',
        'documentos/              arquivos anexados ao processo, já decifrados e separados por tipo',
        ...(avisos.length ? ['', 'Avisos:', ...avisos] : []),
      ].join('\r\n'), 'utf8'));
      zip.fechar();
    } catch (erro) {
      rmSync(pasta, { recursive: true, force: true });
      throw erro;
    }
    await this.banco.comEscritorio(ctx, (c) => c.query(
      `select audit.evento(app.tenant_atual(), app.usuario_atual(), 'exportacao_processo', $1::jsonb)`,
      [JSON.stringify({ processo_id: id, documentos: dados.docs.length })]));
    const slug = String(dados.processo.numero_formatado ?? id).replace(/[^0-9A-Za-z-]+/g, '_');
    enviarZip(res, caminho, pasta, `processo-${slug}-${dados.hoje}.zip`);
  }
}
