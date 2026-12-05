import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type pg from 'pg';
import { guardarArquivo, lerArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { EliminacaoService } from '../lgpd/lgpd.controller.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { comunicadosIncidente, gerarCodigosRecuperacao, hashCodigo, type Incidente, prazoComunicacao } from './seguranca3.js';

// Segurança e privacidade, terceira rodada (backlog 271 a 280).

const TIPOS_DOC = ['comprovante_protocolo', 'peca', 'decisao', 'procuracao', 'documento_cliente', 'outro', 'contrato', 'documento_pessoal'] as const;
const PAPEIS = ['socio_admin', 'coordenador', 'associado', 'estagiario'] as const;

async function papel(c: pg.PoolClient) {
  return (await c.query<{ p: string | null }>('select app.papel_atual()::text p')).rows[0]?.p ?? null;
}
async function exigirSocio(c: pg.PoolClient, oQue: string) {
  if ((await papel(c)) !== 'socio_admin') throw new ForbiddenException(`Somente o sócio administrador ${oQue}.`);
}
async function exigirGestao(c: pg.PoolClient) {
  if (!['socio_admin', 'coordenador'].includes((await papel(c)) ?? '')) throw new ForbiddenException('Somente sócio ou coordenação.');
}
const evento = (c: pg.PoolClient, acao: string, detalhe: object) => c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', [acao, detalhe]);

/** Rotina (backlog 276): avisa o sócio dos certificados e credenciais do cofre que vencem em 30 dias. */
export async function avisarValidadesCofre(c: pg.PoolClient): Promise<number> {
  return (await c.query(
    `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
     select k.escritorio_id, u.id, (case when k.validade <= current_date + 7 then 'alto' else 'medio' end)::app.nivel_alerta, 'cofre_validade',
            left('Vence em ' || (k.validade - current_date) || ' dia(s): ' || k.nome, 200), 'Renove antes do vencimento e troque o arquivo no cofre.',
            'cofre_validade:' || k.id || ':' || k.validade || ':' || case when k.validade <= current_date + 7 then '7' else '30' end
       from app.cofre k join app.usuarios u on u.escritorio_id = k.escritorio_id and u.ativo and u.papel = 'socio_admin'
      where k.validade between current_date and current_date + 30
     on conflict do nothing`)).rowCount ?? 0;
}

@Controller()
@UseGuards(ContextoGuard)
export class Seguranca3Controller {
  constructor(private readonly banco: BancoService, private readonly eliminacao: EliminacaoService) {}

  // --- 271 a 273: painel de segurança, comportamento e cadeia da auditoria ----------------------

  @Get('seguranca/painel')
  async painel(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const docs = (await c.query<{ total: number; cifrados: number }>(
        `select count(*)::int total, count(*) filter (where arquivo_cifrado)::int cifrados from app.documentos where arquivo_eliminado_em is null`)).rows[0]!;
      const alertas = (await c.query(
        `select distinct on (a.chave_dedup) a.titulo, a.corpo, a.criado_em, a.tipo from app.alertas a
          where a.tipo in ('comportamento', 'quebra_do_vidro') and a.criado_em > now() - interval '30 days' order by a.chave_dedup, a.criado_em desc`)).rows
        .sort((x: { criado_em: Date }, y: { criado_em: Date }) => +y.criado_em - +x.criado_em).slice(0, 30);
      const emergencias = (await c.query(
        `select app.cnj_formatar(pr.numero_cnj) numero, u.nome, a.justificativa, a.concedido_em, a.expira_em, a.expira_em > now() ativa
           from app.processo_acessos a join app.usuarios u on u.id = a.usuario_id join app.processos pr on pr.id = a.processo_id
          where a.emergencia order by a.concedido_em desc limit 20`)).rows;
      const limites = (await c.query<{ l: Record<string, number> }>('select alerta_comportamento l from app.escritorios where id = app.tenant_atual()')).rows[0]!.l;
      return { documentos: docs, alertas, emergencias, limites };
    });
  }

  @Put('seguranca/comportamento')
  async limites(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const n = (v: unknown, nome: string, min: number, max: number) => {
      const x = Number(v);
      if (!Number.isInteger(x) || x < min || x > max) throw new BadRequestException(`${nome}: de ${min} a ${max}.`);
      return x;
    };
    const l = {
      documentos: n(b.documentos, 'Documentos abertos', 5, 1000), processos: n(b.processos, 'Processos abertos', 5, 1000),
      janelaMinutos: n(b.janelaMinutos, 'Janela (minutos)', 1, 120), madrugadaInicio: n(b.madrugadaInicio, 'Início da madrugada', 0, 23), madrugadaFim: n(b.madrugadaFim, 'Fim da madrugada', 0, 23),
    };
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'muda os limites');
      await c.query('update app.escritorios set alerta_comportamento = $1 where id = app.tenant_atual()', [JSON.stringify(l)]);
      return l;
    });
  }

  @Get('auditoria/cadeia')
  async cadeia(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      return (await c.query('select * from audit.verificar_cadeia(app.tenant_atual())')).rows[0];
    });
  }

  /** Exporta a auditoria do período com os hashes, a verificação da cadeia e o hash do próprio arquivo, como prova. */
  @Get('auditoria/exportar')
  async exportar(@Contexto() ctx: ContextoRequisicao, @Query('de') deQ: string | undefined, @Query('ate') ateQ: string | undefined, @Res() res: Response) {
    const de = data(deQ, 'o início', { obrigatorio: false }) ?? '1900-01-01';
    const ate = data(ateQ, 'o fim', { obrigatorio: false }) ?? '2999-12-31';
    const corpo = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'exporta a auditoria');
      const verificacao = (await c.query('select * from audit.verificar_cadeia(app.tenant_atual())')).rows[0];
      const registros = (await c.query(
        `select l.id, l.criado_em, l.usuario_id, u.nome usuario, host(l.ip) ip, l.tabela, l.registro_id, l.operacao, l.campos_alterados, l.antes, l.depois, l.hash_anterior, l.hash
           from audit.logs l left join app.usuarios u on u.id = l.usuario_id
          where l.escritorio_id = app.tenant_atual() and l.criado_em >= $1::date and l.criado_em < $2::date + 1 order by l.id`, [de, ate])).rows;
      await evento(c, 'auditoria_exportada', { de, ate, registros: registros.length });
      const escritorio = (await c.query<{ nome: string }>('select nome from app.escritorios where id = app.tenant_atual()')).rows[0]!.nome;
      return JSON.stringify({ escritorio, periodo: { de, ate }, geradoEm: new Date().toISOString(), verificacao, registros,
        comoConferir: 'Cada registro traz o hash do anterior. O hash é o SHA-256 de: hash anterior | id | escritório | usuário | ip | tabela | registro | operação | antes | depois | campos | criado_em (segundos). A verificação acima refaz toda a cadeia do escritório.' }, null, 1);
    });
    const hash = createHash('sha256').update(corpo).digest('hex');
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="auditoria-${de}-a-${ate}.json"`);
    res.setHeader('x-sciadv-sha256', hash);
    res.end(corpo);
  }

  // --- 274: quebra do vidro --------------------------------------------------------------------

  @Post('processos/emergencia')
  async quebrarVidro(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const numero = texto(b.numero, 'o número do processo', { max: 30 })!;
    const justificativa = texto(b.justificativa, 'o motivo', { max: 1000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ processo_id: string; expira_em: string }>('select * from app.quebrar_vidro($1, $2)', [numero, justificativa])).rows[0]!;
      return { processoId: r.processo_id, expiraEm: r.expira_em };
    });
  }

  // --- 276: cofre de credenciais -----------------------------------------------------------------

  @Get('cofre')
  async cofre(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select k.id, k.tipo, k.nome, k.usuario_login, k.endereco, k.segredo_cifrado is not null tem_senha, k.arquivo_nome, k.validade::text validade,
              k.validade is not null and k.validade < current_date + 30 vencendo, k.autorizados, k.observacao, u.nome criado_por,
              (select max(x.em) from app.cofre_usos x where x.cofre_id = k.id) ultimo_uso
         from app.cofre k join app.usuarios u on u.id = k.criado_por order by k.tipo, k.nome`)).rows);
  }

  @Post('cofre')
  async guardarNoCofre(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['tribunal', 'certificado', 'outro'] as const)!;
    const nome = texto(b.nome, 'o nome', { max: 120 })!;
    const login = texto(b.usuarioLogin, 'o usuário', { obrigatorio: false, max: 200 });
    const endereco = texto(b.endereco, 'o endereço', { obrigatorio: false, max: 300 });
    if (endereco && !/^https?:\/\//.test(endereco)) throw new BadRequestException('O endereço começa com http:// ou https://.');
    const senha = typeof b.senha === 'string' && b.senha ? b.senha.slice(0, 500) : null;
    const validade = data(b.validade, 'a validade', { obrigatorio: false });
    const autorizados = (Array.isArray(b.autorizados) ? b.autorizados : []).map((x) => uuid(x, 'a pessoa')!);
    const arquivo = typeof b.arquivoBase64 === 'string' && b.arquivoBase64 ? guardarArquivo(ctx.escritorioId, b, 'o certificado') : null;
    if (tipo === 'certificado' && !arquivo) throw new BadRequestException('Anexe o arquivo do certificado (.pfx ou .p12).');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'guarda credenciais no cofre');
      return (await c.query(
        `insert into app.cofre (tipo, nome, usuario_login, endereco, segredo_cifrado, arquivo_chave, arquivo_nome, validade, autorizados, observacao)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [tipo, nome, login, endereco, senha ? cifrar(senha, 'cofre') : null, arquivo?.chave ?? null, arquivo?.nome ?? null, validade, autorizados,
          texto(b.observacao, 'a observação', { obrigatorio: false, max: 1000 })])).rows[0];
    });
  }

  @Delete('cofre/:id')
  async apagarDoCofre(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'apaga do cofre');
      if (!(await c.query('delete from app.cofre where id = $1', [id])).rowCount) throw new NotFoundException('Item não encontrado.');
      return { id };
    });
  }

  /** Mostra a senha ou entrega o certificado, sempre com o motivo registrado. */
  @Post('cofre/:id/usar')
  @HttpCode(200)
  async usarCofre(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const acao = umDe(b.acao, 'o que fazer', ['ver_senha', 'baixar_certificado'] as const)!;
    const motivo = texto(b.motivo, 'o motivo', { max: 300 })!;
    if (motivo.length < 3) throw new BadRequestException('Diga para que vai usar.');
    const k = await this.banco.comEscritorio(ctx, async (c) => {
      const item = (await c.query<{ nome: string; segredo_cifrado: string | null; arquivo_chave: string | null; arquivo_nome: string | null }>(
        'select nome, segredo_cifrado, arquivo_chave, arquivo_nome from app.cofre where id = $1', [id])).rows[0];
      if (!item) throw new NotFoundException('Item não encontrado ou sem autorização.');
      if (acao === 'ver_senha' && !item.segredo_cifrado) throw new BadRequestException('Este item não tem senha guardada.');
      if (acao === 'baixar_certificado' && !item.arquivo_chave) throw new BadRequestException('Este item não tem certificado.');
      await c.query('insert into app.cofre_usos (cofre_id, acao, motivo) values ($1, $2, $3)', [id, acao, motivo]);
      await evento(c, 'cofre_uso', { cofre_id: id, nome: item.nome, acao, motivo });
      return item;
    });
    if (acao === 'ver_senha') return { senha: decifrar(k.segredo_cifrado!, 'cofre') };
    return { arquivoNome: k.arquivo_nome, arquivoBase64: (await lerArquivo(k.arquivo_chave!)).toString('base64') };
  }

  @Get('cofre/:id/usos')
  async usosCofre(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select x.acao, x.motivo, x.em, u.nome from app.cofre_usos x join app.usuarios u on u.id = x.usuario_id where x.cofre_id = $1 order by x.em desc limit 100', [id])).rows);
  }

  // --- 277: retenção por tipo de documento -------------------------------------------------------

  private async vencidos(c: pg.PoolClient) {
    return (await c.query<{ id: string; anos: number; contar_de: string }>(
        `select d.id, d.nome_arquivo, d.tipo::text tipo, d.criado_em, app.cnj_formatar(pr.numero_cnj) numero, r.anos, r.contar_de,
                (case when r.contar_de = 'encerramento' then pr.encerrado_em else d.criado_em::date end + make_interval(years => r.anos))::date vence_em
           from app.documentos d join app.retencao_documentos r on r.tipo = d.tipo::text left join app.processos pr on pr.id = d.processo_id
          where d.arquivo_eliminado_em is null and d.excluido_em is null
            and (r.contar_de = 'criacao' or (pr.status = 'arquivado' and pr.encerrado_em is not null))
            and (case when r.contar_de = 'encerramento' then pr.encerrado_em else d.criado_em::date end + make_interval(years => r.anos))::date <= current_date
          order by vence_em limit 300`)).rows;
  }

  @Get('retencao')
  async retencao(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const regras = (await c.query<{ tipo: string; anos: number; contar_de: string }>('select tipo, anos, contar_de from app.retencao_documentos order by tipo')).rows;
      const vencidos = regras.length ? await this.vencidos(c) : [];
      const descartes = (await c.query(
        `select x.nome_arquivo, x.tipo, x.regra, x.descartado_em, u.nome descartado_por from app.descartes x join app.usuarios u on u.id = x.descartado_por
          order by x.descartado_em desc limit 50`)).rows;
      return { tipos: TIPOS_DOC, regras, vencidos, descartes };
    });
  }

  @Put('retencao/:tipo')
  async definirRetencao(@Contexto() ctx: ContextoRequisicao, @Param('tipo') tipo: string, @Body() b: Record<string, unknown>) {
    const t = umDe(tipo, 'o tipo de documento', TIPOS_DOC)!;
    const anos = b.anos === '' || b.anos === null || b.anos === undefined ? null : Number(b.anos);
    if (anos !== null && (!Number.isInteger(anos) || anos < 1 || anos > 100)) throw new BadRequestException('De 1 a 100 anos (ou vazio para guardar sempre).');
    const contar = umDe(b.contarDe ?? 'criacao', 'a contagem', ['criacao', 'encerramento'] as const)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'define a retenção');
      if (anos === null) await c.query('delete from app.retencao_documentos where tipo = $1', [t]);
      else await c.query(`insert into app.retencao_documentos (tipo, anos, contar_de) values ($1, $2, $3)
                          on conflict (escritorio_id, tipo) do update set anos = excluded.anos, contar_de = excluded.contar_de`, [t, anos, contar]);
      return { tipo: t, anos, contarDe: contar };
    });
  }

  /** Descarta os documentos escolhidos cuja retenção venceu: apaga o arquivo e guarda o registro do descarte. */
  @Post('retencao/descartar')
  @HttpCode(200)
  async descartar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'DESCARTAR') throw new BadRequestException('Digite DESCARTAR para confirmar.');
    const ids = (Array.isArray(b.documentos) ? b.documentos : [b.documentos]).filter(Boolean).map((x) => uuid(x, 'o documento')!);
    if (!ids.length) throw new BadRequestException('Escolha os documentos.');
    const chaves = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'descarta documentos');
      const vencidos = new Map((await this.vencidos(c)).map((v) => [v.id, v]));
      const fora = ids.filter((i) => !vencidos.has(i));
      if (fora.length) throw new BadRequestException('Algum documento escolhido ainda está dentro do prazo de retenção.');
      const lista: string[] = [];
      for (const id of ids) {
        const d = (await c.query<{ storage_key: string; nome_arquivo: string; tipo: string; sha256: string | null; criado_em: Date }>(
          'select storage_key, nome_arquivo, tipo::text tipo, sha256, criado_em from app.documentos where id = $1', [id])).rows[0]!;
        const v = vencidos.get(id)!;
        await c.query('insert into app.descartes (documento_id, nome_arquivo, tipo, sha256, criado_em, regra) values ($1, $2, $3, $4, $5, $6)',
          [id, d.nome_arquivo, d.tipo, d.sha256, d.criado_em, `${v.anos} ano(s) desde ${v.contar_de === 'criacao' ? 'a criação' : 'o encerramento do processo'}`]);
        await c.query('update app.documentos set excluido_em = coalesce(excluido_em, now()), arquivo_eliminado_em = now(), texto = null where id = $1', [id]);
        await evento(c, 'documento_descartado', { documento_id: id, nome: d.nome_arquivo, tipo: d.tipo });
        lista.push(d.storage_key);
      }
      return lista;
    });
    return { descartados: chaves.length, pendencias: await this.eliminacao.apagar(chaves) };
  }

  // --- 278: códigos de recuperação ---------------------------------------------------------------

  @Get('seguranca/2fa/codigos')
  async codigos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({ restantes: (await c.query<{ n: number }>('select auth.codigos_restantes() n')).rows[0]!.n }));
  }

  /** Gera 10 códigos novos (os anteriores deixam de valer). Mostrados uma vez só. */
  @Post('seguranca/2fa/codigos')
  async gerarCodigos(@Contexto() ctx: ContextoRequisicao) {
    const codigos = gerarCodigosRecuperacao();
    await this.banco.comEscritorio(ctx, async (c) => {
      const s = (await c.query<{ totp_ativo: boolean; passkeys: number }>('select totp_ativo, passkeys from auth.minha_seguranca()')).rows[0];
      if (!s?.totp_ativo && !s?.passkeys) throw new BadRequestException('Ligue a verificação em duas etapas antes de gerar os códigos de recuperação.');
      await c.query('select auth.gerar_codigos_recuperacao($1)', [codigos.map(hashCodigo)]);
      await evento(c, 'codigos_recuperacao_gerados', {});
    });
    return { codigos };
  }

  // --- 279: política por papel ------------------------------------------------------------------

  @Get('seguranca/politica/papeis')
  async politicasPapel(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.papel, pp.senha_minima, pp.senha_validade_dias, pp.exigir_2fa, pp.inatividade_minutos
         from unnest(enum_range(null::app.papel)) p(papel) left join app.politicas_papel pp on pp.papel = p.papel order by p.papel`)).rows);
  }

  @Put('seguranca/politica/papeis/:papel')
  async definirPoliticaPapel(@Contexto() ctx: ContextoRequisicao, @Param('papel') p: string, @Body() b: Record<string, unknown>) {
    const papelAlvo = umDe(p, 'o papel', PAPEIS)!;
    const num = (v: unknown, nome: string, min: number, max: number) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${nome}: de ${min} a ${max} (ou vazio para seguir o escritório).`);
      return n;
    };
    const exigir2fa = b.exigir2fa === undefined || b.exigir2fa === '' || b.exigir2fa === null ? null : b.exigir2fa === true || b.exigir2fa === 'true' || b.exigir2fa === 'sim';
    const dados = [papelAlvo, num(b.senhaMinima, 'Tamanho mínimo da senha', 8, 64), num(b.senhaValidadeDias, 'Validade da senha', 30, 365), exigir2fa, num(b.inatividadeMinutos, 'Inatividade', 5, 480)];
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'muda a política');
      await c.query(
        `insert into app.politicas_papel (papel, senha_minima, senha_validade_dias, exigir_2fa, inatividade_minutos) values ($1, $2, $3, $4, $5)
         on conflict (escritorio_id, papel) do update set senha_minima = $2, senha_validade_dias = $3, exigir_2fa = $4, inatividade_minutos = $5`, dados);
      return { papel: papelAlvo, senhaMinima: dados[1], senhaValidadeDias: dados[2], exigir2fa, inatividadeMinutos: dados[4] };
    });
  }

  // --- 280: incidentes --------------------------------------------------------------------------

  @Get('incidentes')
  async incidentes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const e = (await c.query('select encarregado_nome, encarregado_email from app.escritorios where id = app.tenant_atual()')).rows[0];
      const lista = (await c.query<{ conhecido_em: Date }>(
        `select i.*, u.nome criado_por_nome from app.incidentes i join app.usuarios u on u.id = i.criado_por order by i.conhecido_em desc`)).rows;
      return { encarregado: e, incidentes: lista.map((i) => ({ ...i, prazo: prazoComunicacao(new Date(i.conhecido_em).toISOString()) })) };
    });
  }

  @Put('incidentes/encarregado')
  async encarregado(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do encarregado', { obrigatorio: false, max: 120 });
    const email = texto(b.email, 'o e-mail do encarregado', { obrigatorio: false, max: 200 });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirSocio(c, 'define o encarregado');
      await c.query('update app.escritorios set encarregado_nome = $1, encarregado_email = $2 where id = app.tenant_atual()', [nome, email?.toLowerCase() ?? null]);
      return { nome, email };
    });
  }

  @Post('incidentes')
  async registrarIncidente(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const descricao = texto(b.descricao, 'a descrição', { max: 5000 })!;
    if (titulo.length < 5 || descricao.length < 10) throw new BadRequestException('Descreva o incidente com um pouco mais de detalhe.');
    const conhecido = texto(b.conhecidoEm, 'quando soube', { max: 30 }) ?? new Date().toISOString();
    if (Number.isNaN(Date.parse(conhecido))) throw new BadRequestException('Data de conhecimento inválida.');
    const ocorrido = texto(b.ocorridoEm, 'quando ocorreu', { obrigatorio: false, max: 30 });
    const dados = (Array.isArray(b.dadosAfetados) ? b.dadosAfetados : typeof b.dadosAfetados === 'string' ? b.dadosAfetados.split(',') : [])
      .map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
    const risco = umDe(b.risco ?? 'relevante', 'o risco', ['baixo', 'relevante'] as const)!;
    const titulares = b.titularesEstimados === undefined || b.titularesEstimados === '' ? null : Number(b.titularesEstimados);
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const r = (await c.query<{ id: string }>(
        `insert into app.incidentes (titulo, descricao, ocorrido_em, conhecido_em, dados_afetados, titulares_estimados, risco, medidas)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [titulo, descricao, ocorrido, conhecido, dados, titulares, risco, texto(b.medidas, 'as medidas', { obrigatorio: false, max: 5000 })])).rows[0]!;
      await evento(c, 'incidente_registrado', { incidente_id: r.id, titulo, risco });
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select app.tenant_atual(), u.id, 'critico', 'incidente', $1, $2, $3 from app.usuarios u where u.ativo and u.papel = 'socio_admin'
         on conflict do nothing`, [`Incidente de segurança: ${titulo}`.slice(0, 200), `Comunicar ANPD e titulares até ${prazoComunicacao(conhecido).split('-').reverse().join('/')} se houver risco relevante.`, `incidente:${r.id}`]);
      return { id: r.id, prazo: prazoComunicacao(conhecido) };
    });
  }

  @Patch('incidentes/:id')
  async atualizarIncidente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const r = await c.query(
        `update app.incidentes set medidas = coalesce($2, medidas),
                anpd_comunicada_em = case when $3 then coalesce(anpd_comunicada_em, now()) else anpd_comunicada_em end,
                titulares_comunicados_em = case when $4 then coalesce(titulares_comunicados_em, now()) else titulares_comunicados_em end,
                encerrado_em = case when $5 then coalesce(encerrado_em, now()) else encerrado_em end
          where id = $1`, [id, texto(b.medidas, 'as medidas', { obrigatorio: false, max: 5000 }), sim(b.anpdComunicada), sim(b.titularesComunicados), sim(b.encerrar)]);
      if (!r.rowCount) throw new NotFoundException('Incidente não encontrado.');
      return { id };
    });
  }

  @Get('incidentes/:id/comunicados')
  async comunicados(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirGestao(c);
      const i = (await c.query<Incidente & { conhecido_em: Date; ocorrido_em: Date | null }>('select * from app.incidentes where id = $1', [id])).rows[0];
      if (!i) throw new NotFoundException('Incidente não encontrado.');
      const e = (await c.query<{ nome: string; cnpj: string | null; encarregado_nome: string | null; encarregado_email: string | null }>(
        'select nome, cnpj, encarregado_nome, encarregado_email from app.escritorios where id = app.tenant_atual()')).rows[0]!;
      return comunicadosIncidente({ ...i, conhecido_em: new Date(i.conhecido_em).toISOString(), ocorrido_em: i.ocorrido_em ? new Date(i.ocorrido_em).toISOString() : null },
        { nome: e.nome, cnpj: e.cnpj, encarregado: e.encarregado_nome, email: e.encarregado_email });
    });
  }
}
