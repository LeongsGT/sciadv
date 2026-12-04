import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { guardarArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar } from '../cifra.js';
import { data, inteiro, texto, umDe, uuid } from '../validacao.js';
import { calcularNps, diasAte } from './atendimento.js';
import { camposCliente } from './clientes.controller.js';
import { conflitos } from './contatos.controller.js';
import { RotinasService } from '../infra/rotinas.service.js';
import { hashToken, novoToken, RelacionamentoService } from './relacionamento.service.js';

const CANAIS = ['portal', 'email', 'whatsapp'] as const;
const CANAIS_ATENDIMENTO = ['presencial', 'telefone', 'whatsapp', 'email', 'videochamada', 'outro'] as const;
const canaisDe = (v: unknown) => {
  const lista = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => String(x).trim()).filter(Boolean);
  if (lista.some((x) => !(CANAIS as readonly string[]).includes(x))) throw new BadRequestException('Canal inválido.');
  return lista as (typeof CANAIS)[number][];
};
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/;

/** Clientes, atendimento e comunicação, do lado do escritório (backlog 181 a 190). */
@Controller()
@UseGuards(ContextoGuard)
export class RelacionamentoController {
  constructor(private readonly banco: BancoService, private readonly rel: RelacionamentoService, private readonly rotinas: RotinasService) {}

  private async papel(c: pg.PoolClient) {
    return (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p;
  }

  // --- 181: pré-cadastro ----------------------------------------------------------------------------

  @Post('pre-cadastros')
  async gerarPreCadastro(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome', { obrigatorio: false, max: 200 });
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    const dias = b.validadeDias ? inteiro(b.validadeDias, 'A validade (dias)', { min: 1, max: 90 }) : 15;
    const token = novoToken();
    return this.banco.comEscritorio(ctx, async (c) => {
      if (pessoaId && !(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      const r = (await c.query<{ id: string; expira_em: string }>(
        `insert into app.pre_cadastros (token_hash, nome_sugerido, pessoa_id, expira_em) values ($1, $2, $3, now() + make_interval(days => $4))
         returning id, expira_em`, [hashToken(token), nome, pessoaId, dias])).rows[0]!;
      return { id: r.id, token, expiraEm: r.expira_em };
    });
  }

  @Get('pre-cadastros')
  async preCadastros(@Contexto() ctx: ContextoRequisicao, @Query('status') status?: string) {
    const s = umDe(status, 'a situação', ['aberto', 'enviado', 'aprovado', 'cancelado', 'todos'] as const, { obrigatorio: false }) ?? 'todos';
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.nome_sugerido, p.pessoa_id, pe.nome pessoa, p.status, p.dados->>'nome' nome_enviado, jsonb_array_length(p.arquivos) arquivos,
              p.expira_em, p.enviado_em, p.aprovado_em, p.criado_em, u.nome criado_por, p.expira_em < now() and p.status = 'aberto' vencido
         from app.pre_cadastros p left join app.pessoas pe on pe.id = p.pessoa_id left join app.usuarios u on u.id = p.criado_por
        where ($1 = 'todos' or p.status = $1) order by coalesce(p.enviado_em, p.criado_em) desc limit 200`, [s])).rows);
  }

  @Get('pre-cadastros/:id')
  async preCadastro(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ dados: Record<string, string> | null; [k: string]: unknown }>(
        `select p.id, p.nome_sugerido, p.pessoa_id, pe.nome pessoa, p.status, p.dados, p.arquivos, p.expira_em, p.enviado_em, p.aprovado_em
           from app.pre_cadastros p left join app.pessoas pe on pe.id = p.pessoa_id where p.id = $1`, [id])).rows[0];
      if (!p) throw new NotFoundException('Pré-cadastro não encontrado.');
      const doc = (p.dados?.documento ?? '').replace(/\D/g, '') || null;
      const conflito = p.dados ? await conflitos(c, p.dados.nome ?? null, doc) : { clientes: [], contrarias: [] };
      return { ...p, conflito };
    });
  }

  /** Aprova: cria o cliente (ou atualiza o cliente do link) e guarda os documentos enviados. */
  @Post('pre-cadastros/:id/aprovar')
  async aprovar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ status: string; dados: Record<string, unknown> | null; arquivos: { nome: string; chave: string; mime: string; tamanho: number; sha256: string }[]; pessoa_id: string | null }>(
        'select status, dados, arquivos, pessoa_id from app.pre_cadastros where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Pré-cadastro não encontrado.');
      if (p.status !== 'enviado' || !p.dados) throw new BadRequestException('Só dá para aprovar um pré-cadastro já preenchido pelo cliente.');
      let pessoaId = p.pessoa_id;
      try {
        if (pessoaId) {
          const campos = camposCliente(p.dados, false).filter(([, v]) => v !== null && v !== undefined);
          if (campos.length) await c.query(`update app.pessoas set ${campos.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [pessoaId, ...campos.map(([, v]) => v)]);
        } else {
          const campos = camposCliente(p.dados, true);
          const cols = [...campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
          pessoaId = (await c.query<{ id: string }>(
            `insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
            [...campos.map(([, v]) => v), true, ctx.usuarioId])).rows[0]!.id;
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Já existe um cliente com este CPF/CNPJ. Gere o link a partir da ficha dele para atualizar o cadastro.');
        throw e;
      }
      for (const a of p.arquivos) {
        await c.query(
          `insert into app.documentos (pessoa_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, enviado_pelo_cliente)
           values ($1, 'documento_pessoal', 'Enviado pelo cliente no pré-cadastro', $2, $3, $4, $5, $6, app.usuario_atual(), true)`,
          [pessoaId, a.nome, a.chave, a.mime, a.tamanho, a.sha256]);
      }
      await c.query(`update app.pre_cadastros set status = 'aprovado', pessoa_id = $2, aprovado_em = now(), aprovado_por = app.usuario_atual() where id = $1`, [id, pessoaId]);
      const conflito = await conflitos(c, String(p.dados.nome ?? ''), String(p.dados.documento ?? '').replace(/\D/g, '') || null);
      return { pessoaId, documentos: p.arquivos.length, conflito: conflito.contrarias };
    });
  }

  @Post('pre-cadastros/:id/cancelar')
  @HttpCode(200)
  async cancelarPreCadastro(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.pre_cadastros set status = 'cancelado' where id = $1 and status in ('aberto', 'enviado')`, [id]);
      if (!r.rowCount) throw new BadRequestException('Este pré-cadastro já foi aprovado ou cancelado.');
      return { id };
    });
  }

  // --- 182 e 184: mensagens --------------------------------------------------------------------------

  @Get('clientes/:id/mensagens')
  async mensagens(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoa = (await c.query<{ nome: string; email: string | null; fone: string | null }>(
        'select nome, email, coalesce(whatsapp, telefone) fone from app.pessoas where id = $1', [id])).rows[0];
      if (!pessoa) throw new NotFoundException('Cliente não encontrado.');
      const itens = (await c.query(
        `select m.id, m.canal, m.direcao, m.texto, m.erro, m.lida_em, m.criado_em, m.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome autor
           from app.mensagens_cliente m left join app.usuarios u on u.id = m.autor_id left join app.processos pr on pr.id = m.processo_id
          where m.pessoa_id = $1 order by m.criado_em desc limit 200`, [id])).rows;
      const portal = (await c.query('select 1 from app.portal_acessos where pessoa_id = $1 and revogado_em is null and expira_em > now()', [id])).rowCount;
      const whats = (await c.query('select 1 from app.config_whatsapp where ativo')).rowCount;
      return { pessoa, itens, canais: { portal: !!portal, email: !!pessoa.email, whatsapp: !!pessoa.fone && !!whats } };
    });
  }

  @Post('clientes/:id/mensagens')
  async enviarMensagem(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const textoMsg = texto(b.texto, 'a mensagem', { max: 4000 })!;
    const canais = canaisDe(b.canais ?? 'portal');
    if (!canais.length) throw new BadRequestException('Escolha por onde mandar.');
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      await c.query(`update app.mensagens_cliente set lida_em = now() where pessoa_id = $1 and direcao = 'entrada' and lida_em is null`, [id]);
    });
    const r = await this.rel.enviar(ctx.escritorioId, { pessoaId: id, processoId, autorId: ctx.usuarioId, texto: textoMsg, titulo: 'Mensagem do escritório', canais });
    return { canais: r };
  }

  @Get('mensagens/nao-lidas')
  async naoLidas(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select m.pessoa_id, pe.nome, count(*)::int quantidade, max(m.criado_em) ultima,
              (array_agg(m.texto order by m.criado_em desc))[1] texto, (array_agg(m.canal order by m.criado_em desc))[1] canal
         from app.mensagens_cliente m join app.pessoas pe on pe.id = m.pessoa_id
        where m.direcao = 'entrada' and m.lida_em is null group by m.pessoa_id, pe.nome order by max(m.criado_em) desc`)).rows);
  }

  @Post('clientes/:id/mensagens/lidas')
  @HttpCode(200)
  async marcarLidas(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.mensagens_cliente set lida_em = now() where pessoa_id = $1 and direcao = 'entrada' and lida_em is null`, [id]);
      return { lidas: r.rowCount };
    });
  }

  /** Recebimento do WhatsApp (sócio): segredo do app da Meta e o token de verificação do endereço de avisos. */
  @Get('whatsapp/recebimento')
  async recebimento(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ segredo: boolean; verify_token: string | null }>(
        'select app_secret_cifrado is not null segredo, verify_token from app.config_whatsapp')).rows[0];
      return { configurado: !!r?.segredo && !!r?.verify_token, verifyToken: r?.verify_token ?? null, caminho: `/publico/whatsapp/${ctx.escritorioId}` };
    });
  }

  @Put('whatsapp/recebimento')
  async definirRecebimento(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const segredo = texto(b.appSecret, 'o segredo do app (App Secret)', { max: 200 })!;
    const verify = texto(b.verifyToken, 'o token de verificação', { obrigatorio: false, max: 100 }) ?? novoToken().slice(0, 32);
    if (verify.length < 16) throw new BadRequestException('O token de verificação precisa ter ao menos 16 caracteres.');
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await this.papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador configura o WhatsApp.');
      const r = await c.query('update app.config_whatsapp set app_secret_cifrado = $1, verify_token = $2', [cifrar(segredo, 'whatsapp-app'), verify]);
      if (!r.rowCount) throw new BadRequestException('Configure primeiro o envio pelo WhatsApp (número e token).');
      return { verifyToken: verify, caminho: `/publico/whatsapp/${ctx.escritorioId}` };
    });
  }

  // --- 183: avisos de andamento ----------------------------------------------------------------------

  @Get('avisos-cliente')
  async avisos(@Contexto() ctx: ContextoRequisicao, @Query('status') status?: string, @Query('processoId') processoId?: string) {
    const s = umDe(status, 'a situação', ['rascunho', 'enviado', 'descartado', 'todos'] as const, { obrigatorio: false }) ?? 'rascunho';
    const p = uuid(processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select av.id, av.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, av.pessoa_id, pe.nome cliente, av.marco, av.texto, av.status,
              av.canais, av.pedir_avaliacao, av.criado_em, av.decidido_em, u.nome decidido_por, a.descricao andamento,
              pe.email is not null tem_email, coalesce(pe.whatsapp, pe.telefone) is not null tem_whatsapp
         from app.avisos_cliente av join app.processos pr on pr.id = av.processo_id join app.pessoas pe on pe.id = av.pessoa_id
         left join app.andamentos a on a.id = av.andamento_id left join app.usuarios u on u.id = av.decidido_por
        where ($1 = 'todos' or av.status = $1) and ($2::uuid is null or av.processo_id = $2)
        order by av.criado_em desc limit 200`, [s, p])).rows);
  }

  /** "Procurar agora": roda a rotina que prepara os avisos (normalmente a cada 5 minutos). */
  @Post('avisos-cliente/verificar')
  @HttpCode(200)
  async verificarAvisos() {
    return { novos: (await this.rotinas.executarAgora('avisos_cliente', () => this.rel.prepararAvisos())) ?? 0 };
  }

  @Post('processos/:id/avisos-cliente')
  async novoAviso(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const textoAviso = texto(b.texto, 'o texto do aviso', { max: 3000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const pessoa = uuid(b.pessoaId, 'o cliente', { obrigatorio: false }) ?? (await c.query<{ p: string }>(
        'select pessoa_id p from app.processo_partes where processo_id = $1 and eh_cliente and pessoa_id is not null order by nome limit 1', [id])).rows[0]?.p;
      if (!pessoa) throw new BadRequestException('O processo não tem cliente cadastrado.');
      return (await c.query<{ id: string }>(
        `insert into app.avisos_cliente (processo_id, pessoa_id, marco, texto) values ($1, $2, 'manual', $3) returning id`, [id, pessoa, textoAviso])).rows[0]!;
    });
  }

  /** Aprova e manda (o advogado pode ajustar o texto); com "pedir avaliação", segue o link da pesquisa. */
  @Post('avisos-cliente/:id/enviar')
  async enviarAviso(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const textoFinal = texto(b.texto, 'o texto do aviso', { obrigatorio: false, max: 3000 });
    const canais = canaisDe(b.canais ?? 'portal');
    if (!canais.length) throw new BadRequestException('Escolha por onde mandar.');
    const pedir = b.pedirAvaliacao === true || b.pedirAvaliacao === 'on';
    const av = await this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ processo_id: string; pessoa_id: string; texto: string; status: string; marco: string }>(
        'select processo_id, pessoa_id, texto, status, marco from app.avisos_cliente where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Aviso não encontrado.');
      if (a.status !== 'rascunho') throw new BadRequestException('Este aviso já foi enviado ou descartado.');
      await c.query(`update app.avisos_cliente set status = 'enviado', texto = $2, canais = $3, pedir_avaliacao = $4, decidido_por = app.usuario_atual(), decidido_em = now() where id = $1`,
        [id, textoFinal ?? a.texto, canais, pedir]);
      return { ...a, texto: textoFinal ?? a.texto };
    });
    let mensagem = av.texto;
    if (pedir) {
      const link = await this.criarNps(ctx, av.pessoa_id, av.processo_id, av.marco);
      mensagem += `\n\nSua opinião ajuda a melhorar o atendimento. Leva 10 segundos: ${link}`;
    }
    const r = await this.rel.enviar(ctx.escritorioId, { pessoaId: av.pessoa_id, processoId: av.processo_id, autorId: ctx.usuarioId, texto: mensagem, titulo: 'Novidade no seu processo', canais });
    return { id, canais: r };
  }

  @Post('avisos-cliente/:id/descartar')
  @HttpCode(200)
  async descartar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.avisos_cliente set status = 'descartado', decidido_por = app.usuario_atual(), decidido_em = now() where id = $1 and status = 'rascunho'`, [id]);
      if (!r.rowCount) throw new BadRequestException('Este aviso já foi enviado ou descartado.');
      return { id };
    });
  }

  // --- 185: NPS --------------------------------------------------------------------------------------

  private async criarNps(ctx: ContextoRequisicao, pessoaId: string, processoId: string | null, marco: string | null): Promise<string> {
    const token = novoToken();
    await this.banco.comEscritorio(ctx, (c) => c.query(
      'insert into app.pesquisas_nps (pessoa_id, processo_id, marco, token_hash, criado_por) values ($1, $2, $3, $4, app.usuario_atual())',
      [pessoaId, processoId, marco, hashToken(token)]));
    return `${await this.rel.enderecoPublico(ctx.escritorioId)}/avaliar/${token}`;
  }

  @Post('clientes/:id/nps')
  async pedirAvaliacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const canais = canaisDe(b.canais ?? 'portal');
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1 and eh_cliente', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      if ((await c.query(`select 1 from app.pesquisas_nps where pessoa_id = $1 and enviada_em > now() - interval '30 days'`, [id])).rowCount) {
        throw new BadRequestException('Este cliente já recebeu uma pesquisa nos últimos 30 dias.');
      }
    });
    const link = await this.criarNps(ctx, id, processoId, 'manual');
    const r = canais.length ? await this.rel.enviar(ctx.escritorioId, {
      pessoaId: id, processoId, autorId: ctx.usuarioId, titulo: 'Como foi nosso atendimento?',
      texto: `Gostaríamos de saber como foi o nosso atendimento. De 0 a 10, quanto você nos recomendaria? Leva 10 segundos: ${link}`, canais,
    }) : [];
    return { link, canais: r };
  }

  @Get('nps')
  async nps(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(730, Math.max(7, Number(dias) || 180));
    return this.banco.comEscritorio(ctx, async (c) => {
      const respostas = (await c.query<{ nota: number; comentario: string | null; respondida_em: string; cliente: string; pessoa_id: string; numero_cnj: string | null; marco: string | null }>(
        `select n.nota, n.comentario, n.respondida_em, pe.nome cliente, n.pessoa_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, n.marco
           from app.pesquisas_nps n join app.pessoas pe on pe.id = n.pessoa_id left join app.processos pr on pr.id = n.processo_id
          where n.respondida_em > now() - make_interval(days => $1) order by n.respondida_em desc`, [janela])).rows;
      const enviadas = (await c.query<{ n: number }>('select count(*)::int n from app.pesquisas_nps where enviada_em > now() - make_interval(days => $1)', [janela])).rows[0]!.n;
      return { janela, enviadas, ...calcularNps(respostas.map((r) => r.nota)), respostas: respostas.slice(0, 100) };
    });
  }

  // --- 186: aniversários e datas ---------------------------------------------------------------------

  @Get('aniversariantes')
  async aniversariantes(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(365, Math.max(1, Number(dias) || 30));
    return this.banco.comEscritorio(ctx, async (c) => {
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const linhas = (await c.query<{ pessoa_id: string; nome: string; titulo: string; data: string; anual: boolean; email: string | null; fone: string | null }>(
        `select pe.id pessoa_id, pe.nome, 'Aniversário' titulo, pe.nascimento::text data, true anual, pe.email, coalesce(pe.whatsapp, pe.telefone) fone
           from app.pessoas pe where pe.eh_cliente and pe.ativo and pe.nascimento is not null
         union all
         select d.pessoa_id, pe.nome, d.titulo, d.data::text, d.anual, pe.email, coalesce(pe.whatsapp, pe.telefone)
           from app.datas_cliente d join app.pessoas pe on pe.id = d.pessoa_id where pe.ativo`)).rows;
      return linhas.map((l) => {
        const prox = l.anual ? diasAte(hoje, l.data) : { dias: Math.round((Date.parse(`${l.data}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000), proxima: l.data };
        const idade = l.titulo === 'Aniversário' ? Number(prox.proxima.slice(0, 4)) - Number(l.data.slice(0, 4)) : null;
        return { ...l, ...prox, idade };
      }).filter((l) => l.dias >= 0 && l.dias <= janela).sort((a, b) => a.dias - b.dias || a.nome.localeCompare(b.nome));
    });
  }

  @Get('clientes/:id/datas')
  async datas(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      'select id, titulo, data::text data, anual from app.datas_cliente where pessoa_id = $1 order by to_char(data, \'MM-DD\')', [id])).rows);
  }

  @Post('clientes/:id/datas')
  async novaData(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o que é a data', { max: 120 })!;
    const d = data(b.data, 'a data')!;
    const anual = b.anual !== false && b.anual !== 'false';
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>(
      'insert into app.datas_cliente (pessoa_id, titulo, data, anual) values ($1, $2, $3, $4) returning id', [id, titulo, d, anual])).rows[0]!);
  }

  @Delete('datas-cliente/:id')
  async apagarData(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query('delete from app.datas_cliente where id = $1', [id]);
      return { id };
    });
  }

  // --- 187 e 188: agenda aberta e página pública --------------------------------------------------------

  @Get('agenda-publica/minha')
  async minhaAgenda(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query('select ativa, titulo, duracao_min, dias_semana, hora_inicio::text hora_inicio, hora_fim::text hora_fim, antecedencia_horas, janela_dias, modalidade from app.agenda_publica where usuario_id = app.usuario_atual()')).rows[0];
      const slug = (await c.query<{ s: string | null }>(`select pagina_publica->>'slug' s from app.escritorios where id = app.tenant_atual()`)).rows[0]?.s ?? null;
      return { agenda: a ?? null, slug, usuarioId: ctx.usuarioId };
    });
  }

  @Put('agenda-publica/minha')
  async definirAgenda(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const hora = (v: unknown, campo: string) => {
      const s = typeof v === 'string' ? v.slice(0, 5) : '';
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new BadRequestException(`Horário inválido em ${campo}.`);
      return s;
    };
    const dias = (Array.isArray(b.diasSemana) ? b.diasSemana : String(b.diasSemana ?? '').split(',')).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (!dias.length) throw new BadRequestException('Escolha ao menos um dia da semana.');
    const ini = hora(b.horaInicio, 'início');
    const fim = hora(b.horaFim, 'fim');
    if (fim <= ini) throw new BadRequestException('O fim precisa ser depois do início.');
    const valores = [b.ativa === true || b.ativa === 'on', texto(b.titulo, 'o título', { obrigatorio: false, max: 80 }) ?? 'Atendimento',
      inteiro(b.duracaoMin ?? 60, 'A duração (minutos)', { min: 15, max: 240 }), [...new Set(dias)], ini, fim,
      inteiro(b.antecedenciaHoras ?? 24, 'A antecedência (horas)', { min: 0, max: 720 }), inteiro(b.janelaDias ?? 30, 'A janela (dias)', { min: 1, max: 120 }),
      umDe(b.modalidade ?? 'virtual', 'a modalidade', ['presencial', 'virtual', 'hibrida'] as const)];
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.agenda_publica (usuario_id, ativa, titulo, duracao_min, dias_semana, hora_inicio, hora_fim, antecedencia_horas, janela_dias, modalidade)
         values (app.usuario_atual(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (usuario_id) do update set ativa = excluded.ativa, titulo = excluded.titulo, duracao_min = excluded.duracao_min, dias_semana = excluded.dias_semana,
           hora_inicio = excluded.hora_inicio, hora_fim = excluded.hora_fim, antecedencia_horas = excluded.antecedencia_horas, janela_dias = excluded.janela_dias, modalidade = excluded.modalidade`,
        valores);
      return { ok: true };
    });
  }

  @Get('pagina-publica')
  async paginaPublica(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ p: unknown }>('select pagina_publica p from app.escritorios where id = app.tenant_atual()')).rows[0]!.p ?? { ativa: false });
  }

  @Put('pagina-publica')
  async definirPagina(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const slug = texto(b.slug, 'o endereço da página', { max: 50 })!.toLowerCase();
    if (!SLUG.test(slug)) throw new BadRequestException('O endereço usa só letras minúsculas, números e hífen (ex.: andrade-lima).');
    const endereco = texto(b.endereco, 'o endereço público do SciAdv', { obrigatorio: false, max: 200 });
    if (endereco && !/^https?:\/\/[^\s/]+(\/.*)?$/.test(endereco)) throw new BadRequestException('O endereço público precisa começar com https://.');
    const pagina = {
      ativa: b.ativa === true || b.ativa === 'on', slug, endereco: endereco?.replace(/\/$/, '') ?? null,
      apresentacao: texto(b.apresentacao, 'a apresentação', { obrigatorio: false, max: 1500 }),
      areas: texto(b.areas, 'as áreas', { obrigatorio: false, max: 300 }),
    };
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await this.papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador muda a página do escritório.');
      try {
        await c.query('update app.escritorios set pagina_publica = $1 where id = app.tenant_atual()', [JSON.stringify(pagina)]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new BadRequestException('Esse endereço já é usado por outro escritório.');
        throw e;
      }
      return pagina;
    });
  }

  // --- 190: atendimento gravado ---------------------------------------------------------------------------

  @Post('clientes/:id/atendimentos/gravacao')
  async gravacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    if (b.consentimento !== true && b.consentimento !== 'on') throw new BadRequestException('Registre que o cliente concordou com a gravação.');
    const como = umDe(b.comoConsentiu ?? 'verbal_gravado', 'como o cliente concordou', ['verbal_gravado', 'por_escrito', 'mensagem'] as const)!;
    const canal = umDe(b.canal ?? 'presencial', 'o canal', CANAIS_ATENDIMENTO)!;
    const resumo = texto(b.resumo, 'o resumo do atendimento', { max: 5000 })!;
    const transcricao = texto(b.transcricao, 'a transcrição', { obrigatorio: false, max: 200_000 });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const temAudio = typeof b.arquivoBase64 === 'string' && b.arquivoBase64.length > 0;
    if (temAudio && !/^(audio|video)\/(webm|ogg|mp4|mpeg|wav|x-m4a|mp3)/.test(String(b.mime ?? ''))) throw new BadRequestException('A gravação precisa ser um arquivo de áudio.');
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      let documentoId: string | null = null;
      if (temAudio) {
        const arq = guardarArquivo(ctx.escritorioId, { ...b, arquivoNome: b.arquivoNome ?? `Gravação do atendimento.${String(b.mime).includes('mp4') ? 'm4a' : 'webm'}` }, 'a gravação');
        documentoId = (await c.query<{ id: string }>(
          `insert into app.documentos (pessoa_id, processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por, texto, texto_status, texto_extraido_em)
           values ($1, $2, 'outro', 'Gravação de atendimento (com consentimento)', $3, $4, $5, $6, $7, app.usuario_atual(), $8, case when $8::text is null then 'nao_suportado' else 'extraido' end, now()) returning id`,
          [id, processoId, arq.nome, arq.chave, arq.mime, arq.tamanho, arq.sha256, transcricao])).rows[0]!.id;
      }
      const consentimento = { em: new Date().toISOString(), por: ctx.usuarioId, como };
      const a = (await c.query<{ id: string }>(
        `insert into app.atendimentos (pessoa_id, processo_id, canal, resumo, atendido_por, gravacao_documento_id, transcricao, consentimento)
         values ($1, $2, $3, $4, app.usuario_atual(), $5, $6, $7) returning id`,
        [id, processoId, canal, resumo, documentoId, transcricao, JSON.stringify(consentimento)])).rows[0]!;
      return { id: a.id, documentoId };
    });
  }
}

