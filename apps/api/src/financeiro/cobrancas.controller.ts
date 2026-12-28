import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { cifrar, decifrar } from '../cifra.js';
import { data, texto, umDe } from '../validacao.js';
import { Asaas } from './asaas.js';
import { amigavel, CobrancasService, comGestao, configAsaas } from './cobrancas.service.js';
import { brCodePix, normalizarChavePix, txidDoLancamento } from './pix.js';

const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
const BILLING = { boleto: 'BOLETO', pix: 'PIX', boleto_pix: 'UNDEFINED' } as const;

type Lanc = {
  id: string; natureza: string; descricao: string; valor: string; valor_pago: string | null; vencimento: string;
  pago_em: string | null; cancelado_em: string | null; pessoa_id: string | null; nome: string | null; documento: string | null; email: string | null;
};

/** Cobrança por boleto e PIX (backlog 87) e nota fiscal de serviço (backlog 89). */
@Controller('financeiro')
@UseGuards(ContextoGuard)
export class CobrancasController {
  constructor(private readonly banco: BancoService, private readonly cobrancas: CobrancasService) {}

  private async lancamento(c: pg.PoolClient, id: string): Promise<Lanc> {
    const l = (await c.query<Lanc>(
      `select l.id, l.natureza, l.descricao, l.valor, l.valor_pago, l.vencimento::text vencimento, l.pago_em::text pago_em,
              l.cancelado_em, l.pessoa_id, pe.nome, pe.documento, pe.email
         from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id where l.id = $1`, [id])).rows[0];
    if (!l) throw new NotFoundException('Lançamento não encontrado.');
    if (l.natureza !== 'receita') throw new BadRequestException('Só dá para cobrar ou emitir nota de uma receita.');
    if (l.cancelado_em) throw new BadRequestException('Lançamento cancelado.');
    return l;
  }

  // --- Configuração ---------------------------------------------------------------------

  @Get('cobranca/config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return comGestao(this.banco, ctx, async (c) => {
      const r = (await c.query(
        `select asaas_chave_cifrada, asaas_ambiente, pix_chave, pix_nome, pix_cidade, nfse_servico_codigo, nfse_servico_nome,
                nfse_iss, nfse_observacoes, atualizado_em from app.config_cobranca`)).rows[0] as Record<string, string | null> | undefined;
      let final: string | null = null;
      try { final = r?.asaas_chave_cifrada ? decifrar(r.asaas_chave_cifrada, 'asaas').slice(-4) : null; } catch { final = null; }
      return {
        asaas: !!r?.asaas_chave_cifrada, asaasFinal: final, ambiente: r?.asaas_ambiente ?? 'producao',
        pixChave: r?.pix_chave ?? null, pixNome: r?.pix_nome ?? null, pixCidade: r?.pix_cidade ?? null,
        nfseServicoCodigo: r?.nfse_servico_codigo ?? null, nfseServicoNome: r?.nfse_servico_nome ?? null,
        nfseIss: r?.nfse_iss ?? null, nfseObservacoes: r?.nfse_observacoes ?? null, atualizadoEm: r?.atualizado_em ?? null,
      };
    });
  }

  /** Só o sócio administrador configura (chave do Asaas, chave PIX e dados da nota). */
  @Put('cobranca/config')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const chave = typeof b.asaasChave === 'string' ? b.asaasChave.trim() : '';
    if (chave && !/^\$?aact_[A-Za-z0-9_$:.-]{20,}$/.test(chave)) throw new BadRequestException('A chave da API do Asaas começa com "$aact_". Confira se copiou inteira.');
    const ambiente = umDe(b.ambiente, 'o ambiente', ['producao', 'sandbox'] as const, { obrigatorio: false }) ?? 'producao';
    const pixBruta = texto(b.pixChave, 'a chave PIX', { obrigatorio: false, max: 100 });
    const pixChave = pixBruta ? normalizarChavePix(pixBruta) : null;
    if (pixBruta && !pixChave) throw new BadRequestException('Chave PIX inválida. Use CPF, CNPJ, e-mail, celular com DDD ou a chave aleatória.');
    const pixNome = texto(b.pixNome, 'o nome de quem recebe', { obrigatorio: false, max: 25 });
    const pixCidade = texto(b.pixCidade, 'a cidade', { obrigatorio: false, max: 15 });
    if (pixChave && (!pixNome || !pixCidade)) throw new BadRequestException('Para o PIX, informe também o nome de quem recebe e a cidade.');
    const codigo = texto(b.nfseServicoCodigo, 'o código do serviço', { obrigatorio: false, max: 20 });
    const nome = texto(b.nfseServicoNome, 'o nome do serviço', { obrigatorio: false, max: 200 });
    const issBruto = b.nfseIss === undefined || b.nfseIss === null || b.nfseIss === '' ? null : Number(String(b.nfseIss).replace(',', '.'));
    if (issBruto !== null && !(issBruto >= 0 && issBruto <= 10)) throw new BadRequestException('Alíquota de ISS inválida (de 0 a 10%).');
    const obs = texto(b.nfseObservacoes, 'as observações da nota', { obrigatorio: false, max: 1000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador configura a cobrança.');
      await c.query(
        `insert into app.config_cobranca (asaas_chave_cifrada, asaas_ambiente, pix_chave, pix_nome, pix_cidade,
                                          nfse_servico_codigo, nfse_servico_nome, nfse_iss, nfse_observacoes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (escritorio_id) do update set
           asaas_chave_cifrada = case when $10 then null else coalesce(excluded.asaas_chave_cifrada, app.config_cobranca.asaas_chave_cifrada) end,
           asaas_ambiente = excluded.asaas_ambiente, pix_chave = excluded.pix_chave, pix_nome = excluded.pix_nome,
           pix_cidade = excluded.pix_cidade, nfse_servico_codigo = excluded.nfse_servico_codigo, nfse_servico_nome = excluded.nfse_servico_nome,
           nfse_iss = excluded.nfse_iss, nfse_observacoes = excluded.nfse_observacoes, atualizado_em = now()`,
        [chave ? cifrar(chave, 'asaas') : null, ambiente, pixChave, pixNome, pixCidade, codigo, nome, issBruto, obs, sim(b.removerAsaas)]);
      return { ok: true };
    });
  }

  @Post('cobranca/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    const cfg = await comGestao(this.banco, ctx, configAsaas);
    if (!cfg) throw new BadRequestException('Cadastre a chave da API do Asaas antes de testar.');
    await amigavel(() => new Asaas(cfg.chave, cfg.ambiente).testar());
    return { mensagem: `Conexão com o Asaas (${cfg.ambiente === 'sandbox' ? 'sandbox' : 'produção'}) funcionando.` };
  }

  // --- PIX copia e cola (sem integração) ---------------------------------------------

  @Get('lancamentos/:id/pix')
  async pix(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return comGestao(this.banco, ctx, async (c) => {
      const l = await this.lancamento(c, id);
      if (l.pago_em) throw new BadRequestException('Este lançamento já foi recebido.');
      const cfg = (await c.query<{ pix_chave: string | null; pix_nome: string; pix_cidade: string }>(
        'select pix_chave, pix_nome, pix_cidade from app.config_cobranca')).rows[0];
      if (!cfg?.pix_chave) throw new BadRequestException('Cadastre a chave PIX do escritório em Configurações › Cobrança.');
      const copiaECola = brCodePix({
        chave: cfg.pix_chave, nome: cfg.pix_nome, cidade: cfg.pix_cidade, valor: Number(l.valor),
        txid: txidDoLancamento(id),
      });
      return { copiaECola, valor: Number(l.valor), descricao: l.descricao, cliente: l.nome };
    });
  }

  // --- Cobrança pelo Asaas ------------------------------------------------------------

  /** Dados para a página da cobrança (enviar ao cliente): lançamento, escritório e a cobrança ativa. */
  @Get('lancamentos/:id/cobranca')
  async verCobranca(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return comGestao(this.banco, ctx, async (c) => {
      const l = await this.lancamento(c, id);
      const extra = (await c.query<{ escritorio: string; escritorio_cnpj: string | null; numero_cnj: string | null }>(
        `select e.nome escritorio, e.cnpj escritorio_cnpj, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.lancamentos l join app.escritorios e on e.id = l.escritorio_id left join app.processos pr on pr.id = l.processo_id
          where l.id = $1`, [id])).rows[0]!;
      const cobranca = (await c.query(
        `select id, forma, status, valor, vencimento::text vencimento, link, link_boleto, linha_digitavel, pix_copia_cola
           from app.cobrancas where lancamento_id = $1 and status <> 'cancelada' order by criado_em desc limit 1`, [id])).rows[0] ?? null;
      return {
        id, descricao: l.descricao, valor: l.valor, vencimento: l.vencimento, pago_em: l.pago_em, cliente: l.nome,
        cliente_documento: l.documento, ...extra, cobranca,
      };
    });
  }

  /** Emite boleto e/ou PIX no Asaas para a receita em aberto. O cliente é criado lá pelo CPF/CNPJ. */
  @Post('lancamentos/:id/cobranca')
  async emitir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const forma = umDe(b.forma, 'a forma de cobrança', ['boleto', 'pix', 'boleto_pix'] as const)!;
    const { l, cfg, hoje } = await comGestao(this.banco, ctx, async (c) => {
      const l = await this.lancamento(c, id);
      if (l.pago_em) throw new BadRequestException('Este lançamento já foi recebido.');
      if (!l.pessoa_id) throw new BadRequestException('Escolha o cliente do lançamento antes de cobrar.');
      if (!l.documento) throw new BadRequestException(`Cadastre o CPF ou CNPJ de ${l.nome} para emitir a cobrança.`);
      const ativa = (await c.query("select 1 from app.cobrancas where lancamento_id = $1 and status in ('pendente', 'vencida')", [id])).rowCount;
      if (ativa) throw new BadRequestException('Este lançamento já tem cobrança emitida. Cancele a anterior para emitir outra.');
      const cfg = await configAsaas(c);
      if (!cfg) throw new BadRequestException('Configure o Asaas em Configurações › Cobrança para emitir boleto e PIX.');
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      return { l, cfg, hoje };
    });

    // Fora da conexão: pedidos à internet.
    const asaas = new Asaas(cfg.chave, cfg.ambiente);
    const vencimento = l.vencimento < hoje ? hoje : l.vencimento;
    const remota = await amigavel(async () => {
      const cliente = await asaas.cliente({ nome: l.nome!, documento: l.documento!, email: l.email, referencia: l.pessoa_id! });
      return asaas.criarCobranca({ cliente, forma: BILLING[forma], valor: Number(l.valor), vencimento, descricao: l.descricao, referencia: id });
    });
    const linha = forma !== 'pix' ? (await asaas.linhaDigitavel(remota.id).catch(() => null))?.identificationField ?? null : null;
    const pix = forma !== 'boleto' ? (await asaas.pix(remota.id).catch(() => null))?.payload ?? null : null;

    try {
      return await comGestao(this.banco, ctx, async (c) => (await c.query(
        `insert into app.cobrancas (lancamento_id, externo_id, forma, valor, vencimento, link, link_boleto, linha_digitavel, pix_copia_cola, criado_por, consultado_em)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, app.usuario_atual(), now())
         returning id, forma, status, valor, vencimento::text vencimento, link, link_boleto, linha_digitavel, pix_copia_cola`,
        [id, remota.id, forma, Number(l.valor), vencimento, remota.invoiceUrl ?? null, remota.bankSlipUrl ?? null, linha, pix])).rows[0]);
    } catch (erro) {
      // Não deixa cobrança "solta" no Asaas se o registro aqui falhar.
      await asaas.cancelarCobranca(remota.id).catch(() => undefined);
      // Outro pedido (dois cliques) registrou primeiro: a repetida já foi cancelada lá.
      if ((erro as { code?: string }).code === '23505') {
        throw new BadRequestException('Este lançamento já tem cobrança emitida. Cancele a anterior para emitir outra.');
      }
      throw erro;
    }
  }

  @Post('cobrancas/:id/cancelar')
  @HttpCode(200)
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const { externo, cfg } = await comGestao(this.banco, ctx, async (c) => {
      const cb = (await c.query<{ externo_id: string; status: string }>('select externo_id, status from app.cobrancas where id = $1', [id])).rows[0];
      if (!cb) throw new NotFoundException('Cobrança não encontrada.');
      if (cb.status !== 'pendente' && cb.status !== 'vencida') throw new BadRequestException('Só dá para cancelar cobrança ainda não paga.');
      return { externo: cb.externo_id, cfg: await configAsaas(c) };
    });
    if (!cfg) throw new BadRequestException('Configure o Asaas para cancelar a cobrança.');
    await amigavel(() => new Asaas(cfg.chave, cfg.ambiente).cancelarCobranca(externo));
    await comGestao(this.banco, ctx, (c) => c.query("update app.cobrancas set status = 'cancelada' where id = $1", [id]));
    return { id };
  }

  /** Consulta agora no Asaas as cobranças e notas em aberto (o app também faz isso sozinho). */
  @Post('cobrancas/atualizar')
  @HttpCode(200)
  async atualizar(@Contexto() ctx: ContextoRequisicao) {
    await comGestao(this.banco, ctx, async () => undefined);
    return this.cobrancas.atualizarPendentes({ escritorioId: ctx.escritorioId, forcar: true });
  }

  // --- Nota fiscal de serviço -------------------------------------------------------------

  @Get('notas')
  async notas(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string) {
    const inicio = data(de, 'a data inicial', { obrigatorio: false });
    const fim = data(ate, 'a data final', { obrigatorio: false });
    return comGestao(this.banco, ctx, async (c) => (await c.query(
      `select n.id, n.lancamento_id, n.provedor, n.numero, n.status, n.valor, n.descricao_servico, n.link_pdf, n.link_xml,
              n.mensagem, n.emitida_em::text emitida_em, n.criado_em, pe.nome cliente, pe.documento cliente_documento, l.descricao lancamento
         from app.notas_fiscais n join app.lancamentos l on l.id = n.lancamento_id left join app.pessoas pe on pe.id = l.pessoa_id
        where ($1::date is null or coalesce(n.emitida_em, n.criado_em::date) >= $1)
          and ($2::date is null or coalesce(n.emitida_em, n.criado_em::date) <= $2)
        order by coalesce(n.emitida_em, n.criado_em::date) desc, n.criado_em desc limit 500`, [inicio, fim])).rows);
  }

  private async semNotaAtiva(c: pg.PoolClient, id: string) {
    const ja = (await c.query("select 1 from app.notas_fiscais where lancamento_id = $1 and status in ('processando', 'emitida')", [id])).rowCount;
    if (ja) throw new BadRequestException('Este lançamento já tem nota fiscal. Cancele a anterior para emitir outra.');
  }

  /** Emite a NFS-e pelo Asaas, na prefeitura cadastrada lá. A nota volta "processando" e o número chega depois. */
  @Post('lancamentos/:id/nota')
  async emitirNota(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const descricaoExtra = texto(b.descricao, 'a descrição do serviço', { obrigatorio: false, max: 1500 });
    const pre = await comGestao(this.banco, ctx, async (c) => {
      const l = await this.lancamento(c, id);
      await this.semNotaAtiva(c, id);
      if (!l.documento) throw new BadRequestException(`Cadastre o CPF ou CNPJ de ${l.nome ?? 'cliente'} para emitir a nota.`);
      const cfg = await configAsaas(c);
      if (!cfg) throw new BadRequestException('Configure o Asaas em Configurações › Cobrança para emitir a nota fiscal.');
      const nf = (await c.query<{ nfse_servico_codigo: string | null; nfse_servico_nome: string | null; nfse_iss: string | null; nfse_observacoes: string | null }>(
        'select nfse_servico_codigo, nfse_servico_nome, nfse_iss, nfse_observacoes from app.config_cobranca')).rows[0];
      if (!nf?.nfse_servico_codigo || !nf.nfse_servico_nome) throw new BadRequestException('Informe em Configurações › Cobrança o código e o nome do serviço na prefeitura.');
      const cobranca = (await c.query<{ externo_id: string }>(
        "select externo_id from app.cobrancas where lancamento_id = $1 and status <> 'cancelada' order by criado_em desc limit 1", [id])).rows[0]?.externo_id ?? null;
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      return { l, cfg, nf, cobranca, hoje };
    });
    const valor = Number(pre.l.valor_pago ?? pre.l.valor);
    const descricao = descricaoExtra ?? `${pre.nf.nfse_servico_nome}: ${pre.l.descricao}`;
    const asaas = new Asaas(pre.cfg.chave, pre.cfg.ambiente);
    const nota = await amigavel(async () => {
      const cliente = pre.cobranca ? null : await asaas.cliente({ nome: pre.l.nome!, documento: pre.l.documento!, email: pre.l.email, referencia: pre.l.pessoa_id! });
      return asaas.emitirNota({
        cobranca: pre.cobranca, cliente, valor, descricao, observacoes: pre.nf.nfse_observacoes,
        servicoCodigo: pre.nf.nfse_servico_codigo!, servicoNome: pre.nf.nfse_servico_nome!, iss: Number(pre.nf.nfse_iss ?? 0),
        data: pre.hoje, referencia: id,
      });
    });
    return comGestao(this.banco, ctx, async (c) => (await c.query(
      `insert into app.notas_fiscais (lancamento_id, provedor, externo_id, numero, status, valor, descricao_servico, link_pdf, link_xml, emitida_em, criado_por, consultado_em)
       values ($1, 'asaas', $2, $3, $4, $5, $6, $7, $8, $9, app.usuario_atual(), now()) returning id, status, numero`,
      [id, nota.id, nota.number ?? null, nota.status === 'AUTHORIZED' ? 'emitida' : 'processando', valor, descricao,
        nota.pdfUrl ?? null, nota.xmlUrl ?? null, nota.status === 'AUTHORIZED' ? pre.hoje : null])).rows[0]);
  }

  /** Nota emitida fora do SciAdv (no site da prefeitura): só registra o número. */
  @Post('lancamentos/:id/nota/manual')
  async notaManual(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const numero = texto(b.numero, 'o número da nota', { max: 30 })!;
    const emitidaEm = data(b.emitidaEm, 'a data de emissão')!;
    const link = texto(b.link, 'o link da nota', { obrigatorio: false, max: 500 });
    if (link && !/^https?:\/\//.test(link)) throw new BadRequestException('O link da nota precisa começar com http:// ou https://.');
    return comGestao(this.banco, ctx, async (c) => {
      const l = await this.lancamento(c, id);
      await this.semNotaAtiva(c, id);
      return (await c.query(
        `insert into app.notas_fiscais (lancamento_id, numero, status, valor, descricao_servico, link_pdf, emitida_em, criado_por)
         values ($1, $2, 'emitida', $3, $4, $5, $6, app.usuario_atual()) returning id, status, numero`,
        [id, numero, Number(l.valor_pago ?? l.valor), l.descricao, link, emitidaEm])).rows[0];
    });
  }

  @Post('notas/:id/cancelar')
  @HttpCode(200)
  async cancelarNota(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const { n, cfg } = await comGestao(this.banco, ctx, async (c) => {
      const n = (await c.query<{ provedor: string | null; externo_id: string | null; status: string }>(
        'select provedor, externo_id, status from app.notas_fiscais where id = $1', [id])).rows[0];
      if (!n) throw new NotFoundException('Nota não encontrada.');
      if (n.status === 'cancelada') throw new BadRequestException('Esta nota já está cancelada.');
      return { n, cfg: n.provedor === 'asaas' ? await configAsaas(c) : null };
    });
    let status = 'cancelada';
    if (n.provedor === 'asaas' && n.externo_id && n.status !== 'erro') {
      if (!cfg) throw new BadRequestException('Configure o Asaas para cancelar a nota.');
      // A prefeitura processa o cancelamento; a consulta seguinte confirma.
      await amigavel(() => new Asaas(cfg.chave, cfg.ambiente).cancelarNota(n.externo_id!));
      status = 'processando';
    }
    await comGestao(this.banco, ctx, (c) => c.query('update app.notas_fiscais set status = $2, consultado_em = null where id = $1', [id, status]));
    return { id, status };
  }
}
