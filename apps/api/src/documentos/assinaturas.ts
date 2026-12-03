import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { lerArquivo } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { cifrar, decifrar } from '../cifra.js';
import { data, umDe } from '../validacao.js';
import { salvarDocumento } from './salvar.js';
import { ErroZapSign, statusAssinatura, ZapSign, type DocZap } from './zapsign.js';

// Assinatura eletrônica dos contratos (backlog 79). Pendentes são consultadas a cada 30 minutos
// (SCIADV_ASSINATURAS_INTERVALO_MS): o app do escritório não recebe os avisos da ZapSign pela internet.
const INTERVALO_MS = Number(process.env.SCIADV_ASSINATURAS_INTERVALO_MS) || 30 * 60 * 1000;

type Config = { token: string; ambiente: 'producao' | 'sandbox' };
type Signatario = { nome: string; email: string | null; telefone: string | null; status: string; link: string | null; assinado_em: string | null };

const amigavel = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroZapSign) throw new BadRequestException(erro.message);
    throw erro;
  }
};

/** Token da ZapSign do escritório. Lido pelo sistema: qualquer pessoa da equipe envia para assinatura, só a gestão vê a configuração. */
async function configZap(c: pg.PoolClient, escritorioId: string): Promise<Config | null> {
  const r = (await c.query<{ zapsign_token_cifrado: string | null; ambiente: 'producao' | 'sandbox' }>(
    'select zapsign_token_cifrado, ambiente from app.config_assinatura where escritorio_id = $1', [escritorioId])).rows[0];
  if (!r?.zapsign_token_cifrado) return null;
  try { return { token: decifrar(r.zapsign_token_cifrado, 'zapsign'), ambiente: r.ambiente }; } catch { return null; }
}

const STATUS_SIGNATARIO: Record<string, string> = { new: 'aguardando', 'link-opened': 'abriu o link', signed: 'assinou', refused: 'recusou' };
const signatarios = (doc: DocZap, antes: Signatario[] = []): Signatario[] => doc.signers.map((s, i) => ({
  nome: s.name, email: s.email ?? antes[i]?.email ?? null, telefone: s.phone_number ?? antes[i]?.telefone ?? null,
  status: STATUS_SIGNATARIO[s.status] ?? s.status, link: s.sign_url ?? null, assinado_em: s.signed_at ?? null,
}));

@Injectable()
export class AssinaturasService {
  private readonly log = new Logger('Assinaturas');
  private rodando = false;

  constructor(private readonly banco: BancoService) {}

  /** Consulta as pendentes na ZapSign; assinado traz o PDF assinado para os documentos. */
  async atualizarPendentes(opcoes: { escritorioId?: string; assinaturaId?: string; forcar?: boolean } = {}) {
    if (this.rodando && !opcoes.forcar) return { assinadas: 0 };
    this.rodando = true;
    try {
      const pendentes = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; externo_token: string; cifrado: string; ambiente: 'producao' | 'sandbox' }>(
        `select a.id, a.externo_token, cfg.zapsign_token_cifrado cifrado, cfg.ambiente
           from app.assinaturas a join app.config_assinatura cfg on cfg.escritorio_id = a.escritorio_id and cfg.zapsign_token_cifrado is not null
          where a.status = 'pendente' and a.provedor = 'zapsign' and a.externo_token is not null
            and ($1::uuid is null or a.escritorio_id = $1) and ($2::uuid is null or a.id = $2)
            and ($3 or a.consultado_em is null or a.consultado_em < now() - $4 * interval '1 millisecond')
          order by a.consultado_em nulls first limit 50`,
        [opcoes.escritorioId ?? null, opcoes.assinaturaId ?? null, !!opcoes.forcar, INTERVALO_MS])).rows);
      let assinadas = 0;
      for (const p of pendentes) {
        let doc: DocZap | null = null;
        let pdf: Buffer | null = null;
        try {
          doc = await new ZapSign(decifrar(p.cifrado, 'zapsign'), p.ambiente).documento(p.externo_token);
          if (statusAssinatura(doc.status) === 'assinado' && doc.signed_file) {
            const r = await fetch(doc.signed_file, { signal: AbortSignal.timeout(60_000) });
            if (r.ok) pdf = Buffer.from(await r.arrayBuffer());
          }
        } catch (erro) {
          this.log.warn(`Assinatura ${p.id}: ${(erro as Error).message}`);
        }
        const ok = await this.banco.comoSistema(async (c) => {
          if (!doc) { await c.query('update app.assinaturas set consultado_em = now() where id = $1', [p.id]); return false; }
          const a = (await c.query<{ escritorio_id: string; signatarios: Signatario[]; criado_por: string; processo_id: string | null; pessoa_id: string | null; nome_arquivo: string; descricao: string | null }>(
            `select a.escritorio_id, a.signatarios, a.criado_por, d.processo_id, d.pessoa_id, d.nome_arquivo, d.descricao
               from app.assinaturas a join app.documentos d on d.id = a.documento_id where a.id = $1`, [p.id])).rows[0]!;
          let status = statusAssinatura(doc.status);
          let assinadoId: string | null = null;
          // Assinado mas o PDF não veio: fica pendente e tenta de novo na próxima consulta.
          if (status === 'assinado' && !pdf) status = 'pendente';
          if (status === 'assinado' && pdf) {
            const base = a.nome_arquivo.replace(/\.pdf$/i, '');
            assinadoId = await salvarDocumento(c, {
              escritorioId: a.escritorio_id, processoId: a.processo_id, pessoaId: a.pessoa_id, tipo: 'contrato',
              descricao: `${a.descricao ?? base} (assinado)`, nome: `${base}-assinado.pdf`, mime: 'application/pdf', dados: pdf, enviadoPor: a.criado_por,
            });
          }
          await c.query(
            `update app.assinaturas set status = $2, signatarios = $3, documento_assinado_id = coalesce($4, documento_assinado_id),
                    assinado_em = case when $2 = 'assinado' then coalesce(assinado_em, now()) else assinado_em end, consultado_em = now()
              where id = $1`, [p.id, status, JSON.stringify(signatarios(doc, a.signatarios)), assinadoId]);
          return !!assinadoId;
        });
        if (ok) assinadas++;
      }
      return { assinadas };
    } finally {
      this.rodando = false;
    }
  }
}

const SELECT = `
  select a.id, a.documento_id, d.nome_arquivo documento, d.descricao, a.provedor, a.status, a.signatarios, a.documento_assinado_id,
         a.assinado_em, a.criado_em, u.nome criado_por, d.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, d.pessoa_id, pe.nome cliente
    from app.assinaturas a
    join app.documentos d on d.id = a.documento_id
    left join app.usuarios u on u.id = a.criado_por
    left join app.processos pr on pr.id = d.processo_id
    left join app.pessoas pe on pe.id = d.pessoa_id`;

@Controller()
@UseGuards(ContextoGuard)
export class AssinaturasController {
  constructor(private readonly banco: BancoService, private readonly servico: AssinaturasService) {}

  @Get('assinaturas/config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ zapsign_token_cifrado: string | null; ambiente: string }>('select zapsign_token_cifrado, ambiente from app.config_assinatura')).rows[0];
      let final: string | null = null;
      try { final = r?.zapsign_token_cifrado ? decifrar(r.zapsign_token_cifrado, 'zapsign').slice(-4) : null; } catch { final = null; }
      // Quem não é da gestão só fica sabendo se está ligada (a RLS esconde a linha).
      const ligada = (await c.query<{ ok: boolean }>('select app.assinatura_configurada() ok')).rows[0]!.ok;
      return { zapsign: !!r?.zapsign_token_cifrado, final, ambiente: r?.ambiente ?? 'producao', ligada };
    });
  }

  @Put('assinaturas/config')
  async salvarConfig(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const token = typeof b.token === 'string' ? b.token.trim() : '';
    if (token && !/^[A-Za-z0-9._-]{20,200}$/.test(token)) throw new BadRequestException('Token da ZapSign inválido. Copie o token da API em Configurações › Integração da ZapSign.');
    const ambiente = umDe(b.ambiente, 'o ambiente', ['producao', 'sandbox'] as const, { obrigatorio: false }) ?? 'producao';
    const remover = b.remover === true || b.remover === 'on' || b.remover === 'true';
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador configura a assinatura eletrônica.');
      await c.query(
        `insert into app.config_assinatura (zapsign_token_cifrado, ambiente) values ($1, $2)
         on conflict (escritorio_id) do update set
           zapsign_token_cifrado = case when $3 then null else coalesce(excluded.zapsign_token_cifrado, app.config_assinatura.zapsign_token_cifrado) end,
           ambiente = excluded.ambiente, atualizado_em = now()`,
        [token ? cifrar(token, 'zapsign') : null, ambiente, remover]);
      return { ok: true };
    });
  }

  @Post('assinaturas/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin' && papel !== 'coordenador') throw new ForbiddenException('Somente a gestão testa a conexão.');
    });
    const cfg = await this.banco.comoSistema((c) => configZap(c, ctx.escritorioId));
    if (!cfg) throw new BadRequestException('Cadastre o token da ZapSign antes de testar.');
    await amigavel(() => new ZapSign(cfg.token, cfg.ambiente).testar());
    return { mensagem: `Conexão com a ZapSign (${cfg.ambiente === 'sandbox' ? 'sandbox' : 'produção'}) funcionando.` };
  }

  @Get('assinaturas')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('status') status?: string) {
    const s = umDe(status, 'a situação', ['pendente', 'assinado', 'recusado', 'cancelado'] as const, { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `${SELECT} where ($1::text is null or a.status = $1) order by a.criado_em desc limit 200`, [s])).rows);
  }

  @Get('documentos/:id/assinaturas')
  async doDocumento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(`${SELECT} where a.documento_id = $1 order by a.criado_em desc`, [id])).rows);
  }

  /** Envia o PDF para a ZapSign; cada signatário recebe o link por e-mail (ou o escritório manda pelo WhatsApp). */
  @Post('documentos/:id/assinatura')
  async enviar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lista = Array.isArray(b.signatarios) ? (b.signatarios as Record<string, unknown>[]) : [];
    if (!lista.length || lista.length > 10) throw new BadRequestException('Informe de 1 a 10 signatários.');
    const pessoas = lista.map((s) => {
      const nome = String(s.nome ?? '').trim();
      const email = String(s.email ?? '').trim().toLowerCase() || null;
      const telefone = String(s.telefone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') || null;
      if (nome.length < 3) throw new BadRequestException('Informe o nome completo de cada signatário.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException(`E-mail inválido: ${email}`);
      if (!email && !telefone) throw new BadRequestException(`Informe o e-mail ou o celular de ${nome}.`);
      return { nome, email, telefone };
    });
    const pre = await this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query<{ nome_arquivo: string; descricao: string | null; storage_key: string; mime_type: string }>(
        'select nome_arquivo, descricao, storage_key, mime_type from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
      if (!d) throw new NotFoundException('Documento não encontrado.');
      if ((await c.query("select 1 from app.assinaturas where documento_id = $1 and status = 'pendente'", [id])).rowCount) {
        throw new BadRequestException('Este documento já está aguardando assinatura. Cancele o envio anterior para mandar de novo.');
      }
      return { d };
    });
    const cfg = await this.banco.comoSistema((c) => configZap(c, ctx.escritorioId));
    if (!cfg) throw new BadRequestException('Configure a ZapSign em Configurações › Assinatura eletrônica.');
    const pdf = await lerArquivo(pre.d.storage_key);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('Para assinar, o contrato precisa estar em PDF. No Word, use Arquivo › Salvar como › PDF e envie o PDF.');
    }
    const doc = await amigavel(() => new ZapSign(cfg.token, cfg.ambiente).criar({
      nome: pre.d.descricao ?? pre.d.nome_arquivo, pdf, referencia: id, signatarios: pessoas,
    }));
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.assinaturas (documento_id, provedor, externo_token, signatarios, criado_por, consultado_em)
         values ($1, 'zapsign', $2, $3, app.usuario_atual(), now()) returning id`,
        [id, doc.token, JSON.stringify(signatarios(doc, pessoas.map((p) => ({ ...p, status: '', link: null, assinado_em: null }))))]);
      return (await c.query(`${SELECT} where a.id = $1`, [r.rows[0]!.id])).rows[0];
    });
  }

  /** Contrato assinado fora (papel, cartório, outro serviço): guarda o PDF assinado. */
  @Post('documentos/:id/assinatura/manual')
  async manual(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const assinadoEm = data(b.assinadoEm, 'a data da assinatura')!;
    const pdf = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('Envie o contrato assinado em PDF.');
    if (pdf.length > 50 * 1024 * 1024) throw new BadRequestException('O PDF pode ter no máximo 50 MB.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query<{ processo_id: string | null; pessoa_id: string | null; nome_arquivo: string; descricao: string | null }>(
        'select processo_id, pessoa_id, nome_arquivo, descricao from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
      if (!d) throw new NotFoundException('Documento não encontrado.');
      const base = d.nome_arquivo.replace(/\.(pdf|docx?)$/i, '');
      const assinado = await salvarDocumento(c, {
        escritorioId: ctx.escritorioId, processoId: d.processo_id, pessoaId: d.pessoa_id, tipo: 'contrato',
        descricao: `${d.descricao ?? base} (assinado)`, nome: `${base}-assinado.pdf`, mime: 'application/pdf', dados: pdf, enviadoPor: ctx.usuarioId,
      });
      const r = await c.query<{ id: string }>(
        `insert into app.assinaturas (documento_id, provedor, status, documento_assinado_id, assinado_em, criado_por)
         values ($1, 'manual', 'assinado', $2, $3::date, app.usuario_atual()) returning id`, [id, assinado, assinadoEm]);
      return (await c.query(`${SELECT} where a.id = $1`, [r.rows[0]!.id])).rows[0];
    });
  }

  @Post('assinaturas/:id/atualizar')
  @HttpCode(200)
  async atualizar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.assinaturas where id = $1', [id])).rowCount) throw new NotFoundException('Assinatura não encontrada.');
    });
    await this.servico.atualizarPendentes({ escritorioId: ctx.escritorioId, assinaturaId: id, forcar: true });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(`${SELECT} where a.id = $1`, [id])).rows[0]);
  }

  @Post('assinaturas/:id/cancelar')
  @HttpCode(200)
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const { a } = await this.banco.comEscritorio(ctx, async (c) => {
      const a = (await c.query<{ status: string; externo_token: string | null; provedor: string }>(
        'select status, externo_token, provedor from app.assinaturas where id = $1', [id])).rows[0];
      if (!a) throw new NotFoundException('Assinatura não encontrada.');
      if (a.status !== 'pendente') throw new BadRequestException('Só dá para cancelar o envio que ainda aguarda assinatura.');
      return { a };
    });
    const cfg = await this.banco.comoSistema((c) => configZap(c, ctx.escritorioId));
    if (a.provedor === 'zapsign' && a.externo_token && cfg) await amigavel(() => new ZapSign(cfg.token, cfg.ambiente).excluir(a.externo_token!));
    await this.banco.comEscritorio(ctx, (c) => c.query("update app.assinaturas set status = 'cancelado' where id = $1", [id]));
    return { id, status: 'cancelado' };
  }
}
