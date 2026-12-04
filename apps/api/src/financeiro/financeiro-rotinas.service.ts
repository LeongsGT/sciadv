import { Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { WhatsappService } from '../alertas/plantao.js';
import { EmailService } from '../notificacoes/email.service.js';
import { Asaas, statusCobranca } from './asaas.js';
import { brCodePix } from './pix.js';
import { lerRegua, passoDeHoje, textoLembrete } from './regua.js';

const FORMA_COBRANCA: Record<string, 'boleto' | 'pix' | 'boleto_pix'> = { BOLETO: 'boleto', PIX: 'pix', UNDEFINED: 'boleto_pix' };
const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const whatsapp = (v: string | null) => {
  const d = (v ?? '').replace(/\D/g, '');
  const n = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return /^55\d{10,11}$/.test(n) ? n : null;
};

/**
 * Rotinas do financeiro (segunda rodada): a régua de cobrança (174), uma vez por dia em cada conta
 * em aberto, e as mensalidades recorrentes do Asaas (179), que viram lançamentos com a cobrança.
 * Uma conexão por vez: lê, fecha, fala com a internet e só então grava.
 */
@Injectable()
export class FinanceiroRotinasService {
  private readonly log = new Logger('Financeiro');

  constructor(private readonly banco: BancoService, private readonly email: EmailService, private readonly whats: WhatsappService) {}

  /** Rotina do vigia: só em horário comercial (8h às 20h no fuso do escritório). */
  async regua(opcoes: { escritorioId?: string; qualquerHora?: boolean } = {}): Promise<number> {
    type Linha = {
      escritorio_id: string; escritorio: string; regua: unknown; hoje: string; id: string; descricao: string; valor: string; vencimento: string;
      cliente: string; email: string | null; telefone: string | null; link: string | null; pix_cobranca: string | null; linha: string | null;
      pix_chave: string | null; pix_nome: string | null; pix_cidade: string | null;
      whats_token: string | null; telefone_id: string | null; modelo: string | null; idioma: string | null; enviados: string[];
    };
    const linhas = await this.banco.comoSistema(async (c) => (await c.query<Linha>(
      `select e.id escritorio_id, e.nome escritorio, e.regua_cobranca regua, (now() at time zone e.fuso_horario)::date::text hoje,
              l.id, l.descricao, l.valor::text valor, l.vencimento::text vencimento, pe.nome cliente, pe.email, coalesce(pe.whatsapp, pe.telefone) telefone,
              cb.link, cb.pix_copia_cola pix_cobranca, cb.linha_digitavel linha,
              cc.pix_chave, cc.pix_nome, cc.pix_cidade, w.token_cifrado whats_token, w.telefone_id, w.modelo, w.idioma,
              coalesce((select array_agg(lc.dia || ':' || lc.canal) from app.lembretes_cobranca lc where lc.lancamento_id = l.id), '{}') enviados
         from app.lancamentos l
         join app.escritorios e on e.id = l.escritorio_id and (e.regua_cobranca->>'ativa')::boolean
         join app.pessoas pe on pe.id = l.pessoa_id
         left join lateral (select x.link, x.pix_copia_cola, x.linha_digitavel from app.cobrancas x
                             where x.lancamento_id = l.id and x.status in ('pendente', 'vencida') order by x.criado_em desc limit 1) cb on true
         left join app.config_cobranca cc on cc.escritorio_id = e.id
         left join app.config_whatsapp w on w.escritorio_id = e.id and w.ativo
        where l.natureza = 'receita' and l.pago_em is null and l.cancelado_em is null and l.categoria <> 'repasse'
          and ($1::uuid is null or e.id = $1)
          and ($2 or extract(hour from now() at time zone e.fuso_horario) between 8 and 19)
          and l.vencimento between (now() at time zone e.fuso_horario)::date - 95 and (now() at time zone e.fuso_horario)::date + 35
        order by l.vencimento limit 500`, [opcoes.escritorioId ?? null, opcoes.qualquerHora === true])).rows);
    let enviados = 0;
    for (const l of linhas) {
      const regua = lerRegua(l.regua);
      const dia = passoDeHoje(l.hoje, l.vencimento, regua.dias);
      if (dia === null) continue;
      const pix = l.pix_cobranca ?? (l.pix_chave && l.pix_nome && l.pix_cidade
        ? brCodePix({ chave: l.pix_chave, nome: l.pix_nome, cidade: l.pix_cidade, valor: Number(l.valor), txid: l.id.replace(/-/g, '').slice(0, 25) })
        : null);
      const msg = textoLembrete({
        escritorio: l.escritorio, cliente: l.cliente, descricao: l.descricao, valor: Number(l.valor), vencimento: l.vencimento, dia,
        link: l.link, pix, linhaDigitavel: l.linha,
      });
      const canais: { canal: 'email' | 'whatsapp'; enviar: () => Promise<void> }[] = [];
      if (regua.email && l.email) {
        canais.push({ canal: 'email', enviar: () => this.email.enviar(l.escritorio_id, l.email!, msg.assunto, msg.texto,
          `<p>${escapar(msg.texto).replace(/\n/g, '<br>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`) });
      }
      const fone = whatsapp(l.telefone);
      if (regua.whatsapp && fone && l.whats_token) {
        canais.push({ canal: 'whatsapp', enviar: () => this.whats.enviar(
          { token: decifrar(l.whats_token!, 'whatsapp'), telefoneId: l.telefone_id!, modelo: l.modelo!, idioma: l.idioma! }, fone, msg.titulo, msg.texto) });
      }
      for (const k of canais) {
        if (l.enviados.includes(`${dia}:${k.canal}`)) continue;
        let erro: string | null = null;
        try {
          await k.enviar();
          enviados++;
        } catch (e) {
          erro = (e as Error).message.slice(0, 500);
          this.log.warn(`Régua de cobrança (${k.canal}): ${erro}`);
        }
        await this.banco.comoSistema((c) => c.query(
          `insert into app.lembretes_cobranca (escritorio_id, lancamento_id, dia, canal, enviado_em, erro)
           values ($1, $2, $3, $4, case when $5::text is null then now() end, $5)
           on conflict (lancamento_id, dia, canal) do update set enviado_em = excluded.enviado_em, erro = excluded.erro`,
          [l.escritorio_id, l.id, dia, k.canal, erro]));
      }
    }
    return enviados;
  }

  /** Cobranças novas das assinaturas do Asaas viram lançamentos (com a cobrança ligada, para a baixa automática). */
  async assinaturas(opcoes: { escritorioId?: string } = {}): Promise<number> {
    const contratos = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; pessoa_id: string; processo_id: string | null; descricao: string; criado_por: string;
      assinatura: string; cifrada: string; ambiente: 'producao' | 'sandbox'; conhecidas: string[];
    }>(
      `select k.id, k.escritorio_id, k.pessoa_id, k.processo_id, k.descricao, k.criado_por, k.asaas_assinatura_id assinatura,
              cfg.asaas_chave_cifrada cifrada, cfg.asaas_ambiente ambiente,
              coalesce((select array_agg(cb.externo_id) from app.cobrancas cb join app.lancamentos l on l.id = cb.lancamento_id
                         where l.contrato_id = k.id), '{}') conhecidas
         from app.contratos_honorarios k
         join app.config_cobranca cfg on cfg.escritorio_id = k.escritorio_id and cfg.asaas_chave_cifrada is not null
        where k.asaas_assinatura_id is not null and k.status = 'ativo' and ($1::uuid is null or k.escritorio_id = $1)`,
      [opcoes.escritorioId ?? null])).rows);
    let novas = 0;
    for (const k of contratos) {
      let cobrancas;
      try {
        cobrancas = (await new Asaas(decifrar(k.cifrada, 'asaas'), k.ambiente).cobrancasDaAssinatura(k.assinatura)).data ?? [];
      } catch (erro) {
        this.log.warn(`Assinatura ${k.assinatura}: ${(erro as Error).message}`);
        continue;
      }
      for (const cb of cobrancas.filter((x) => !k.conhecidas.includes(x.id))) {
        const status = statusCobranca(cb.status);
        if (status === 'cancelada') continue;
        const mes = `${cb.dueDate.slice(5, 7)}/${cb.dueDate.slice(0, 4)}`;
        // A rotina e o "atualizar" da tela podem rodar juntos: a trava pela cobrança e a conferência na
        // mesma transação garantem um lançamento só por cobrança do Asaas.
        const criada = await this.banco.comoSistema(async (c) => {
          await c.query('select pg_advisory_xact_lock(hashtext($1))', [`asaas:${cb.id}`]);
          if ((await c.query(`select 1 from app.cobrancas where provedor = 'asaas' and externo_id = $1`, [cb.id])).rowCount) return false;
          const l = (await c.query<{ id: string }>(
            `insert into app.lancamentos (escritorio_id, natureza, categoria, descricao, valor, vencimento, pessoa_id, processo_id, contrato_id, criado_por)
             values ($1, 'receita', 'honorarios', $2, $3, $4, $5, $6, $7, $8) returning id`,
            [k.escritorio_id, `${k.descricao} (${mes})`.slice(0, 300), cb.value, cb.dueDate, k.pessoa_id, k.processo_id, k.id, k.criado_por])).rows[0]!;
          await c.query(
            `insert into app.cobrancas (escritorio_id, lancamento_id, externo_id, forma, status, valor, vencimento, link, link_boleto, criado_por)
             values ($1, $2, $3, $4, 'pendente', $5, $6, $7, $8, $9) on conflict (provedor, externo_id) do nothing`,
            [k.escritorio_id, l.id, cb.id, FORMA_COBRANCA[cb.billingType] ?? 'boleto_pix', cb.value, cb.dueDate, cb.invoiceUrl ?? null, cb.bankSlipUrl ?? null, k.criado_por]);
          return true;
        });
        if (criada) novas++;
      }
    }
    return novas;
  }
}
