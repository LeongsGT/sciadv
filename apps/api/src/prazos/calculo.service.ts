import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import { calcularMarcos, calcularPrazo, calcularPrazoHoras, type EventoCalendario, type MarcoInterno, type ResultadoPrazo, type Rito, type Unidade } from '@sciadv/prazos';
import { CalendarioService } from '../calendario/calendario.service.js';
import { alertar } from '../alertas/alertar.js';
import { data, inteiro, umDe, uuid } from '../validacao.js';

const UNIDADES = ['dias_uteis', 'dias_corridos', 'horas'] as const;
const RITOS = ['comum', 'juizado_especial', 'juizado_fazenda', 'trabalhista', 'penal'] as const;

/** Resultado do motor; no prazo em horas, a unidade é 'horas' e há a hora do vencimento. */
export type Resultado = Omit<ResultadoPrazo, 'unidade'> & { unidade: Unidade; horaVencimento?: string };

export interface Calculo {
  resultado: Resultado;
  marcos: { tipo: string; data: string; horaLimite?: string; diasUteisAntes: number }[];
  eventos: EventoCalendario[];
}

/**
 * Cálculo de prazos com o calendário (motor @sciadv/prazos): usado pela tela de prazos e pelo
 * calendário do escritório, que recalcula sozinho os prazos atingidos por uma portaria (backlog 144).
 */
@Injectable()
export class PrazosCalculoService {
  constructor(private readonly calendario: CalendarioService) {}

  async calcular(c: pg.PoolClient, b: Record<string, unknown>): Promise<Calculo> {
    const quantidade = inteiro(b.quantidade, 'A quantidade');
    const unidade = umDe(b.unidade, 'a unidade', UNIDADES) as Unidade;
    const emDobro = b.emDobro === true || b.emDobro === 'true' || b.emDobro === 'on';
    const horaIntimacao = typeof b.dataHoraIntimacao === 'string' ? b.dataHoraIntimacao.slice(0, 16) : '';
    const disp = data(b.dataDisponibilizacao, 'a data de disponibilização', { obrigatorio: false });
    const publ = unidade === 'horas' ? (horaIntimacao.slice(0, 10) || null) : data(b.dataPublicacao, 'a data de publicação', { obrigatorio: false });
    if (unidade === 'horas' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(horaIntimacao)) {
      throw new BadRequestException('No prazo em horas, informe a data e a hora da intimação.');
    }
    if (!disp && !publ) throw new BadRequestException('Informe a data de disponibilização no Diário ou a data de publicação.');
    let rito: Rito = (umDe(b.rito, 'o rito', RITOS, { obrigatorio: false }) as Rito | null) ?? 'comum';

    const tribunalInformado = Number(b.tribunalId);
    let tribunalId: number | null = Number.isInteger(tribunalInformado) && tribunalInformado > 0 ? tribunalInformado : null;
    let comarcaId: number | null = null;
    let comarca: string | null = typeof b.comarca === 'string' && b.comarca.trim() ? b.comarca.trim() : null;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    if (processoId) {
      const p = await c.query<{ tribunal_id: number | null; comarca_id: number | null; comarca: string | null; rito: Rito }>(
        'select tribunal_id, comarca_id, comarca, rito from app.processos where id = $1', [processoId]);
      if (!p.rows[0]) throw new NotFoundException('Processo não encontrado.');
      if (!b.rito) rito = p.rows[0].rito;
      tribunalId = p.rows[0].tribunal_id;
      comarcaId = p.rows[0].comarca_id;
      comarca = p.rows[0].comarca;
    }

    const eventos = await this.calendario.eventos(c, (disp ?? publ)!, tribunalId, comarcaId, comarca);
    const esc = await c.query<{ marcos_padrao: { tipo: string; dias_antes: number; hora_limite?: string }[] }>(
      'select marcos_padrao from app.escritorios where id = app.tenant_atual()');
    const marcosConfig: MarcoInterno[] = (esc.rows[0]?.marcos_padrao ?? []).map((m) => ({
      tipo: m.tipo, diasUteisAntes: m.dias_antes, ...(m.hora_limite ? { horaLimite: m.hora_limite } : {}),
    }));

    let resultado: Resultado;
    try {
      if (unidade === 'horas') {
        const h = calcularPrazoHoras({ inicio: horaIntimacao, horas: quantidade, eventos });
        resultado = {
          dataDisponibilizacao: null, dataPublicacao: horaIntimacao.slice(0, 10), inicioContagem: horaIntimacao.slice(0, 10),
          vencimento: h.vencimentoData, horaVencimento: h.vencimentoHora, quantidadeEfetiva: quantidade, unidade: 'horas',
          diasExcluidos: [], prorrogacoes: [], rito, avisos: h.avisos, versaoMotor: h.versaoMotor,
        };
        return { resultado, marcos: [], eventos };
      }
      resultado = calcularPrazo({
        ...(disp ? { dataDisponibilizacao: disp } : { dataPublicacao: publ! }),
        quantidade, unidade, emDobro, rito, eventos,
      });
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    const marcos = calcularMarcos(resultado, marcosConfig, eventos)
      .map((m, i) => ({ ...m, diasUteisAntes: marcosConfig[i]!.diasUteisAntes }));
    return { resultado, marcos, eventos };
  }

  /**
   * Recalcula com o calendário de hoje (ex.: depois de cadastrar um feriado local ou portaria).
   * Se a data fatal não tinha ajuste manual, ela acompanha o novo cálculo; marcos não concluídos
   * são refeitos e as conferências voltam a ficar pendentes. O responsável é avisado se mudar.
   */
  async recalcular(c: pg.PoolClient, id: string, motivo?: string) {
    const p = (await c.query<{ processo_id: string; descricao: string; quantidade: number; unidade: string; em_dobro: boolean;
      data_disponibilizacao: string | null; data_publicacao: string | null; data_vencimento: string; vencimento_calculado: string;
      status: string; responsavel_id: string }>(
      `select processo_id, descricao, quantidade, unidade, em_dobro, data_disponibilizacao::text data_disponibilizacao,
              data_publicacao::text data_publicacao, data_vencimento::text data_vencimento,
              vencimento_calculado::text vencimento_calculado, status, responsavel_id
         from app.prazos where id = $1`, [id])).rows[0];
    if (!p) throw new NotFoundException('Prazo não encontrado.');
    if (p.status !== 'aberto') throw new BadRequestException('Só prazos em aberto são recalculados.');
    if (p.unidade === 'horas') throw new BadRequestException('Prazo em horas não é recalculado pelo calendário.');
    if (!p.data_disponibilizacao && !p.data_publicacao) {
      throw new BadRequestException('Este prazo foi cadastrado sem a data de publicação, então não dá para recalcular automaticamente. Confira e, se preciso, cancele e cadastre de novo.');
    }
    const { resultado, marcos } = await this.calcular(c, {
      processoId: p.processo_id, quantidade: p.quantidade, unidade: p.unidade, emDobro: p.em_dobro,
      ...(p.data_disponibilizacao ? { dataDisponibilizacao: p.data_disponibilizacao } : { dataPublicacao: p.data_publicacao }),
    });
    const acompanha = p.data_vencimento === p.vencimento_calculado;
    const novoFatal = acompanha ? resultado.vencimento : p.data_vencimento;
    const mudou = resultado.vencimento !== p.vencimento_calculado;
    await c.query(
      `update app.prazos set vencimento_calculado = $2, data_vencimento = $3, memoria_calculo = $4, versao_motor = $5,
              recalculado_em = now(), conferido_por = case when $6 then null else conferido_por end,
              conferido_em = case when $6 then null else conferido_em end,
              conferido2_por = case when $6 then null else conferido2_por end,
              conferido2_em = case when $6 then null else conferido2_em end
        where id = $1`,
      [id, resultado.vencimento, novoFatal, JSON.stringify({ ...resultado, marcos }), resultado.versaoMotor, mudou]);
    if (mudou) {
      await c.query('delete from app.prazo_marcos where prazo_id = $1 and concluido_em is null', [id]);
      for (const m of marcos) {
        await c.query(
          `insert into app.prazo_marcos (prazo_id, tipo, dias_uteis_antes, limite_em)
           select $1, $2, $3, ($4::date + $5::time) at time zone e.fuso_horario
             from app.escritorios e where e.id = app.tenant_atual()
              and not exists (select 1 from app.prazo_marcos x where x.prazo_id = $1 and x.tipo = $2::app.tipo_marco)`,
          [id, m.tipo, m.diasUteisAntes, m.data, m.horaLimite ?? '18:00']);
      }
      await alertar(c, {
        destinatarioId: p.responsavel_id, nivel: 'alto', tipo: 'prazo_recalculado',
        titulo: `Prazo recalculado: ${p.descricao}`,
        corpo: `${motivo ? `${motivo}: ` : 'Com o calendário atualizado, '}o vencimento calculado passou de ${br(p.vencimento_calculado)} para ${br(resultado.vencimento)}${acompanha ? '' : ' (a data fatal ajustada manualmente foi mantida)'}.`,
        chave: `prazo_recalculado:${id}:${resultado.vencimento}`, processoId: p.processo_id, prazoId: id,
      });
    }
    return { id, antes: p.vencimento_calculado, depois: resultado.vencimento, dataFatal: novoFatal, mudou };
  }
}

const br = (d: string) => d.split('-').reverse().join('/');
