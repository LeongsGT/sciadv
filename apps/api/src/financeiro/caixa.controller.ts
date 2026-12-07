import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';

const num = (v: unknown, nome: string, { min = 0.01, max = 1_000_000 } = {}): number => {
  const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${nome}: valor inválido.`);
  return n;
};

const FORMAS = ['pix', 'transferencia', 'dinheiro', 'cartao'] as const;

async function exigirFinanceiro(c: pg.PoolClient) {
  if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
    throw new NotFoundException('Esta tela é do financeiro: você não tem a permissão.');
  }
}

const hojeDo = async (c: pg.PoolClient) => (await c.query<{ d: string }>(
  'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;

/**
 * Caixa pequeno do escritório (backlog 407) e adiantamento de despesa da equipe (406).
 *
 * As duas coisas que o escritório pequeno faz em papel. O caixa pequeno porque ninguém lança no
 * financeiro os R$ 18 do cartório; o adiantamento porque o estagiário sai com dinheiro na mão e
 * volta com recibo. O que muda aqui é que a diferença do dia aparece — numa gaveta ela some.
 */
@Controller('financeiro/caixa')
@UseGuards(ContextoGuard)
export class CaixaController {
  constructor(private readonly banco: BancoService) {}

  /** O dia: movimentos, saldo que o sistema diz, e o fechamento se já houve. */
  @Get()
  async dia(@Contexto() ctx: ContextoRequisicao, @Query('dia') dia?: string) {
    const quando = lerData(dia, 'o dia', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const hoje = quando ?? (await hojeDo(c));
      const movimentos = (await c.query(
        `select m.id, m.tipo, m.valor::float valor, m.descricao, m.categoria, m.processo_id,
                m.documento_id, u.nome criado_por, m.criado_em
           from app.caixa_movimentos m join app.usuarios u on u.id = m.criado_por
          where m.data = $1::date order by m.criado_em`, [hoje])).rows;
      const saldos = (await c.query<{ antes: string; dia: string }>(
        `select coalesce(sum(case when tipo = 'entrada' then valor else -valor end) filter (where data < $1::date), 0)::text antes,
                coalesce(sum(case when tipo = 'entrada' then valor else -valor end) filter (where data = $1::date), 0)::text dia
           from app.caixa_movimentos`, [hoje])).rows[0]!;
      const fechamento = (await c.query(
        `select cf.saldo_sistema::float saldo_sistema, cf.saldo_contado::float saldo_contado,
                cf.diferenca::float diferenca, cf.observacao, u.nome fechado_por, cf.fechado_em
           from app.caixa_fechamentos cf join app.usuarios u on u.id = cf.fechado_por
          where cf.dia = $1::date`, [hoje])).rows[0] ?? null;
      const saldoAntes = Number(saldos.antes);
      const doDia = Number(saldos.dia);
      return {
        dia: hoje,
        saldoAnterior: Math.round(saldoAntes * 100) / 100,
        entradas: Math.round(movimentos.filter((m) => (m as { tipo: string }).tipo === 'entrada').reduce((s, m) => s + (m as { valor: number }).valor, 0) * 100) / 100,
        saidas: Math.round(movimentos.filter((m) => (m as { tipo: string }).tipo === 'saida').reduce((s, m) => s + (m as { valor: number }).valor, 0) * 100) / 100,
        saldoSistema: Math.round((saldoAntes + doDia) * 100) / 100,
        movimentos,
        fechamento,
      };
    });
  }

  @Post('movimentos')
  async lancar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo', ['entrada', 'saida'] as const)!;
    const descricao = texto(b.descricao, 'a descrição', { max: 200 })!;
    const valor = num(b.valor, 'o valor');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const quando = lerData(b.data, 'a data', { obrigatorio: false }) ?? (await hojeDo(c));
      // Dia já fechado não recebe movimento novo: o fechamento é o que dá valor à conferência.
      if ((await c.query('select 1 from app.caixa_fechamentos where dia = $1::date', [quando])).rowCount) {
        throw new BadRequestException(`O caixa de ${quando.split('-').reverse().join('/')} já foi fechado. Lance no dia de hoje, ou reabra o dia.`);
      }
      return (await c.query(
        `insert into app.caixa_movimentos (data, tipo, valor, descricao, categoria, processo_id, documento_id)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [quando, tipo, valor, descricao,
          texto(b.categoria, 'a categoria', { max: 60, obrigatorio: false }),
          uuid(b.processoId, 'o processo', { obrigatorio: false }),
          uuid(b.documentoId, 'o recibo', { obrigatorio: false })])).rows[0];
    });
  }

  @Delete('movimentos/:id')
  async apagarMovimento(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        `delete from app.caixa_movimentos where id = $1
          and not exists (select 1 from app.caixa_fechamentos f where f.dia = (select data from app.caixa_movimentos where id = $1))`,
        [id])).rowCount;
    });
    if (!n) throw new NotFoundException('Movimento não encontrado (ou o dia já está fechado).');
    return { ok: true };
  }

  /**
   * Fecha o dia: o saldo que o sistema diz contra o dinheiro que está na gaveta. A diferença é o
   * dado que importa, e fica registrada com nome e hora.
   */
  @Post('fechar')
  async fechar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const contado = Number(String(b.saldoContado ?? '').replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(contado) || contado < 0 || contado > 1_000_000) throw new BadRequestException('Informe o dinheiro que está na gaveta.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const quando = lerData(b.dia, 'o dia', { obrigatorio: false }) ?? (await hojeDo(c));
      const saldo = (await c.query<{ v: string }>(
        `select coalesce(sum(case when tipo = 'entrada' then valor else -valor end), 0)::text v
           from app.caixa_movimentos where data <= $1::date`, [quando])).rows[0]!;
      const sistema = Number(saldo.v);
      const diferenca = Math.round((contado - sistema) * 100) / 100;
      const observacao = texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false });
      if (diferenca !== 0 && !observacao) {
        throw new BadRequestException(
          `O dinheiro contado está ${diferenca > 0 ? 'acima' : 'abaixo'} do saldo do sistema em `
          + `${Math.abs(diferenca).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. `
          + 'Escreva o que explica a diferença: é ela que importa no fechamento.');
      }
      await c.query(
        `insert into app.caixa_fechamentos (dia, saldo_sistema, saldo_contado, diferenca, observacao)
         values ($1, $2, $3, $4, $5)
         on conflict (escritorio_id, dia) do update set saldo_sistema = excluded.saldo_sistema,
           saldo_contado = excluded.saldo_contado, diferenca = excluded.diferenca,
           observacao = excluded.observacao, fechado_por = app.usuario_atual(), fechado_em = now()`,
        [quando, sistema, contado, diferenca, observacao]);
      return { dia: quando, saldoSistema: sistema, saldoContado: contado, diferenca };
    });
  }

  @Post('reabrir')
  async reabrir(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const quando = lerData(b.dia, 'o dia')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador reabre um dia do caixa.');
      const n = (await c.query('delete from app.caixa_fechamentos where dia = $1::date', [quando])).rowCount;
      if (!n) throw new NotFoundException('Este dia não está fechado.');
      return { ok: true, recado: 'Dia reaberto. O fechamento anterior saiu do histórico, mas ficou na auditoria.' };
    });
  }

  // --- Adiantamento de despesa da equipe (406) --------------------------------------------------

  @Get('adiantamentos')
  async adiantamentos(@Contexto() ctx: ContextoRequisicao, @Query('estado') estado?: string) {
    const e = umDe(estado, 'o estado', ['aberto', 'prestado', 'aprovado', 'recusado', 'devolvido'] as const, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        `select a.id, a.usuario_id, u.nome quem, a.finalidade, a.valor::float valor, a.entregue_em,
                a.prazo_prestacao, a.estado, a.prestado_em, a.aprovado_em, ap.nome aprovado_por,
                a.recusa_motivo, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                coalesce((select sum(i.valor) from app.prestacao_itens i where i.adiantamento_id = a.id), 0)::float prestado,
                (select count(*)::int from app.prestacao_itens i where i.adiantamento_id = a.id) itens,
                (select count(*)::int from app.prestacao_itens i where i.adiantamento_id = a.id and i.documento_id is null) sem_recibo
           from app.adiantamentos_equipe a
           join app.usuarios u on u.id = a.usuario_id
           left join app.usuarios ap on ap.id = a.aprovado_por
           left join app.processos pr on pr.id = a.processo_id
          where ($1::text is null or a.estado = $1)
          order by (a.estado in ('aberto', 'prestado')) desc, a.entregue_em desc limit 200`, [e])).rows;
    });
  }

  @Post('adiantamentos')
  async criarAdiantamento(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const usuarioId = uuid(b.usuarioId, 'quem recebe')!;
    const finalidade = texto(b.finalidade, 'a finalidade', { max: 300 })!;
    const valor = num(b.valor, 'o valor', { max: 100_000 });
    const entregueEm = lerData(b.entregueEm, 'a data da entrega')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        `insert into app.adiantamentos_equipe (usuario_id, processo_id, finalidade, valor, entregue_em, forma, prazo_prestacao)
         values ($1, $2, $3, $4, $5, $6, $7) returning id, estado`,
        [usuarioId, uuid(b.processoId, 'o processo', { obrigatorio: false }), finalidade, valor, entregueEm,
          umDe(b.forma, 'a forma', FORMAS, { obrigatorio: false }),
          lerData(b.prazoPrestacao, 'o prazo da prestação de contas', { obrigatorio: false })])).rows[0];
    });
  }

  /** A prestação de contas: um item por recibo. A foto é o que faz a prestação valer. */
  @Post('adiantamentos/:id/itens')
  async lancarItem(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const descricao = texto(b.descricao, 'a descrição', { max: 300 })!;
    const valor = num(b.valor, 'o valor', { max: 100_000 });
    const quando = lerData(b.data, 'a data do gasto')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ estado: string; usuario_id: string }>(
        'select estado, usuario_id from app.adiantamentos_equipe where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Adiantamento não encontrado.');
      if (a.estado === 'aprovado' || a.estado === 'recusado') {
        throw new BadRequestException('Este adiantamento já foi decidido pelo sócio: não dá para mexer nos itens.');
      }
      const eu = (await c.query<{ id: string }>('select app.usuario_atual() id')).rows[0]!.id;
      const pode = eu === a.usuario_id
        || (await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode;
      if (!pode) throw new NotFoundException('Este adiantamento não é seu.');
      return (await c.query(
        `insert into app.prestacao_itens (adiantamento_id, descricao, valor, data, categoria, documento_id, processo_id)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [id, descricao, valor, quando,
          texto(b.categoria, 'a categoria', { max: 60, obrigatorio: false }),
          uuid(b.documentoId, 'o recibo', { obrigatorio: false }),
          uuid(b.processoId, 'o processo', { obrigatorio: false })])).rows[0];
    });
  }

  @Get('adiantamentos/:id')
  async verAdiantamento(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ valor: string; estado: string; finalidade: string; quem: string }>(
        `select a.valor::text, a.estado, a.finalidade, u.nome quem from app.adiantamentos_equipe a
           join app.usuarios u on u.id = a.usuario_id where a.id = $1`, [id])).rows[0];
      if (!a) throw new NotFoundException('Adiantamento não encontrado.');
      const itens = (await c.query(
        `select i.id, i.descricao, i.valor::float valor, i.data, i.categoria, i.documento_id,
                d.nome_arquivo recibo, app.cnj_formatar(pr.numero_cnj) numero_cnj
           from app.prestacao_itens i
           left join app.documentos d on d.id = i.documento_id
           left join app.processos pr on pr.id = i.processo_id
          where i.adiantamento_id = $1 order by i.data`, [id])).rows;
      const gasto = Math.round(itens.reduce((s, i) => s + (i as { valor: number }).valor, 0) * 100) / 100;
      const valor = Number(a.valor);
      return {
        adiantamento: { ...a, valor },
        itens,
        gasto,
        // A sobra volta para o escritório; a falta é reembolso a quem adiantou do próprio bolso.
        sobra: gasto < valor ? Math.round((valor - gasto) * 100) / 100 : 0,
        aReembolsar: gasto > valor ? Math.round((gasto - valor) * 100) / 100 : 0,
        semRecibo: itens.filter((i) => !(i as { documento_id: string | null }).documento_id).length,
      };
    });
  }

  /** Quem recebeu diz "prestei contas": daí vai para o sócio decidir. */
  @Post('adiantamentos/:id/prestar')
  async prestar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ estado: string; usuario_id: string }>(
        'select estado, usuario_id from app.adiantamentos_equipe where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Adiantamento não encontrado.');
      if (a.estado !== 'aberto') throw new BadRequestException(`Este adiantamento está "${a.estado}": só um aberto é prestado.`);
      const itens = (await c.query<{ n: string }>('select count(*) n from app.prestacao_itens where adiantamento_id = $1', [id])).rows[0]!;
      if (Number(itens.n) === 0) throw new BadRequestException('Lance pelo menos um item antes de prestar contas.');
      await c.query(`update app.adiantamentos_equipe set estado = 'prestado', prestado_em = now() where id = $1`, [id]);
      return { ok: true, recado: 'Prestação de contas enviada para o sócio aprovar.' };
    });
  }

  /** O sócio aprova ou recusa. Aprovar sem recibo é possível, mas fica registrado que foi assim. */
  @Patch('adiantamentos/:id')
  async decidir(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const estado = umDe(b.estado, 'a decisão', ['aprovado', 'recusado'] as const)!;
    const motivo = texto(b.motivo, 'o motivo', { max: 1000, obrigatorio: false });
    if (estado === 'recusado' && !motivo) throw new BadRequestException('Recusar pede o motivo: quem prestou contas precisa saber o que corrigir.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('A prestação de contas é aprovada pelo sócio administrador.');
      const a = (await c.query<{ estado: string; valor: string }>(
        'select estado, valor::text from app.adiantamentos_equipe where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Adiantamento não encontrado.');
      if (a.estado !== 'prestado') throw new BadRequestException('Só uma prestação de contas enviada é decidida.');
      await c.query(
        `update app.adiantamentos_equipe set estado = $2, aprovado_por = app.usuario_atual(), aprovado_em = now(),
                recusa_motivo = $3 where id = $1`, [id, estado, estado === 'recusado' ? motivo : null]);
      if (estado === 'recusado') return { ok: true, estado, recado: 'Recusada. Quem prestou contas foi avisado do motivo.' };

      const gasto = (await c.query<{ v: string; sem: string }>(
        `select coalesce(sum(valor), 0)::text v, count(*) filter (where documento_id is null)::text sem
           from app.prestacao_itens where adiantamento_id = $1`, [id])).rows[0]!;
      const diferenca = Math.round((Number(gasto.v) - Number(a.valor)) * 100) / 100;
      return {
        ok: true, estado, gasto: Number(gasto.v), diferenca,
        recado: diferenca > 0
          ? `Aprovada. O gasto passou do adiantado em ${Math.abs(diferenca).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}: lance o reembolso em A pagar.`
          : diferenca < 0
            ? `Aprovada. Sobraram ${Math.abs(diferenca).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} para devolver ao caixa.`
            : 'Aprovada. O gasto fechou com o adiantado.',
        semRecibo: Number(gasto.sem),
      };
    });
  }
}
