import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { data, inteiro, texto, uuid } from '../validacao.js';

const papel = async (c: pg.PoolClient) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
const gestao = async (c: pg.PoolClient) => ['socio_admin', 'coordenador'].includes((await papel(c)) ?? '');

/**
 * Gestão da equipe (backlog 348 a 360): foco, base de conhecimento, avaliação de desempenho,
 * jornada do estagiário, escala, retrabalho, pauta da reunião, carteira com teto, aceite da
 * delegação, saída de quem vai embora e quem fez o quê em cada processo.
 */
@Controller('equipe')
@UseGuards(ContextoGuard)
export class Equipe2Controller {
  constructor(private readonly banco: BancoService) {}

  // --- Configuração da equipe (342, 347, 352, 357, 358) ------------------------------------------

  @Get('config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      config: (await c.query(
        `select pontos_por_dia, max_processos, horas_semana::float8 horas_semana, exigir_aceite, aceite_horas
           from app.config_equipe`)).rows[0]
        ?? { pontos_por_dia: 40, max_processos: null, horas_semana: 44, exigir_aceite: false, aceite_horas: 24 },
      pessoas: (await c.query(
        `select u.id, u.nome, u.papel::text papel, u.pontos_por_dia, u.max_processos, u.horas_semana::float8 horas_semana,
                u.saida_em::text saida_em,
                (select count(*)::int from app.processos p where p.responsavel_id = u.id and p.status = 'ativo') processos
           from app.usuarios u where u.ativo order by u.nome`)).rows,
      gestao: await gestao(c),
    }));
  }

  @Put('config')
  async salvarConfig(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pontos = inteiro(b.pontosPorDia ?? 40, 'os pontos por dia', { min: 1, max: 1000 });
    const maxProc = b.maxProcessos === undefined || b.maxProcessos === null || b.maxProcessos === ''
      ? null : inteiro(b.maxProcessos, 'o teto da carteira', { min: 1, max: 10_000 });
    const horas = Number(b.horasSemana ?? 44);
    if (!Number.isFinite(horas) || horas < 1 || horas > 60) throw new BadRequestException('A jornada semanal vai de 1 a 60 horas.');
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      await c.query(
        `insert into app.config_equipe (escritorio_id, pontos_por_dia, max_processos, horas_semana, exigir_aceite, aceite_horas)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (escritorio_id) do update set pontos_por_dia = $2, max_processos = $3, horas_semana = $4,
           exigir_aceite = $5, aceite_horas = $6, atualizado_em = now()`,
        [ctx.escritorioId, pontos, maxProc, horas, b.exigirAceite === true, inteiro(b.aceiteHoras ?? 24, 'as horas para aceitar', { min: 1, max: 168 })]);
      return { ok: true };
    });
  }

  /** O que é de cada pessoa: capacidade do dia, teto da carteira, jornada e a data de saída. */
  @Patch('pessoas/:id')
  async salvarPessoa(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const campos: string[] = [];
      const valores: unknown[] = [id];
      const opcional = (chave: string, coluna: string, min: number, max: number) => {
        if (!(chave in b)) return;
        const v = b[chave] === null || b[chave] === '' ? null : inteiro(b[chave], coluna, { min, max });
        campos.push(`${coluna} = $${valores.push(v)}`);
      };
      opcional('pontosPorDia', 'pontos_por_dia', 1, 1000);
      opcional('maxProcessos', 'max_processos', 1, 10_000);
      if ('horasSemana' in b) {
        const h = b.horasSemana === null || b.horasSemana === '' ? null : Number(b.horasSemana);
        if (h !== null && (!Number.isFinite(h) || h < 1 || h > 60)) throw new BadRequestException('A jornada semanal vai de 1 a 60 horas.');
        campos.push(`horas_semana = $${valores.push(h)}`);
      }
      if ('saidaEm' in b) campos.push(`saida_em = $${valores.push(data(b.saidaEm, 'a data de saída', { obrigatorio: false }))}`);
      if (!campos.length) throw new BadRequestException('Nada para alterar.');
      const r = await c.query(`update app.usuarios set ${campos.join(', ')} where id = $1 and ativo returning id`, valores);
      if (!r.rowCount) throw new NotFoundException('Pessoa não encontrada.');
      return { id };
    });
  }

  // --- 348: foco ---------------------------------------------------------------------------------

  @Get('foco')
  async foco(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      meu: (await c.query(`select ate, motivo from app.foco where usuario_id = app.usuario_atual() and ate > now()`)).rows[0] ?? null,
    }));
  }

  @Post('foco')
  @HttpCode(200)
  async entrarEmFoco(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const minutos = inteiro(b.minutos ?? 60, 'os minutos', { min: 15, max: 480 });
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.foco (escritorio_id, usuario_id, ate, motivo) values ($1, app.usuario_atual(), now() + make_interval(mins => $2), $3)
         on conflict (escritorio_id, usuario_id) do update set ate = excluded.ate, motivo = excluded.motivo, criado_em = now()`,
        [ctx.escritorioId, minutos, texto(b.motivo, 'o motivo', { obrigatorio: false, max: 200 })]);
      return { minutos, aviso: 'Enquanto durar, só o aviso crítico chega no celular. O sino continua guardando tudo.' };
    });
  }

  @Delete('foco')
  async sairDoFoco(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query('delete from app.foco where usuario_id = app.usuario_atual()');
      return { ok: true };
    });
  }

  // --- 350: base de conhecimento do escritório ---------------------------------------------------

  @Get('conhecimento')
  async conhecimento(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string, @Query('tela') tela?: string) {
    const termo = texto(busca, 'a busca', { obrigatorio: false, max: 120 });
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select a.id, a.titulo, left(a.texto, 300) resumo, a.etiquetas::text[] etiquetas, a.tela, a.atualizado_em, u.nome atualizado_por
           from app.artigos a left join app.usuarios u on u.id = coalesce(a.atualizado_por, a.criado_por)
          where ($1::text is null or app.sem_acento(a.titulo || ' ' || a.texto) like '%' || app.sem_acento($1) || '%')
            and ($2::text is null or a.tela = $2)
          order by a.atualizado_em desc limit 100`, [termo, texto(tela, 'a tela', { obrigatorio: false, max: 80 })])).rows,
      gestao: await gestao(c),
    }));
  }

  @Get('conhecimento/:id')
  async artigo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query(
        `select a.id, a.titulo, a.texto, a.etiquetas::text[] etiquetas, a.tela, a.atualizado_em, u.nome atualizado_por
           from app.artigos a left join app.usuarios u on u.id = coalesce(a.atualizado_por, a.criado_por) where a.id = $1`, [id])).rows[0];
      if (!a) throw new NotFoundException('Artigo não encontrado.');
      return a;
    });
  }

  @Put('conhecimento')
  async salvarArtigo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const corpo = texto(b.texto, 'o texto', { max: 50_000 })!;
    if (corpo.length < 10) throw new BadRequestException('O texto precisa dizer alguma coisa (10 caracteres, no mínimo).');
    const etiquetas = (Array.isArray(b.etiquetas) ? b.etiquetas : []).map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10);
    const tela = texto(b.tela, 'a tela', { obrigatorio: false, max: 80 });
    if (tela && !/^\/[a-z0-9/_-]{0,80}$/.test(tela)) throw new BadRequestException('A tela começa com / e usa letras minúsculas.');
    const id = uuid(b.id, 'o artigo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      if (id) {
        const r = await c.query(
          `update app.artigos set titulo = $2, texto = $3, etiquetas = $4, tela = $5, atualizado_por = app.usuario_atual() where id = $1 returning id`,
          [id, titulo, corpo, etiquetas, tela]);
        if (!r.rowCount) throw new NotFoundException('Artigo não encontrado.');
        return { id };
      }
      const novo = await c.query<{ id: string }>(
        `insert into app.artigos (escritorio_id, titulo, texto, etiquetas, tela) values ($1, $2, $3, $4, $5)
         on conflict (escritorio_id, titulo) do update set texto = $3, etiquetas = $4, tela = $5, atualizado_por = app.usuario_atual()
         returning id`, [ctx.escritorioId, titulo, corpo, etiquetas, tela]);
      return { id: novo.rows[0]!.id };
    });
  }

  @Delete('conhecimento/:id')
  async apagarArtigo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const r = await c.query('delete from app.artigos where id = $1 returning id', [id]);
      if (!r.rowCount) throw new NotFoundException('Artigo não encontrado.');
      return { id };
    });
  }

  // --- 351 e 354: desempenho e retrabalho --------------------------------------------------------

  /** Os números que o sistema mediu no período, por pessoa, incluindo o retrabalho (354). */
  @Get('desempenho')
  async desempenho(@Contexto() ctx: ContextoRequisicao, @Query('de') de?: string, @Query('ate') ate?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const inicio = data(de, 'a data inicial', { obrigatorio: false }) ?? `${hoje.slice(0, 7)}-01`;
      const fim = data(ate, 'a data final', { obrigatorio: false }) ?? hoje;
      const todos = await gestao(c);
      const pessoas = (await c.query(
        `select u.id, u.nome, u.papel::text papel,
                (select coalesce(sum(t.pontos), 0)::int from app.tarefas t
                  where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) pontos,
                (select count(*)::int from app.tarefas t
                  where t.responsavel_id = u.id and app.dia_local(t.concluida_em) between $1 and $2) tarefas,
                (select count(*)::int from app.prazos p
                  where p.responsavel_id = u.id and app.dia_local(p.baixado_em) between $1 and $2) prazos,
                (select count(*)::int from app.prazos p
                  where p.responsavel_id = u.id and app.dia_local(p.baixado_em) between $1 and $2 and app.dia_local(p.baixado_em) <= p.data_vencimento) prazos_no_prazo,
                -- Retrabalho (354): tarefa devolvida pela revisão, tarefa reaberta e prazo reaberto.
                (select coalesce(sum(t.devolucoes), 0)::int from app.tarefas t
                  where t.responsavel_id = u.id and t.atualizado_em::date between $1 and $2) devolucoes,
                (select count(*)::int from app.tarefas t
                  where t.responsavel_id = u.id and t.devolvida_em::date between $1 and $2) nao_aceitas,
                (select count(*)::int from app.prazos p
                  where p.responsavel_id = u.id and p.reaberto_em::date between $1 and $2) prazos_reabertos,
                (select coalesce(sum(a.minutos), 0)::int from app.apontamentos a
                  where a.usuario_id = u.id and a.data between $1 and $2 and a.minutos is not null) minutos
           from app.usuarios u
          where u.ativo and not coalesce(u.externo, false) and ($3 or u.id = app.usuario_atual())
          order by u.nome`, [inicio, fim, todos])).rows;
      const avaliacoes = (await c.query(
        `select a.id, a.usuario_id, u.nome, a.inicio::text inicio, a.fim::text fim, a.nota, a.pontos_fortes, a.a_melhorar,
                a.combinado, a.vista_em, a.numeros, p.nome criado_por
           from app.avaliacoes_desempenho a join app.usuarios u on u.id = a.usuario_id
           left join app.usuarios p on p.id = a.criado_por
          order by a.fim desc limit 50`)).rows;
      return { de: inicio, ate: fim, todos, pessoas, avaliacoes };
    });
  }

  @Post('desempenho')
  async avaliar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const usuarioId = uuid(b.usuarioId, 'a pessoa')!;
    const inicio = data(b.inicio, 'o início')!;
    const fim = data(b.fim, 'o fim')!;
    if (fim < inicio) throw new BadRequestException('O fim do período é antes do início.');
    const nota = b.nota === undefined || b.nota === null || b.nota === '' ? null : inteiro(b.nota, 'a nota', { min: 1, max: 5 });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      const numeros = (await c.query(
        `select (select coalesce(sum(t.pontos), 0)::int from app.tarefas t where t.responsavel_id = $1 and app.dia_local(t.concluida_em) between $2 and $3) pontos,
                (select count(*)::int from app.tarefas t where t.responsavel_id = $1 and app.dia_local(t.concluida_em) between $2 and $3) tarefas,
                (select count(*)::int from app.prazos p where p.responsavel_id = $1 and app.dia_local(p.baixado_em) between $2 and $3) prazos,
                (select count(*)::int from app.prazos p where p.responsavel_id = $1 and app.dia_local(p.baixado_em) between $2 and $3 and app.dia_local(p.baixado_em) <= p.data_vencimento) prazos_no_prazo,
                (select coalesce(sum(t.devolucoes), 0)::int from app.tarefas t where t.responsavel_id = $1 and t.atualizado_em::date between $2 and $3) devolucoes`,
        [usuarioId, inicio, fim])).rows[0]!;
      const r = await c.query<{ id: string }>(
        `insert into app.avaliacoes_desempenho (escritorio_id, usuario_id, inicio, fim, numeros, nota, pontos_fortes, a_melhorar, combinado)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (escritorio_id, usuario_id, inicio, fim)
         do update set numeros = $5, nota = $6, pontos_fortes = $7, a_melhorar = $8, combinado = $9, vista_em = null
         returning id`,
        [ctx.escritorioId, usuarioId, inicio, fim, numeros, nota,
          texto(b.pontosFortes, 'os pontos fortes', { obrigatorio: false, max: 2000 }),
          texto(b.aMelhorar, 'o que melhorar', { obrigatorio: false, max: 2000 }),
          texto(b.combinado, 'o combinado', { obrigatorio: false, max: 2000 })]);
      // A pessoa é avisada de que tem uma avaliação para ler.
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         values ($1, $2, 'medio', 'desempenho', 'Sua avaliação do período está pronta', 'Abra em Equipe › Desempenho para ler e comentar.', $3)
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [ctx.escritorioId, usuarioId, `desempenho:${r.rows[0]!.id}`]);
      return { id: r.rows[0]!.id, numeros };
    });
  }

  @Post('desempenho/:id/vista')
  @HttpCode(200)
  async marcarVista(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        'update app.avaliacoes_desempenho set vista_em = now() where id = $1 and usuario_id = app.usuario_atual() returning id', [id]);
      if (!r.rowCount) throw new NotFoundException('Avaliação não encontrada (ou não é sua).');
      return { id };
    });
  }

  // --- 352: jornada e ponto do estagiário --------------------------------------------------------

  @Get('jornada')
  async jornada(@Contexto() ctx: ContextoRequisicao, @Query('semanas') semanas?: string) {
    const janela = inteiro(semanas ?? 8, 'as semanas', { min: 1, max: 52 });
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select u.nome, u.id usuario_id, u.papel::text papel,
                coalesce(u.horas_semana, (select horas_semana from app.config_equipe), 44)::float8 contratada,
                to_char(date_trunc('week', a.data), 'DD/MM') semana, date_trunc('week', a.data)::date inicio_semana,
                round(sum(a.minutos) / 60.0, 1)::float8 horas
           from app.apontamentos a join app.usuarios u on u.id = a.usuario_id
          where a.minutos is not null and a.data > current_date - ($1::int * 7)
            and ($2 or u.id = app.usuario_atual())
          group by u.id, u.nome, u.papel, u.horas_semana, date_trunc('week', a.data)
          order by inicio_semana desc, u.nome`, [janela, await gestao(c)])).rows,
    }));
  }

  // --- 353: escala de plantão e ausências --------------------------------------------------------

  @Get('escala')
  async escala(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = inteiro(dias ?? 60, 'os dias', { min: 7, max: 365 });
    return this.banco.comEscritorio(ctx, async (c) => ({
      plantoes: (await c.query(
        `select p.id, u.nome, p.inicio, p.fim from app.plantoes p join app.usuarios u on u.id = p.usuario_id
          where p.fim > now() - interval '7 days' and p.inicio < now() + make_interval(days => $1)
          order by p.inicio limit 200`, [janela])).rows,
      ausencias: (await c.query(
        `select a.id, u.nome, a.inicio::text inicio, a.fim::text fim, a.motivo, s.nome substituto
           from app.ausencias a join app.usuarios u on u.id = a.usuario_id
           left join app.usuarios s on s.id = a.substituto_id
          where a.cancelada_em is null and a.fim >= current_date - 7 and a.inicio <= current_date + $1::int
          order by a.inicio limit 200`, [janela])).rows,
    }));
  }

  // --- 355: pauta da reunião de equipe -----------------------------------------------------------

  @Get('pauta')
  async pauta(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>(
        'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      return {
        hoje,
        atrasados: (await c.query(
          `select p.id, p.descricao, app.cnj_formatar(pr.numero_cnj) processo, p.data_vencimento::text vence, u.nome responsavel
             from app.prazos p join app.processos pr on pr.id = p.processo_id
             left join app.usuarios u on u.id = p.responsavel_id
            where p.status = 'aberto' and p.data_vencimento < $1 order by p.data_vencimento limit 20`, [hoje])).rows,
        semana: (await c.query(
          `select p.id, p.descricao, app.cnj_formatar(pr.numero_cnj) processo, p.data_vencimento::text vence, u.nome responsavel
             from app.prazos p join app.processos pr on pr.id = p.processo_id
             left join app.usuarios u on u.id = p.responsavel_id
            where p.status = 'aberto' and p.data_vencimento between $1 and $1::date + 7
            order by p.data_vencimento limit 30`, [hoje])).rows,
        travadas: (await c.query(
          `select t.id, t.titulo, u.nome responsavel, t.atualizado_em, app.cnj_formatar(pr.numero_cnj) processo
             from app.tarefas t left join app.usuarios u on u.id = t.responsavel_id
             left join app.processos pr on pr.id = t.processo_id
            where t.status not in ('concluida', 'cancelada') and t.atualizado_em < now() - interval '14 days'
            order by t.atualizado_em limit 20`)).rows,
        semDono: (await c.query(
          `select t.id, t.titulo from app.tarefas t where t.responsavel_id is null and t.status not in ('concluida', 'cancelada') limit 20`)).rows,
        semAceite: (await c.query(
          `select t.id, t.titulo, u.nome responsavel, t.delegada_em from app.tarefas t
             left join app.usuarios u on u.id = t.responsavel_id
            where t.delegada_em is not null and t.aceita_em is null and t.status not in ('concluida', 'cancelada')
            order by t.delegada_em limit 20`)).rows,
        carteiraEstourada: (await c.query(
          `select u.nome, count(*)::int processos, coalesce(u.max_processos, (select max_processos from app.config_equipe)) teto
             from app.processos p join app.usuarios u on u.id = p.responsavel_id
            where p.status = 'ativo'
            group by u.id, u.nome, u.max_processos
           having coalesce(u.max_processos, (select max_processos from app.config_equipe)) is not null
              and count(*) > coalesce(u.max_processos, (select max_processos from app.config_equipe))`)).rows,
      };
    });
  }

  // --- 359: saída de colaborador -----------------------------------------------------------------

  /** O que a pessoa carrega hoje: processos, prazos abertos, tarefas, audiências e carteira. */
  @Get('pessoas/:id/pendencias')
  async pendencias(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoa = (await c.query<{ nome: string; saida_em: string | null }>(
        'select nome, saida_em::text saida_em from app.usuarios where id = $1', [id])).rows[0];
      if (!pessoa) throw new NotFoundException('Pessoa não encontrada.');
      return {
        pessoa: pessoa.nome,
        saidaEm: pessoa.saida_em,
        processos: (await c.query(
          `select p.id, app.cnj_formatar(p.numero_cnj) numero, p.classe from app.processos p
            where p.responsavel_id = $1 and p.status = 'ativo' order by p.criado_em limit 200`, [id])).rows,
        prazos: (await c.query(
          `select p.id, p.descricao, p.data_vencimento::text vence from app.prazos p
            where p.responsavel_id = $1 and p.status = 'aberto' order by p.data_vencimento limit 200`, [id])).rows,
        tarefas: (await c.query(
          `select t.id, t.titulo from app.tarefas t where t.responsavel_id = $1 and t.status not in ('concluida', 'cancelada') limit 200`, [id])).rows,
        audiencias: (await c.query(
          `select e.id, e.titulo, e.inicio from app.eventos e join app.evento_participantes ep on ep.evento_id = e.id
            where ep.usuario_id = $1 and e.cancelado_em is null and e.inicio > now() order by e.inicio limit 50`, [id])).rows,
        clientes: (await c.query(
          `select count(*)::int n from app.pessoas pe where pe.criado_por = $1 and pe.eh_cliente and pe.ativo`, [id])).rows[0]!.n,
      };
    });
  }

  /** Passa tudo o que é da pessoa para outra, de uma vez. É o que destrava o desligamento. */
  @Post('pessoas/:id/transferir')
  @HttpCode(200)
  async transferir(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const paraId = uuid(b.paraId, 'para quem')!;
    if (paraId === id) throw new BadRequestException('Escolha outra pessoa.');
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papel(c));
      if (!(await c.query('select 1 from app.usuarios where id = $1 and ativo', [paraId])).rowCount) {
        throw new NotFoundException('A pessoa que vai receber não está ativa.');
      }
      const processos = await c.query('update app.processos set responsavel_id = $2 where responsavel_id = $1 and status = \'ativo\'', [id, paraId]);
      const prazos = await c.query('update app.prazos set responsavel_id = $2 where responsavel_id = $1 and status = \'aberto\'', [id, paraId]);
      const tarefas = await c.query(
        `update app.tarefas set responsavel_id = $2, delegada_em = now(), delegada_por = app.usuario_atual(), aceita_em = null
          where responsavel_id = $1 and status not in ('concluida', 'cancelada')`, [id, paraId]);
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         values ($1, $2, 'alto', 'transferencia', 'Você recebeu a carteira de outra pessoa',
                 $3, $4) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [ctx.escritorioId, paraId,
          `${processos.rowCount} processo(s), ${prazos.rowCount} prazo(s) e ${tarefas.rowCount} tarefa(s) passaram para você.`,
          `transferencia:${id}:${new Date().toISOString().slice(0, 10)}`]);
      return { processos: processos.rowCount ?? 0, prazos: prazos.rowCount ?? 0, tarefas: tarefas.rowCount ?? 0 };
    });
  }

  // --- 360: quem fez o quê em cada processo ------------------------------------------------------

  @Get('processos/:id/participacao')
  async participacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const linhas = (await c.query<{ id: string; nome: string; minutos: number; pontos: number; prazos: number; pecas: number }>(
        `select u.id, u.nome,
                coalesce((select sum(a.minutos)::int from app.apontamentos a where a.processo_id = $1 and a.usuario_id = u.id and a.minutos is not null), 0) minutos,
                coalesce((select sum(t.pontos)::int from app.tarefas t where t.processo_id = $1 and t.responsavel_id = u.id and t.concluida_em is not null), 0) pontos,
                coalesce((select count(*)::int from app.prazos p where p.processo_id = $1 and p.responsavel_id = u.id and p.baixado_em is not null), 0) prazos,
                coalesce((select count(*)::int from app.pecas pc where pc.processo_id = $1 and pc.criado_por = u.id), 0) pecas
           from app.usuarios u where u.escritorio_id = app.tenant_atual()`, [id])).rows;
      const participantes = linhas.filter((l) => l.minutos || l.pontos || l.prazos || l.pecas);
      const totalPontos = participantes.reduce((s, p) => s + p.pontos, 0);
      const totalMinutos = participantes.reduce((s, p) => s + p.minutos, 0);
      return {
        // A divisão sugerida mistura o que cada um produziu em pontos e o tempo apontado; serve de
        // ponto de partida para dividir honorário de êxito, não de decisão automática.
        // Pesos: 60% do que foi produzido (pontos) e 40% do tempo apontado. Quando só uma das duas
        // bases existe, ela leva o peso inteiro — senão a divisão não somaria 100%.
        itens: participantes
          .map((p) => {
            const pesoPontos = totalPontos ? 0.6 : 0;
            const pesoMinutos = totalMinutos ? 0.4 : 0;
            const soma = pesoPontos + pesoMinutos;
            return {
              ...p,
              parteSugerida: soma
                ? Math.round((((totalPontos ? p.pontos / totalPontos : 0) * pesoPontos
                    + (totalMinutos ? p.minutos / totalMinutos : 0) * pesoMinutos) / soma) * 1000) / 10
                : null,
            };
          })
          .sort((a, b) => (b.parteSugerida ?? 0) - (a.parteSugerida ?? 0)),
        totalPontos,
        totalMinutos,
      };
    });
  }
}
