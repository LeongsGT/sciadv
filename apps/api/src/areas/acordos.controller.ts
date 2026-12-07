import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { PrazosCalculoService } from '../prazos/calculo.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { encargosDoAtraso, gerarParcelas, type Parcela, situacao } from './acordos.js';

const num = (v: unknown, nome: string, { min = 0, max = 99_999_999, obrigatorio = true } = {}): number => {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw new BadRequestException(`Informe ${nome}.`);
    return 0;
  }
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${nome}: valor inválido.`);
  return n;
};

const CORRECOES = ['ipca', 'inpc', 'ipca_e', 'igpm', 'selic', 'nenhuma'] as const;
const ESTADOS = ['em_curso', 'descumprido', 'em_execucao', 'quitado', 'cancelado'] as const;

/**
 * Acordo como objeto próprio (backlog 366), a audiência una (364) e o cumprimento de sentença (367).
 *
 * O acordo tem parcelas, garantia e o que acontece quando descumpre — escrito na hora de fechar.
 * Quando a parcela atrasa, o sistema diz quanto é com a multa e os juros que o próprio acordo
 * combinou, e deixa a execução a um clique. A baixa é própria: 'quitado' quando a última parcela cai.
 */
@Controller('acordos')
@UseGuards(ContextoGuard)
export class AcordosController {
  constructor(private readonly banco: BancoService, private readonly prazos: PrazosCalculoService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('estado') estado?: string, @Query('processoId') processoId?: string) {
    const e = umDe(estado, 'o estado', ESTADOS, { obrigatorio: false });
    const pid = uuid(processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select a.id, a.titulo, a.papel, a.estado, a.valor_total::float valor_total,
              to_char(a.firmado_em, 'YYYY-MM-DD') firmado_em, to_char(a.quitado_em, 'YYYY-MM-DD') quitado_em,
              app.cnj_formatar(pr.numero_cnj) numero_cnj, p.nome pessoa,
              (select count(*) from app.acordo_parcelas x where x.acordo_id = a.id) parcelas,
              (select count(*) from app.acordo_parcelas x where x.acordo_id = a.id and x.pago_em is null and x.vencimento < current_date) atrasadas
         from app.acordos a
         left join app.processos pr on pr.id = a.processo_id
         left join app.pessoas p on p.id = a.pessoa_id
        where ($1::text is null or a.estado = $1) and ($2::uuid is null or a.processo_id = $2)
        order by a.firmado_em desc limit 300`, [e, pid])).rows);
  }

  /** O que está para vencer e o que já atrasou, em todos os acordos (366). */
  @Get('agenda')
  async agenda(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const prazo = Math.min(180, Math.max(1, Number(dias) || 15));
    return this.banco.comEscritorio(ctx, async (c) => {
      const linhas = (await c.query<{ acordo_id: string; titulo: string; numero: number; valor: string; vencimento: string; atrasada: boolean }>(
        `select p.acordo_id, a.titulo, p.numero, p.valor::text, to_char(p.vencimento, 'YYYY-MM-DD') vencimento,
                p.vencimento < current_date atrasada
           from app.acordo_parcelas p join app.acordos a on a.id = p.acordo_id
          where p.pago_em is null and a.estado in ('em_curso', 'descumprido', 'em_execucao')
            and p.vencimento <= current_date + $1::int
          order by p.vencimento limit 300`, [prazo])).rows;
      return {
        dias: prazo,
        atrasadas: linhas.filter((l) => l.atrasada),
        proximas: linhas.filter((l) => !l.atrasada),
      };
    });
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título do acordo', { max: 200 })!;
    const valorTotal = num(b.valorTotal, 'o valor total', { min: 0.01, max: 100_000_000 });
    const firmadoEm = lerData(b.firmadoEm, 'a data em que foi firmado')!;
    const quantidade = Math.trunc(num(b.parcelas, 'o número de parcelas', { min: 1, max: 999, obrigatorio: false }) || 1);
    const entrada = num(b.entrada, 'a entrada', { max: 100_000_000, obrigatorio: false });
    const primeiroVencimento = lerData(b.primeiroVencimento, 'o vencimento da primeira parcela')!;
    if (entrada >= valorTotal) throw new BadRequestException('A entrada não pode ser igual ou maior que o total.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const acordo = (await c.query<{ id: string }>(
        `insert into app.acordos (processo_id, pessoa_id, titulo, papel, valor_total, firmado_em, homologado_em,
                                  correcao, multa_atraso, juros_atraso, descumprimento, observacao)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [uuid(b.processoId, 'o processo', { obrigatorio: false }), uuid(b.pessoaId, 'a pessoa', { obrigatorio: false }),
          titulo, umDe(b.papel, 'o papel', ['credor', 'devedor'] as const, { obrigatorio: false }) ?? 'credor',
          valorTotal, firmadoEm, lerData(b.homologadoEm, 'a homologação', { obrigatorio: false }),
          umDe(b.correcao, 'a correção', CORRECOES, { obrigatorio: false }) ?? 'nenhuma',
          num(b.multaAtraso, 'a multa', { max: 100, obrigatorio: false }),
          num(b.jurosAtraso, 'os juros', { max: 10, obrigatorio: false }),
          texto(b.descumprimento, 'o que acontece se descumprir', { max: 2000, obrigatorio: false }),
          texto(b.observacao, 'a observação', { max: 2000, obrigatorio: false })])).rows[0]!;
      for (const p of gerarParcelas(valorTotal, quantidade, primeiroVencimento, entrada)) {
        await c.query('insert into app.acordo_parcelas (acordo_id, numero, valor, vencimento) values ($1, $2, $3, $4)',
          [acordo.id, p.numero, p.valor, p.vencimento]);
      }
      return { id: acordo.id };
    });
  }

  @Get(':id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ id: string; titulo: string; estado: string; multa_atraso: string; juros_atraso: string; descumprimento: string | null; tolerancia: number }>(
        `select a.*, a.multa_atraso::text, a.juros_atraso::text, app.cnj_formatar(pr.numero_cnj) numero_cnj, p.nome pessoa
           from app.acordos a left join app.processos pr on pr.id = a.processo_id
           left join app.pessoas p on p.id = a.pessoa_id where a.id = $1`, [id])).rows[0];
      if (!a) throw new NotFoundException('Acordo não encontrado.');
      const parcelas = (await c.query<Parcela & { id: string }>(
        `select id, numero, valor::float, to_char(vencimento, 'YYYY-MM-DD') vencimento,
                to_char(pago_em, 'YYYY-MM-DD') "pagoEm", valor_pago::float "valorPago"
           from app.acordo_parcelas where acordo_id = $1 order by numero`, [id])).rows;
      const garantias = (await c.query(
        `select id, tipo, descricao, valor::float, to_char(vence_em, 'YYYY-MM-DD') vence_em,
                to_char(liberada_em, 'YYYY-MM-DD') liberada_em from app.acordo_garantias where acordo_id = $1 order by criado_em`, [id])).rows;
      const hoje = (await c.query<{ d: string }>(`select to_char(current_date, 'YYYY-MM-DD') d`)).rows[0]!.d;
      const s = situacao(parcelas, hoje);
      const encargos = s.atrasadas.length
        ? encargosDoAtraso(s.atrasadas.reduce((x, p) => x + p.valor, 0), Number(a.multa_atraso), Number(a.juros_atraso), s.diasDeAtraso)
        : null;
      return { acordo: a, parcelas, garantias, situacao: s, encargos };
    });
  }

  /** Dar uma parcela por paga (ou desfazer, mandando pagoEm nulo). */
  @Patch(':id/parcelas/:numero')
  async baixarParcela(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Param('numero') numero: string, @Body() b: Record<string, unknown>) {
    const n = Number(numero);
    if (!Number.isInteger(n) || n < 1 || n > 999) throw new BadRequestException('Parcela inválida.');
    const pagoEm = lerData(b.pagoEm, 'a data do pagamento', { obrigatorio: false });
    const valorPago = pagoEm ? num(b.valorPago, 'o valor pago', { min: 0, max: 100_000_000 }) : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.acordo_parcelas set pago_em = $3, valor_pago = $4 where acordo_id = $1 and numero = $2',
        [id, n, pagoEm, valorPago]);
      if (!r.rowCount) throw new NotFoundException('Parcela não encontrada.');
      // A baixa do acordo é automática quando a última parcela cai.
      const abertas = (await c.query<{ n: string }>('select count(*) n from app.acordo_parcelas where acordo_id = $1 and pago_em is null', [id])).rows[0]!.n;
      if (Number(abertas) === 0) {
        await c.query(`update app.acordos set estado = 'quitado', quitado_em = coalesce($2::date, current_date) where id = $1 and estado <> 'quitado'`, [id, pagoEm]);
      } else {
        await c.query(`update app.acordos set estado = 'em_curso', quitado_em = null where id = $1 and estado = 'quitado'`, [id]);
      }
      return { ok: true, quitado: Number(abertas) === 0 };
    });
  }

  @Post(':id/garantias')
  async garantia(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo da garantia', ['fianca', 'aval', 'hipoteca', 'alienacao', 'caucao', 'seguro', 'penhora', 'outra'] as const)!;
    const descricao = texto(b.descricao, 'a descrição da garantia', { max: 500 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.acordos where id = $1', [id])).rowCount) throw new NotFoundException('Acordo não encontrado.');
      return (await c.query(
        'insert into app.acordo_garantias (acordo_id, tipo, descricao, valor, vence_em) values ($1, $2, $3, $4, $5) returning id',
        [id, tipo, descricao, b.valor ? num(b.valor, 'o valor', { max: 100_000_000 }) : null,
          lerData(b.venceEm, 'o vencimento', { obrigatorio: false })])).rows[0];
    });
  }

  /** Reconhecer o descumprimento e marcar que vai para execução do acordo (366). */
  @Post(':id/descumprimento')
  async descumprimento(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const estado = umDe(b.estado, 'o estado', ['descumprido', 'em_execucao', 'cancelado'] as const)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.acordos set estado = $2 where id = $1 and estado not in (\'quitado\') returning id', [id, estado]);
      if (!r.rowCount) throw new NotFoundException('Acordo não encontrado (ou já quitado).');
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'acordo_descumprido', $1::jsonb)`,
        [JSON.stringify({ acordo_id: id, estado })]);
      return { ok: true, estado };
    });
  }

  // --- Cumprimento de sentença (367) ------------------------------------------------------------

  /**
   * A partir do trânsito em julgado: cria o prazo de pagamento do art. 523 do CPC, abre a peça em
   * rascunho e marca o processo. O cálculo não é feito aqui: ele sai da tela de liquidação com a
   * regra do tribunal, porque os valores e o termo inicial dos juros são decisão de quem assina.
   */
  @Post('cumprimento/:processoId')
  async cumprimento(@Contexto() ctx: ContextoRequisicao, @Param('processoId') processoId: string, @Body() b: Record<string, unknown>) {
    const transito = lerData(b.transitoEm, 'a data do trânsito em julgado')!;
    const responsavelId = uuid(b.responsavelId, 'o responsável', { obrigatorio: false });
    const modeloId = uuid(b.modeloId, 'o modelo da peça', { obrigatorio: false });

    return this.banco.comEscritorio(ctx, async (c) => {
      const pr = (await c.query<{ id: string; numero: string }>(
        'select id, app.cnj_formatar(numero_cnj) numero from app.processos where id = $1', [processoId])).rows[0];
      if (!pr) throw new NotFoundException('Processo não encontrado.');
      const jaFeito = (await c.query<{ d: string | null }>(
        `select to_char(cumprimento_iniciado_em, 'YYYY-MM-DD') d from app.processos where id = $1`, [processoId])).rows[0]?.d;
      if (jaFeito) throw new BadRequestException(`O cumprimento deste processo já foi aberto em ${jaFeito.split('-').reverse().join('/')}.`);

      // Prazo de 15 dias úteis para pagamento (CPC, art. 523), contado do trânsito.
      const calculo = await this.prazos.calcular(c, {
        quantidade: 15, unidade: 'dias_uteis', dataPublicacao: transito, processoId,
      });
      const descricao = 'Pagamento voluntário no cumprimento de sentença (CPC, art. 523)';
      const prazo = (await c.query<{ id: string }>(
        `insert into app.prazos (processo_id, descricao, quantidade, unidade, data_publicacao, data_inicio_contagem,
                                 vencimento_calculado, data_vencimento, memoria_calculo, versao_motor, responsavel_id, criado_por)
         values ($1, $2, 15, 'dias_uteis', $3, $4, $5, $5, $6, $7, coalesce($8, app.usuario_atual()), app.usuario_atual())
         returning id`,
        [processoId, descricao, transito, calculo.resultado.inicioContagem, calculo.resultado.vencimento,
          JSON.stringify({ ...calculo.resultado, marcos: calculo.marcos }), calculo.resultado.versaoMotor, responsavelId])).rows[0]!;

      const peca = (await c.query<{ id: string }>(
        `insert into app.pecas (processo_id, titulo, tipo_peca, modelo_id, texto)
         values ($1, $2, 'manifestacao', $3, coalesce((select conteudo from app.modelos where id = $3), '')) returning id`,
        [processoId, `Cumprimento de sentença — ${pr.numero}`, modeloId])).rows[0]!;

      await c.query('update app.processos set transito_em = $2, cumprimento_iniciado_em = current_date where id = $1', [processoId, transito]);
      await c.query(`select audit.evento(app.tenant_atual(), app.usuario_atual(), 'cumprimento_aberto', $1::jsonb)`,
        [JSON.stringify({ processo_id: processoId, transito_em: transito, prazo_id: prazo.id, peca_id: peca.id })]);
      return {
        prazoId: prazo.id, pecaId: peca.id, vencimento: calculo.resultado.vencimento,
        recado: `Prazo de 15 dias úteis lançado (vence em ${calculo.resultado.vencimento.split('-').reverse().join('/')}) e peça aberta em rascunho. O cálculo do débito sai na tela de liquidação, com a regra do tribunal.`,
      };
    });
  }
}
