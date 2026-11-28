import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { calcularMarcos, calcularPrazo, type EventoCalendario, type MarcoInterno, type ResultadoPrazo, type Unidade } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { config } from '../config.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';

const UNIDADES = ['dias_uteis', 'dias_corridos'] as const;
const LIMITE_ARQUIVO = 50 * 1024 * 1024;

interface Calculo {
  resultado: ResultadoPrazo;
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
    const quantidade = inteiro(b.quantidade, 'A quantidade de dias');
    const unidade = umDe(b.unidade, 'a unidade', UNIDADES) as Unidade;
    const emDobro = b.emDobro === true || b.emDobro === 'true' || b.emDobro === 'on';
    const disp = data(b.dataDisponibilizacao, 'a data de disponibilização', { obrigatorio: false });
    const publ = data(b.dataPublicacao, 'a data de publicação', { obrigatorio: false });
    if (!disp && !publ) throw new BadRequestException('Informe a data de disponibilização no Diário ou a data de publicação.');

    let tribunalId: number | null = typeof b.tribunalId === 'number' ? b.tribunalId : null;
    let comarcaId: number | null = null;
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    if (processoId) {
      const p = await c.query<{ tribunal_id: number | null; comarca_id: number | null }>(
        'select tribunal_id, comarca_id from app.processos where id = $1', [processoId]);
      if (!p.rows[0]) throw new NotFoundException('Processo não encontrado.');
      tribunalId = p.rows[0].tribunal_id;
      comarcaId = p.rows[0].comarca_id;
    }

    const eventos = await this.calendario.eventos(c, (disp ?? publ)!, tribunalId, comarcaId);
    const esc = await c.query<{ marcos_padrao: { tipo: string; dias_antes: number; hora_limite?: string }[] }>(
      'select marcos_padrao from app.escritorios where id = app.tenant_atual()');
    const marcosConfig: MarcoInterno[] = (esc.rows[0]?.marcos_padrao ?? []).map((m) => ({
      tipo: m.tipo, diasUteisAntes: m.dias_antes, ...(m.hora_limite ? { horaLimite: m.hora_limite } : {}),
    }));

    let resultado: ResultadoPrazo;
    try {
      resultado = calcularPrazo({
        ...(disp ? { dataDisponibilizacao: disp } : { dataPublicacao: publ! }),
        quantidade, unidade, emDobro, eventos,
      });
    } catch (erro) {
      throw new BadRequestException((erro as Error).message);
    }
    const marcos = calcularMarcos(resultado, marcosConfig, eventos)
      .map((m, i) => ({ ...m, diasUteisAntes: marcosConfig[i]!.diasUteisAntes }));
    return { resultado, marcos, eventos };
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
                                 data_vencimento, justificativa_ajuste, memoria_calculo, versao_motor, responsavel_id, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, app.usuario_atual())
         returning id`,
        [processoId, intimacaoId, tipoPrazoId, descricao, Number(b.quantidade), resultado.unidade,
          resultado.quantidadeEfetiva > Number(b.quantidade), motivoDobro,
          resultado.dataDisponibilizacao, resultado.dataPublicacao, resultado.inicioContagem, resultado.vencimento,
          vencimento, ajuste && ajuste !== resultado.vencimento ? justificativaAjuste : null,
          JSON.stringify({ ...resultado, marcos }), resultado.versaoMotor, responsavelId],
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
                             responsavelId: string, resultado: ResultadoPrazo, vencimento: string,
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

      if (modo === 'comprovante') {
        const nome = texto(b.arquivoNome, 'o arquivo do comprovante', { max: 200 })!;
        const base64 = typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '';
        const conteudo = Buffer.from(base64, 'base64');
        if (conteudo.length === 0) throw new BadRequestException('Anexe o comprovante de protocolo.');
        if (conteudo.length > LIMITE_ARQUIVO) throw new BadRequestException('O comprovante pode ter no máximo 50 MB.');

        const pasta = join(config.pastaArquivos, ctx.escritorioId);
        mkdirSync(pasta, { recursive: true });
        const chave = `${ctx.escritorioId}/${randomUUID()}-${nome.replace(/[^\w.\- ]/g, '_')}`;
        writeFileSync(join(config.pastaArquivos, chave), conteudo);

        const doc = await c.query<{ id: string }>(
          `insert into app.documentos (processo_id, tipo, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
           values ($1, 'comprovante_protocolo', $2, $3, $4, $5, $6, app.usuario_atual()) returning id`,
          [p.rows[0].processo_id, nome, chave, texto(b.mime, 'o tipo do arquivo', { obrigatorio: false }) ?? 'application/octet-stream',
            conteudo.length, createHash('sha256').update(conteudo).digest('hex')]);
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
