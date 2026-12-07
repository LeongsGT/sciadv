import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { guardarArquivo } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { EstadoService } from '../estado.js';
import { texto, uuid } from '../validacao.js';
import { horariosLivres } from './atendimento.js';
import { camposCliente, documentoValido } from './clientes.controller.js';
import { hashToken, RelacionamentoService } from './relacionamento.service.js';
import { registrarEntrada } from '../atendimento/conversas.js';

const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const SLUG = /^[a-z0-9-]{3,50}$/;
const LIMITE_ARQUIVO = 10 * 1024 * 1024;
const MIMES = /^(application\/pdf|image\/(jpeg|png|webp|heic)|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/msword)$/;

/**
 * Páginas abertas ao cliente e ao público (backlog 181, 184, 185, 187, 188 e 182), sem login:
 * vale o link (token, guardado só em hash) ou o endereço da página do escritório. Tudo passa pelo
 * papel do sistema, sempre filtrado pelo escritório do link, e com limite de tentativas.
 */
@Controller()
export class PublicoController {
  constructor(private readonly banco: BancoService, private readonly estado: EstadoService, private readonly rel: RelacionamentoService) {}

  /** Conta o uso (e os erros) por chave; passou do limite, recusa por um tempo. */
  private async limitar(chave: string, limite = 30, janelaMin = 60) {
    if (await this.estado.bloqueio(`publico:${chave}`)) throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    await this.estado.falha(`publico:${chave}`, { limite, janelaMs: janelaMin * 60_000, bloqueioMs: janelaMin * 60_000 });
  }

  private conferirToken(token: string) {
    if (!TOKEN.test(token)) throw new NotFoundException('Link inválido ou vencido. Peça um novo ao escritório.');
  }

  /** Arquivos enviados pelo cliente: tamanho e tipo conferidos, guardados cifrados como os demais. */
  private arquivos(escritorioId: string, v: unknown, max: number) {
    const lista = Array.isArray(v) ? v as Record<string, unknown>[] : [];
    if (lista.length > max) throw new BadRequestException(`Envie no máximo ${max} arquivos.`);
    return lista.map((a) => {
      const mime = String(a.mime ?? '');
      if (!MIMES.test(mime)) throw new BadRequestException('Envie PDF, foto (JPG ou PNG) ou documento do Word.');
      if (typeof a.arquivoBase64 !== 'string' || a.arquivoBase64.length * 0.75 > LIMITE_ARQUIVO) throw new BadRequestException('Cada arquivo pode ter no máximo 10 MB.');
      const g = guardarArquivo(escritorioId, { arquivoNome: String(a.arquivoNome ?? 'documento').slice(0, 150), arquivoBase64: a.arquivoBase64, mime });
      return { nome: g.nome, chave: g.chave, mime: g.mime, tamanho: g.tamanho, sha256: g.sha256 };
    });
  }

  // --- 181: pré-cadastro --------------------------------------------------------------------------

  private async preCadastro(token: string) {
    this.conferirToken(token);
    const p = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; escritorio: string; nome_sugerido: string | null; status: string; vencido: boolean; criado_por: string; pessoa_id: string | null }>(
      `select p.id, p.escritorio_id, e.nome escritorio, p.nome_sugerido, p.status, p.expira_em < now() vencido, p.criado_por, p.pessoa_id
         from app.pre_cadastros p join app.escritorios e on e.id = p.escritorio_id where p.token_hash = $1`, [hashToken(token)])).rows[0]);
    if (!p || p.vencido || p.status === 'cancelado') {
      await this.limitar('pre-cadastro:erros', 60, 10);
      throw new NotFoundException('Link inválido ou vencido. Peça um novo ao escritório.');
    }
    return p;
  }

  @Get('publico/pre-cadastro/:token')
  async verPreCadastro(@Param('token') token: string) {
    const p = await this.preCadastro(token);
    return { escritorio: p.escritorio, nome: p.nome_sugerido, enviado: p.status !== 'aberto' };
  }

  @Post('publico/pre-cadastro/:token')
  async enviarPreCadastro(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    const p = await this.preCadastro(token);
    if (p.status !== 'aberto') throw new BadRequestException('Este cadastro já foi enviado. Fale com o escritório para corrigir algo.');
    await this.limitar(`pre-cadastro:${p.id}`, 10, 60);
    if (b.aceite !== true && b.aceite !== 'on') throw new BadRequestException('Confirme que autoriza o uso dos dados para o atendimento.');
    // Validação igual à do cadastro feito no escritório.
    camposCliente(b, true);
    const doc = String(b.documento ?? '').replace(/\D/g, '');
    if (!doc || !documentoValido(doc)) throw new BadRequestException('Informe um CPF ou CNPJ válido.');
    const dados = Object.fromEntries(Object.entries(b).filter(([k]) => !['arquivos', 'aceite'].includes(k)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 500) : v]));
    const arquivos = this.arquivos(p.escritorio_id, b.arquivos, 10);
    await this.banco.comoSistema(async (c) => {
      await c.query(`update app.pre_cadastros set dados = $2, arquivos = $3, status = 'enviado', enviado_em = now() where id = $1 and status = 'aberto'`,
        [p.id, JSON.stringify(dados), JSON.stringify(arquivos)]);
      await this.rel.alertar(c, p.escritorio_id, [p.criado_por], {
        tipo: 'pre_cadastro', titulo: `Pré-cadastro preenchido: ${String(b.nome ?? '').slice(0, 80)}`, corpo: `${arquivos.length} documento(s) anexado(s). Confira e aprove.`,
        chave: `pre-cadastro:${p.id}`,
      });
    });
    return { ok: true, escritorio: p.escritorio };
  }

  // --- 184: portal (mensagens e documentos enviados pelo cliente) -------------------------------------

  private async portal(token: string) {
    this.conferirToken(token);
    if (await this.estado.bloqueio('portal:erros')) throw new HttpException('Muitas tentativas. Tente de novo mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    const l = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; pessoa_id: string; criado_por: string }>(
      `select id, escritorio_id, pessoa_id, criado_por from app.portal_acessos where token_hash = $1 and revogado_em is null and expira_em > now()`,
      [hashToken(token)])).rows[0]);
    if (!l) {
      await this.estado.falha('portal:erros', { limite: 60, janelaMs: 10 * 60_000, bloqueioMs: 10 * 60_000 });
      throw new NotFoundException('Link inválido ou vencido. Peça um novo ao escritório.');
    }
    return l;
  }

  private async processoDoCliente(escritorioId: string, pessoaId: string, processoId: string | null) {
    if (!processoId) return null;
    const ok = await this.banco.comoSistema(async (c) => (await c.query(
      `select 1 from app.processos pr join app.processo_partes pp on pp.processo_id = pr.id
        where pr.id = $1 and pr.escritorio_id = $2 and pp.pessoa_id = $3 and pp.eh_cliente and not pr.sigiloso_interno`, [processoId, escritorioId, pessoaId])).rowCount);
    if (!ok) throw new NotFoundException('Processo não encontrado.');
    return processoId;
  }

  @Get('portal/:token/conversa')
  async conversa(@Param('token') token: string) {
    const l = await this.portal(token);
    return this.banco.comoSistema(async (c) => ({
      mensagens: (await c.query(
        `select m.id, m.direcao, m.texto, m.criado_em, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome autor
           from app.mensagens_cliente m left join app.processos pr on pr.id = m.processo_id left join app.usuarios u on u.id = m.autor_id
          where m.pessoa_id = $1 and m.escritorio_id = $2 and m.erro is null and (m.canal = 'portal' or m.direcao = 'entrada')
            and (m.processo_id is null or not pr.sigiloso_interno)
          order by m.criado_em desc limit 100`, [l.pessoa_id, l.escritorio_id])).rows,
      enviados: (await c.query(
        `select d.id, d.nome_arquivo nome, d.criado_em from app.documentos d
          where d.pessoa_id = $1 and d.escritorio_id = $2 and d.enviado_pelo_cliente and d.excluido_em is null order by d.criado_em desc limit 50`,
        [l.pessoa_id, l.escritorio_id])).rows,
    }));
  }

  // --- 290: boletim -----------------------------------------------------------------------------

  /** O cliente liga ou desliga o boletim pelo portal (consentimento com data e origem). */
  @Post('portal/:token/boletim')
  @HttpCode(200)
  async boletimPortal(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    const l = await this.portal(token);
    const sim = b.receber === true || b.receber === 'true' || b.receber === 'on';
    await this.banco.comoSistema((c) => c.query(
      `update app.pessoas set boletim_consentido_em = case when $3 then coalesce(boletim_consentido_em, now()) else boletim_consentido_em end,
              boletim_origem = case when $3 then coalesce(boletim_origem, 'portal') else boletim_origem end,
              boletim_saiu_em = case when $3 then null else coalesce(boletim_saiu_em, now()) end,
              boletim_token = coalesce(boletim_token, $4)
        where id = $1 and escritorio_id = $2`, [l.pessoa_id, l.escritorio_id, sim, randomBytes(18).toString('hex')]));
    return { receber: sim };
  }

  /** Página de saída do boletim: quem é e se ainda recebe (o link do e-mail). */
  @Get('publico/boletim/:token')
  async boletim(@Param('token') token: string) {
    if (!/^[0-9a-f]{36}$/.test(token)) throw new NotFoundException('Link inválido.');
    await this.limitar('boletim', 120, 10);
    const p = await this.banco.comoSistema(async (c) => (await c.query<{ nome: string; escritorio: string; recebe: boolean }>(
      `select pe.nome, e.nome escritorio, pe.boletim_consentido_em is not null and pe.boletim_saiu_em is null recebe
         from app.pessoas pe join app.escritorios e on e.id = pe.escritorio_id where pe.boletim_token = $1`, [token])).rows[0]);
    if (!p) throw new NotFoundException('Link inválido.');
    return { nome: p.nome.split(' ')[0], escritorio: p.escritorio, recebe: p.recebe };
  }

  @Post('publico/boletim/:token/sair')
  @HttpCode(200)
  async sairBoletim(@Param('token') token: string) {
    if (!/^[0-9a-f]{36}$/.test(token)) throw new NotFoundException('Link inválido.');
    await this.limitar('boletim', 120, 10);
    const nome = await this.banco.comoSistema(async (c) => (await c.query<{ n: string | null }>('select app.sair_do_boletim($1) n', [token])).rows[0]!.n);
    if (!nome) throw new NotFoundException('Link inválido.');
    return { ok: true };
  }

  /** Pedidos de documentos em aberto do escritório para o cliente (backlog 250). */
  @Get('portal/:token/pedidos')
  async pedidos(@Param('token') token: string) {
    const l = await this.portal(token);
    return this.banco.comoSistema(async (c) => (await c.query(
      `select p.id, p.titulo, p.prazo::text, app.cnj_formatar(pr.numero_cnj) numero_cnj,
              json_agg(json_build_object('id', i.id, 'descricao', i.descricao, 'recebido', i.recebido_em is not null) order by i.ordem) itens
         from app.pedidos_documentos p join app.pedidos_documentos_itens i on i.pedido_id = p.id left join app.processos pr on pr.id = p.processo_id
        where p.escritorio_id = $1 and p.pessoa_id = $2 and p.status = 'aberto'
        group by p.id, pr.numero_cnj order by p.prazo nulls last, p.criado_em`, [l.escritorio_id, l.pessoa_id])).rows);
  }

  @Post('portal/:token/mensagens')
  async mensagemDoCliente(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    const l = await this.portal(token);
    await this.limitar(`portal-msg:${l.id}`, 30, 60);
    const msg = texto(b.texto, 'a mensagem', { max: 3000 })!;
    const processoId = await this.processoDoCliente(l.escritorio_id, l.pessoa_id, uuid(b.processoId, 'o processo', { obrigatorio: false }));
    return this.banco.comoSistema(async (c) => {
      // A mensagem do portal entra na caixa de atendimento, como a do WhatsApp (backlog 301).
      const m = await registrarEntrada(c, l.escritorio_id, { pessoaId: l.pessoa_id, canal: 'portal', texto: msg, processoId });
      const nome = (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1', [l.pessoa_id])).rows[0]!.nome;
      await this.rel.alertar(c, l.escritorio_id, await this.rel.destinatarios(c, l.escritorio_id, l.pessoa_id, processoId), {
        tipo: 'mensagem_cliente', titulo: `Mensagem de ${nome} pelo portal`, corpo: msg, chave: `mensagem:${m.mensagemId}`, processoId,
      });
      return { id: m.mensagemId };
    });
  }

  @Post('portal/:token/documentos')
  async documentoDoCliente(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    const l = await this.portal(token);
    await this.limitar(`portal-doc:${l.id}`, 30, 60);
    const descricao = texto(b.descricao, 'a descrição', { obrigatorio: false, max: 300 });
    const processoId = await this.processoDoCliente(l.escritorio_id, l.pessoa_id, uuid(b.processoId, 'o processo', { obrigatorio: false }));
    const [a] = this.arquivos(l.escritorio_id, [b], 1);
    const itemId = uuid(b.itemId, 'o item do pedido', { obrigatorio: false });
    return this.banco.comoSistema(async (c) => {
      // Envio de um item pedido pelo escritório (backlog 250): confere que o item é deste cliente e está em aberto.
      const item = itemId ? (await c.query<{ pedido_id: string; descricao: string; titulo: string; criado_por: string; processo_id: string | null }>(
        `select i.pedido_id, i.descricao, p.titulo, p.criado_por, p.processo_id from app.pedidos_documentos_itens i join app.pedidos_documentos p on p.id = i.pedido_id
          where i.id = $1 and p.escritorio_id = $2 and p.pessoa_id = $3 and p.status = 'aberto' for update of i`, [itemId, l.escritorio_id, l.pessoa_id])).rows[0] : undefined;
      if (itemId && !item) throw new NotFoundException('Este pedido não está mais aberto.');
      const d = (await c.query<{ id: string }>(
        `insert into app.documentos (escritorio_id, pessoa_id, processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, enviado_pelo_cliente)
         values ($1, $2, $3, 'documento_cliente', $4, $5, $6, $7, $8, $9, $10, true) returning id`,
        [l.escritorio_id, l.pessoa_id, processoId ?? item?.processo_id ?? null, descricao ?? item?.descricao ?? 'Enviado pelo cliente no portal', a!.nome, a!.chave, a!.mime, a!.tamanho, a!.sha256, l.criado_por])).rows[0]!;
      const nome = (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1', [l.pessoa_id])).rows[0]!.nome;
      if (item) {
        await c.query('update app.pedidos_documentos_itens set documento_id = $2, recebido_em = now() where id = $1', [itemId, d.id]);
        const concluido = (await c.query(
          `update app.pedidos_documentos set status = 'concluido' where id = $1
              and not exists (select 1 from app.pedidos_documentos_itens where pedido_id = $1 and recebido_em is null)`, [item.pedido_id])).rowCount;
        if (concluido) {
          await this.rel.alertar(c, l.escritorio_id, [item.criado_por], {
            tipo: 'pedido_documentos', titulo: `${nome} enviou todos os documentos pedidos`, corpo: item.titulo, chave: `pedido-concluido:${item.pedido_id}`, processoId: item.processo_id,
          });
          return { id: d.id, pedidoConcluido: true };
        }
      }
      await this.rel.alertar(c, l.escritorio_id, await this.rel.destinatarios(c, l.escritorio_id, l.pessoa_id, processoId), {
        tipo: 'documento_cliente', titulo: `${nome} enviou um documento`, corpo: `${a!.nome}${item ? ` · ${item.descricao}` : descricao ? ` · ${descricao}` : ''}`, chave: `documento:${d.id}`, processoId,
      });
      return { id: d.id, pedidoConcluido: false };
    });
  }

  // --- 185: avaliação -------------------------------------------------------------------------------

  private async pesquisa(token: string) {
    this.conferirToken(token);
    const n = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; escritorio: string; respondida: boolean; vencida: boolean; pessoa_id: string; processo_id: string | null; cliente: string }>(
      `select n.id, n.escritorio_id, e.nome escritorio, n.respondida_em is not null respondida, n.expira_em < now() vencida, n.pessoa_id, n.processo_id, pe.nome cliente
         from app.pesquisas_nps n join app.escritorios e on e.id = n.escritorio_id join app.pessoas pe on pe.id = n.pessoa_id where n.token_hash = $1`,
      [hashToken(token)])).rows[0]);
    if (!n || n.vencida) {
      await this.limitar('avaliacao:erros', 60, 10);
      throw new NotFoundException('Link de avaliação inválido ou vencido.');
    }
    return n;
  }

  @Get('publico/avaliacao/:token')
  async verAvaliacao(@Param('token') token: string) {
    const n = await this.pesquisa(token);
    return { escritorio: n.escritorio, respondida: n.respondida };
  }

  @Post('publico/avaliacao/:token')
  @HttpCode(200)
  async avaliar(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    const n = await this.pesquisa(token);
    if (n.respondida) throw new BadRequestException('Esta avaliação já foi respondida. Obrigado!');
    const nota = Number(b.nota);
    if (!Number.isInteger(nota) || nota < 0 || nota > 10) throw new BadRequestException('Escolha uma nota de 0 a 10.');
    const comentario = texto(b.comentario, 'o comentário', { obrigatorio: false, max: 2000 });
    await this.banco.comoSistema(async (c) => {
      await c.query('update app.pesquisas_nps set nota = $2, comentario = $3, respondida_em = now() where id = $1 and respondida_em is null', [n.id, nota, comentario]);
      if (nota <= 6) {
        // Detrator: quem cuida do cliente fica sabendo na hora.
        await this.rel.alertar(c, n.escritorio_id, await this.rel.destinatarios(c, n.escritorio_id, n.pessoa_id, n.processo_id), {
          tipo: 'nps_detrator', titulo: `${n.cliente} deu nota ${nota} ao atendimento`, corpo: comentario ?? 'Sem comentário.', chave: `nps:${n.id}`, processoId: n.processo_id, nivel: 'alto',
        });
      }
    });
    return { ok: true };
  }

  // --- 187 e 188: página do escritório ------------------------------------------------------------------

  private async pagina(slug: string) {
    if (!SLUG.test(slug)) throw new NotFoundException('Página não encontrada.');
    const e = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; nome: string; cidade: string | null; uf: string | null; fuso: string; pagina: Record<string, unknown>; agora: string }>(
      `select e.id, e.nome, e.cidade, e.uf::text uf, e.fuso_horario fuso, e.pagina_publica pagina, to_char(now() at time zone e.fuso_horario, 'YYYY-MM-DD"T"HH24:MI') agora
         from app.escritorios e where e.pagina_publica->>'slug' = $1 and (e.pagina_publica->>'ativa')::boolean`, [slug])).rows[0]);
    if (!e) throw new NotFoundException('Página não encontrada.');
    return e;
  }

  @Get('publico/escritorio/:slug')
  async verPagina(@Param('slug') slug: string) {
    const e = await this.pagina(slug);
    const advogados = await this.banco.comoSistema(async (c) => (await c.query(
      `select u.id, u.nome, a.titulo, a.duracao_min, a.modalidade from app.agenda_publica a join app.usuarios u on u.id = a.usuario_id
        where a.escritorio_id = $1 and a.ativa and u.ativo order by u.nome`, [e.id])).rows);
    return { nome: e.nome, cidade: e.cidade, uf: e.uf, apresentacao: e.pagina.apresentacao ?? null, areas: e.pagina.areas ?? null, advogados };
  }

  private async agendaDe(escritorioId: string, usuarioId: string, agora: string, fuso: string) {
    return this.banco.comoSistema(async (c) => {
      const a = (await c.query<{ titulo: string; duracao_min: number; dias_semana: number[]; hora_inicio: string; hora_fim: string; antecedencia_horas: number; janela_dias: number; modalidade: string; nome: string }>(
        `select a.titulo, a.duracao_min, a.dias_semana, a.hora_inicio::text hora_inicio, a.hora_fim::text hora_fim, a.antecedencia_horas, a.janela_dias, a.modalidade, u.nome
           from app.agenda_publica a join app.usuarios u on u.id = a.usuario_id where a.usuario_id = $1 and a.escritorio_id = $2 and a.ativa and u.ativo`,
        [usuarioId, escritorioId])).rows[0];
      if (!a) throw new NotFoundException('Agenda não encontrada.');
      const ocupados = (await c.query<{ inicio: string; fim: string }>(
        `select to_char(ev.inicio at time zone $3, 'YYYY-MM-DD"T"HH24:MI') inicio, to_char(ev.fim at time zone $3, 'YYYY-MM-DD"T"HH24:MI') fim
           from app.eventos ev where ev.escritorio_id = $2 and ev.cancelado_em is null and ev.fim > now() and ev.inicio < now() + make_interval(days => $4 + 1)
            and (ev.criado_por = $1 or exists (select 1 from app.evento_participantes p where p.evento_id = ev.id and p.usuario_id = $1))
         union all
         select to_char(b.inicio at time zone $3, 'YYYY-MM-DD"T"HH24:MI'), to_char(b.fim at time zone $3, 'YYYY-MM-DD"T"HH24:MI')
           from app.bloqueios_externos b where b.usuario_id = $1 and b.fim > now()`, [usuarioId, escritorioId, fuso, a.janela_dias])).rows;
      const livres = horariosLivres({ duracaoMin: a.duracao_min, diasSemana: a.dias_semana, horaInicio: a.hora_inicio.slice(0, 5), horaFim: a.hora_fim.slice(0, 5),
        antecedenciaHoras: a.antecedencia_horas, janelaDias: a.janela_dias }, ocupados, agora);
      return { ...a, livres };
    });
  }

  @Get('publico/escritorio/:slug/horarios')
  async horarios(@Param('slug') slug: string, @Query('usuario') usuario?: string) {
    const e = await this.pagina(slug);
    const u = uuid(usuario, 'o advogado')!;
    const a = await this.agendaDe(e.id, u, e.agora, e.fuso);
    return { advogado: a.nome, titulo: a.titulo, duracao: a.duracao_min, modalidade: a.modalidade, horarios: a.livres };
  }

  /** Pessoa pelo e-mail ou telefone; sem cadastro, vira contato novo (não cliente) com um lead no funil. */
  private async contato(escritorioId: string, d: { nome: string; email: string | null; telefone: string | null }, lead: { titulo: string; area?: string | null; responsavel: string | null; observacoes: string }) {
    return this.banco.comoSistema(async (c) => {
      let pessoa = (await c.query<{ id: string; eh_cliente: boolean }>(
        `select id, eh_cliente from app.pessoas where escritorio_id = $1 and ativo
            and (($2::text is not null and lower(email) = lower($2)) or ($3::text is not null and right(coalesce(whatsapp, telefone, ''), 8) = right($3, 8)))
          order by eh_cliente desc limit 1`, [escritorioId, d.email, d.telefone])).rows[0];
      const autor = lead.responsavel ?? (await c.query<{ id: string }>(`select id from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin' order by criado_em limit 1`, [escritorioId])).rows[0]!.id;
      if (!pessoa) {
        pessoa = (await c.query<{ id: string; eh_cliente: boolean }>(
          `insert into app.pessoas (escritorio_id, tipo, nome, email, telefone, eh_cliente, criado_por, observacoes) values ($1, 'fisica', $2, $3, $4, false, $5, 'Contato pela página do escritório')
           returning id, eh_cliente`, [escritorioId, d.nome, d.email, d.telefone, autor])).rows[0]!;
      }
      const o = (await c.query<{ id: string }>(
        `insert into app.oportunidades (escritorio_id, pessoa_id, titulo, area, origem, responsavel_id, observacoes, criado_por, proximo_contato)
         values ($1, $2, $3, $4, 'site', $5, $6, $7, current_date + 1) returning id`,
        [escritorioId, pessoa.id, lead.titulo.slice(0, 200), lead.area ?? null, lead.responsavel, lead.observacoes.slice(0, 5000), autor])).rows[0]!;
      return { pessoaId: pessoa.id, oportunidadeId: o.id, autor };
    });
  }

  private dadosContato(b: Record<string, unknown>) {
    if (b.site) throw new BadRequestException('Não foi possível enviar.'); // campo escondido: robôs preenchem
    if (b.aceite !== true && b.aceite !== 'on') throw new BadRequestException('Confirme que autoriza o escritório a usar seus dados para responder.');
    const nome = texto(b.nome, 'o seu nome', { max: 120 })!;
    const email = texto(b.email, 'o e-mail', { obrigatorio: false, max: 200 })?.toLowerCase() ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
    const telefone = String(b.telefone ?? '').replace(/\D/g, '') || null;
    if (telefone && (telefone.length < 10 || telefone.length > 13)) throw new BadRequestException('Telefone com DDD, por favor.');
    if (!email && !telefone) throw new BadRequestException('Deixe um e-mail ou telefone para o retorno.');
    return { nome, email, telefone };
  }

  @Post('publico/escritorio/:slug/contato')
  async contatoPelaPagina(@Param('slug') slug: string, @Body() b: Record<string, unknown>) {
    const e = await this.pagina(slug);
    await this.limitar(`contato:${e.id}`, 40, 60);
    const d = this.dadosContato(b);
    const mensagem = texto(b.mensagem, 'a mensagem', { max: 3000 })!;
    const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia', 'consumidor', 'administrativo', 'empresarial', 'outra'];
    const area = typeof b.area === 'string' && AREAS.includes(b.area) ? b.area : null;
    const r = await this.contato(e.id, d, { titulo: `Contato pelo site: ${mensagem.slice(0, 80)}`, area, responsavel: null,
      observacoes: `${mensagem}\n\n${[d.email, d.telefone].filter(Boolean).join(' · ')}` });
    await this.banco.comoSistema(async (c) => this.rel.alertar(c, e.id,
      (await c.query<{ id: string }>(`select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`, [e.id])).rows.map((x) => x.id), {
        tipo: 'lead_site', titulo: `Novo contato pelo site: ${d.nome}`, corpo: mensagem, chave: `lead:${r.oportunidadeId}`,
      }));
    return { ok: true };
  }

  @Post('publico/escritorio/:slug/agendar')
  async agendar(@Param('slug') slug: string, @Body() b: Record<string, unknown>) {
    const e = await this.pagina(slug);
    await this.limitar(`agendar:${e.id}`, 30, 60);
    const usuarioId = uuid(b.usuarioId, 'o advogado')!;
    const horario = typeof b.horario === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(b.horario) ? b.horario : null;
    if (!horario) throw new BadRequestException('Escolha um horário.');
    const d = this.dadosContato(b);
    const assunto = texto(b.assunto, 'o assunto', { max: 1000 })!;
    const a = await this.agendaDe(e.id, usuarioId, e.agora, e.fuso);
    if (!a.livres.includes(horario)) throw new BadRequestException('Esse horário acabou de ser ocupado. Escolha outro.');
    const r = await this.contato(e.id, d, { titulo: `Atendimento agendado pelo site`, responsavel: usuarioId, observacoes: `${assunto}\n\nHorário: ${horario.replace('T', ' ')}` });
    const ev = await this.banco.comoSistema(async (c) => {
      const novo = (await c.query<{ id: string }>(
        `insert into app.eventos (escritorio_id, tipo, titulo, inicio, fim, modalidade, observacoes, criado_por)
         values ($1, 'reuniao', $2, ($3::timestamp at time zone $5), ($3::timestamp at time zone $5) + make_interval(mins => $4), $6, $7, $8) returning id`,
        [e.id, `${a.titulo}: ${d.nome}`.slice(0, 200), horario, a.duracao_min, e.fuso, a.modalidade,
          `Agendado pela página do escritório.\n${assunto}\n${[d.email, d.telefone].filter(Boolean).join(' · ')}`, usuarioId])).rows[0]!;
      await c.query('insert into app.evento_participantes (escritorio_id, evento_id, usuario_id) values ($1, $2, $3)', [e.id, novo.id, usuarioId]);
      await this.rel.alertar(c, e.id, [usuarioId], {
        tipo: 'agendamento_site', titulo: `Atendimento marcado pelo site: ${d.nome}`, corpo: `${horario.slice(8, 10)}/${horario.slice(5, 7)} às ${horario.slice(11)} · ${assunto}`,
        chave: `agendamento:${novo.id}`,
      });
      return novo;
    });
    return { ok: true, eventoId: ev.id, pessoaId: r.pessoaId, horario, advogado: a.nome };
  }

  // --- 182: WhatsApp (avisos da Meta) ------------------------------------------------------------------

  @Get('publico/whatsapp/:escritorioId')
  async verificarWebhook(@Param('escritorioId', ParseUUIDPipe) escritorioId: string, @Query() q: Record<string, string>, @Res() res: Response) {
    const token = await this.rel.verifyToken(escritorioId);
    if (q['hub.mode'] !== 'subscribe' || !token || q['hub.verify_token'] !== token) throw new ForbiddenException('Token de verificação não confere.');
    res.type('text/plain').send(String(q['hub.challenge'] ?? ''));
  }

  @Post('publico/whatsapp/:escritorioId')
  @HttpCode(200)
  async avisoWhatsapp(@Param('escritorioId', ParseUUIDPipe) escritorioId: string, @Req() req: Request & { rawBody?: Buffer }) {
    const corpo = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    if (!(await this.rel.conferirAssinatura(escritorioId, corpo, req.headers['x-hub-signature-256'] as string | undefined))) {
      throw new ForbiddenException('Assinatura inválida.');
    }
    return { recebidas: await this.rel.receberWhatsapp(escritorioId, JSON.parse(corpo.toString('utf8') || '{}')) };
  }

  // --- 313: proposta de honorários pelo link (sem login) ----------------------------------------

  @Get('publico/proposta/:token')
  async proposta(@Param('token') token: string) {
    if (!TOKEN.test(token)) throw new NotFoundException('Link inválido.');
    await this.limitar(`proposta:${token.slice(0, 12)}`, 30, 60);
    const p = await this.banco.comoSistema(async (c) => (await c.query(
      `select p.id, p.escritorio_id, e.nome escritorio, o.titulo, pe.nome pessoa, p.opcoes,
              p.validade::text validade, p.estado, p.opcao_aceita, p.validade < current_date vencida
         from app.propostas p
         join app.oportunidades o on o.id = p.oportunidade_id
         join app.pessoas pe on pe.id = o.pessoa_id
         join app.escritorios e on e.id = p.escritorio_id
        where p.token_hash = $1 and p.estado in ('enviada', 'aceita', 'recusada')`, [hashToken(token)])).rows[0]);
    if (!p) throw new NotFoundException('Esta proposta não está mais disponível. Fale com o escritório.');
    return p;
  }

  @Post('publico/proposta/:token')
  @HttpCode(200)
  async responderProposta(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    if (!TOKEN.test(token)) throw new NotFoundException('Link inválido.');
    await this.limitar(`proposta-resp:${token.slice(0, 12)}`, 10, 60);
    const aceita = b.aceita === true;
    const opcao = aceita ? Number(b.opcao ?? 0) : null;
    if (aceita && (!Number.isInteger(opcao) || opcao! < 0 || opcao! > 2)) throw new BadRequestException('Escolha uma das opções.');
    const motivo = texto(b.motivo, 'o motivo', { obrigatorio: false, max: 500 });
    const id = await this.banco.comoSistema(async (c) => {
      // Só responde a proposta enviada e dentro da validade, e só uma vez.
      const p = (await c.query<{ id: string; opcoes: number }>(
        `select id, jsonb_array_length(opcoes) opcoes from app.propostas
          where token_hash = $1 and estado = 'enviada' and validade >= current_date`, [hashToken(token)])).rows[0];
      if (!p) return null;
      if (opcao !== null && opcao >= p.opcoes) throw new BadRequestException('Escolha uma das opções.');
      await c.query(
        `update app.propostas set estado = $2, opcao_aceita = $3, motivo_recusa = $4, respondida_em = now() where id = $1`,
        [p.id, aceita ? 'aceita' : 'recusada', opcao, motivo]);
      return p.id;
    });
    if (!id) throw new BadRequestException('Esta proposta já foi respondida ou a validade passou. Fale com o escritório.');
    await this.banco.comoSistema(async (c) => {
      const d = (await c.query<{ escritorio_id: string; criado_por: string; titulo: string; pessoa: string }>(
        `select p.escritorio_id, p.criado_por, o.titulo, pe.nome pessoa from app.propostas p
           join app.oportunidades o on o.id = p.oportunidade_id join app.pessoas pe on pe.id = o.pessoa_id where p.id = $1`, [id])).rows[0];
      if (!d) return;
      await this.rel.alertar(c, d.escritorio_id, [d.criado_por], {
        tipo: aceita ? 'proposta_aceita' : 'proposta_recusada', nivel: aceita ? 'alto' : 'medio',
        titulo: `${aceita ? 'Proposta aceita' : 'Proposta recusada'}: ${d.pessoa}`,
        corpo: aceita ? `${d.titulo} — opção ${opcao! + 1}. Falta gerar o contrato e a cobrança.` : `${d.titulo}${motivo ? ` — ${motivo}` : ''}`,
        chave: `proposta:${id}:resposta`,
      });
    });
    return { ok: true, aceita };
  }

  // --- 315: avaliação do atendimento pelo link --------------------------------------------------

  @Get('publico/avaliar/:token')
  async verAvaliacaoAtendimento(@Param('token') token: string) {
    if (!TOKEN.test(token)) throw new NotFoundException('Link inválido.');
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio: string; respondida: boolean }>(
      `select e.nome escritorio, a.respondida_em is not null respondida
         from app.avaliacoes_atendimento a join app.escritorios e on e.id = a.escritorio_id where a.token_hash = $1`,
      [hashToken(token)])).rows[0]);
    if (!r) throw new NotFoundException('Link inválido.');
    return r;
  }

  @Post('publico/avaliar/:token')
  @HttpCode(200)
  async avaliarAtendimento(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    if (!TOKEN.test(token)) throw new NotFoundException('Link inválido.');
    await this.limitar(`avaliar:${token.slice(0, 12)}`, 10, 60);
    const nota = Number(b.nota);
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) throw new BadRequestException('A nota vai de 1 a 5.');
    const ok = await this.banco.comoSistema(async (c) => (await c.query(
      `update app.avaliacoes_atendimento set nota = $2, comentario = $3, respondida_em = now()
        where token_hash = $1 and respondida_em is null`,
      [hashToken(token), nota, texto(b.comentario, 'o comentário', { obrigatorio: false, max: 1000 })])).rowCount);
    if (!ok) throw new BadRequestException('Esta avaliação já foi respondida. Obrigado!');
    // Nota baixa vira alerta para a coordenação olhar a conversa.
    if (nota <= 2) {
      await this.banco.comoSistema(async (c) => {
        const d = (await c.query<{ escritorio_id: string; pessoa: string; conversa_id: string }>(
          `select a.escritorio_id, pe.nome pessoa, a.conversa_id from app.avaliacoes_atendimento a
             join app.pessoas pe on pe.id = a.pessoa_id where a.token_hash = $1`, [hashToken(token)])).rows[0];
        if (!d) return;
        const quem = (await c.query<{ id: string }>(
          `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`, [d.escritorio_id])).rows.map((x) => x.id);
        await this.rel.alertar(c, d.escritorio_id, quem, {
          tipo: 'avaliacao_baixa', nivel: 'alto', titulo: `Atendimento avaliado com ${nota}: ${d.pessoa}`,
          corpo: 'Vale olhar a conversa e ligar para a pessoa.', chave: `avaliacao:${d.conversa_id}`,
        });
      });
    }
    return { ok: true };
  }
  // --- Canal de denúncia (backlog 398) ----------------------------------------------------------
  // Quem denuncia não tem conta e pode ser anônimo. A escrita passa por função do banco, que devolve
  // o protocolo — o único jeito de acompanhar depois sem se identificar.

  @Get('publico/denuncia/:token')
  async verCanalDenuncia(@Param('token') token: string) {
    this.conferirToken(token);
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ v: unknown }>(
      'select portal.canal_denuncia($1) v', [hashToken(token)])).rows[0]?.v);
    if (!r) throw new NotFoundException('Canal não encontrado ou desligado.');
    return r;
  }

  @Post('publico/denuncia/:token')
  @HttpCode(200)
  async denunciar(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    this.conferirToken(token);
    await this.limitar(`denuncia:${token.slice(0, 12)}`, 10, 60);
    const anonima = b.anonima !== false && b.anonima !== 'false';
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ v: { ok: boolean; erro?: string; protocolo?: string } }>(
      'select portal.receber_denuncia($1, $2, $3, $4, $5, $6) v',
      [hashToken(token), anonima,
        texto(b.nome, 'o nome', { obrigatorio: false, max: 160 }),
        texto(b.contato, 'o contato', { obrigatorio: false, max: 200 }),
        typeof b.categoria === 'string' ? b.categoria : 'outro',
        typeof b.relato === 'string' ? b.relato.slice(0, 20_000) : ''])).rows[0]!.v);
    if (!r.ok) throw new BadRequestException(r.erro ?? 'Não deu para registrar.');
    return {
      protocolo: r.protocolo,
      recado: 'Guarde este protocolo: é com ele que você acompanha a apuração, sem precisar se identificar.',
    };
  }

  @Post('publico/denuncia/:token/acompanhar')
  @HttpCode(200)
  async acompanharDenuncia(@Param('token') token: string, @Body() b: Record<string, unknown>) {
    this.conferirToken(token);
    await this.limitar(`denuncia-ac:${token.slice(0, 12)}`, 30, 60);
    const protocolo = typeof b.protocolo === 'string' ? b.protocolo.trim().slice(0, 20) : '';
    if (!/^[A-Za-z0-9]{6,20}$/.test(protocolo)) throw new BadRequestException('Informe o protocolo que você recebeu.');
    const r = await this.banco.comoSistema(async (c) => (await c.query<{ v: unknown }>(
      'select portal.acompanhar_denuncia($1, $2) v', [hashToken(token), protocolo])).rows[0]?.v);
    if (!r) throw new NotFoundException('Protocolo não encontrado neste canal.');
    return r;
  }
}
