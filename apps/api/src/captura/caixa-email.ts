import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Post, Put, UseGuards } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { type ParsedMail, simpleParser } from 'mailparser';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';
import { codigosDoEmail } from '../integracoes/integracoes3.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { texto } from '../validacao.js';

// Intimações por e-mail (backlog 146): alguns tribunais e órgãos ainda mandam intimação por e-mail.
// O escritório aponta uma caixa (IMAP) e os remetentes aceitos (ex.: @tjmg.jus.br); cada e-mail novo
// desses remetentes vira intimação, ligada ao processo pelo número CNJ citado. Só lê: não apaga nem
// marca nada na caixa (o SciAdv lembra o último e-mail lido).

const INTERVALO_MS = Number(process.env.SCIADV_CAIXA_INTERVALO_MS) || 10 * 60 * 1000;

interface ConfigCaixa { escritorio_id: string; host: string; porta: number; tls: boolean; usuario: string; senha_cifrada: string; pasta: string; remetentes: string[]; ultimo_uid: string; ultima_leitura_em: Date | null; processos_por_email: boolean }

import { numerosCnj, remetenteAceito } from './remetentes.js';

export { numerosCnj, remetenteAceito };

const htmlParaTexto = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').trim();

@Injectable()
export class CaixaEmailService {
  private readonly log = new Logger('CaixaEmail');

  constructor(private readonly banco: BancoService) {}

  /** Rotina (vigia): lê as caixas configuradas, cada uma no máximo a cada 10 minutos. */
  async lerPendentes(forcarEscritorio?: string): Promise<number> {
    const caixas = await this.banco.comoSistema(async (c) => (await c.query<ConfigCaixa>(
      `select escritorio_id, host, porta, tls, usuario, senha_cifrada, pasta, remetentes, ultimo_uid::text, ultima_leitura_em, processos_por_email
         from app.config_caixa_intimacoes
        where ativo and ($1::uuid is not null and escritorio_id = $1 or $1::uuid is null and (ultima_leitura_em is null or ultima_leitura_em < now() - $2 * interval '1 millisecond'))`,
      [forcarEscritorio ?? null, INTERVALO_MS])).rows);
    let total = 0;
    for (const cx of caixas) {
      try {
        const n = await this.lerCaixa(cx);
        total += n;
        await this.banco.comoSistema((c) => c.query(
          'update app.config_caixa_intimacoes set ultima_leitura_em = now(), ultimo_erro = null, importadas = importadas + $2 where escritorio_id = $1', [cx.escritorio_id, n]));
      } catch (erro) {
        const msg = (erro as Error).message;
        this.log.warn(`Caixa de intimações: ${msg}`);
        await this.banco.comoSistema((c) => c.query(
          'update app.config_caixa_intimacoes set ultima_leitura_em = now(), ultimo_erro = $2 where escritorio_id = $1', [cx.escritorio_id, msg.slice(0, 300)]));
      }
    }
    return total;
  }

  private async lerCaixa(cx: ConfigCaixa): Promise<number> {
    const cliente = new ImapFlow({
      host: cx.host, port: cx.porta, secure: cx.tls, logger: false,
      auth: { user: cx.usuario, pass: decifrar(cx.senha_cifrada, 'imap') },
      ...(process.env.SCIADV_CAIXA_SEM_TLS === 'sim' ? { doSTARTTLS: false } : {}),
      connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000,
    });
    cliente.on('error', () => undefined);
    await cliente.connect();
    let ultimo = Number(cx.ultimo_uid);
    const mensagens: { uid: number; fonte: Buffer }[] = [];
    const trava = await cliente.getMailboxLock(cx.pasta, { readOnly: true });
    try {
      // Caixa recriada ou migrada de servidor recomeça a numeração (UIDVALIDITY nova): o próximo UID
      // fica abaixo do último que lemos, e sem isto nenhum e-mail novo seria lido nunca mais. Relê do
      // começo; o que já entrou não repete, porque a gravação confere o Message-ID.
      const caixa = cliente.mailbox;
      const proximo = caixa && typeof caixa === 'object' ? Number(caixa.uidNext) : NaN;
      if (Number.isFinite(proximo) && proximo > 0 && proximo <= ultimo) {
        this.log.warn(`Caixa de intimações do escritório ${cx.escritorio_id}: numeração reiniciada no servidor; relendo a pasta.`);
        ultimo = 0;
        await this.banco.comoSistema((c) => c.query('update app.config_caixa_intimacoes set ultimo_uid = 0 where escritorio_id = $1', [cx.escritorio_id]));
      }
      for await (const m of cliente.fetch(`${ultimo + 1}:*`, { uid: true, source: true }, { uid: true })) {
        if (m.uid > ultimo && m.source) mensagens.push({ uid: m.uid, fonte: m.source });
        if (mensagens.length >= 200) break;
      }
    } finally {
      trava.release();
      await cliente.logout().catch(() => undefined);
    }
    let novas = 0;
    let maiorUid = ultimo;
    const salvarProgresso = () => this.banco.comoSistema((c) => c.query(
      'update app.config_caixa_intimacoes set ultimo_uid = greatest(ultimo_uid, $2) where escritorio_id = $1', [cx.escritorio_id, maiorUid]));
    // O progresso é guardado mesmo quando um e-mail falha no meio: sem isso, um erro no 50º de 200
    // fazia a próxima leitura recomeçar do 1º, e o mesmo erro travava a caixa para sempre.
    try {
      for (const m of mensagens.sort((a, b) => a.uid - b.uid)) {
        novas += await this.processarMensagem(cx, m);
        maiorUid = Math.max(maiorUid, m.uid);
      }
    } finally {
      await salvarProgresso();
    }
    return novas;
  }

  /** Um e-mail da caixa: arquiva no processo pelo endereço próprio ou vira intimação. Devolve 1 se entrou intimação. */
  private async processarMensagem(cx: ConfigCaixa, m: { uid: number; fonte: Buffer }): Promise<number> {
    {
      const e = await simpleParser(m.fonte);
      const de = e.from?.value[0]?.address ?? '';
      // E-mail encaminhado para o endereço de um processo (backlog 281): vai para a pasta dele.
      if (cx.processos_por_email) {
        const enderecos = [e.to, e.cc].flatMap((x) => (Array.isArray(x) ? x : x ? [x] : [])).flatMap((a) => a.value.map((v) => v.address ?? ''));
        const entregue = e.headers.get('delivered-to');
        if (typeof entregue === 'string') enderecos.push(entregue);
        const codigos = codigosDoEmail(enderecos, e.subject ?? '');
        if (codigos.length) {
          await this.arquivarNoProcesso(cx.escritorio_id, codigos, e, m.fonte);
          return 0;
        }
      }
      if (!remetenteAceito(de, cx.remetentes)) return 0;
      const corpo = (e.text?.trim() || (typeof e.html === 'string' ? htmlParaTexto(e.html) : '')).slice(0, 200_000);
      const teor = `${e.subject ? `${e.subject}\n\n` : ''}${corpo}`.trim();
      if (!teor) return 0;
      return this.gravar(cx.escritorio_id, { de, assunto: e.subject ?? '', teor, data: e.date ?? new Date(), messageId: e.messageId ?? `uid-${m.uid}` });
    }
  }

  /** Guarda o e-mail (.eml) e cada anexo nos documentos do processo e avisa o responsável. Não repete o mesmo e-mail. */
  private async arquivarNoProcesso(escritorioId: string, codigos: string[], e: ParsedMail, fonte: Buffer): Promise<void> {
    const hashEml = createHash('sha256').update(fonte).digest('hex');
    await this.banco.comoSistema(async (c) => {
      for (const codigo of codigos) {
        const p = (await c.query<{ id: string; responsavel_id: string | null; quem: string }>(
          `select pr.id, pr.responsavel_id, coalesce(pr.responsavel_id, (select u.id from app.usuarios u where u.escritorio_id = $1 and u.ativo and u.papel = 'socio_admin' order by u.criado_em limit 1)) quem
             from app.processos pr where pr.escritorio_id = $1 and pr.codigo_email = $2`, [escritorioId, codigo])).rows[0];
        if (!p) continue;
        if ((await c.query('select 1 from app.documentos where processo_id = $1 and sha256 = $2', [p.id, hashEml])).rowCount) continue;
        const rem = e.from?.value[0];
        const de = rem ? (rem.name ? `${rem.name} <${rem.address}>` : rem.address ?? 'remetente desconhecido') : 'remetente desconhecido';
        const assunto = (e.subject ?? '(sem assunto)').slice(0, 150);
        const guardar = async (nome: string, mime: string, dados: Buffer, tipo: string, descricao: string) => {
          const chave = novaChaveArquivo(escritorioId, nome);
          gravarArquivo(chave, dados);
          await c.query(
            `insert into app.documentos (escritorio_id, processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [escritorioId, p.id, tipo, descricao.slice(0, 300), nome.slice(0, 200), chave, mime, dados.length,
              tipo === 'email' ? hashEml : createHash('sha256').update(dados).digest('hex'), p.quem]);
        };
        const nomeEml = `${assunto.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'email'}.eml`;
        await guardar(nomeEml, 'message/rfc822', fonte, 'email', `E-mail de ${de}: ${assunto}`);
        for (const a of e.attachments.filter((x) => x.contentDisposition !== 'inline' || x.filename).slice(0, 30)) {
          await guardar(a.filename ?? 'anexo', a.contentType || 'application/octet-stream', a.content, 'outro', `Anexo do e-mail "${assunto}"`);
        }
        await c.query('update app.config_caixa_intimacoes set emails_arquivados = emails_arquivados + 1 where escritorio_id = $1', [escritorioId]);
        if (p.quem) {
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
             values ($1, $2, 'informativo', 'email_processo', left($3, 200), $4, $5, $6) on conflict do nothing`,
            [escritorioId, p.quem, `E-mail arquivado no processo: ${assunto}`, `De ${de}, com ${e.attachments.length} anexo(s).`, p.id, `email_processo:${hashEml}:${p.id}`]);
        }
      }
    });
  }

  /** Uma intimação por número CNJ citado (ou uma só, para verificar, se não citar nenhum). */
  private async gravar(escritorioId: string, e: { de: string; assunto: string; teor: string; data: Date; messageId: string }): Promise<number> {
    const numeros = numerosCnj(e.teor);
    return this.banco.comoSistema(async (c) => {
      const data = (await c.query<{ d: string }>(`select ($1::timestamptz at time zone fuso_horario)::date::text d from app.escritorios where id = $2`, [e.data, escritorioId])).rows[0]!.d;
      let n = 0;
      for (const numero of numeros.length ? numeros : [null]) {
        const hash = createHash('sha256').update(`email|${escritorioId}|${e.messageId}|${numero ?? ''}`).digest('hex');
        const fonte = JSON.stringify([{ provedor: 'email', id_externo: e.messageId, de: e.de, recebido_em: new Date().toISOString() }]);
        const pub = await c.query<{ id: string }>(
          `insert into ingest.publicacoes (hash_dedup, numero_cnj, orgao, tipo_comunicacao, data_disponibilizacao, teor, fontes)
           values ($1, $2, $3, 'Intimação por e-mail', $4, $5, $6)
           on conflict (hash_dedup) do update set fontes = ingest.publicacoes.fontes returning id`,
          [hash, numero, e.de, data, e.teor, fonte]);
        const processo = numero
          ? (await c.query<{ id: string }>('select id from app.processos where escritorio_id = $1 and numero_cnj = $2', [escritorioId, numero])).rows[0]?.id ?? null
          : null;
        const r = await c.query(
          `insert into app.intimacoes (escritorio_id, publicacao_id, processo_id, numero_cnj, orgao, tipo_comunicacao, data_disponibilizacao,
                                       teor, criterio_match, status, fontes, origem)
           values ($1, $2, $3, $4, $5, 'Intimação por e-mail', $6, $7, $8, $9, $10, 'email')
           on conflict (escritorio_id, publicacao_id) do nothing returning id`,
          [escritorioId, pub.rows[0]!.id, processo, numero, e.de, data, e.teor, processo ? 'cnj_carteira' : 'incerto', processo ? 'pendente' : 'verificar', fonte]);
        if (r.rowCount) {
          n++;
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, intimacao_id, processo_id, chave_dedup)
             select $1, coalesce((select responsavel_id from app.processos where id = $3::uuid), u.id), 'alto', 'nova_intimacao',
                    'Intimação por e-mail' || coalesce(': ' || app.cnj_formatar($4::text), ''), left($5::text, 300), $2::uuid, $3::uuid, 'email:' || $2::text
               from app.usuarios u where u.escritorio_id = $1 and u.ativo and u.papel = 'socio_admin'
               order by u.criado_em limit 1
             on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [escritorioId, (r.rows[0] as { id: string }).id, processo, numero, e.assunto || e.teor]);
        }
      }
      return n;
    });
  }
}

/** Configuração da caixa de intimações (gestão). A senha fica cifrada. */
@Controller('caixa-intimacoes')
@UseGuards(ContextoGuard)
export class CaixaEmailController {
  constructor(private readonly banco: BancoService, private readonly caixa: CaixaEmailService) {}

  private async gestao(ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, async (c) => exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p));
  }

  @Get()
  async ver(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select host, porta, tls, usuario, pasta, remetentes, ativo, ultima_leitura_em, ultimo_erro, importadas, processos_por_email, emails_arquivados from app.config_caixa_intimacoes`)).rows[0] ?? null);
  }

  @Put()
  async configurar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.gestao(ctx);
    const host = texto(b.host, 'o servidor IMAP', { max: 200 })!;
    if (!/^[A-Za-z0-9.-]{3,200}$/.test(host)) throw new BadRequestException('Servidor IMAP inválido (ex.: imap.gmail.com).');
    const porta = Number(b.porta) || 993;
    const usuario = texto(b.usuario, 'o usuário da caixa', { max: 200 })!;
    const remetentes = String(b.remetentes ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!remetentes.length) throw new BadRequestException('Informe os remetentes aceitos (ex.: @tjmg.jus.br). Sem isso, qualquer e-mail viraria intimação.');
    if (remetentes.some((r) => !/^@?[a-z0-9._%+-]*@?[a-z0-9.-]+\.[a-z]{2,}$/.test(r))) throw new BadRequestException('Remetente inválido: use um endereço ou um domínio (ex.: @tjmg.jus.br).');
    const senha = typeof b.senha === 'string' && b.senha ? b.senha : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ senha_cifrada: string }>('select senha_cifrada from app.config_caixa_intimacoes')).rows[0];
      if (!senha && !atual) throw new BadRequestException('Informe a senha da caixa (de preferência uma senha de aplicativo).');
      await c.query(
        `insert into app.config_caixa_intimacoes (host, porta, tls, usuario, senha_cifrada, pasta, remetentes, ativo, processos_por_email)
         values ($1, $2, $3, $4, $5, $6, $7, true, $8)
         on conflict (escritorio_id) do update set host = excluded.host, porta = excluded.porta, tls = excluded.tls, usuario = excluded.usuario,
                senha_cifrada = excluded.senha_cifrada, pasta = excluded.pasta, remetentes = excluded.remetentes, ativo = true,
                processos_por_email = excluded.processos_por_email,
                ultimo_erro = null, atualizado_em = now(),
                ultimo_uid = case when app.config_caixa_intimacoes.host = excluded.host and app.config_caixa_intimacoes.usuario = excluded.usuario
                                  and app.config_caixa_intimacoes.pasta = excluded.pasta then app.config_caixa_intimacoes.ultimo_uid else 0 end`,
        [host, porta, b.tls !== false && b.tls !== 'false', usuario, senha ? cifrar(senha, 'imap') : atual!.senha_cifrada,
          texto(b.pasta, 'a pasta', { obrigatorio: false, max: 200 }) ?? 'INBOX', remetentes, b.processosPorEmail !== false && b.processosPorEmail !== 'false']);
      return { ok: true };
    });
  }

  /** "Ler agora": lê a caixa na hora e diz quantas intimações entraram (ou o erro). */
  @Post('ler')
  @HttpCode(200)
  async ler(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    const n = await this.caixa.lerPendentes(ctx.escritorioId);
    const s = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ ultimo_erro: string | null }>('select ultimo_erro from app.config_caixa_intimacoes')).rows[0]);
    if (s?.ultimo_erro) throw new BadRequestException(`Não foi possível ler a caixa: ${s.ultimo_erro}`);
    return { importadas: n };
  }

  @Delete()
  async remover(@Contexto() ctx: ContextoRequisicao) {
    await this.gestao(ctx);
    await this.banco.comEscritorio(ctx, (c) => c.query('delete from app.config_caixa_intimacoes'));
    return { ok: true };
  }
}
