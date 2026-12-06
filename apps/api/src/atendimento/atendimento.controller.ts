import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import { inteiro, texto, umDe, uuid } from '../validacao.js';
import { AtendimentoService, candidatos, configAtendimento } from './atendimento.service.js';
import { camposDoCorpo, conferirPublicidade, escolherAtendente, previaDoModelo } from './atendimento.js';
import { garantirConversa, registrarSaida } from './conversas.js';

const CANAIS = ['whatsapp', 'email', 'portal', 'telefone', 'presencial'] as const;
const ESTADOS = ['aberta', 'aguardando', 'resolvida'] as const;
const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
const URGENCIAS = ['alta', 'media', 'baixa'] as const;
const USOS = ['livre', 'aviso', 'cobranca', 'audiencia', 'retomada', 'proposta'] as const;
const CAMPOS = ['titulo', 'texto', 'cliente', 'processo', 'data', 'escritorio', 'link', 'livre'] as const;
const ONDE = ['site', 'instagram', 'facebook', 'linkedin', 'google', 'whatsapp', 'impresso', 'outro'] as const;

const gestao = async (c: pg.PoolClient) => {
  const p = (await c.query<{ p: string }>('select app.papel_atual()::text p')).rows[0]?.p;
  if (p !== 'socio_admin' && p !== 'coordenador') throw new ForbiddenException('Somente sócio administrador ou coordenação muda o atendimento.');
};

/**
 * Caixa de atendimento (backlog 301 a 307 e 310): as conversas de todos os canais numa tela, com
 * quem está atendendo, a triagem, o tempo de primeira resposta e os modelos aprovados do WhatsApp.
 */
@Controller('atendimento')
@UseGuards(ContextoGuard)
export class AtendimentoController {
  constructor(private readonly banco: BancoService, private readonly rel: RelacionamentoService, private readonly servico: AtendimentoService) {}

  /** A caixa: conversas por estado, com o que falta responder na frente. */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('estado') estado?: string, @Query('minhas') minhas?: string) {
    const filtro = estado && (ESTADOS as readonly string[]).includes(estado) ? estado : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query(
        `select cv.id, cv.canal, cv.estado, cv.assunto, cv.triagem, cv.pessoa_id, pe.nome pessoa, pe.eh_cliente,
                pe.telefone, pe.whatsapp, pe.email, cv.processo_id, cv.oportunidade_id, o.titulo oportunidade, o.etapa, o.score::text score,
                cv.atendente_id, u.nome atendente, cv.resposta_atrasada,
                cv.primeira_em, cv.primeira_resposta_em, cv.ultima_entrada_em, cv.ultima_saida_em, cv.criado_em,
                case when cv.primeira_resposta_em is null and cv.primeira_em is not null
                     then (extract(epoch from now() - cv.primeira_em) / 60)::int end esperando_min,
                (select count(*)::int from app.mensagens_cliente m where m.conversa_id = cv.id) mensagens,
                (select count(*)::int from app.mensagens_cliente m where m.conversa_id = cv.id and m.direcao = 'entrada' and m.lida_em is null) nao_lidas,
                (select m.texto from app.mensagens_cliente m where m.conversa_id = cv.id order by m.criado_em desc limit 1) ultima
           from app.conversas cv
           join app.pessoas pe on pe.id = cv.pessoa_id
           left join app.usuarios u on u.id = cv.atendente_id
           left join app.oportunidades o on o.id = cv.oportunidade_id
          where ($1::text is null or cv.estado = $1) and ($2::uuid is null or cv.atendente_id = $2)
            and (cv.estado <> 'resolvida' or cv.resolvida_em > now() - interval '30 days')
          order by cv.estado = 'aberta' desc, cv.resposta_atrasada desc, coalesce(cv.ultima_entrada_em, cv.criado_em) desc
          limit 300`, [filtro, minhas === '1' ? ctx.usuarioId : null])).rows;
      const resumo = (await c.query<{ abertas: number; minhas: number; atrasadas: number; sem_atendente: number }>(
        `select count(*) filter (where estado = 'aberta')::int abertas,
                count(*) filter (where estado <> 'resolvida' and atendente_id = $1)::int minhas,
                count(*) filter (where resposta_atrasada and primeira_resposta_em is null)::int atrasadas,
                count(*) filter (where estado <> 'resolvida' and atendente_id is null)::int sem_atendente
           from app.conversas`, [ctx.usuarioId])).rows[0]!;
      return { itens, resumo, config: await configAtendimento(c, ctx.escritorioId) };
    });
  }

  /** Começa uma conversa pela tela (ligou, apareceu no escritório, respondeu um anúncio). */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'a pessoa')!;
    const canal = umDe(b.canal, 'o canal', CANAIS)!;
    const assunto = texto(b.assunto, 'o assunto', { obrigatorio: false, max: 200 });
    const oportunidadeId = uuid(b.oportunidadeId, 'a oportunidade', { obrigatorio: false });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) throw new NotFoundException('Pessoa não encontrada.');
      const conv = await garantirConversa(c, ctx.escritorioId, { pessoaId, canal, assunto, oportunidadeId, processoId, atendenteId: ctx.usuarioId });
      return { id: conv.id, nova: conv.nova };
    });
  }

  /** Assume, devolve para a fila, resolve ou reabre. */
  @Patch(':id')
  async mexer(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const estado = 'estado' in b ? umDe(b.estado, 'o estado', ESTADOS)! : null;
    const atendente = 'atendenteId' in b ? uuid(b.atendenteId, 'o atendente', { obrigatorio: false }) : undefined;
    const processoId = 'processoId' in b ? uuid(b.processoId, 'o processo', { obrigatorio: false }) : undefined;
    const assunto = 'assunto' in b ? texto(b.assunto, 'o assunto', { obrigatorio: false, max: 200 }) : undefined;
    return this.banco.comEscritorio(ctx, async (c) => {
      const campos: string[] = [];
      const valores: unknown[] = [id];
      if (estado) {
        campos.push(`estado = $${valores.push(estado)}`);
        campos.push(`resolvida_em = ${estado === 'resolvida' ? 'now()' : 'null'}`);
      }
      if (atendente !== undefined) campos.push(`atendente_id = $${valores.push(atendente)}`);
      if (processoId !== undefined) campos.push(`processo_id = $${valores.push(processoId)}`);
      if (assunto !== undefined) campos.push(`assunto = $${valores.push(assunto)}`);
      if (!campos.length) throw new BadRequestException('Nada para alterar.');
      const r = await c.query(`update app.conversas set ${campos.join(', ')} where id = $1 returning id`, valores);
      if (!r.rowCount) throw new NotFoundException('Conversa não encontrada.');
      return { id };
    });
  }

  /** Responde na conversa, pelo canal dela. */
  @Post(':id/responder')
  async responder(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const corpo = texto(b.texto, 'a mensagem', { max: 5000 })!;
    const conversa = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ pessoa_id: string; canal: string; processo_id: string | null }>(
      'select pessoa_id, canal, processo_id from app.conversas where id = $1', [id])).rows[0]);
    if (!conversa) throw new NotFoundException('Conversa não encontrada.');
    if (conversa.canal === 'whatsapp' || conversa.canal === 'email' || conversa.canal === 'portal') {
      const r = await this.rel.enviar(ctx.escritorioId, {
        pessoaId: conversa.pessoa_id, processoId: conversa.processo_id, autorId: ctx.usuarioId,
        texto: corpo, titulo: 'Atendimento', canais: [conversa.canal], conversaId: id,
      });
      return { resultado: r };
    }
    // Telefone e presencial: a resposta é o registro do que foi dito.
    await this.banco.comEscritorio(ctx, (c) => registrarSaida(c, ctx.escritorioId, {
      pessoaId: conversa.pessoa_id, canal: conversa.canal as 'telefone', texto: corpo, autorId: ctx.usuarioId, conversaId: id,
    }));
    return { resultado: [{ canal: conversa.canal, ok: true }] };
  }

  /** Registra no histórico o que a pessoa disse por telefone ou no balcão. */
  @Post(':id/anotar')
  async anotar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const corpo = texto(b.texto, 'o que a pessoa disse', { max: 5000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const cv = (await c.query<{ pessoa_id: string; canal: string }>('select pessoa_id, canal from app.conversas where id = $1', [id])).rows[0];
      if (!cv) throw new NotFoundException('Conversa não encontrada.');
      await c.query(
        `insert into app.mensagens_cliente (escritorio_id, conversa_id, pessoa_id, canal, direcao, texto, lida_em)
         values ($1, $2, $3, $4, 'entrada', $5, now())`, [ctx.escritorioId, id, cv.pessoa_id, cv.canal, corpo]);
      await c.query(`update app.conversas set ultima_entrada_em = now() where id = $1`, [id]);
      return { ok: true };
    });
  }

  /** Envia um modelo aprovado pela Meta (fora da janela de 24 horas). */
  @Post(':id/modelo')
  async modelo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const modeloId = uuid(b.modeloId, 'o modelo')!;
    const livres = Array.isArray(b.livres) ? b.livres.map((x) => String(x)) : [];
    const cv = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ pessoa_id: string; processo_id: string | null }>(
      `select pessoa_id, processo_id from app.conversas where id = $1 and canal = 'whatsapp'`, [id])).rows[0]);
    if (!cv) throw new NotFoundException('Conversa de WhatsApp não encontrada.');
    try {
      return await this.rel.enviarModelo(ctx.escritorioId, { pessoaId: cv.pessoa_id, modeloId, livres, processoId: cv.processo_id, autorId: ctx.usuarioId, conversaId: id });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** Triagem conferida por gente (ou corrigida depois da IA). */
  @Put(':id/triagem')
  async triagem(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const area = umDe(b.area, 'a área', AREAS, { obrigatorio: false });
    const urgencia = umDe(b.urgencia, 'a urgência', URGENCIAS, { obrigatorio: false });
    const comarca = texto(b.comarca, 'a comarca', { obrigatorio: false, max: 120 });
    const resumo = texto(b.resumo, 'o resumo', { obrigatorio: false, max: 300 });
    const doEscritorio = b.doEscritorio === undefined ? null : b.doEscritorio === true;
    return this.banco.comEscritorio(ctx, async (c) => {
      // 339: a triagem que a IA tinha feito vira amostra de acerto quando a pessoa confirma ou corrige.
      const ia = (await c.query<{ area: string | null; urgencia: string | null; por: string | null }>(
        `select triagem->>'area' area, triagem->>'urgencia' urgencia, triagem->>'por' por from app.conversas where id = $1`, [id])).rows[0];
      if (ia?.por === 'ia') {
        const igual = (ia.area ?? null) === (area ?? null) && (ia.urgencia ?? null) === (urgencia ?? null);
        await c.query(
          `insert into app.ia_conferencias (escritorio_id, recurso, alvo_tipo, alvo_id, resultado, detalhe, usuario_id)
           values ($1, 'triagem_atendimento', 'conversa', $2, $3, $4, app.usuario_atual())
           on conflict (escritorio_id, recurso, alvo_id) where alvo_id is not null do nothing`,
          [ctx.escritorioId, id, igual ? 'seguida' : 'corrigida', JSON.stringify({ ia: { area: ia.area, urgencia: ia.urgencia }, pessoa: { area, urgencia } })]);
      }
      const r = await c.query<{ oportunidade_id: string | null }>(
        `update app.conversas set triagem = coalesce(triagem, '{}'::jsonb) || jsonb_build_object(
            'area', $2::text, 'urgencia', $3::text, 'comarca', $4::text, 'resumo', $5::text,
            'do_escritorio', $6::boolean, 'por', 'pessoa', 'conferida_em', now())
          where id = $1 returning oportunidade_id`, [id, area, urgencia, comarca, resumo, doEscritorio]);
      if (!r.rows[0]) throw new NotFoundException('Conversa não encontrada.');
      if (area && r.rows[0].oportunidade_id) {
        await c.query('update app.oportunidades set area = $2::app.area_direito where id = $1', [r.rows[0].oportunidade_id, area]);
        await this.servico.calcularScore(c, ctx.escritorioId, r.rows[0].oportunidade_id);
      }
      return { id };
    });
  }

  // --- 307: tempo de primeira resposta -----------------------------------------------------------

  /**
   * Tempo de primeira resposta por canal, medido das mensagens: para cada conversa, a primeira
   * mensagem de entrada e a primeira saída depois dela.
   */
  @Get('relatorio/resposta')
  async relatorioResposta(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = inteiro(dias ?? 30, 'os dias', { min: 1, max: 365 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const porCanal = (await c.query(
        `with pares as (
           select cv.id, cv.canal, cv.atendente_id,
                  min(m.criado_em) filter (where m.direcao = 'entrada') entrada,
                  min(m.criado_em) filter (where m.direcao = 'saida') saida
             from app.conversas cv join app.mensagens_cliente m on m.conversa_id = cv.id
            where cv.criado_em > now() - make_interval(days => $1)
            group by 1, 2, 3)
         select canal, count(*)::int conversas,
                count(*) filter (where saida is not null and saida > entrada)::int respondidas,
                (percentile_cont(0.5) within group (order by extract(epoch from saida - entrada) / 60)
                   filter (where saida is not null and saida > entrada))::int mediana_min,
                (max(extract(epoch from saida - entrada) / 60) filter (where saida is not null and saida > entrada))::int pior_min
           from pares where entrada is not null group by canal order by canal`, [janela])).rows;
      const porPessoa = (await c.query(
        `select u.id, u.nome, count(*)::int conversas,
                count(*) filter (where cv.resposta_atrasada)::int atrasadas
           from app.conversas cv join app.usuarios u on u.id = cv.atendente_id
          where cv.criado_em > now() - make_interval(days => $1) group by 1, 2 order by 3 desc`, [janela])).rows;
      const cfg = await configAtendimento(c, ctx.escritorioId);
      return { janela, meta: cfg.meta_resposta_min, porCanal, porPessoa };
    });
  }

  // --- Configuração (301, 306, 307, 310, 314, 315) -----------------------------------------------

  @Get('config/tudo')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      config: await configAtendimento(c, ctx.escritorioId),
      candidatos: await candidatos(c, ctx.escritorioId),
      modelos: (await c.query(`select id, nome, idioma, rotulo, corpo, campos::text[] campos, uso, ativo from app.modelos_whatsapp order by rotulo`)).rows,
    }));
  }

  @Put('config')
  async salvarConfig(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dias = Array.isArray(b.diasSemana) ? b.diasSemana.map((d) => inteiro(d, 'o dia da semana', { min: 0, max: 6 })) : [1, 2, 3, 4, 5];
    const hora = (v: unknown, campo: string, padrao: string) => {
      const t = texto(v, campo, { obrigatorio: false, max: 5 }) ?? padrao;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new BadRequestException(`${campo} deve ser uma hora como 09:00.`);
      return t;
    };
    // 0 é válido: "retomar no mesmo dia" é o que alguns escritórios querem no primeiro degrau.
    const regua = Array.isArray(b.retomadaDias) ? b.retomadaDias.map((d) => inteiro(d, 'o dia da retomada', { min: 0, max: 365 })) : [2, 7, 30];
    if (regua.length > 6) throw new BadRequestException('A régua de retomada aceita até 6 degraus.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await gestao(c);
      await c.query(
        `insert into app.config_atendimento (escritorio_id, dias_semana, hora_inicio, hora_fim, fora_horario_texto, fora_horario_ativo,
                                             meta_resposta_min, triagem_ia, distribuicao, retomada_dias, avaliacao_ativa)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (escritorio_id) do update set dias_semana = $2, hora_inicio = $3, hora_fim = $4, fora_horario_texto = $5,
           fora_horario_ativo = $6, meta_resposta_min = $7, triagem_ia = $8, distribuicao = $9, retomada_dias = $10, avaliacao_ativa = $11`,
        [ctx.escritorioId, dias, hora(b.horaInicio, 'a hora de início', '09:00'), hora(b.horaFim, 'a hora de fim', '18:00'),
          texto(b.foraHorarioTexto, 'o texto fora do horário', { obrigatorio: false, max: 1000 }), b.foraHorarioAtivo === true,
          inteiro(b.metaRespostaMin ?? 60, 'a meta de resposta', { min: 5, max: 2880 }), b.triagemIa === true,
          umDe(b.distribuicao, 'a distribuição', ['manual', 'rodizio', 'area'] as const)!, regua, b.avaliacaoAtiva === true]);
      return { ok: true };
    });
  }

  /** Quem entra no rodízio de leads. */
  @Put('config/rodizio')
  async rodizio(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const ids = Array.isArray(b.usuarios) ? b.usuarios.map((x) => uuid(x, 'a pessoa')!) : [];
    return this.banco.comEscritorio(ctx, async (c) => {
      await gestao(c);
      await c.query('update app.usuarios set recebe_leads = (id = any($1::uuid[])) where ativo', [ids]);
      return { no_rodizio: ids.length };
    });
  }

  /** Quem pegaria o próximo lead agora, para a tela mostrar antes de ligar o rodízio. */
  @Get('config/proximo')
  async proximo(@Contexto() ctx: ContextoRequisicao, @Query('area') area?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const lista = await candidatos(c, ctx.escritorioId);
      const ultimo = (await c.query<{ ultimo_id: string | null }>(
        'select ultimo_id from app.distribuicao_leads where area = $1', [area || '-'])).rows[0]?.ultimo_id ?? null;
      return { candidatos: lista, proximo: escolherAtendente(lista, { area: area || null, ultimoId: ultimo }) };
    });
  }

  // --- 303: modelos do WhatsApp -------------------------------------------------------------------

  @Post('modelos')
  async novoModelo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do modelo na Meta', { max: 100 })!.toLowerCase();
    if (!/^[a-z0-9_]{1,100}$/.test(nome)) throw new BadRequestException('O nome do modelo na Meta usa só letras minúsculas, números e _.');
    const corpo = texto(b.corpo, 'o texto do modelo', { max: 1024 })!;
    const campos = Array.isArray(b.campos) ? b.campos.map((x) => umDe(x, 'o campo', CAMPOS)!) : [];
    if (camposDoCorpo(corpo) !== campos.length) {
      throw new BadRequestException(`O texto usa ${camposDoCorpo(corpo)} campo(s) {{n}}, mas você marcou ${campos.length}.`);
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      await gestao(c);
      const r = await c.query<{ id: string }>(
        `insert into app.modelos_whatsapp (escritorio_id, nome, idioma, rotulo, corpo, campos, uso)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (escritorio_id, nome, idioma) do update set rotulo = $4, corpo = $5, campos = $6, uso = $7, ativo = true
         returning id`,
        [ctx.escritorioId, nome, texto(b.idioma, 'o idioma', { obrigatorio: false, max: 5 }) ?? 'pt_BR',
          texto(b.rotulo, 'o nome na tela', { max: 120 })!, corpo, campos, umDe(b.uso, 'o uso', USOS, { obrigatorio: false }) ?? 'livre']);
      return { id: r.rows[0]!.id };
    });
  }

  @Patch('modelos/:id')
  async mexerModelo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await gestao(c);
      const r = await c.query('update app.modelos_whatsapp set ativo = $2 where id = $1 returning id', [id, b.ativo !== false]);
      if (!r.rowCount) throw new NotFoundException('Modelo não encontrado.');
      return { id };
    });
  }

  /** Prévia do modelo preenchido, para conferir antes de mandar. */
  @Post('modelos/:id/previa')
  @HttpCode(200)
  async previa(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const valores = Array.isArray(b.parametros) ? b.parametros.map((x) => String(x)) : [];
    return this.banco.comEscritorio(ctx, async (c) => {
      const m = (await c.query<{ corpo: string }>('select corpo from app.modelos_whatsapp where id = $1', [id])).rows[0];
      if (!m) throw new NotFoundException('Modelo não encontrado.');
      return { texto: previaDoModelo(m.corpo, valores) };
    });
  }

  // --- 320: publicidade pelo Provimento 205/2021 --------------------------------------------------

  /** Confere um texto na hora, sem guardar: é o que a tela chama enquanto a pessoa escreve. */
  @Post('publicidade/conferir')
  @HttpCode(200)
  async conferir(@Body() b: Record<string, unknown>) {
    const t = texto(b.texto, 'o texto', { max: 20000 })!;
    return { pontos: conferirPublicidade(t, { exigeOab: b.exigeOab !== false }) };
  }

  @Get('publicidade')
  async publicidade(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select p.id, p.titulo, p.onde, p.texto, p.pontos, p.decisao, p.decidido_em, u.nome decidido_por, p.criado_em
           from app.textos_publicidade p left join app.usuarios u on u.id = p.decidido_por
          order by p.criado_em desc limit 100`)).rows,
    }));
  }

  @Post('publicidade')
  async guardarPublicidade(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const onde = umDe(b.onde, 'onde vai ser publicado', ONDE)!;
    const t = texto(b.texto, 'o texto', { max: 20000 })!;
    const pontos = conferirPublicidade(t, { exigeOab: onde !== 'whatsapp' });
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.textos_publicidade (escritorio_id, titulo, onde, texto, pontos) values ($1, $2, $3, $4, $5) returning id`,
        [ctx.escritorioId, titulo, onde, t, JSON.stringify(pontos)]);
      return { id: r.rows[0]!.id, pontos };
    });
  }

  /** O escritório decide: ajustar ou publicar assim mesmo, e a decisão fica com nome e data. */
  @Patch('publicidade/:id')
  async decidirPublicidade(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const decisao = umDe(b.decisao, 'a decisão', ['rascunho', 'ajustar', 'aprovado'] as const)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (decisao === 'aprovado') await gestao(c);
      const r = await c.query('update app.textos_publicidade set decisao = $2, decidido_por = app.usuario_atual(), decidido_em = now() where id = $1 returning id',
        [id, decisao]);
      if (!r.rowCount) throw new NotFoundException('Texto não encontrado.');
      return { id };
    });
  }

  /**
   * Uma conversa com as mensagens, e marca as de entrada como lidas.
   * Fica no fim da classe de propósito: `:id` casa com qualquer caminho de um pedaço, então
   * precisa vir depois de `publicidade`, `config/...` e `relatorio/...`.
   */
  @Get(':id')
  async abrir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const conversa = (await c.query(
        `select cv.id, cv.canal, cv.estado, cv.assunto, cv.triagem, cv.pessoa_id, pe.nome pessoa, pe.eh_cliente, pe.telefone, pe.whatsapp, pe.email,
                cv.processo_id, cv.oportunidade_id, o.titulo oportunidade, o.etapa, o.area, o.score::text score, o.score_detalhe,
                cv.atendente_id, u.nome atendente, cv.primeira_em, cv.primeira_resposta_em, cv.ultima_entrada_em, cv.criado_em, cv.resolvida_em,
                -- Janela de 24 horas do WhatsApp: dentro dela a resposta vai como texto livre.
                (select max(m.criado_em) > now() - interval '23 hours 30 minutes' from app.mensagens_cliente m
                  where m.conversa_id = cv.id and m.direcao = 'entrada' and m.canal = 'whatsapp') na_janela
           from app.conversas cv
           join app.pessoas pe on pe.id = cv.pessoa_id
           left join app.usuarios u on u.id = cv.atendente_id
           left join app.oportunidades o on o.id = cv.oportunidade_id
          where cv.id = $1`, [id])).rows[0];
      if (!conversa) throw new NotFoundException('Conversa não encontrada.');
      const mensagens = (await c.query(
        `select m.id, m.direcao, m.canal, m.texto, m.erro, m.anexo, m.criado_em, m.lida_em, u.nome autor
           from app.mensagens_cliente m left join app.usuarios u on u.id = m.autor_id
          where m.conversa_id = $1 order by m.criado_em`, [id])).rows;
      await c.query(`update app.mensagens_cliente set lida_em = now() where conversa_id = $1 and direcao = 'entrada' and lida_em is null`, [id]);
      const modelos = (await c.query(
        `select id, rotulo, corpo, campos::text[] campos, uso from app.modelos_whatsapp where ativo order by rotulo`)).rows;
      return { conversa, mensagens, modelos };
    });
  }
}
