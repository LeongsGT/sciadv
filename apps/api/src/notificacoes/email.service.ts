import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { config } from '../config.js';

// A senha do SMTP é guardada cifrada (AES-256-GCM) com uma chave derivada do segredo do servidor.
const chave = () => createHash('sha256').update(`${config.segredoSessao}|smtp`).digest();

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
}

export function decifrar(guardado: string): string {
  const [iv, tag, dados] = guardado.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', chave(), iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(dados!), d.final()]).toString('utf8');
}

interface ConfigEmail { host: string; porta: number; seguro: boolean; usuario: string | null; senha_cifrada: string | null; remetente: string }

const escapar = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/');

/** Envio de e-mail pelo servidor do escritório e o resumo diário de cada pessoa (backlog 91). */
@Injectable()
export class EmailService {
  private readonly log = new Logger('E-mail');

  constructor(private readonly banco: BancoService) {}

  /** Envia pelo servidor do escritório. A configuração é lida como sistema (a senha nunca passa pela tela). */
  async enviar(escritorioId: string, para: string, assunto: string, texto: string, html: string) {
    const cfg = await this.banco.comoSistema(async (c) => (await c.query<ConfigEmail>(
      'select host, porta, seguro, usuario, senha_cifrada, remetente from app.config_email where escritorio_id = $1 and ativo', [escritorioId])).rows[0]);
    if (!cfg) throw new Error('O e-mail do escritório não está configurado (Configurações → E-mail).');
    let senha = '';
    try {
      senha = cfg.senha_cifrada ? decifrar(cfg.senha_cifrada) : '';
    } catch {
      throw new Error('Não foi possível ler a senha guardada do e-mail. Digite a senha de novo em Configurações → E-mail.');
    }
    const transporte = nodemailer.createTransport({
      host: cfg.host, port: cfg.porta, secure: cfg.seguro,
      ...(cfg.usuario ? { auth: { user: cfg.usuario, pass: senha } } : {}),
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
      tls: { rejectUnauthorized: process.env.SCIADV_SMTP_IGNORAR_CERTIFICADO !== 'sim' },
    });
    await transporte.sendMail({ from: cfg.remetente, to: para, subject: assunto, text: texto, html });
  }

  /** Corpo do resumo do dia de uma pessoa: prazos, compromissos, tarefas e intimações para triar. */
  async montarResumo(c: pg.PoolClient, usuarioId: string): Promise<{ assunto: string; texto: string; html: string; vazio: boolean }> {
    const u = (await c.query<{ nome: string; papel: string; escritorio_id: string; hoje: string; escritorio: string }>(
      `select u.nome, u.papel, u.escritorio_id, (now() at time zone e.fuso_horario)::date::text hoje, e.nome escritorio
         from app.usuarios u join app.escritorios e on e.id = u.escritorio_id where u.id = $1`, [usuarioId])).rows[0]!;
    const prazos = (await c.query<{ descricao: string; data_vencimento: string; numero: string }>(
      `select p.descricao, p.data_vencimento::text data_vencimento, app.cnj_formatar(pr.numero_cnj) numero
         from app.prazos p join app.processos pr on pr.id = p.processo_id
        where p.escritorio_id = $1 and p.responsavel_id = $2 and p.status = 'aberto' and p.data_vencimento <= $3::date + 3
        order by p.data_vencimento`, [u.escritorio_id, usuarioId, u.hoje])).rows;
    const agenda = (await c.query<{ titulo: string; hora: string; link_sala: string | null }>(
      `select ev.titulo, to_char(ev.inicio at time zone e.fuso_horario, 'HH24:MI') hora, ev.link_sala
         from app.eventos ev join app.escritorios e on e.id = ev.escritorio_id
         join app.evento_participantes ep on ep.evento_id = ev.id and ep.usuario_id = $2
        where ev.escritorio_id = $1 and ev.cancelado_em is null and (ev.inicio at time zone e.fuso_horario)::date = $3::date
        order by ev.inicio`, [u.escritorio_id, usuarioId, u.hoje])).rows;
    const tarefas = (await c.query<{ titulo: string; data: string }>(
      `select t.titulo, (t.data_interna at time zone e.fuso_horario)::date::text data
         from app.tarefas t join app.escritorios e on e.id = t.escritorio_id
        where t.escritorio_id = $1 and t.responsavel_id = $2 and t.status not in ('concluida', 'cancelada', 'bloqueada')
          and t.data_interna is not null and (t.data_interna at time zone e.fuso_horario)::date <= $3::date
        order by t.data_interna`, [u.escritorio_id, usuarioId, u.hoje])).rows;
    const gestor = u.papel === 'socio_admin' || u.papel === 'coordenador';
    const intimacoes = gestor ? (await c.query<{ n: number }>(
      `select count(*)::int n from app.intimacoes where escritorio_id = $1 and status in ('pendente', 'verificar')`, [u.escritorio_id])).rows[0]!.n : 0;

    const vencidos = prazos.filter((p) => p.data_vencimento < u.hoje);
    const hoje = prazos.filter((p) => p.data_vencimento === u.hoje);
    const proximos = prazos.filter((p) => p.data_vencimento > u.hoje);
    const secoes: [string, string[]][] = [
      ['Prazos VENCIDOS sem baixa', vencidos.map((p) => `${p.descricao} · ${p.numero} · fatal ${br(p.data_vencimento)}`)],
      ['Prazos que vencem HOJE', hoje.map((p) => `${p.descricao} · ${p.numero}`)],
      ['Prazos dos próximos 3 dias', proximos.map((p) => `${br(p.data_vencimento)} · ${p.descricao} · ${p.numero}`)],
      ['Sua agenda de hoje', agenda.map((a) => `${a.hora} · ${a.titulo}${a.link_sala ? ` · ${a.link_sala}` : ''}`)],
      ['Tarefas para hoje ou atrasadas', tarefas.map((t) => `${t.titulo}${t.data < u.hoje ? ` (desde ${br(t.data)})` : ''}`)],
      ...(intimacoes ? [['Central de Intimações', [`${intimacoes} intimação(ões) para triar`]] as [string, string[]]] : []),
    ];
    const comItens = secoes.filter(([, l]) => l.length);
    const assunto = vencidos.length
      ? `SciAdv: ${vencidos.length} prazo(s) vencido(s) e ${hoje.length} para hoje`
      : hoje.length ? `SciAdv: ${hoje.length} prazo(s) vencem hoje` : `SciAdv: seu dia (${br(u.hoje)})`;
    const texto = [`Bom dia, ${u.nome.split(' ')[0]}. Resumo de ${br(u.hoje)} no ${u.escritorio}:`, '',
      ...(comItens.length ? comItens.flatMap(([t, l]) => [t.toUpperCase(), ...l.map((x) => `- ${x}`), '']) : ['Nada pendente para hoje.', '']),
      'Abra o SciAdv para dar baixa e ver os detalhes.'].join('\n');
    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1b1b1a">
<p>Bom dia, ${escapar(u.nome.split(' ')[0]!)}. Resumo de <b>${br(u.hoje)}</b> no ${escapar(u.escritorio)}:</p>
${comItens.length ? comItens.map(([t, l]) => `<h3 style="margin:16px 0 4px;font-size:14px;${t.includes('VENCIDOS') || t.includes('HOJE') ? 'color:#c62828' : ''}">${escapar(t)}</h3><ul style="margin:0;padding-left:18px">${l.map((x) => `<li>${escapar(x)}</li>`).join('')}</ul>`).join('') : '<p>Nada pendente para hoje.</p>'}
<p style="color:#6b6b66;font-size:12px;margin-top:20px">Abra o SciAdv para dar baixa e ver os detalhes. Para parar de receber, desligue o resumo diário em Configurações → Notificações.</p></div>`;
    return { assunto, texto, html, vazio: comItens.length === 0 };
  }

  /** Chamado pelo vigia: envia o resumo de quem pediu, uma vez por dia, a partir do horário escolhido. */
  async resumosPendentes(): Promise<void> {
    const pessoas = await this.banco.comoSistema(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string; email: string }>(
      `select pu.usuario_id, pu.escritorio_id, u.email
         from app.preferencias_usuario pu
         join app.usuarios u on u.id = pu.usuario_id and u.ativo
         join app.escritorios e on e.id = pu.escritorio_id
         join app.config_email ce on ce.escritorio_id = pu.escritorio_id and ce.ativo
        where pu.email_diario
          and (pu.email_enviado_em is null or pu.email_enviado_em < (now() at time zone e.fuso_horario)::date)
          and (now() at time zone e.fuso_horario)::time >= pu.email_hora
          and ($1 or extract(isodow from (now() at time zone e.fuso_horario)) < 6)
        limit 50`, [process.env.SCIADV_EMAIL_FIM_DE_SEMANA === 'sim'])).rows);
    for (const p of pessoas) {
      try {
        // Uma conexão por vez (banco embutido): monta, fecha, envia e só então marca o envio.
        const r = await this.banco.comoSistema((c) => this.montarResumo(c, p.usuario_id));
        await this.enviar(p.escritorio_id, p.email, r.assunto, r.texto, r.html);
        await this.banco.comoSistema(async (c) => {
          await c.query(
            `update app.preferencias_usuario set email_enviado_em = (now() at time zone (select fuso_horario from app.escritorios where id = $2))::date
              where usuario_id = $1`, [p.usuario_id, p.escritorio_id]);
        });
      } catch (erro) {
        this.log.error(`Resumo para ${p.email} falhou: ${(erro as Error).message}`);
      }
    }
  }
}
