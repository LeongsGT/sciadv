import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { config } from '../config.js';
import { WhatsappService } from '../alertas/plantao.js';
import { EmailService } from '../notificacoes/email.service.js';
import { diasAte, marcoDoAndamento, textoAviso } from './atendimento.js';
import { garantirConversa, registrarEntrada, registrarSaida } from '../atendimento/conversas.js';
import { camposDoCorpo, type CampoModelo, parametrosDoModelo, previaDoModelo } from '../atendimento/atendimento.js';

const WHATSAPP_URL = () => process.env.SCIADV_WHATSAPP_URL ?? 'https://graph.facebook.com/v21.0';
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const novoToken = () => randomBytes(32).toString('base64url');
const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const numeroWhats = (v: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  const n = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return /^55\d{10,11}$/.test(n) ? n : null;
};

/**
 * Comunicação com o cliente (backlog 182 a 186): mensagens pelo portal, e-mail e WhatsApp,
 * alertas para quem cuida do cliente e as rotinas que preparam avisos de andamento e lembram
 * aniversários e datas importantes.
 */
@Injectable()
export class RelacionamentoService {
  private readonly log = new Logger('Relacionamento');

  constructor(private readonly banco: BancoService, private readonly email: EmailService, private readonly whats: WhatsappService) {}

  /** Endereço da página pública (para os links nas mensagens): o configurado pelo escritório ou o do próprio app. */
  async enderecoPublico(escritorioId: string): Promise<string> {
    const p = await this.banco.comoSistema(async (c) => (await c.query<{ e: string | null }>(
      `select pagina_publica->>'endereco' e from app.escritorios where id = $1`, [escritorioId])).rows[0]?.e);
    return (p || config.origemWeb).replace(/\/$/, '');
  }

  /** Quem é avisado sobre um cliente: o responsável pelo processo, quem cadastrou o cliente ou, sem eles, os sócios. */
  async destinatarios(c: pg.PoolClient, escritorioId: string, pessoaId: string, processoId?: string | null): Promise<string[]> {
    const r = (await c.query<{ id: string }>(
      `select distinct u.id from app.usuarios u
        where u.escritorio_id = $1 and u.ativo and (
              u.id = (select responsavel_id from app.processos where id = $3)
           or u.id = (select criado_por from app.pessoas where id = $2)
           or u.id in (select pr.responsavel_id from app.processos pr join app.processo_partes pp on pp.processo_id = pr.id
                        where pp.pessoa_id = $2 and pp.eh_cliente and pr.status = 'ativo'))`, [escritorioId, pessoaId, processoId ?? null])).rows;
    if (r.length) return r.map((x) => x.id);
    return (await c.query<{ id: string }>(`select id from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin'`, [escritorioId])).rows.map((x) => x.id);
  }

  /** Alerta no SciAdv (sino e celular), sem repetir a mesma chave. */
  async alertar(c: pg.PoolClient, escritorioId: string, usuarios: string[], a: { tipo: string; titulo: string; corpo: string; chave: string; processoId?: string | null; nivel?: string }) {
    for (const u of usuarios) {
      await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [escritorioId, u, a.nivel ?? 'medio', a.tipo, a.titulo.slice(0, 200), a.corpo.slice(0, 1000), a.processoId ?? null, a.chave]);
    }
  }

  // --- Envio -----------------------------------------------------------------------------------

  /** Texto livre no WhatsApp (só vale até 24h depois da última mensagem do cliente; fora disso, o modelo aprovado). */
  private async whatsTexto(cfg: { token: string; telefoneId: string }, para: string, texto: string): Promise<string | null> {
    const r = await fetch(`${WHATSAPP_URL()}/${cfg.telefoneId}/messages`, {
      method: 'POST', headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: para, type: 'text', text: { body: texto.slice(0, 4000) } }),
      signal: AbortSignal.timeout(20_000),
    }).catch((e: Error) => { throw new Error(`Sem conexão com o WhatsApp: ${e.message}`); });
    const j = (await r.json().catch(() => null)) as { messages?: { id: string }[]; error?: { message?: string } } | null;
    if (!r.ok) throw new Error(`O WhatsApp recusou: ${j?.error?.message ?? `HTTP ${r.status}`}`);
    return j?.messages?.[0]?.id ?? null;
  }

  /**
   * Manda uma mensagem ao cliente pelos canais pedidos e guarda cada envio no histórico. O portal
   * sempre guarda (o cliente lê ao abrir o link). Fora conexão: lê, fecha, envia e grava.
   */
  async enviar(escritorioId: string, o: { pessoaId: string; processoId?: string | null; autorId: string | null; texto: string; titulo: string; canais: ('portal' | 'email' | 'whatsapp')[]; conversaId?: string | null }) {
    const d = await this.banco.comoSistema(async (c) => (await c.query<{
      email: string | null; fone: string | null; escritorio: string; token: string | null; telefone_id: string | null; modelo: string | null; idioma: string | null;
      ultima_entrada: string | null; email_ok: boolean;
    }>(
      `select pe.email, coalesce(pe.whatsapp, pe.telefone) fone, e.nome escritorio, w.token_cifrado token, w.telefone_id, w.modelo, w.idioma,
              (select max(m.criado_em)::text from app.mensagens_cliente m where m.pessoa_id = pe.id and m.canal = 'whatsapp' and m.direcao = 'entrada') ultima_entrada,
              exists (select 1 from app.config_email ce where ce.escritorio_id = e.id and ce.ativo) email_ok
         from app.pessoas pe join app.escritorios e on e.id = pe.escritorio_id
         left join app.config_whatsapp w on w.escritorio_id = e.id and w.ativo
        where pe.id = $1 and pe.escritorio_id = $2`, [o.pessoaId, escritorioId])).rows[0]);
    if (!d) throw new Error('Cliente não encontrado.');
    const resultado: { canal: string; ok: boolean; erro?: string }[] = [];
    const registros: { canal: string; externo: string | null; erro: string | null }[] = [];
    for (const canal of new Set(o.canais)) {
      let externo: string | null = null;
      let erro: string | null = null;
      try {
        if (canal === 'email') {
          if (!d.email) throw new Error('o cliente não tem e-mail cadastrado');
          if (!d.email_ok) throw new Error('o e-mail do escritório não está configurado');
          await this.email.enviar(escritorioId, d.email, `${o.titulo} · ${d.escritorio}`, o.texto,
            `<p>${escapar(o.texto).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`);
        } else if (canal === 'whatsapp') {
          const fone = numeroWhats(d.fone);
          if (!fone) throw new Error('o cliente não tem WhatsApp cadastrado');
          if (!d.token || !d.telefone_id) throw new Error('o WhatsApp do escritório não está configurado');
          const cfg = { token: decifrar(d.token, 'whatsapp'), telefoneId: d.telefone_id };
          const janela = d.ultima_entrada && Date.now() - Date.parse(d.ultima_entrada) < 23.5 * 3_600_000;
          if (janela) externo = await this.whatsTexto(cfg, fone, o.texto);
          else await this.whats.enviar({ ...cfg, modelo: d.modelo!, idioma: d.idioma! }, fone, o.titulo, o.texto);
        }
      } catch (e) {
        erro = (e as Error).message.slice(0, 500);
      }
      resultado.push({ canal, ok: !erro, ...(erro ? { erro } : {}) });
      registros.push({ canal, externo, erro });
    }
    await this.banco.comoSistema(async (c) => {
      for (const r of registros) {
        await registrarSaida(c, escritorioId, {
          pessoaId: o.pessoaId, processoId: o.processoId ?? null, canal: r.canal as 'portal' | 'email' | 'whatsapp',
          texto: o.texto, autorId: o.autorId, externoId: r.externo, erro: r.erro,
          // A conversa recebida vale só quando o envio é de um canal: com vários, cada canal tem a sua.
          conversaId: o.canais.length === 1 ? o.conversaId ?? null : null, assunto: o.titulo,
        });
      }
    });
    return resultado;
  }

  /**
   * Envio por modelo aprovado pela Meta (backlog 303). É o único caminho quando a pessoa não
   * escreve há mais de 24 horas: o modelo é cadastrado em Configurações, com o que cada campo
   * significa, e aqui os campos são preenchidos com os dados do cliente e do processo.
   */
  async enviarModelo(escritorioId: string, o: { pessoaId: string; modeloId: string; livres?: string[]; processoId?: string | null; autorId: string | null; conversaId?: string | null }) {
    const d = await this.banco.comoSistema(async (c) => (await c.query<{
      nome: string; idioma: string; corpo: string; campos: string[]; rotulo: string;
      cliente: string; fone: string | null; escritorio: string; token: string | null; telefone_id: string | null; numero: string | null;
    }>(
      `select mo.nome, mo.idioma, mo.corpo, mo.campos::text[] campos, mo.rotulo,
              pe.nome cliente, coalesce(pe.whatsapp, pe.telefone) fone, e.nome escritorio,
              w.token_cifrado token, w.telefone_id, app.cnj_formatar(pr.numero_cnj) numero
         from app.modelos_whatsapp mo
         join app.escritorios e on e.id = mo.escritorio_id
         join app.pessoas pe on pe.id = $2 and pe.escritorio_id = mo.escritorio_id
         left join app.processos pr on pr.id = $3 and pr.escritorio_id = mo.escritorio_id
         left join app.config_whatsapp w on w.escritorio_id = mo.escritorio_id and w.ativo
        where mo.id = $1 and mo.escritorio_id = $4 and mo.ativo`,
      [o.modeloId, o.pessoaId, o.processoId ?? null, escritorioId])).rows[0]);
    if (!d) throw new Error('Modelo não encontrado ou desligado.');
    if (!d.token || !d.telefone_id) throw new Error('O WhatsApp do escritório não está configurado.');
    const fone = numeroWhats(d.fone);
    if (!fone) throw new Error('A pessoa não tem WhatsApp cadastrado.');
    if (camposDoCorpo(d.corpo) !== d.campos.length) {
      throw new Error(`O modelo "${d.rotulo}" espera ${camposDoCorpo(d.corpo)} campo(s), mas estão cadastrados ${d.campos.length}. Corrija em Configurações.`);
    }
    const parametros = parametrosDoModelo(d.campos as CampoModelo[], {
      cliente: d.cliente, escritorio: d.escritorio, processo: d.numero ?? '', data: new Date().toLocaleDateString('pt-BR'),
      titulo: d.rotulo, livres: o.livres ?? [],
    });
    const externo = await this.whats.enviarModelo({ token: decifrar(d.token, 'whatsapp'), telefoneId: d.telefone_id }, fone, d.nome, d.idioma, parametros);
    const texto = previaDoModelo(d.corpo, parametros);
    await this.banco.comoSistema((c) => registrarSaida(c, escritorioId, {
      pessoaId: o.pessoaId, processoId: o.processoId ?? null, canal: 'whatsapp', texto, autorId: o.autorId,
      externoId: externo, conversaId: o.conversaId ?? null, assunto: d.rotulo,
    }));
    return { enviado: true, texto };
  }

  // --- WhatsApp: mensagens recebidas ----------------------------------------------------------------

  /** Confere a assinatura do aviso da Meta (HMAC-SHA256 do corpo com o segredo do app). */
  async conferirAssinatura(escritorioId: string, corpo: Buffer, assinatura: string | undefined): Promise<boolean> {
    const segredo = await this.banco.comoSistema(async (c) => (await c.query<{ s: string | null }>(
      'select app_secret_cifrado s from app.config_whatsapp where escritorio_id = $1 and ativo', [escritorioId])).rows[0]?.s);
    if (!segredo || !assinatura?.startsWith('sha256=')) return false;
    let chave: string;
    try {
      chave = decifrar(segredo, 'whatsapp-app');
    } catch {
      return false;
    }
    const esperado = Buffer.from(createHmac('sha256', chave).update(corpo).digest('hex'));
    const recebido = Buffer.from(assinatura.slice(7));
    return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
  }

  async verifyToken(escritorioId: string): Promise<string | null> {
    return this.banco.comoSistema(async (c) => (await c.query<{ v: string | null }>(
      'select verify_token v from app.config_whatsapp where escritorio_id = $1 and ativo', [escritorioId])).rows[0]?.v ?? null);
  }

  /** Guarda as mensagens de texto recebidas no histórico do cliente (pelo número) e avisa quem cuida dele. */
  async receberWhatsapp(escritorioId: string, corpo: unknown): Promise<number> {
    const msgs: { id: string; de: string; texto: string }[] = [];
    for (const e of (corpo as { entry?: { changes?: { value?: { messages?: { id: string; from: string; type: string; text?: { body?: string }; button?: { text?: string } }[] } }[] }[] })?.entry ?? []) {
      for (const ch of e.changes ?? []) {
        for (const m of ch.value?.messages ?? []) {
          const texto = m.text?.body ?? m.button?.text ?? (m.type !== 'text' ? `[${m.type} recebido pelo WhatsApp: abra o WhatsApp para ver]` : '');
          if (m.id && m.from && texto) msgs.push({ id: m.id, de: m.from.replace(/\D/g, ''), texto });
        }
      }
    }
    let n = 0;
    for (const m of msgs) {
      await this.banco.comoSistema(async (c) => {
        // O número do WhatsApp pode vir com ou sem o 9 extra: compara os 8 últimos dígitos e o DDD.
        let pessoa = (await c.query<{ id: string; nome: string; eh_cliente: boolean }>(
          `select id, nome, eh_cliente from app.pessoas where escritorio_id = $1 and ativo
              and right(regexp_replace(coalesce(whatsapp, telefone, ''), '\\D', '', 'g'), 8) = right($2, 8)
              and substr(regexp_replace(coalesce(whatsapp, telefone, ''), '\\D', '', 'g'), 1, 2) = substr(regexp_replace($2, '^55', ''), 1, 2)
            order by eh_cliente desc limit 1`, [escritorioId, m.de])).rows[0];
        // 301 e 305: número que ninguém conhece é gente procurando o escritório, não lixo. Nasce
        // contato e oportunidade no funil, para a conversa ter dono e não morrer na caixa.
        let lead: string | null = null;
        if (!pessoa) {
          const fone = m.de.replace(/^55/, '');
          pessoa = (await c.query<{ id: string; nome: string; eh_cliente: boolean }>(
            `insert into app.pessoas (escritorio_id, tipo, nome, telefone, whatsapp, eh_cliente, criado_por)
             values ($1, 'fisica', $2, $3, $3, false,
                     (select id from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin' order by criado_em limit 1))
             returning id, nome, eh_cliente`,
            [escritorioId, `Contato do WhatsApp ${fone.slice(0, 2)}-${fone.slice(2)}`, fone])).rows[0]!;
          lead = (await c.query<{ id: string }>(
            `insert into app.oportunidades (escritorio_id, pessoa_id, titulo, origem, origem_detalhe, criado_por)
             values ($1, $2, 'Contato pelo WhatsApp', 'outro', jsonb_build_object('canal', 'whatsapp', 'numero', $3::text),
                     (select id from app.usuarios where escritorio_id = $1 and ativo and papel = 'socio_admin' order by criado_em limit 1))
             returning id`, [escritorioId, pessoa.id, m.de])).rows[0]?.id ?? null;
        } else {
          lead = (await c.query<{ id: string }>(
            `select id from app.oportunidades where escritorio_id = $1 and pessoa_id = $2 and etapa in ('lead', 'proposta')
              order by atualizado_em desc limit 1`, [escritorioId, pessoa.id])).rows[0]?.id ?? null;
        }
        const conv = await garantirConversa(c, escritorioId, {
          pessoaId: pessoa.id, canal: 'whatsapp', oportunidadeId: lead, assunto: pessoa.eh_cliente ? null : 'Primeiro contato',
        });
        const r = await registrarEntrada(c, escritorioId, {
          pessoaId: pessoa.id, canal: 'whatsapp', texto: m.texto, externoId: m.id, conversaId: conv.id,
        });
        if (!r.mensagemId) return;
        n++;
        // Mensagem de cliente avisa quem cuida dele; de quem não é cliente, quem está no rodízio.
        const doRodizio = pessoa.eh_cliente ? [] : (await c.query<{ id: string }>(
          `select id from app.usuarios where escritorio_id = $1 and ativo and recebe_leads`, [escritorioId])).rows.map((x) => x.id);
        const quem = doRodizio.length ? doRodizio : await this.destinatarios(c, escritorioId, pessoa.id);
        await this.alertar(c, escritorioId, quem, {
          tipo: pessoa.eh_cliente ? 'mensagem_cliente' : 'atendimento_novo',
          titulo: `WhatsApp de ${pessoa.nome}`, corpo: m.texto, chave: `mensagem:${m.id}`,
        });
      });
    }
    return n;
  }

  // --- Rotinas --------------------------------------------------------------------------------------

  /**
   * Andamentos novos com marco importante (sentença, acordo, audiência...) viram um rascunho de aviso
   * ao cliente, para o advogado aprovar. Só dos últimos 7 dias e de processos não sigilosos.
   */
  async prepararAvisos(): Promise<number> {
    const andamentos = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; processo_id: string; descricao: string; complemento: string | null; data: string; numero: string;
      pessoa_id: string; cliente: string; escritorio: string;
    }>(
      `select a.id, pr.escritorio_id, pr.id processo_id, a.descricao, a.complemento, a.data_hora::date::text data, app.cnj_formatar(pr.numero_cnj) numero,
              pp.pessoa_id, pe.nome cliente, e.nome escritorio
         from app.andamentos a
         join app.processos pr on pr.id = a.processo_id and not pr.sigiloso_interno and pr.vinculo = 'carteira'
         join app.processo_partes pp on pp.processo_id = pr.id and pp.eh_cliente and pp.pessoa_id is not null
         join app.pessoas pe on pe.id = pp.pessoa_id
         join app.escritorios e on e.id = pr.escritorio_id
        where a.criado_em > now() - interval '7 days' and a.data_hora > now() - interval '30 days'
          and not exists (select 1 from app.avisos_cliente av where av.andamento_id = a.id and av.pessoa_id = pp.pessoa_id)
        order by a.criado_em limit 300`)).rows);
    let n = 0;
    for (const a of andamentos) {
      const m = marcoDoAndamento(a.descricao, a.complemento);
      if (!m) continue;
      await this.banco.comoSistema(async (c) => {
        const r = await c.query(
          `insert into app.avisos_cliente (escritorio_id, processo_id, pessoa_id, andamento_id, marco, texto, pedir_avaliacao)
           values ($1, $2, $3, $4, $5, $6, $7) on conflict (andamento_id, pessoa_id) do nothing`,
          [a.escritorio_id, a.processo_id, a.pessoa_id, a.id, m.marco,
            textoAviso(m.marco, { cliente: a.cliente, numero: a.numero, data: a.data, descricao: [a.descricao, a.complemento].filter(Boolean).join(': '), escritorio: a.escritorio }),
            m.nps]);
        if (!r.rowCount) return;
        n++;
        await this.alertar(c, a.escritorio_id, await this.destinatarios(c, a.escritorio_id, a.pessoa_id, a.processo_id), {
          tipo: 'aviso_cliente', titulo: `Aviso ao cliente para aprovar: ${m.rotulo}`, corpo: `${a.cliente} · processo ${a.numero}`,
          chave: `aviso:${a.id}:${a.pessoa_id}`, processoId: a.processo_id, nivel: 'informativo',
        });
      });
    }
    return n;
  }

  /** Aniversários e datas importantes de hoje viram alerta para quem cuida do cliente (uma vez por ano). */
  async lembrarDatas(): Promise<number> {
    const linhas = await this.banco.comoSistema(async (c) => (await c.query<{ escritorio_id: string; pessoa_id: string; nome: string; titulo: string; data: string; hoje: string; anual: boolean }>(
      `select pe.escritorio_id, pe.id pessoa_id, pe.nome, 'Aniversário' titulo, pe.nascimento::text data, (now() at time zone e.fuso_horario)::date::text hoje, true anual
         from app.pessoas pe join app.escritorios e on e.id = pe.escritorio_id
        where pe.eh_cliente and pe.ativo and pe.nascimento is not null
          and to_char(pe.nascimento, 'MM-DD') = to_char((now() at time zone e.fuso_horario)::date, 'MM-DD')
       union all
       select d.escritorio_id, d.pessoa_id, pe.nome, d.titulo, d.data::text, (now() at time zone e.fuso_horario)::date::text, d.anual
         from app.datas_cliente d join app.pessoas pe on pe.id = d.pessoa_id join app.escritorios e on e.id = d.escritorio_id
        where (d.anual and to_char(d.data, 'MM-DD') = to_char((now() at time zone e.fuso_horario)::date, 'MM-DD'))
           or (not d.anual and d.data = (now() at time zone e.fuso_horario)::date)`)).rows);
    let n = 0;
    for (const l of linhas) {
      if (diasAte(l.hoje, l.data).dias !== 0) continue;
      await this.banco.comoSistema(async (c) => {
        const anos = l.titulo === 'Aniversário' ? Number(l.hoje.slice(0, 4)) - Number(l.data.slice(0, 4)) : null;
        await this.alertar(c, l.escritorio_id, await this.destinatarios(c, l.escritorio_id, l.pessoa_id), {
          tipo: 'data_cliente', titulo: `${l.titulo} de ${l.nome} hoje`, corpo: anos ? `${l.nome} faz ${anos} anos hoje.` : `${l.titulo}: ${l.nome}.`,
          chave: `data:${l.pessoa_id}:${l.titulo}:${l.hoje}`, nivel: 'informativo',
        });
      });
      n++;
    }
    return n;
  }
}
