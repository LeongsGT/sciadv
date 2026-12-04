import { Controller, ForbiddenException, Get, HttpCode, Injectable, Logger, Post, Query, UseGuards } from '@nestjs/common';
import type { ConferenciaCaptura, DiaConferencia, ItemConferencia, ResultadoConferencia } from '@sciadv/contratos';
import { buscarDatajud, dataDatajud } from '../andamentos/datajud.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { CapturaService } from '../captura/captura.service.js';
import { RotinasService } from './rotinas.service.js';

const AMOSTRA_DATAJUD = 15;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Conferência da captura (backlog 104): uma vez por dia, depois das 7h, o dia anterior é consultado
 * de novo direto na fonte e comparado com o que foi guardado.
 * - DJEN: cada OAB monitorada; publicação que não está nas capturas conta como faltando, dispara a
 *   captura daquela OAB e avisa a gestão.
 * - DataJud: uma amostra de processos ativos; movimento até o dia anterior mais novo que o último
 *   andamento guardado conta como faltando.
 * Uma semana de conferências sem nada faltando é a evidência pedida antes de confiar só na captura.
 */
@Injectable()
export class ConferenciaService {
  private readonly log = new Logger('Conferência');

  constructor(private readonly banco: BancoService, private readonly captura: CapturaService) {}

  async conferir(o: { escritorioId?: string; forcar?: boolean } = {}): Promise<ResultadoConferencia> {
    // SCIADV_CONFERENCIA=desligada: sem a rodada automática (testes); "conferir agora" continua valendo.
    if (!o.forcar && process.env.SCIADV_CONFERENCIA === 'desligada') return { escritorios: 0, djenFaltando: 0, datajudFaltando: 0 };
    const alvos = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; ontem: string; agora_hora: number }>(
      `select e.id, ((now() at time zone e.fuso_horario)::date - 1)::text ontem, extract(hour from now() at time zone e.fuso_horario)::int agora_hora
         from app.escritorios e
        where ($1::uuid is null or e.id = $1)
          and (exists (select 1 from app.oabs o where o.escritorio_id = e.id)
               or exists (select 1 from app.processos p where p.escritorio_id = e.id and p.status = 'ativo' and p.monitorado))`, [o.escritorioId ?? null])).rows);
    let djenFaltando = 0;
    let datajudFaltando = 0;
    let feitos = 0;
    for (const e of alvos) {
      if (!o.forcar && e.agora_hora < 7) continue;
      const ja = await this.banco.comoSistema(async (c) => (await c.query('select 1 from app.conferencias_captura where escritorio_id = $1 and dia = $2 limit 1', [e.id, e.ontem])).rowCount);
      if (ja && !o.forcar) continue;
      feitos++;
      djenFaltando += await this.djen(e.id, e.ontem);
      datajudFaltando += await this.datajud(e.id, e.ontem);
    }
    return { escritorios: feitos, djenFaltando, datajudFaltando };
  }

  private async registrar(escritorioId: string, dia: string, fonte: 'djen' | 'datajud', alvo: string, esperado: number, encontrado: number, faltando: unknown[], erro: string | null) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.conferencias_captura (escritorio_id, dia, fonte, alvo, esperado, encontrado, faltando, erro)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (escritorio_id, dia, fonte, alvo) do update set esperado = excluded.esperado, encontrado = excluded.encontrado,
         faltando = excluded.faltando, erro = excluded.erro, verificado_em = now()`,
      [escritorioId, dia, fonte, alvo, esperado, encontrado, JSON.stringify(faltando), erro]));
  }

  private async djen(escritorioId: string, dia: string): Promise<number> {
    const oabs = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; numero: string; uf: string }>(
      'select id, numero, uf::text uf from app.oabs where escritorio_id = $1', [escritorioId])).rows);
    let total = 0;
    for (const oab of oabs) {
      const alvo = `${oab.numero}/${oab.uf}`;
      try {
        const itens = await this.captura.buscarDjen({ numeroOab: oab.numero, ufOab: oab.uf }, dia, dia, 10);
        const ids = itens.map((i) => String(i.id));
        const guardados = new Set(await this.banco.comoSistema(async (c) => (await c.query<{ id_externo: string }>(
          `select id_externo from ingest.capturas_brutas where provedor = 'cnj-comunica' and id_externo = any($1)`, [ids])).rows.map((r) => r.id_externo)));
        const faltando = itens.filter((i) => !guardados.has(String(i.id)))
          .map((i) => ({ id: String(i.id), processo: i.numero_processo ?? null, tribunal: i.siglaTribunal ?? null, data: i.data_disponibilizacao?.slice(0, 10) }));
        await this.registrar(escritorioId, dia, 'djen', alvo, itens.length, itens.length - faltando.length, faltando, null);
        if (faltando.length) {
          total += faltando.length;
          // Corrige já: captura de novo a OAB e avisa a gestão.
          await this.captura.capturarOab(oab.id).catch((e: Error) => this.log.warn(`Recaptura ${alvo}: ${e.message}`));
          await this.banco.comoSistema((c) => c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             select $1, u.id, 'alto', 'conferencia_captura', $2, $3, $4 from app.usuarios u
              where u.escritorio_id = $1 and u.ativo and u.papel in ('socio_admin', 'coordenador')
             on conflict do nothing`,
            [escritorioId, `Conferência do DJEN: ${faltando.length} publicação(ões) não capturada(s)`,
              `OAB ${alvo}, dia ${dia.split('-').reverse().join('/')}. A captura foi refeita; confira a caixa de intimações.`, `conferencia:djen:${alvo}:${dia}`]));
        }
      } catch (e) {
        await this.registrar(escritorioId, dia, 'djen', alvo, 0, 0, [], (e as Error).message.slice(0, 300));
      }
    }
    return total;
  }

  private async datajud(escritorioId: string, dia: string): Promise<number> {
    const amostra = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; numero_cnj: string; cnj: string; sigla: string; ultimo: string | null }>(
      `select p.id, p.numero_cnj, app.cnj_formatar(p.numero_cnj) cnj, t.sigla,
              (select max(a.data_hora)::text from app.andamentos a where a.processo_id = p.id) ultimo
         from app.processos p join ref.tribunais t on t.id = p.tribunal_id
        where p.escritorio_id = $1 and p.status = 'ativo' and p.monitorado and p.tipo_caso = 'judicial'
        order by md5(p.id::text || $2) limit $3`, [escritorioId, dia, AMOSTRA_DATAJUD])).rows);
    let total = 0;
    for (const p of amostra) {
      try {
        const instancias = await buscarDatajud(p.sigla, p.numero_cnj);
        const ultimo = p.ultimo ? Date.parse(p.ultimo) : 0;
        const movimentos = instancias.flatMap((i) => i.movimentos ?? []);
        const fim = Date.parse(`${dia}T23:59:59-03:00`);
        const faltando = movimentos
          .map((m) => ({ data: dataDatajud(m.dataHora), descricao: m.nome ?? '' }))
          .filter((m) => m.data && Date.parse(m.data) > ultimo + 60_000 && Date.parse(m.data) <= fim);
        await this.registrar(escritorioId, dia, 'datajud', p.cnj, movimentos.length, movimentos.length - faltando.length, faltando.slice(0, 20), null);
        total += faltando.length;
      } catch (e) {
        await this.registrar(escritorioId, dia, 'datajud', p.cnj, 0, 0, [], (e as Error).message.slice(0, 300));
      }
      await esperar(300);
    }
    return total;
  }
}

/** Tela Servidor e dados: o resultado das conferências e "conferir agora". */
@Controller('conferencia-captura')
@UseGuards(ContextoGuard)
export class ConferenciaController {
  constructor(private readonly banco: BancoService, private readonly servico: ConferenciaService, private readonly rotinas: RotinasService) {}

  private async gestao(ctx: ContextoRequisicao) {
    const p = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p);
    if (!['socio_admin', 'coordenador'].includes(p)) throw new ForbiddenException('Somente sócio ou coordenação.');
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string): Promise<ConferenciaCaptura> {
    await this.gestao(ctx);
    const janela = Math.min(60, Math.max(1, Number(dias) || 14));
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query<ItemConferencia>(
        `select dia::text dia, fonte, alvo, esperado, encontrado, jsonb_array_length(faltando) faltando, faltando detalhes, erro, verificado_em
           from app.conferencias_captura where dia > current_date - $1::int order by dia desc, fonte, alvo`, [janela])).rows;
      const dias = (await c.query<DiaConferencia>(
        `select dia::text dia,
                coalesce(sum(esperado) filter (where fonte = 'djen'), 0)::int djen_esperado,
                coalesce(sum(jsonb_array_length(faltando)) filter (where fonte = 'djen'), 0)::int djen_faltando,
                count(*) filter (where fonte = 'datajud' and erro is null)::int datajud_conferidos,
                coalesce(sum(jsonb_array_length(faltando)) filter (where fonte = 'datajud'), 0)::int datajud_faltando,
                count(*) filter (where erro is not null)::int erros
           from app.conferencias_captura where dia > current_date - $1::int group by dia order by dia desc`, [janela])).rows;
      const semFalta = dias.filter((d) => d.djen_faltando === 0 && d.datajud_faltando === 0 && d.erros === 0).length;
      return { dias, itens, diasSemFalta: semFalta, semanaCompleta: dias.length >= 7 && dias.slice(0, 7).every((d) => d.djen_faltando === 0 && d.datajud_faltando === 0 && d.erros === 0) };
    });
  }

  @Post('agora')
  @HttpCode(200)
  async agora(@Contexto() ctx: ContextoRequisicao): Promise<ResultadoConferencia> {
    await this.gestao(ctx);
    return (await this.rotinas.executarAgora('conferencia_captura', () => this.servico.conferir({ escritorioId: ctx.escritorioId, forcar: true })))
      ?? { escritorios: 0, djenFaltando: 0, datajudFaltando: 0 };
  }
}
