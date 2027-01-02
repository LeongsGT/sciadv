import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { calcularMarcos, type EventoCalendario } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { PrazosCalculoService, type Resultado } from './calculo.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { guardarArquivo } from '../arquivos.js';
import { sugestaoDaIntimacao } from '../intimacoes/portal.controller.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { data, texto, umDe, uuid } from '../validacao.js';

@Controller('prazos')
@UseGuards(ContextoGuard)
export class PrazosController {
  constructor(
    private readonly banco: BancoService,
    private readonly calculo: PrazosCalculoService,
  ) {}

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
              p.conferido_em, cf.nome conferido_por, p.conferencias_exigidas, p.conferido2_em, cf2.nome conferido2_por,
              p.baixado_em, b.nome baixado_por, p.reaberto_em, p.justificativa_reabertura,
              p.recalculado_em,
              (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente) clientes
         from app.prazos p
         join app.processos pr on pr.id = p.processo_id
         left join ref.tribunais t on t.id = pr.tribunal_id
         join app.usuarios u on u.id = p.responsavel_id
         join app.usuarios cr on cr.id = p.criado_por
         left join app.usuarios cf on cf.id = p.conferido_por
         left join app.usuarios cf2 on cf2.id = p.conferido2_por
         left join app.usuarios b on b.id = p.baixado_por
         cross join lateral (select (now() at time zone e.fuso_horario)::date hoje from app.escritorios e where e.id = p.escritorio_id) h
        where ($2::uuid is null or p.responsavel_id = $2)
          and case $1
                when 'abertos' then p.status = 'aberto'
                when 'hoje' then p.status = 'aberto' and p.data_vencimento <= h.hoje
                when 'semana' then p.status = 'aberto' and p.data_vencimento <= h.hoje + 7
                when 'vencidos' then p.status = 'aberto' and p.data_vencimento < h.hoje
                when 'sem_conferencia' then p.status = 'aberto' and (p.conferido_em is null or (p.conferencias_exigidas = 2 and p.conferido2_em is null))
                else p.status in ('cumprido', 'cumprido_sem_comprovante') and p.baixado_em > now() - interval '30 days'
              end
        order by case when $1 = 'baixados' then null else p.data_vencimento end, p.baixado_em desc nulls last
        limit 300`, [f, resp])).rows);
  }

  /**
   * Conferência: outra pessoa confere o cálculo de quem cadastrou o prazo. Nos tipos de prazo que o
   * escritório marcou (backlog 142), são duas conferências, por duas pessoas diferentes.
   */
  @Post(':id/conferir')
  @HttpCode(200)
  async conferir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ criado_por: string; status: string; conferido_por: string | null; conferido2_por: string | null; conferencias_exigidas: number }>(
        'select criado_por, status, conferido_por, conferido2_por, conferencias_exigidas from app.prazos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Prazo não encontrado.');
      if (p.status !== 'aberto') throw new BadRequestException('Só prazos em aberto são conferidos.');
      if (p.criado_por === ctx.usuarioId) throw new BadRequestException('A conferência precisa ser feita por outra pessoa, não por quem cadastrou o prazo.');
      // Quem confere é advogado (backlog 234): estagiário cadastra, mas não confirma a data.
      if ((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p === 'estagiario') {
        throw new BadRequestException('A conferência é de advogado: estagiário não confere prazo.');
      }
      if (!p.conferido_por) {
        await c.query('update app.prazos set conferido_por = app.usuario_atual(), conferido_em = now() where id = $1', [id]);
        return { id, conferencias: 1, faltam: p.conferencias_exigidas - 1 };
      }
      if (p.conferencias_exigidas < 2 || p.conferido2_por) throw new BadRequestException('Este prazo já foi conferido.');
      if (p.conferido_por === ctx.usuarioId) throw new BadRequestException('A segunda conferência precisa ser de outra pessoa.');
      await c.query('update app.prazos set conferido2_por = app.usuario_atual(), conferido2_em = now() where id = $1', [id]);
      return { id, conferencias: 2, faltam: 0 };
    });
  }

  /**
   * Conferência dupla neste prazo (backlog 234): o sócio, a coordenação ou quem cadastrou escolhe um
   * prazo fatal para valer só depois de dois advogados conferirem. Desligar só antes da segunda.
   */
  @Post(':id/conferencia-dupla')
  @HttpCode(200)
  async exigirDupla(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dupla = b.dupla !== false && b.dupla !== 'false';
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ criado_por: string; status: string; conferido2_por: string | null; papel: string }>(
        'select criado_por, status, conferido2_por, app.papel_atual() papel from app.prazos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Prazo não encontrado.');
      if (p.status !== 'aberto') throw new BadRequestException('Só prazos em aberto.');
      if (p.criado_por !== ctx.usuarioId && !['socio_admin', 'coordenador'].includes(p.papel)) {
        throw new BadRequestException('Quem escolhe a conferência dupla é o sócio, a coordenação ou quem cadastrou o prazo.');
      }
      if (!dupla && p.conferido2_por) throw new BadRequestException('O prazo já teve as duas conferências.');
      await c.query('update app.prazos set conferencias_exigidas = $2 where id = $1', [id, dupla ? 2 : 1]);
      return { id, conferenciasExigidas: dupla ? 2 : 1 };
    });
  }

  /** Tipos de prazo que exigem duas conferências neste escritório. */
  @Get('conferencia-dupla')
  async tiposConferencia(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select distinct on (t.codigo) t.codigo, t.nome, t.codigo = any(e.conferencia_dupla) dupla
         from app.tipos_prazo t cross join app.escritorios e
        where e.id = app.tenant_atual() and (t.escritorio_id is null or t.escritorio_id = e.id)
        order by t.codigo, t.escritorio_id nulls last`)).rows);
  }

  @Put('conferencia-dupla')
  async definirConferencia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const codigos = (Array.isArray(b.tipos) ? b.tipos : b.tipos ? [b.tipos] : []).filter((x): x is string => typeof x === 'string' && /^[a-z0-9_]{2,60}$/.test(x));
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      await c.query('update app.escritorios set conferencia_dupla = $1 where id = app.tenant_atual()', [codigos]);
      return { tipos: codigos };
    });
  }

  /**
   * Histórico do prazo (backlog 150): quem mudou a data, o responsável, a situação e as conferências,
   * quando e com qual justificativa. Vem da trilha de auditoria; vê quem enxerga o prazo.
   */
  @Get(':id/historico')
  async historico(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.prazos where id = $1', [id])).rowCount) throw new NotFoundException('Prazo não encontrado.');
      return (await c.query<{ mudancas: unknown[]; justificativa: string | null }>('select * from app.historico_prazo($1)', [id])).rows
        .filter((r) => r.mudancas.length || r.justificativa);
    });
  }

  /**
   * Painel por pessoa (backlog 145): prazos em aberto que vencem nos próximos dias (e os vencidos) de
   * cada pessoa ativa, com a carga da semana. A gestão redistribui arrastando.
   */
  @Get('painel')
  async painel(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const d = Math.min(60, Math.max(3, Number(dias) || 14));
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoas = (await c.query(
        `select u.id, u.nome, u.papel,
                (select count(*)::int from app.prazos p where p.responsavel_id = u.id and p.status = 'aberto'
                    and p.data_vencimento <= (now() at time zone e.fuso_horario)::date + 7) semana,
                (select count(*)::int from app.tarefas t where t.responsavel_id = u.id and t.status not in ('concluida', 'cancelada')) tarefas
           from app.usuarios u join app.escritorios e on e.id = u.escritorio_id
          where u.ativo order by u.nome`)).rows;
      const prazos = (await c.query(
        `select p.id, p.descricao, p.data_vencimento::text data_vencimento, p.responsavel_id, p.processo_id,
                app.cnj_formatar(pr.numero_cnj) numero_cnj, p.conferido_em is not null conferido,
                p.data_vencimento < (now() at time zone e.fuso_horario)::date vencido
           from app.prazos p join app.processos pr on pr.id = p.processo_id join app.escritorios e on e.id = p.escritorio_id
          where p.status = 'aberto' and p.data_vencimento <= (now() at time zone e.fuso_horario)::date + $1::int
          order by p.data_vencimento, p.descricao`, [d])).rows;
      return { dias: d, pessoas, prazos };
    });
  }

  /** Passa o prazo (e as tarefas abertas dele com a pessoa anterior) para outra pessoa. Gestão. */
  @Patch(':id/responsavel')
  async trocarResponsavel(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const novo = uuid(b.responsavelId, 'o responsável')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const p = (await c.query<{ responsavel_id: string; descricao: string; processo_id: string; data_vencimento: string; status: string }>(
        'select responsavel_id, descricao, processo_id, data_vencimento::text data_vencimento, status from app.prazos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Prazo não encontrado.');
      if (p.status !== 'aberto') throw new BadRequestException('Só prazos em aberto mudam de responsável.');
      if (!(await c.query('select 1 from app.usuarios where id = $1 and ativo', [novo])).rowCount) throw new BadRequestException('Pessoa não encontrada ou desativada.');
      if (p.responsavel_id === novo) return { id, responsavelId: novo };
      await c.query('update app.prazos set responsavel_id = $2 where id = $1', [id, novo]);
      await c.query(`update app.tarefas set responsavel_id = $3 where prazo_id = $1 and responsavel_id = $2 and status not in ('concluida', 'cancelada')`, [id, p.responsavel_id, novo]);
      await alertar(c, {
        destinatarioId: novo, nivel: 'alto', tipo: 'prazo_atribuido', titulo: `Prazo para você: ${p.descricao}`,
        corpo: `${await quemSouEu(c)} passou este prazo para você. Vencimento fatal: ${p.data_vencimento.split('-').reverse().join('/')}.`,
        chave: `prazo_atribuido:${id}:${novo}`, processoId: p.processo_id, prazoId: id,
      });
      return { id, responsavelId: novo };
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
    return this.banco.comEscritorio(ctx, (c) => this.calculo.recalcular(c, id));
  }

  /** Simulação: vencimento, marcos e memória de cálculo, sem gravar nada. */
  @Post('calcular')
  async simular(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const { resultado, marcos } = await this.calculo.calcular(c, b);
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
      const { resultado, marcos, eventos } = await this.calculo.calcular(c, { ...b, processoId });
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
                                 data_vencimento, justificativa_ajuste, memoria_calculo, versao_motor, responsavel_id, criado_por, hora_vencimento,
                                 conferencias_exigidas)
         select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, app.usuario_atual(), $18,
                case when exists (select 1 from app.tipos_prazo t join app.escritorios e on e.id = app.tenant_atual()
                                   where t.id = $3 and t.codigo = any(e.conferencia_dupla)) then 2 else 1 end
         returning id`,
        [processoId, intimacaoId, tipoPrazoId, descricao, Number(b.quantidade), resultado.unidade,
          resultado.quantidadeEfetiva > Number(b.quantidade), motivoDobro,
          resultado.dataDisponibilizacao, resultado.dataPublicacao, resultado.inicioContagem, resultado.vencimento,
          vencimento, ajuste && ajuste !== resultado.vencimento ? justificativaAjuste : null,
          JSON.stringify({ ...resultado, marcos }), resultado.versaoMotor, responsavelId, resultado.horaVencimento ?? null],
      );
      const prazoId = rows[0]!.id;

      // Taxa de acerto da leitura automática (backlog 235): a sugestão que a tela mostrava, e se foi seguida.
      if (intimacaoId) {
        const sug = await sugestaoDaIntimacao(c, intimacaoId);
        if (sug) {
          const seguida = sug.tipoPrazoId === tipoPrazoId && sug.quantidade === Number(b.quantidade);
          await c.query('update app.prazos set sugestao = $2, sugestao_resultado = $3 where id = $1', [prazoId, JSON.stringify(sug), seguida ? 'seguida' : 'corrigida']);
        }
      }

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

    // O rito vai junto: no penal os marcos não podem saltar o recesso, que o prazo atravessa.
    const datas = calcularMarcos({ inicioContagem: resultado.inicioContagem, vencimento, rito: resultado.rito },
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
        const numeroProtocolo = texto(b.numeroProtocolo, 'o número do protocolo', { obrigatorio: false, max: 80 });
        // "P" não é nome de sistema, e o banco exige de 2 a 40 caracteres: dizer isso aqui evita o
        // erro cru justamente na baixa, que é a operação mais sensível da tela.
        const sistema = texto(b.sistema, 'o sistema do protocolo', { obrigatorio: false, max: 40 });
        if (sistema && sistema.length < 2) {
          throw new BadRequestException('Escreva o sistema do protocolo com ao menos 2 caracteres (PJe, eproc, Projudi, balcão).');
        }
        // A data do protocolo é o que alguém confere depois — e protocolo com data no futuro não se
        // confere. Antes ela ia crua para o banco, e "ontem" virava erro de conversão na tela.
        const protocoladoEm = data(b.protocoladoEm, 'a data do protocolo', { obrigatorio: false });
        if (protocoladoEm && protocoladoEm > new Date().toISOString().slice(0, 10)) {
          throw new BadRequestException('A data do protocolo não pode ser no futuro: registre a baixa com a data em que o protocolo foi feito.');
        }
        const arq = guardarArquivo(ctx.escritorioId, b, 'o comprovante de protocolo');
        const doc = await c.query<{ id: string }>(
          `insert into app.documentos (processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
           values ($1, 'comprovante_protocolo', $2, $3, $4, $5, $6, app.usuario_atual()) returning id`,
          [p.rows[0].processo_id, arq.nome, arq.chave, arq.mime, arq.tamanho, arq.sha256]);
        // 424: o comprovante sozinho é um PDF que ninguém cruza com nada. O número que o sistema do
        // tribunal devolveu é o dado conferível — pedido aqui, não obrigatório, porque há protocolo
        // (balcão, malote) que não devolve número na hora.
        await c.query(
          `update app.prazos set status = 'cumprido', comprovante_id = $2, numero_protocolo = $3,
                  protocolo_sistema = $4, protocolado_em = coalesce($5::timestamptz, now()),
                  malote_item_id = $6
             where id = $1`,
          [id, doc.rows[0]!.id, numeroProtocolo, sistema, protocoladoEm,
           uuid(b.maloteItemId, 'o item do malote', { obrigatorio: false })]);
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

  /**
   * As baixas sem comprovante e as cumpridas sem o número do protocolo (424).
   *
   * A regra de exigir comprovante já existia, com a liberação do gestor registrada. O que faltava
   * era isto: alguém ver a lista. Uma exceção que ninguém revisa deixa de ser exceção.
   */
  @Get('baixas-a-conferir')
  async baixasAConferir(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(Math.max(Number(dias) || 180, 1), 1095);
    return this.banco.comEscritorio(ctx, async (c) => {
      const liberadas = (await c.query(
        `select p.id, p.descricao, p.data_vencimento "dataVencimento", p.justificativa_baixa "justificativa",
                app.cnj_formatar(pr.numero_cnj) processo, u.nome responsavel
           from app.prazos p
           join app.processos pr on pr.escritorio_id = p.escritorio_id and pr.id = p.processo_id
           left join app.usuarios u on u.id = p.responsavel_id
          where p.status = 'cumprido_sem_comprovante'
            and p.data_vencimento >= current_date - make_interval(days => $1)
          order by p.data_vencimento desc limit 200`, [janela])).rows;
      const semNumero = (await c.query(
        `select p.id, p.descricao, p.data_vencimento "dataVencimento",
                app.cnj_formatar(pr.numero_cnj) processo, u.nome responsavel
           from app.prazos p
           join app.processos pr on pr.escritorio_id = p.escritorio_id and pr.id = p.processo_id
           left join app.usuarios u on u.id = p.responsavel_id
          where p.status = 'cumprido' and p.numero_protocolo is null
            and p.data_vencimento >= current_date - make_interval(days => $1)
          order by p.data_vencimento desc limit 200`, [janela])).rows;
      return {
        dias: janela, liberadas, semNumero,
        aviso: liberadas.length
          ? `${liberadas.length} prazo(s) foram baixados sem comprovante, com liberação de gestor. Vale conferir se o comprovante apareceu depois.`
          : null,
      };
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
