import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { calcularMarcos, calcularPrazo, calcularPrazoHoras, type EventoCalendario, type MarcoInterno, type ResultadoPrazo, type Rito, type Unidade } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { guardarArquivo } from '../arquivos.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';

const UNIDADES = ['dias_uteis', 'dias_corridos', 'horas'] as const;
const RITOS = ['comum', 'juizado_especial', 'juizado_fazenda', 'trabalhista', 'penal'] as const;

/** Resultado do motor; no prazo em horas, a unidade é 'horas' e há a hora do vencimento. */
type Resultado = Omit<ResultadoPrazo, 'unidade'> & { unidade: Unidade; horaVencimento?: string };

interface Calculo {
  resultado: Resultado;
  marcos: { tipo: string; data: string; horaLimite?: string; diasUteisAntes: number }[];
  eventos: EventoCalendario[];
}

@Controller('prazos')
@UseGuards(ContextoGuard)
export class PrazosController {
  constructor(
    private readonly banco: BancoService,
    private readonly calendario: CalendarioService,
  ) {}

  private async calcular(c: pg.PoolClient, b: Record<string, unknown>): Promise<Calculo> {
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
   * Lista de prazos (tela Prazos). filtro: abertos (padrão), hoje, semana, vencidos,
   * sem_conferencia, baixados (últimos 30 dias). responsavelId opcional.
   */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('filtro') filtro?: string, @Query('responsavelId') responsavel?: string) {
    const f = umDe(filtro, 'o filtro', ['abertos', 'hoje', 'semana', 'vencidos', 'sem_conferencia', 'baixados'] as const, { obrigatorio: false }) ?? 'abertos';
    const resp = uuid(responsavel, 'o responsável', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.descricao, p.quantidade, p.unidade, p.em_dobro, p.data_publicacao::text data_publicacao,
              p.data_vencimento::text data_vencimento, p.vencimento_calculado::text vencimento_calculado, p.status,
              p.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, t.sigla tribunal, pr.comarca,
              p.responsavel_id, u.nome responsavel, cr.nome criado_por, p.criado_por criado_por_id,
              p.conferido_em, cf.nome conferido_por, p.baixado_em, b.nome baixado_por, p.reaberto_em, p.justificativa_reabertura,
              p.recalculado_em,
              (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) clientes
         from app.prazos p
         join app.processos pr on pr.id = p.processo_id
         left join ref.tribunais t on t.id = pr.tribunal_id
         join app.usuarios u on u.id = p.responsavel_id
         join app.usuarios cr on cr.id = p.criado_por
         left join app.usuarios cf on cf.id = p.conferido_por
         left join app.usuarios b on b.id = p.baixado_por
         cross join lateral (select (now() at time zone e.fuso_horario)::date hoje from app.escritorios e where e.id = p.escritorio_id) h
        where ($2::uuid is null or p.responsavel_id = $2)
          and case $1
                when 'abertos' then p.status = 'aberto'
                when 'hoje' then p.status = 'aberto' and p.data_vencimento <= h.hoje
                when 'semana' then p.status = 'aberto' and p.data_vencimento <= h.hoje + 7
                when 'vencidos' then p.status = 'aberto' and p.data_vencimento < h.hoje
                when 'sem_conferencia' then p.status = 'aberto' and p.conferido_em is null
                else p.status in ('cumprido', 'cumprido_sem_comprovante') and p.baixado_em > now() - interval '30 days'
              end
        order by case when $1 = 'baixados' then null else p.data_vencimento end, p.baixado_em desc nulls last
        limit 300`, [f, resp])).rows);
  }

  /** Dupla conferência: outra pessoa confere o cálculo de quem cadastrou o prazo. */
  @Post(':id/conferir')
  @HttpCode(200)
  async conferir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = await c.query<{ criado_por: string; status: string }>('select criado_por, status from app.prazos where id = $1', [id]);
      if (!p.rows[0]) throw new NotFoundException('Prazo não encontrado.');
      if (p.rows[0].status !== 'aberto') throw new BadRequestException('Só prazos em aberto são conferidos.');
      if (p.rows[0].criado_por === ctx.usuarioId) throw new BadRequestException('A conferência precisa ser feita por outra pessoa, não por quem cadastrou o prazo.');
      await c.query('update app.prazos set conferido_por = app.usuario_atual(), conferido_em = now() where id = $1', [id]);
      return { id };
    });
  }

  /** Reabre prazo baixado por engano (sócio ou coordenação; o banco também confere). */
  @Post(':id/reabrir')
  @HttpCode(200)
  async reabrir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const justificativa = texto(b.justificativa, 'a justificativa', { max: 1000 })!;
    if (justificativa.length < 10) throw new BadRequestException('Explique em pelo menos 10 caracteres por que o prazo volta a ficar aberto.');
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const r = await c.query(
        `update app.prazos set status = 'aberto', reaberto_por = app.usuario_atual(), reaberto_em = now(),
                justificativa_reabertura = $2, justificativa_baixa = null
          where id = $1 and status in ('cumprido', 'cumprido_sem_comprovante') returning id`, [id, justificativa]);
      if (!r.rows[0]) throw new BadRequestException('Só prazos baixados podem ser reabertos.');
      return { id };
    });
  }

  /**
   * Recalcula com o calendário de hoje (ex.: depois de cadastrar um feriado local ou portaria).
   * Se a data fatal não tinha ajuste manual, ela acompanha o novo cálculo; marcos não concluídos
   * são refeitos e a conferência volta a ficar pendente. O responsável é avisado se mudar.
   */
  @Post(':id/recalcular')
  @HttpCode(200)
  async recalcular(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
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
                conferido_em = case when $6 then null else conferido_em end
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
          corpo: `Com o calendário atualizado, o vencimento calculado passou de ${br(p.vencimento_calculado)} para ${br(resultado.vencimento)}${acompanha ? '' : ' (a data fatal ajustada manualmente foi mantida)'}.`,
          chave: `prazo_recalculado:${id}:${resultado.vencimento}`, processoId: p.processo_id, prazoId: id,
        });
      }
      return { id, antes: p.vencimento_calculado, depois: resultado.vencimento, dataFatal: novoFatal, mudou };
    });
  }

  /** Simulação: vencimento, marcos e memória de cálculo, sem gravar nada. */
  @Post('calcular')
  async simular(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { resultado, marcos } = await this.calcular(c, b);
      return { ...resultado, marcos };
    });
  }

  /** Cria o prazo, os marcos internos e, se pedido, a esteira de tarefas do tipo de prazo. */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo')!;
    const tipoPrazoId = uuid(b.tipoPrazoId, 'o tipo de prazo', { obrigatorio: false });
    const descricao = texto(b.descricao, 'a descrição do prazo', { max: 300 })!;
    const responsavelId = uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? ctx.usuarioId;
    const intimacaoId = uuid(b.intimacaoId, 'a intimação', { obrigatorio: false });
    const ajuste = data(b.dataVencimentoAjustada, 'a data de vencimento ajustada', { obrigatorio: false });
    const justificativaAjuste = texto(b.justificativaAjuste, 'a justificativa do ajuste', { obrigatorio: false, max: 1000 });
    const motivoDobro = texto(b.motivoDobro, 'o motivo do prazo em dobro', { obrigatorio: false, max: 300 });
    const criarEsteira = b.criarEsteira === true || b.criarEsteira === 'true' || b.criarEsteira === 'on';

    return this.banco.comEscritorio(ctx, async (c) => {
      const { resultado, marcos, eventos } = await this.calcular(c, { ...b, processoId });
      const vencimento = ajuste ?? resultado.vencimento;
      if (ajuste && ajuste !== resultado.vencimento && !justificativaAjuste) {
        throw new BadRequestException('Para usar uma data diferente da calculada, escreva a justificativa.');
      }
      if (resultado.quantidadeEfetiva > Number(b.quantidade) && !motivoDobro) {
        throw new BadRequestException('Informe o motivo do prazo em dobro (Fazenda Pública, Defensoria, litisconsortes...).');
      }

      const { rows } = await c.query<{ id: string }>(
        `insert into app.prazos (processo_id, intimacao_id, tipo_prazo_id, descricao, quantidade, unidade, em_dobro, motivo_dobro,
                                 data_disponibilizacao, data_publicacao, data_inicio_contagem, vencimento_calculado,
                                 data_vencimento, justificativa_ajuste, memoria_calculo, versao_motor, responsavel_id, criado_por, hora_vencimento)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, app.usuario_atual(), $18)
         returning id`,
        [processoId, intimacaoId, tipoPrazoId, descricao, Number(b.quantidade), resultado.unidade,
          resultado.quantidadeEfetiva > Number(b.quantidade), motivoDobro,
          resultado.dataDisponibilizacao, resultado.dataPublicacao, resultado.inicioContagem, resultado.vencimento,
          vencimento, ajuste && ajuste !== resultado.vencimento ? justificativaAjuste : null,
          JSON.stringify({ ...resultado, marcos }), resultado.versaoMotor, responsavelId, resultado.horaVencimento ?? null],
      );
      const prazoId = rows[0]!.id;

      for (const m of marcos) {
        await c.query(
          `insert into app.prazo_marcos (prazo_id, tipo, dias_uteis_antes, limite_em)
           select $1, $2, $3, ($4::date + $5::time) at time zone e.fuso_horario
             from app.escritorios e where e.id = app.tenant_atual()`,
          [prazoId, m.tipo, m.diasUteisAntes, m.data, m.horaLimite ?? '18:00'],
        );
      }

      if (criarEsteira && tipoPrazoId) await this.criarEsteira(c, prazoId, processoId, tipoPrazoId, responsavelId, resultado, vencimento, eventos);

      if (intimacaoId) {
        await c.query(
          `update app.intimacoes set status = 'triada', acao = 'prazo_criado', processo_id = $2,
                  triada_por = app.usuario_atual(), triada_em = now()
            where id = $1 and status in ('pendente', 'verificar')`,
          [intimacaoId, processoId],
        );
      }
      await alertar(c, {
        destinatarioId: responsavelId, nivel: 'alto', tipo: 'prazo_atribuido',
        titulo: `Prazo para você: ${descricao}`,
        corpo: `${await quemSouEu(c)} criou este prazo com você como responsável. Vencimento fatal: ${vencimento.split('-').reverse().join('/')}.`,
        chave: `prazo_atribuido:${prazoId}`, processoId, prazoId,
      });
      return { id: prazoId, vencimento };
    });
  }

  private async criarEsteira(c: pg.PoolClient, prazoId: string, processoId: string, tipoPrazoId: string,
                             responsavelId: string, resultado: Resultado, vencimento: string,
                             eventos: EventoCalendario[]) {
    const modelo = await c.query<{ id: string }>(
      `select m.id from app.esteira_modelos m join app.tipos_prazo t on t.esteira_modelo_codigo = m.codigo
        where t.id = $1 and m.ativo and m.escritorio_id = app.tenant_atual()`, [tipoPrazoId]);
    if (!modelo.rows[0]) return;
    const etapas = await c.query<{ ordem: number; titulo: string; papel_sugerido: string | null; dias_uteis_antes_do_fatal: number; checklist: unknown }>(
      'select ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, checklist from app.esteira_modelo_etapas where modelo_id = $1 order by ordem',
      [modelo.rows[0].id]);
    const socio = await c.query<{ id: string }>(
      `select id from app.usuarios where ativo and papel in ('socio_admin', 'coordenador')
        order by (id = app.usuario_atual()) desc, papel limit 1`);
    const esteira = await c.query<{ id: string }>(
      'insert into app.esteiras (modelo_id, prazo_id, processo_id) values ($1, $2, $3) returning id',
      [modelo.rows[0].id, prazoId, processoId]);

    const datas = calcularMarcos({ inicioContagem: resultado.inicioContagem, vencimento },
      etapas.rows.map((e) => ({ tipo: String(e.ordem), diasUteisAntes: e.dias_uteis_antes_do_fatal })), eventos);
    let anterior: string | null = null;
    for (const [i, e] of etapas.rows.entries()) {
      const revisao = e.papel_sugerido === 'socio_admin' || e.papel_sugerido === 'coordenador';
      const t: { rows: { id: string }[] } = await c.query(
        `insert into app.tarefas (processo_id, prazo_id, esteira_id, etapa_ordem, depende_de_id, titulo,
                                  responsavel_id, status, prioridade, data_interna, checklist, criado_por)
         select $1, $2, $3, $4, $5, $6, $7, $8, 1, ($9::date + time '18:00') at time zone e.fuso_horario, $10, app.usuario_atual()
           from app.escritorios e where e.id = app.tenant_atual()
         returning id`,
        [processoId, prazoId, esteira.rows[0]!.id, e.ordem, anterior, e.titulo,
          revisao ? (socio.rows[0]?.id ?? responsavelId) : responsavelId,
          i === 0 ? 'a_fazer' : 'bloqueada', datas[i]!.data, JSON.stringify(e.checklist ?? [])]);
      anterior = t.rows[0]!.id;
    }
  }

  /**
   * Baixa do prazo (RF-M5.7). Com comprovante de protocolo (qualquer papel) ou, sem comprovante,
   * com justificativa (só sócio ou coordenação; o banco também impõe isso).
   */
  @Post(':id/baixa')
  async baixa(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const modo = umDe(b.modo, 'como dar baixa', ['comprovante', 'sem_comprovante'] as const);
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = await c.query<{ processo_id: string; status: string }>('select processo_id, status from app.prazos where id = $1', [id]);
      if (!p.rows[0]) throw new NotFoundException('Prazo não encontrado.');
      if (p.rows[0].status !== 'aberto') throw new BadRequestException('Este prazo já foi baixado ou cancelado.');
      await exigirPermissao(c, 'dar_baixa', 'Você não tem permissão para dar baixa em prazo.');

      if (modo === 'comprovante') {
        const arq = guardarArquivo(ctx.escritorioId, b, 'o comprovante de protocolo');
        const doc = await c.query<{ id: string }>(
          `insert into app.documentos (processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
           values ($1, 'comprovante_protocolo', $2, $3, $4, $5, $6, app.usuario_atual()) returning id`,
          [p.rows[0].processo_id, arq.nome, arq.chave, arq.mime, arq.tamanho, arq.sha256]);
        await c.query(`update app.prazos set status = 'cumprido', comprovante_id = $2 where id = $1`, [id, doc.rows[0]!.id]);
      } else {
        const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
        exigirGestor(papel);
        const justificativa = texto(b.justificativa, 'a justificativa (mínimo 10 caracteres)', { max: 1000 })!;
        if (justificativa.length < 10) throw new BadRequestException('A justificativa precisa ter pelo menos 10 caracteres.');
        await c.query(`update app.prazos set status = 'cumprido_sem_comprovante', justificativa_baixa = $2 where id = $1`, [id, justificativa]);
      }
      await c.query('update app.prazo_marcos set concluido_em = coalesce(concluido_em, now()) where prazo_id = $1', [id]);
      // Prazo cumprido encerra as tarefas que ainda estavam abertas para ele (esteira ou avulsas).
      await c.query(
        `update app.tarefas set status = 'concluida', concluida_em = now()
          where prazo_id = $1 and status not in ('concluida', 'cancelada')`, [id]);
      return { id };
    });
  }

  /** Cancela um prazo aberto (ex.: criado por engano). Só sócio ou coordenação. */
  @Post(':id/cancelar')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const r = await c.query(`update app.prazos set status = 'cancelado' where id = $1 and status = 'aberto' returning id`, [id]);
      if (!r.rows[0]) throw new BadRequestException('Só é possível cancelar prazos em aberto.');
      await c.query(`update app.tarefas set status = 'cancelada' where prazo_id = $1 and status not in ('concluida', 'cancelada')`, [id]);
      return { id };
    });
  }
}

const br = (d: string) => d.split('-').reverse().join('/');
