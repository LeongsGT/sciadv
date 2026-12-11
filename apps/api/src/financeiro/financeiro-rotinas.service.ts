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

  /**
   * Reajuste anual dos contratos de valor mensal (backlog 410).
   *
   * Só avisa e propõe: o reajuste é conversa com o cliente, e aplicar sozinho um aumento no boleto
   * de alguém seria a pior surpresa que um sistema pode dar. A rotina chega no mês combinado, mostra
   * o índice acumulado e deixa o aumento a um clique — com o valor novo escrito antes.
   */
  async reajustes(): Promise<number> {
    const contratos = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; descricao: string; valor: string; cliente: string;
      indice: string; percentual: string | null; mes: number; reajustado_em: string | null; hoje: string;
    }>(
      `select k.id, k.escritorio_id, k.descricao, k.valor::text valor, pe.nome cliente,
              k.reajuste_indice indice, k.reajuste_percentual::text percentual, k.reajuste_mes mes,
              k.reajustado_em::text reajustado_em,
              (now() at time zone e.fuso_horario)::date::text hoje
         from app.contratos_honorarios k
         join app.escritorios e on e.id = k.escritorio_id
         join app.pessoas pe on pe.id = k.pessoa_id
        where k.status = 'ativo' and k.valor is not null
          and k.reajuste_indice is not null and k.reajuste_mes is not null
          and extract(month from (now() at time zone e.fuso_horario)) = k.reajuste_mes
          and (k.reajustado_em is null
               or extract(year from k.reajustado_em) < extract(year from (now() at time zone e.fuso_horario)))
        limit 200`)).rows);

    let avisados = 0;
    for (const k of contratos) {
      // O índice acumulado dos 12 meses anteriores ao mês do reajuste; "fixo" usa o percentual combinado.
      let percentual: number | null = k.indice === 'fixo' ? Number(k.percentual ?? 0) : null;
      if (percentual === null) {
        const doze = await this.banco.comoSistema(async (c) => (await c.query<{ fator: string | null }>(
          `select exp(sum(ln(1 + valor / 100)))::text fator from ref.indices
            where serie = $1 and mes >= date_trunc('month', $2::date) - interval '12 months'
              and mes < date_trunc('month', $2::date)`, [k.indice, k.hoje])).rows[0]?.fator);
        if (!doze) {
          this.log.warn(`Contrato ${k.id}: sem os 12 meses do índice ${k.indice} para calcular o reajuste.`);
          continue;
        }
        percentual = Math.round((Number(doze) - 1) * 10000) / 100;
      }
      const atual = Number(k.valor);
      const novo = Math.round(atual * (1 + percentual / 100) * 100) / 100;
      const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const r = await this.banco.comoSistema((c) => c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select $1, u.id, 'medio', 'reajuste_contrato',
                'Reajuste do contrato de ' || $2,
                'O contrato "' || $3 || '" tem reajuste neste mês pelo ' || upper($4) || ': ' || $5 ||
                  '. De ' || $6 || ' para ' || $7 || '. Fale com o cliente antes de aplicar — o sistema não muda o valor sozinho.',
                'reajuste:' || $8 || ':' || extract(year from current_date)
           from app.usuarios u
          where u.escritorio_id = $1 and u.ativo and u.papel in ('socio_admin', 'coordenador')
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        [k.escritorio_id, k.cliente, k.descricao, k.indice,
          `${String(percentual).replace('.', ',')}%`, dinheiro(atual), dinheiro(novo), k.id]));
      avisados += r.rowCount ?? 0;
    }
    return avisados;
  }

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
              coalesce((select array_agg(lc.dia || ':' || lc.canal) from app.lembretes_cobranca lc
                           where lc.lancamento_id = l.id
                             and (lc.enviado_em is not null
                                  or lc.reservado_em > now() - interval '15 minutes')), '{}') enviados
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
      const padrao = textoLembrete({
        escritorio: l.escritorio, cliente: l.cliente, descricao: l.descricao, valor: Number(l.valor), vencimento: l.vencimento, dia,
        link: l.link, pix, linhaDigitavel: l.linha,
      });
      // 404: o texto do escritório, quando houver, substitui o do SciAdv naquele passo e canal.
      const meus = await this.banco.comoSistema(async (c) => (await c.query<{ canal: 'email' | 'whatsapp'; assunto: string | null; texto: string }>(
        `select canal, assunto, texto from app.textos_regua
          where escritorio_id = $1 and dia = $2 and ativo`, [l.escritorio_id, dia])).rows);
      const trocar = (canal: 'email' | 'whatsapp') => {
        const meu = meus.find((x) => x.canal === canal);
        if (!meu) return padrao;
        const campos: Record<string, string> = {
          '{cliente}': l.cliente,
          '{valor}': Number(l.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
          '{vencimento}': l.vencimento.split('-').reverse().join('/'),
          '{descricao}': l.descricao,
          '{escritorio}': l.escritorio,
          '{link}': l.link ?? pix ?? l.linha ?? '',
        };
        const preencher = (t: string) => Object.entries(campos).reduce((x, [k, v]) => x.split(k).join(v), t);
        return {
          assunto: meu.assunto ? preencher(meu.assunto) : padrao.assunto,
          titulo: padrao.titulo,
          texto: preencher(meu.texto),
        };
      };
      const canais: { canal: 'email' | 'whatsapp'; enviar: () => Promise<void> }[] = [];
      if (regua.email && l.email) {
        const msg = trocar('email');
        canais.push({ canal: 'email', enviar: () => this.email.enviar(l.escritorio_id, l.email!, msg.assunto, msg.texto,
          `<p>${escapar(msg.texto).replace(/\n/g, '<br>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`) });
      }
      const fone = whatsapp(l.telefone);
      if (regua.whatsapp && fone && l.whats_token) {
        const msg = trocar('whatsapp');
        canais.push({ canal: 'whatsapp', enviar: () => this.whats.enviar(
          { token: decifrar(l.whats_token!, 'whatsapp'), telefoneId: l.telefone_id!, modelo: l.modelo!, idioma: l.idioma! }, fone, msg.titulo, msg.texto) });
      }
      for (const k of canais) {
        if (l.enviados.includes(`${dia}:${k.canal}`)) continue;
        // Reserva o par (lançamento, dia, canal) antes de falar com o e-mail ou o WhatsApp: quem
        // reservou é quem manda, então o vigia e o "executar agora" juntos não cobram duas vezes.
        // A reserva não diz que a mensagem saiu — isso é enviado_em, gravado depois. Uma reserva de
        // mais de 15 minutos sem envio é de alguém que caiu no meio, e pode ser tomada de novo.
        const reservado = await this.banco.comoSistema((c) => c.query(
          `insert into app.lembretes_cobranca (escritorio_id, lancamento_id, dia, canal, reservado_em)
           values ($1, $2, $3, $4, now())
           on conflict (lancamento_id, dia, canal) do update set reservado_em = now(), erro = null
             where app.lembretes_cobranca.enviado_em is null
               and (app.lembretes_cobranca.reservado_em is null
                    or app.lembretes_cobranca.reservado_em < now() - interval '15 minutes')`,
          [l.escritorio_id, l.id, dia, k.canal]));
        if (!reservado.rowCount) continue;
        try {
          await k.enviar();
          // Só agora o lembrete conta como enviado; antes disso ele é retomável.
          await this.banco.comoSistema((c) => c.query(
            `update app.lembretes_cobranca set enviado_em = now(), erro = null
              where lancamento_id = $1 and dia = $2 and canal = $3`,
            [l.id, dia, k.canal]));
          enviados++;
        } catch (e) {
          const erro = (e as Error).message.slice(0, 500);
          this.log.warn(`Régua de cobrança (${k.canal}): ${erro}`);
          // Erro conhecido: libera na hora, para a próxima execução tentar de novo.
          await this.banco.comoSistema((c) => c.query(
            `update app.lembretes_cobranca set enviado_em = null, reservado_em = null, erro = $4
              where lancamento_id = $1 and dia = $2 and canal = $3`,
            [l.id, dia, k.canal, erro]));
        }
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
