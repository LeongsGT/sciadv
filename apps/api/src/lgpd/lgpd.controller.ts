import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { eliminarArquivoLocal } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { CopiaExternaService } from '../backups/copia-externa.js';
import { AnexosNuvemService } from '../infra/anexos-nuvem.service.js';
import { data, texto, umDe, uuid } from '../validacao.js';

// LGPD (backlog 131, 132 e 138): atendimento ao titular, pedidos com prazo, guarda dos processos
// encerrados e dados para o relatório de impacto (RIPD).

const TIPOS = ['confirmacao', 'acesso', 'correcao', 'eliminacao', 'portabilidade', 'informacao', 'revogacao', 'oposicao'] as const;

/** Rótulos dos campos pessoais do cadastro, para o relatório do titular. */
const CAMPOS: [string, string][] = [
  ['nome', 'Nome'], ['tipo', 'Tipo'], ['documento', 'CPF/CNPJ'], ['rg', 'RG'], ['nascimento', 'Nascimento'], ['nacionalidade', 'Nacionalidade'],
  ['estado_civil', 'Estado civil'], ['profissao', 'Profissão'], ['representante', 'Representante'], ['email', 'E-mail'], ['telefone', 'Telefone'],
  ['whatsapp', 'WhatsApp'], ['cep', 'CEP'], ['logradouro', 'Logradouro'], ['numero', 'Número'], ['complemento', 'Complemento'], ['bairro', 'Bairro'],
  ['cidade', 'Cidade'], ['uf', 'UF'], ['oab', 'OAB'], ['observacoes', 'Observações'],
];

const papel = async (c: pg.PoolClient) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;

async function doBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (erro) {
    const e = erro as { code?: string; message: string };
    if (e.code === '42501') throw new ForbiddenException(e.message);
    if (e.code === '22023') throw new BadRequestException(e.message);
    throw erro;
  }
}

/** Apaga os arquivos eliminados em todo lugar: pasta, backup local, S3 e cópia externa. */
@Injectable()
export class EliminacaoService {
  constructor(private readonly anexos: AnexosNuvemService, private readonly copia: CopiaExternaService) {}

  async apagar(chaves: string[]): Promise<string[]> {
    const pendencias: string[] = [];
    for (const k of chaves) {
      try {
        eliminarArquivoLocal(k);
      } catch (erro) {
        pendencias.push(`Pasta: ${(erro as Error).message}`);
      }
    }
    pendencias.push(...await this.anexos.eliminar(chaves), ...await this.copia.eliminar(chaves));
    return [...new Set(pendencias)];
  }
}

@Controller()
@UseGuards(ContextoGuard)
export class LgpdController {
  constructor(private readonly banco: BancoService, private readonly eliminacao: EliminacaoService) {}

  // --- Titular (131) ------------------------------------------------------------------------

  /** O que o escritório guarda sobre a pessoa, e se pode eliminar (ou por que precisa guardar). */
  @Get('clientes/:id/titular')
  async relatorio(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const p = (await c.query<Record<string, unknown>>('select * from app.pessoas where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Pessoa não encontrada.');
      const n = async (sql: string) => Number((await c.query<{ n: string }>(sql, [id])).rows[0]?.n ?? 0);
      const r = {
        pessoa: { id, nome: p.nome, eliminada: String(p.nome).startsWith('Titular eliminado') },
        campos: CAMPOS.filter(([k]) => p[k] !== null && p[k] !== undefined && p[k] !== '').map(([k, rotulo]) => ({ campo: k, rotulo, valor: String(p[k] instanceof Date ? (p[k] as Date).toISOString().slice(0, 10) : p[k]) })),
        processos: (await c.query(
          `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.status, coalesce(pp.polo::text, pc.papel) papel, pr.encerrado_em
             from app.processos pr
             left join app.processo_partes pp on pp.processo_id = pr.id and pp.pessoa_id = $1
             left join app.processo_contatos pc on pc.processo_id = pr.id and pc.pessoa_id = $1
            where pp.id is not null or pc.pessoa_id is not null order by pr.criado_em`, [id])).rows,
        quantidades: {
          documentos: await n('select count(*) n from app.documentos where pessoa_id = $1 and arquivo_eliminado_em is null'),
          atendimentos: await n('select count(*) n from app.atendimentos where pessoa_id = $1'),
          oportunidades: await n('select count(*) n from app.oportunidades where pessoa_id = $1'),
          lancamentos: await n(`select count(*) n from app.lancamentos where pessoa_id = $1 and app.pode('financeiro')`),
          contratos: await n(`select count(*) n from app.contratos_honorarios where pessoa_id = $1 and app.pode('financeiro')`),
          linksPortal: await n('select count(*) n from app.portal_acessos where pessoa_id = $1'),
          acessosPortal: await n(`select count(*) n from audit.logs where tabela = 'acesso' and depois->>'pessoa_id' = $1::text and depois->>'acao' like 'portal_%'`),
        },
        guarda: (await c.query<{ motivo: string; ate: string | null }>('select * from app.motivos_guarda_titular($1)', [id])).rows,
        solicitacoes: (await c.query('select id, tipo, status, recebida_em, prazo from app.solicitacoes_titular where pessoa_id = $1 order by recebida_em desc', [id])).rows,
      };
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['titular_relatorio', { pessoa_id: id }]);
      return { ...r, podeEliminar: !r.pessoa.eliminada && r.guarda.length === 0 };
    });
  }

  /** Elimina os dados do titular (sócio administrador), se nada precisa ser guardado. */
  @Post('clientes/:id/titular/eliminar')
  @HttpCode(200)
  async eliminar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'ELIMINAR') throw new BadRequestException('Digite ELIMINAR para confirmar.');
    const solicitacao = uuid(b.solicitacaoId, 'o pedido', { obrigatorio: false });
    const chaves = await this.banco.comEscritorio(ctx, async (c) => {
      const k = (await doBanco(() => c.query<{ storage_key: string }>('select storage_key from app.eliminar_titular($1)', [id]))).rows.map((r) => r.storage_key);
      if (solicitacao) {
        await c.query(`update app.solicitacoes_titular set status = 'atendida', respondida_em = now(), respondida_por = app.usuario_atual(),
                              resposta = coalesce(resposta, 'Dados eliminados pelo escritório.') where id = $1 and status = 'aberta'`, [solicitacao]);
      }
      return k;
    });
    const pendencias = await this.eliminacao.apagar(chaves);
    return { ok: true, documentos: chaves.length, pendencias };
  }

  // --- Pedidos do titular (131) ----------------------------------------------------------------

  @Get('lgpd/solicitacoes')
  async solicitacoes(@Contexto() ctx: ContextoRequisicao, @Query('status') status?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      return (await c.query(
        `select s.*, u.nome respondida_por_nome, (s.status = 'aberta' and s.prazo < (now() at time zone e.fuso_horario)::date) atrasada
           from app.solicitacoes_titular s join app.escritorios e on e.id = s.escritorio_id
           left join app.usuarios u on u.id = s.respondida_por
          where ($1::text is null or s.status = $1) order by (s.status = 'aberta') desc, s.prazo, s.criado_em desc limit 300`,
        [status && ['aberta', 'atendida', 'negada'].includes(status) ? status : null])).rows;
    });
  }

  /** Registra um pedido. Prazo: 15 dias (LGPD art. 19, II), contados do recebimento. */
  @Post('lgpd/solicitacoes')
  async registrar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo do pedido', TIPOS)!;
    const pessoaId = uuid(b.pessoaId, 'a pessoa', { obrigatorio: false });
    const recebida = data(b.recebidaEm, 'a data do pedido', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const titular = pessoaId
        ? (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1', [pessoaId])).rows[0]?.nome
        : texto(b.titular, 'o nome do titular', { max: 200 });
      if (!titular) throw new BadRequestException('Pessoa não encontrada.');
      return (await c.query(
        `insert into app.solicitacoes_titular (pessoa_id, titular, tipo, descricao, canal, recebida_em, prazo)
         select $1, $2, $3, $4, $5, d, d + 15 from (select coalesce($6::date, (now() at time zone e.fuso_horario)::date) d
           from app.escritorios e where e.id = app.tenant_atual()) x
         returning *`,
        [pessoaId, titular, tipo, texto(b.descricao, 'a descrição', { obrigatorio: false, max: 4000 }), texto(b.canal, 'o canal', { obrigatorio: false, max: 60 }), recebida])).rows[0];
    });
  }

  @Patch('lgpd/solicitacoes/:id')
  async responder(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const status = umDe(b.status, 'a situação', ['atendida', 'negada'] as const)!;
    const resposta = texto(b.resposta, 'a resposta ao titular', { max: 4000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const r = await c.query(
        `update app.solicitacoes_titular set status = $2, resposta = $3, respondida_em = now(), respondida_por = app.usuario_atual()
          where id = $1 returning *`, [id, status, resposta]);
      if (!r.rows[0]) throw new NotFoundException('Pedido não encontrado.');
      return r.rows[0];
    });
  }

  // --- Guarda dos processos encerrados (132) ---------------------------------------------------

  @Get('lgpd/guarda')
  async guarda(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const e = (await c.query<{ anos: number | null; marca: boolean }>('select guarda_anos anos, marca_dagua marca from app.escritorios where id = app.tenant_atual()')).rows[0]!;
      const processos = e.anos ? (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, coalesce(pr.encerrado_em, pr.atualizado_em::date) encerrado,
                (coalesce(pr.encerrado_em, pr.atualizado_em::date) + make_interval(years => $1))::date guarda_ate,
                (select count(*)::int from app.documentos d where d.processo_id = pr.id and d.arquivo_eliminado_em is null) documentos
           from app.processos pr
          where pr.status = 'arquivado' and pr.dados_eliminados_em is null
            and coalesce(pr.encerrado_em, pr.atualizado_em::date) + make_interval(years => $1) <= current_date + 30
          order by 5 limit 300`, [e.anos])).rows : [];
      return { anos: e.anos, marcaDagua: e.marca, processos };
    });
  }

  @Put('lgpd/guarda')
  async configurar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const anos = b.anos === '' || b.anos === null || b.anos === 'nunca' ? null : Number(b.anos);
    if (anos !== null && (!Number.isInteger(anos) || anos < 1 || anos > 100)) throw new BadRequestException('Guarda de 1 a 100 anos (ou "nunca").');
    const marca = b.marcaDagua === undefined ? undefined : b.marcaDagua === true || b.marcaDagua === 'true' || b.marcaDagua === 'on';
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador muda isso.');
      await c.query('update app.escritorios set guarda_anos = $1, marca_dagua = coalesce($2, marca_dagua) where id = app.tenant_atual()', [anos, marca ?? null]);
      return { anos, marcaDagua: marca };
    });
  }

  /** Elimina os documentos e o texto das intimações dos processos cuja guarda terminou. */
  @Post('lgpd/guarda/eliminar')
  @HttpCode(200)
  async eliminarGuarda(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'ELIMINAR') throw new BadRequestException('Digite ELIMINAR para confirmar.');
    const ids = (Array.isArray(b.processos) ? b.processos : [b.processos]).filter((x) => x).map((x) => uuid(x, 'o processo')!);
    if (!ids.length) throw new BadRequestException('Escolha os processos.');
    const chaves = await this.banco.comEscritorio(ctx, async (c) => {
      const todas: string[] = [];
      for (const id of ids) {
        todas.push(...(await doBanco(() => c.query<{ storage_key: string }>('select storage_key from app.eliminar_guarda($1)', [id]))).rows.map((r) => r.storage_key));
      }
      return todas;
    });
    return { ok: true, processos: ids.length, documentos: chaves.length, pendencias: await this.eliminacao.apagar(chaves) };
  }

  // --- Relatório de impacto (138) ------------------------------------------------------------

  /**
   * Dados para o RIPD: o que o escritório trata, com quem compartilha (só os serviços que ele
   * ligou de fato) e as medidas de segurança em uso. A tela monta o documento para o escritório adaptar.
   */
  @Get('lgpd/ripd')
  async ripd(@Contexto() ctx: ContextoRequisicao) {
    const base = await this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const um = async <T>(sql: string) => (await c.query<T & object>(sql)).rows[0]!;
      const escritorio = await um<Record<string, unknown>>(
        `select nome, cnpj, cidade, uf, guarda_anos, marca_dagua, acesso_externo, exigir_2fa, senha_minima, senha_validade_dias, inatividade_minutos
           from app.escritorios where id = app.tenant_atual()`);
      const volumes = await um<Record<string, string>>(
        `select (select count(*) from app.pessoas where eh_cliente) clientes,
                (select count(*) from app.pessoas where not eh_cliente) outras_pessoas,
                (select count(*) from app.processos) processos,
                (select count(*) from app.processos where sigiloso_interno) sigilosos,
                (select count(*) from app.documentos where excluido_em is null) documentos,
                (select count(*) from app.usuarios where ativo) equipe,
                (select count(*) from auth.seguranca_da_equipe() s join app.usuarios u on u.id = s.usuario_id and u.ativo where s.totp_ativo) com_2fa,
                (select count(*) from app.portal_acessos where revogado_em is null and expira_em > now()) links_portal`);
      const servicos = await um<Record<string, boolean>>(
        `select exists (select 1 from app.config_ia where ativo) ia,
                exists (select 1 from app.config_email) email,
                exists (select 1 from app.config_cobranca where asaas_chave_cifrada is not null) asaas,
                exists (select 1 from app.config_assinatura where zapsign_token_cifrado is not null) zapsign,
                exists (select 1 from app.login_externo where google_client_id is not null) google,
                exists (select 1 from app.login_externo where microsoft_client_id is not null) microsoft,
                exists (select 1 from app.push_inscricoes) push`);
      return { escritorio, volumes, servicos };
    });
    return this.banco.comoSistema(async (c) => {
      const { escritorio, volumes, servicos } = base;
      const instalacao = (await c.query<{ chave: string; valor: { ativo?: boolean; destino?: { tipo: string } } }>(
        "select chave, valor from app.config_instalacao where chave in ('copia_externa', 'anexos_nuvem')")).rows;
      const copia = instalacao.find((x) => x.chave === 'copia_externa')?.valor;
      const anexos = instalacao.find((x) => x.chave === 'anexos_nuvem')?.valor;
      return {
        escritorio, volumes: Object.fromEntries(Object.entries(volumes).map(([k, v]) => [k, Number(v)])),
        servicos: { ...servicos, copiaExterna: copia?.ativo ? copia.destino?.tipo ?? 'pasta' : null, anexosS3: Boolean(anexos?.ativo) },
        hospedado: process.env.SCIADV_HOSPEDADO === 'sim',
        geradoEm: new Date().toISOString(),
      };
    });
  }
}
