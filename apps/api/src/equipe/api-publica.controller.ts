import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException, Body, type CanActivate, Controller, type ExecutionContext, ForbiddenException, Get, HttpException, HttpStatus, Injectable,
  Delete, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BancoService } from '../banco/banco.service.js';
import { csvContabil, type LancamentoContabil, PLANO_PADRAO } from '../financeiro/analise.js';
import { Contexto, type ContextoRequisicao } from '../auth/contexto.js';
import { camposCliente } from '../clientes/clientes.controller.js';
import { CONJUNTOS_BI, conjuntoBi } from '../relatorios/indicadores.service.js';
import { AVISOS_BI, DICIONARIO_BI, dicionarioCsv } from '../relatorios/dicionario-bi.js';
import { criarWebhook } from '../integracoes/integracoes3.controller.js';
import { EVENTOS, telefoneComparavel } from '../integracoes/integracoes3.js';
import { data, uuid } from '../validacao.js';

// API pública com chave (backlog 199). A chave tem o formato sciadv_<prefixo>_<segredo>: o prefixo
// acha a chave, o segredo é conferido pelo hash. Cada pedido roda como a pessoa que criou a chave
// (com as permissões e a carteira dela); chave só de leitura não grava nada.
const CHAVE = /^sciadv_([a-z0-9]{8})_([A-Za-z0-9_-]{32,64})$/;
export const hashChave = (segredo: string) => createHash('sha256').update(`sciadv-api:${segredo}`).digest('hex');

const LIMITE_POR_MINUTO = 120;
const uso = new Map<string, { minuto: number; n: number }>();

@Injectable()
export class ChaveApiGuard implements CanActivate {
  constructor(private readonly banco: BancoService) {}

  async canActivate(execucao: ExecutionContext): Promise<boolean> {
    const req = execucao.switchToHttp().getRequest<Request & { contexto?: ContextoRequisicao }>();
    const m = CHAVE.exec((req.header('authorization') ?? '').replace(/^Bearer\s+/i, ''));
    if (!m) throw new UnauthorizedException('Envie a chave da API no cabeçalho Authorization: Bearer sciadv_...');
    const [, prefixo, segredo] = m as unknown as [string, string, string];
    const k = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; criado_por: string; hash: string; escrita: boolean; escopo: string; ativo: boolean }>(
      `select k.id, k.escritorio_id, k.criado_por, k.hash, k.escrita, k.escopo, u.ativo and not u.somente_leitura ativo
         from app.chaves_api k join app.usuarios u on u.id = k.criado_por where k.prefixo = $1 and k.revogada_em is null`, [prefixo])).rows[0]);
    const esperado = Buffer.from(k?.hash ?? '0'.repeat(64));
    const recebido = Buffer.from(hashChave(segredo));
    if (!k || esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) throw new UnauthorizedException('Chave da API inválida ou revogada.');
    if (!k.ativo) throw new UnauthorizedException('A pessoa que criou a chave não tem mais acesso. Crie uma chave nova.');
    const minuto = Math.floor(Date.now() / 60_000);
    const u = uso.get(k.id);
    const n = u && u.minuto === minuto ? u.n + 1 : 1;
    uso.set(k.id, { minuto, n });
    if (n > LIMITE_POR_MINUTO) throw new HttpException(`Limite de ${LIMITE_POR_MINUTO} pedidos por minuto.`, HttpStatus.TOO_MANY_REQUESTS);
    if (req.method !== 'GET' && !k.escrita) throw new ForbiddenException('Esta chave é só de leitura.');
    // 416: a chave do contador alcança só o que é contábil. Dar a ele a API inteira seria entregar
    // a carteira de clientes de quem só precisa dos lançamentos.
    if (k.escopo === 'contabil' && !/^\/v1\/contabil(\/|$)/.test(req.path ?? '')) {
      throw new ForbiddenException('Esta chave é do contador: ela alcança apenas /v1/contabil.');
    }
    if (n === 1 || n % 20 === 0) {
      await this.banco.comoSistema((c) => c.query('update app.chaves_api set ultimo_uso = now(), usos = usos + $2 where id = $1', [k.id, n === 1 ? 1 : 20])).catch(() => undefined);
    }
    req.contexto = { escritorioId: k.escritorio_id, usuarioId: k.criado_por, ip: req.ip };
    return true;
  }
}

const pagina = (q: Record<string, string | undefined>) => {
  const limite = Math.min(200, Math.max(1, Number(q.limite) || 50));
  const pular = Math.max(0, Number(q.pular) || 0);
  return { limite, pular };
};

/** Rotas da API pública (versão 1). Respostas estáveis: campos novos podem entrar, os atuais não mudam. */
@Controller('v1')
// Toda a /v1 e a API publica: aqui o controlador inteiro e o recurso, sem rota de fora dele.
// A guarda vem depois da ChaveApiGuard porque e ela que descobre de qual escritorio e a chave.
@UseGuards(ChaveApiGuard, RecursoGuard)
@ExigirRecurso('api_publica')
export class ApiPublicaController {
  constructor(private readonly banco: BancoService) {}

  /**
   * Conjuntos inteiros em CSV para ferramentas de BI (backlog 268): Power BI, Excel e Google Planilhas
   * leem pela URL com a chave no cabeçalho. Valem as permissões de quem criou a chave.
   */
  /**
   * Dicionário dos campos (backlog 447): o que cada coluna de cada CSV significa, na língua de quem
   * vai analisar. Precisa vir declarada antes de `bi/:conjunto`, senão "dicionario" cai na rota
   * genérica e o Nest responde "conjunto desconhecido".
   */
  @Get('bi/dicionario')
  dicionarioBi(@Query('formato') formato: string | undefined, @Res() res: Response) {
    if ((formato ?? '').toLowerCase() === 'csv') {
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', 'attachment; filename="dicionario.csv"');
      res.end(dicionarioCsv());
      return;
    }
    res.json({ conjuntos: DICIONARIO_BI, avisos: AVISOS_BI });
  }

  @Get('bi/:conjunto')
  async bi(@Contexto() ctx: ContextoRequisicao, @Param('conjunto') conjunto: string, @Res() res: Response) {
    const nome = conjunto.replace(/\.csv$/, '');
    if (!CONJUNTOS_BI[nome]) throw new NotFoundException(`Conjunto desconhecido. Use: ${Object.keys(CONJUNTOS_BI).map((x) => `${x}.csv`).join(', ')}.`);
    const csv = await this.banco.comEscritorio(ctx, (c) => conjuntoBi(c, nome, ctx.escritorioId));
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${nome}.csv"`);
    res.end(csv);
  }

  @Get('processos')
  async processos(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const { limite, pular } = pagina(q);
    const desde = data(q.alteradosDesde, 'alteradosDesde', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, pr.assunto, pr.area::text area, pr.status::text situacao, pr.orgao_julgador vara,
                pr.valor_causa, u.email responsavel, pr.criado_em, pr.atualizado_em,
                (select json_agg(json_build_object('nome', pp.nome, 'polo', pp.polo, 'cliente', pp.eh_cliente)) from app.processo_partes pp where pp.processo_id = pr.id) partes
           from app.processos pr left join app.usuarios u on u.id = pr.responsavel_id
          where ($3::date is null or pr.atualizado_em >= $3) order by pr.criado_em limit $1 offset $2`, [limite, pular, desde])).rows,
      limite, pular,
    }));
  }

  @Get('processos/:id')
  async processo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero, pr.classe, pr.assunto, pr.area::text area, pr.status::text situacao, pr.orgao_julgador vara, pr.valor_causa
           from app.processos pr where pr.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      const andamentos = (await c.query(`select data_hora data, descricao, complemento from app.andamentos where processo_id = $1 order by data_hora desc limit 50`, [id])).rows;
      const prazos = (await c.query(`select id, descricao, data_vencimento vencimento, status::text situacao from app.prazos where processo_id = $1 order by data_vencimento`, [id])).rows;
      return { ...p, andamentos, prazos };
    });
  }

  @Get('prazos')
  async prazos(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const { limite, pular } = pagina(q);
    const de = data(q.de, 'de', { obrigatorio: false });
    const ate = data(q.ate, 'ate', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select pz.id, pz.descricao, pz.data_vencimento vencimento, pz.status::text situacao, app.cnj_formatar(pr.numero_cnj) processo, u.email responsavel
           from app.prazos pz join app.processos pr on pr.id = pz.processo_id join app.usuarios u on u.id = pz.responsavel_id
          where ($3::date is null or pz.data_vencimento >= $3) and ($4::date is null or pz.data_vencimento <= $4)
          order by pz.data_vencimento limit $1 offset $2`, [limite, pular, de, ate])).rows,
      limite, pular,
    }));
  }

  @Get('clientes')
  async clientes(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const { limite, pular } = pagina(q);
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select id, nome, tipo::text tipo, documento, email, coalesce(whatsapp, telefone) telefone, cidade, uf::text uf, criado_em
           from app.pessoas where eh_cliente and ativo order by nome limit $1 offset $2`, [limite, pular])).rows,
      limite, pular,
    }));
  }

  /** Cria cliente (chave com escrita): mesmas regras do cadastro na tela. */
  @Post('clientes')
  async novoCliente(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const campos = camposCliente(b, true);
    return this.banco.comEscritorio(ctx, async (c) => {
      const cols = [...campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
      try {
        return (await c.query<{ id: string }>(
          `insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
          [...campos.map(([, v]) => v), true, ctx.usuarioId])).rows[0]!;
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Já existe um cadastro com este CPF/CNPJ.');
        throw e;
      }
    });
  }

  /** Registra um atendimento no cliente (ex.: vindo de um formulário ou de outro sistema). */
  @Post('clientes/:id/atendimentos')
  async atendimento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const resumo = typeof b.resumo === 'string' ? b.resumo.trim().slice(0, 5000) : '';
    if (resumo.length < 3) throw new BadRequestException('Informe o resumo do atendimento.');
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      return (await c.query<{ id: string }>(
        `insert into app.atendimentos (pessoa_id, processo_id, canal, resumo, atendido_por) values ($1, $2, 'outro', $3, app.usuario_atual()) returning id`,
        [id, processoId, resumo])).rows[0]!;
    });
  }

  // --- Webhooks pela API (backlog 286): Zapier e Make assinam e cancelam sozinhos (REST hooks) ----

  @Get('eventos')
  eventos() {
    return Object.entries(EVENTOS).filter(([k]) => k !== 'ping').map(([evento, descricao]) => ({ evento, descricao }));
  }

  @Post('webhooks')
  async assinar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, (c) => criarWebhook(c, b, 'api'));
  }

  @Delete('webhooks/:id')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query(`delete from app.webhooks where id = $1 and origem = 'api'`, [id])).rowCount) throw new NotFoundException('Assinatura não encontrada.');
      return { id };
    });
  }

  // --- Telefonia (backlog 289): a central manda cada ligação; vira atendimento do cliente ----------

  @Post('ligacoes')
  async ligacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const telefone = telefoneComparavel(String(b.telefone ?? ''));
    if (telefone.length < 10) throw new BadRequestException('Informe o telefone do cliente com DDD.');
    const direcao = b.direcao === 'saida' ? 'saida' : 'entrada';
    const inicio = typeof b.inicio === 'string' && !Number.isNaN(Date.parse(b.inicio)) ? b.inicio : new Date().toISOString();
    const duracao = Math.max(0, Math.round(Number(b.duracaoSegundos) || 0));
    const idExterno = typeof b.id === 'string' && b.id ? b.id.slice(0, 120) : null;
    const nota = typeof b.resumo === 'string' ? b.resumo.trim().slice(0, 4000) : '';
    const gravacao = typeof b.gravacaoUrl === 'string' && /^https:\/\//.test(b.gravacaoUrl) ? b.gravacaoUrl.slice(0, 500) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoas = (await c.query<{ id: string; nome: string }>(
        `select id, nome from app.pessoas where right(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), 11) = $1 or right(regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g'), 11) = $1
            or right(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), 10) = right($1, 10) or right(regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g'), 10) = right($1, 10)
          order by eh_cliente desc limit 2`, [telefone])).rows;
      if (!pessoas.length) throw new NotFoundException('Nenhum cliente com este telefone. A ligação não foi registrada.');
      const atendente = typeof b.atendenteEmail === 'string'
        ? (await c.query<{ id: string }>('select id from app.usuarios where lower(email) = lower($1) and ativo', [b.atendenteEmail])).rows[0]?.id : undefined;
      const minutos = `${Math.floor(duracao / 60)}min${String(duracao % 60).padStart(2, '0')}s`;
      const resumo = `Ligação ${direcao === 'entrada' ? 'recebida' : 'feita'} (${minutos}).${nota ? ` ${nota}` : ''}${gravacao ? ` Gravação: ${gravacao}` : ''}`;
      const r = await c.query<{ id: string }>(
        `insert into app.atendimentos (pessoa_id, canal, data_hora, resumo, atendido_por, origem, duracao_segundos, id_externo)
         values ($1, 'telefone', $2, $3, coalesce($4, app.usuario_atual()), 'telefonia', $5, $6)
         on conflict (escritorio_id, id_externo) where id_externo is not null do nothing returning id`,
        [pessoas[0]!.id, inicio, resumo, atendente ?? null, duracao, idExterno]);
      return { atendimentoId: r.rows[0]?.id ?? null, cliente: pessoas[0]!.nome, repetida: !r.rowCount, ambiguo: pessoas.length > 1 };
    });
  }
  /**
   * Lançamentos pagos para o contador (backlog 416). Só o que é contábil: data, contas de débito e
   * crédito pelo plano do escritório, valor, histórico e participante. Nada de carteira de
   * clientes, nada de processo. A chave do contador alcança apenas estas rotas.
   */
  @Get('contabil/lancamentos')
  async contabilLancamentos(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const de = data(q.de, 'a data inicial', { obrigatorio: false });
    const ate = data(q.ate, 'a data final', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const plano = (await c.query<{ plano_contas: Record<string, string> | null }>(
        'select plano_contas from app.escritorios where id = app.tenant_atual()')).rows[0]?.plano_contas ?? {};
      const linhas = (await c.query<LancamentoContabil>(
        `select l.id, l.pago_em::text pago_em, l.natureza::text natureza, l.categoria,
                coalesce(l.valor_pago, l.valor)::float valor_pago, l.descricao,
                pe.nome pessoa, pe.documento
           from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
          where l.pago_em is not null and l.cancelado_em is null
            and ($1::date is null or l.pago_em >= $1) and ($2::date is null or l.pago_em <= $2)
          order by l.pago_em limit 10000`, [de, ate])).rows;
      return {
        de, ate, total: linhas.length,
        plano: { ...PLANO_PADRAO, ...plano },
        lancamentos: linhas,
        csv: csvContabil(linhas, plano),
      };
    });
  }
}
