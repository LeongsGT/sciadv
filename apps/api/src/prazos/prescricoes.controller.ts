import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { calcularPrescricao, type EntradaPrescricao, somarDias } from '@sciadv/prazos';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { data, texto, umDe, uuid } from '../validacao.js';

// Prescrição e decadência (backlog 233): prazos de direito material, com marco inicial,
// interrupção e suspensões, calculados pelo motor (packages/prazos/src/material.ts). O vigia avisa
// o responsável 180, 90, 30 e 7 dias antes.

const inteiro = (v: unknown, campo: string) => {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new BadRequestException(`${campo}: use um número inteiro.`);
  return n;
};

function lerSuspensoes(v: unknown): { inicio: string; fim: string; motivo?: string }[] {
  if (v === undefined || v === null || v === '') return [];
  if (!Array.isArray(v) || v.length > 20) throw new BadRequestException('Suspensões: até 20 períodos.');
  return v.map((s: Record<string, unknown>) => ({
    inicio: data(s.inicio, 'o início da suspensão')!, fim: data(s.fim, 'o fim da suspensão')!,
    ...(s.motivo ? { motivo: texto(s.motivo, 'o motivo da suspensão', { max: 200 })! } : {}),
  }));
}

@Controller('prescricoes')
@UseGuards(ContextoGuard)
export class PrescricoesController {
  constructor(private readonly banco: BancoService, private readonly calendario: CalendarioService) {}

  /**
   * Garante o calendário nacional do ano do vencimento. Fora de qualquer transação do escritório:
   * uma conexão nunca é aberta dentro de outra (o banco embutido tem uma só).
   */
  private async prepararCalendario(entrada: Omit<EntradaPrescricao, 'eventos'>) {
    const anoFim = Number(calcularPrescricao({ ...entrada, eventos: [] }).termo.slice(0, 4));
    await this.banco.comoSistema((s) => s.query('select app.gerar_calendario_nacional($1), app.gerar_calendario_nacional($1 + 1)', [anoFim]));
  }

  /** Calcula com os feriados do ano do vencimento (chame prepararCalendario antes). */
  private async calcular(c: pg.PoolClient, entrada: Omit<EntradaPrescricao, 'eventos'>, processoId: string | null) {
    const previa = calcularPrescricao({ ...entrada, eventos: [] });
    const p = processoId
      ? (await c.query<{ tribunal_id: number | null; comarca_id: number | null; comarca: string | null }>('select tribunal_id, comarca_id, comarca from app.processos where id = $1', [processoId])).rows[0]
      : null;
    if (processoId && !p) throw new NotFoundException('Processo não encontrado.');
    const eventos = await this.calendario.eventos(c, somarDias(previa.termo, -30), p?.tribunal_id ?? null, p?.comarca_id ?? null, p?.comarca ?? null);
    return calcularPrescricao({ ...entrada, eventos });
  }

  private ler(b: Record<string, unknown>) {
    const natureza = umDe(b.natureza ?? 'prescricao', 'a natureza', ['prescricao', 'decadencia'] as const)!;
    const anos = inteiro(b.anos, 'Anos');
    const meses = inteiro(b.meses, 'Meses');
    const dias = inteiro(b.dias, 'Dias');
    if (!anos && !meses && !dias) throw new BadRequestException('Informe o prazo em anos, meses ou dias.');
    return {
      natureza, anos, meses, dias,
      marcoInicial: data(b.marcoInicial, 'o marco inicial')!,
      interrupcao: data(b.interrupcao, 'a data da interrupção', { obrigatorio: false }),
      suspensoes: lerSuspensoes(b.suspensoes),
    };
  }

  /** Só calcula (para a tela mostrar antes de salvar). */
  @Post('calcular')
  @HttpCode(200)
  async simular(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const e = this.ler(b);
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    await this.prepararCalendario(e);
    return this.banco.comEscritorio(ctx, (c) => this.calcular(c, e, processoId));
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('processoId') processoId?: string, @Query('pessoaId') pessoaId?: string, @Query('todas') todas?: string) {
    const p = uuid(processoId, 'o processo', { obrigatorio: false });
    const pe = uuid(pessoaId, 'o cliente', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select x.id, x.natureza, x.descricao, x.fundamento, x.marco_inicial::text marco_inicial, x.anos, x.meses, x.dias,
              x.interrupcao::text interrupcao, x.suspensoes, x.vencimento::text vencimento, x.memoria, x.status, x.resolucao, x.resolvida_em,
              x.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, x.pessoa_id, pe.nome cliente, x.responsavel_id, u.nome responsavel,
              (x.vencimento - (now() at time zone e.fuso_horario)::date) dias_restantes
         from app.prescricoes x join app.escritorios e on e.id = x.escritorio_id
         left join app.processos pr on pr.id = x.processo_id
         left join app.pessoas pe on pe.id = x.pessoa_id
         join app.usuarios u on u.id = x.responsavel_id
        where ($1::uuid is null or x.processo_id = $1) and ($2::uuid is null or x.pessoa_id = $2) and ($3 or x.status = 'aberta')
        order by x.status, x.vencimento limit 500`, [p, pe, todas === '1' || todas === 'true'])).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const e = this.ler(b);
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    if (!processoId && !pessoaId) throw new BadRequestException('Ligue a prescrição a um processo ou a um cliente.');
    const descricao = texto(b.descricao, 'a descrição', { max: 300 })!;
    const fundamento = texto(b.fundamento, 'o fundamento', { max: 300, obrigatorio: false });
    const responsavelId = uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? ctx.usuarioId;
    await this.prepararCalendario(e);
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await this.calcular(c, e, processoId);
      const id = (await c.query<{ id: string }>(
        `insert into app.prescricoes (processo_id, pessoa_id, natureza, descricao, fundamento, marco_inicial, anos, meses, dias, interrupcao,
                                      suspensoes, vencimento, memoria, responsavel_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
        [processoId, pessoaId, e.natureza, descricao, fundamento, e.marcoInicial, e.anos, e.meses, e.dias, e.interrupcao,
          JSON.stringify(e.suspensoes), r.vencimento, JSON.stringify(r), responsavelId])).rows[0]!.id;
      return { id, ...r };
    });
  }

  /** Nova interrupção ou suspensão (ou correção do marco): recalcula. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const atual = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ natureza: string; marco_inicial: string; anos: number; meses: number; dias: number; interrupcao: string | null; suspensoes: unknown; processo_id: string | null }>(
      `select natureza, marco_inicial::text marco_inicial, anos, meses, dias, interrupcao::text interrupcao, suspensoes, processo_id
         from app.prescricoes where id = $1 and status = 'aberta'`, [id])).rows[0]);
    if (!atual) throw new NotFoundException('Prescrição não encontrada ou já resolvida.');
    const e = this.ler({ ...atual, marcoInicial: atual.marco_inicial, ...b });
    await this.prepararCalendario(e);
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await this.calcular(c, e, atual.processo_id);
      await c.query(
        `update app.prescricoes set natureza = $2, marco_inicial = $3, anos = $4, meses = $5, dias = $6, interrupcao = $7, suspensoes = $8,
                vencimento = $9, memoria = $10 where id = $1`,
        [id, e.natureza, e.marcoInicial, e.anos, e.meses, e.dias, e.interrupcao, JSON.stringify(e.suspensoes), r.vencimento, JSON.stringify(r)]);
      return { id, ...r };
    });
  }

  /** Ação ajuizada, direito exercido ou o caso perdeu o objeto. */
  @Post(':id/resolver')
  @HttpCode(200)
  async resolver(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const resolucao = texto(b.resolucao, 'o que aconteceu', { max: 500 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.prescricoes set status = 'resolvida', resolvida_em = now(), resolucao = $2 where id = $1 and status = 'aberta'`, [id, resolucao]);
      if (!r.rowCount) throw new NotFoundException('Prescrição não encontrada ou já resolvida.');
      return { id };
    });
  }
}

/** Marcos de aviso antes do vencimento (dias). */
export const AVISOS_PRESCRICAO = [180, 90, 30, 7];

/** Para o vigia: avisos ao responsável a 180, 90, 30 e 7 dias, uma vez cada. */
export async function avisarPrescricoes(c: pg.PoolClient): Promise<number> {
  const r = await c.query(
    `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
     select x.escritorio_id, x.responsavel_id,
            case when m.d <= 7 then 'critico' when m.d <= 30 then 'alto' else 'medio' end::app.nivel_alerta,
            'prescricao', (case x.natureza when 'decadencia' then 'Decadência' else 'Prescrição' end) || ' em '
              || (x.vencimento - (now() at time zone e.fuso_horario)::date) || ' dia(s): ' || x.descricao,
            'Vence em ' || to_char(x.vencimento, 'DD/MM/YYYY') || coalesce(' · processo ' || app.cnj_formatar(pr.numero_cnj), '') || coalesce(' · ' || pe.nome, '')
              || '. Ajuíze ou interrompa antes dessa data.',
            x.processo_id, 'prescricao:' || x.id || ':' || m.d
       from app.prescricoes x
       join app.escritorios e on e.id = x.escritorio_id
       cross join unnest($1::int[]) m(d)
       left join app.processos pr on pr.id = x.processo_id
       left join app.pessoas pe on pe.id = x.pessoa_id
      where x.status = 'aberta' and x.vencimento - (now() at time zone e.fuso_horario)::date between 0 and m.d
        and not exists (select 1 from unnest($1::int[]) m2(d) where m2.d < m.d and x.vencimento - (now() at time zone e.fuso_horario)::date <= m2.d)
     on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`, [AVISOS_PRESCRICAO]);
  return r.rowCount ?? 0;
}

