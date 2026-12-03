import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { AndamentosService } from '../andamentos/andamentos.service.js';
import { BancoService } from '../banco/banco.service.js';
import { EmailService } from '../notificacoes/email.service.js';
import { CapturaService } from '../captura/captura.service.js';
import { DocumentosService } from '../documentos/documentos.service.js';
import { IaService } from '../ia/ia.service.js';
import { CobrancasService } from '../financeiro/cobrancas.service.js';
import { DiariosService } from '../captura/diarios.service.js';
import { AgendasExternasService } from '../agenda/agendas-externas.js';
import { InteiroTeorService } from '../intimacoes/inteiro-teor.js';
import { AssinaturasService } from '../documentos/assinaturas.js';
import { PushService } from '../notificacoes/push.js';

// Padrão 5 minutos; SCIADV_VIGIA_INTERVALO_MS permite outro valor (ex.: testes).
// Escalonamentos encadeados acumulam quem não deu ciência, sem repetir o texto original.
const PREFIXO = /^Sem ciência a tempo de: (.*?)\. /;
const quem = (corpo: string) => PREFIXO.exec(corpo)?.[1]?.split(', ') ?? [];
const semQuem = (corpo: string) => corpo.replace(PREFIXO, '');

const INTERVALO_MS = Number(process.env.SCIADV_VIGIA_INTERVALO_MS) || 5 * 60 * 1000;

/**
 * Vigia de prazos (RF-M8.1 e RF-M8.4), rodando dentro da API a cada 5 minutos:
 *  1. prazo fatal aberto vencendo hoje ou amanhã → alerta crítico para o responsável;
 *     prazo aberto já vencido → alerta crítico "prazo vencido";
 *  2. alerta crítico sem ciência depois do tempo do escritório (padrão 4 h) → escala para
 *     a coordenação e, se ainda assim ninguém der ciência, para os sócios.
 * Atravessa escritórios, por isso usa o papel de sistema (comoSistema).
 */
@Injectable()
export class VigiaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Vigia');
  private timer?: NodeJS.Timeout;
  private rodando = false;

  private capturando = false;
  private consultandoAndamentos = false;

  constructor(
    private readonly banco: BancoService,
    private readonly captura: CapturaService,
    private readonly andamentos: AndamentosService,
    private readonly email: EmailService,
    private readonly documentos: DocumentosService,
    private readonly ia: IaService,
    private readonly cobrancas: CobrancasService,
    private readonly diarios: DiariosService,
    private readonly agendas: AgendasExternasService,
    private readonly inteiroTeor: InteiroTeorService,
    private readonly assinaturas: AssinaturasService,
    private readonly push: PushService,
  ) {}

  private consultandoCobrancas = false;

  private enviandoEmails = false;

  /**
   * Captura do DJEN e andamentos do DataJud em paralelo às checagens, sem segurar o vigia
   * (cada consulta à internet pode levar alguns segundos).
   */
  private capturarEmSegundoPlano() {
    if (!this.capturando) {
      this.capturando = true;
      this.captura.capturarPendentes()
        .catch((erro) => this.log.error(`Falha na captura do DJEN: ${(erro as Error).message}`))
        .finally(() => { this.capturando = false; });
    }
    if (!this.enviandoEmails) {
      this.enviandoEmails = true;
      this.email.resumosPendentes()
        .catch((erro) => this.log.error(`Falha nos resumos por e-mail: ${(erro as Error).message}`))
        .finally(() => { this.enviandoEmails = false; });
    }
    void this.documentos.extrairPendentes().then(() => this.documentos.ocrPendentes()).catch(() => undefined);
    this.documentos.cifrarPendentes().catch((erro) => this.log.error(`Falha ao cifrar anexos: ${(erro as Error).message}`));
    this.ia.classificarPendentes().catch((erro) => this.log.error(`Falha ao classificar intimações: ${(erro as Error).message}`));
    this.push.enviarPendentes().catch((erro) => this.log.error(`Falha nas notificações do celular: ${(erro as Error).message}`));
    this.inteiroTeor.buscarPendentes().catch((erro) => this.log.error(`Falha no inteiro teor: ${(erro as Error).message}`));
    this.assinaturas.atualizarPendentes().catch((erro) => this.log.error(`Falha ao consultar assinaturas: ${(erro as Error).message}`));
    this.agendas.sincronizar().catch((erro) => this.log.error(`Falha ao ler agendas externas: ${(erro as Error).message}`));
    this.diarios.lerPendentes().catch((erro) => this.log.error(`Falha ao ler diários: ${(erro as Error).message}`));
    if (!this.consultandoCobrancas) {
      this.consultandoCobrancas = true;
      this.cobrancas.atualizarPendentes()
        .catch((erro) => this.log.error(`Falha ao consultar cobranças: ${(erro as Error).message}`))
        .finally(() => { this.consultandoCobrancas = false; });
    }
    if (!this.consultandoAndamentos) {
      this.consultandoAndamentos = true;
      this.andamentos.atualizarPendentes()
        .catch((erro) => this.log.error(`Falha na consulta ao DataJud: ${(erro as Error).message}`))
        .finally(() => { this.consultandoAndamentos = false; });
    }
  }

  onApplicationBootstrap() {
    if (process.env.SCIADV_VIGIA === 'desligado') return;
    setTimeout(() => void this.rodar(), Math.min(15_000, INTERVALO_MS)).unref();
    this.timer = setInterval(() => void this.rodar(), INTERVALO_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async rodar(): Promise<{ criados: number; escalados: number }> {
    this.capturarEmSegundoPlano();
    if (this.rodando) return { criados: 0, escalados: 0 };
    this.rodando = true;
    try {
      const r = await this.banco.comoSistema(async (c) => {
        const prazos = await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, prazo_id,
                                    chave_dedup, escalonar_em)
           select p.escritorio_id, p.responsavel_id, 'critico',
                  case when p.data_vencimento < hoje then 'prazo_vencido' else 'prazo_fatal_24h' end,
                  case when p.data_vencimento < hoje then 'Prazo VENCIDO sem baixa: ' || p.descricao
                       when p.data_vencimento = hoje then 'Prazo fatal HOJE: ' || p.descricao
                       else 'Prazo fatal amanhã: ' || p.descricao end,
                  'Processo ' || app.cnj_formatar(pr.numero_cnj) || '. Vencimento ' || to_char(p.data_vencimento, 'DD/MM/YYYY')
                    || '. Dê baixa com o comprovante assim que protocolar.',
                  p.processo_id, p.id,
                  case when p.data_vencimento < hoje then 'prazo_vencido:' else 'prazo_fatal_24h:' end || p.id,
                  now() + e.escalonar_critico_apos
             from app.prazos p
             join app.processos pr on pr.id = p.processo_id
             join app.escritorios e on e.id = p.escritorio_id
             join app.usuarios u on u.id = p.responsavel_id and u.ativo
             cross join lateral (select (now() at time zone e.fuso_horario)::date as hoje) h
            where p.status = 'aberto' and p.data_vencimento <= h.hoje + 1
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
        );

        const pendentes = await c.query<{
          id: string; escritorio_id: string; nivel_escalonamento: number; tipo: string; titulo: string; corpo: string;
          processo_id: string | null; prazo_id: string | null; chave_dedup: string; destinatario: string; intervalo: string;
        }>(
          `select a.id, a.escritorio_id, a.nivel_escalonamento, a.tipo, a.titulo, a.corpo, a.processo_id, a.prazo_id,
                  a.chave_dedup, u.nome destinatario, e.escalonar_critico_apos::text intervalo
             from app.alertas a
             join app.usuarios u on u.id = a.destinatario_id
             join app.escritorios e on e.id = a.escritorio_id
            where a.nivel = 'critico' and a.ciente_em is null and a.escalonado_em is null
              and a.escalonar_em <= now() and a.nivel_escalonamento < 2
            for update of a skip locked`,
        );
        let escalados = 0;
        for (const a of pendentes.rows) {
          const nivel = a.nivel_escalonamento + 1;
          const papeis = nivel === 1 ? ['coordenador', 'socio_admin'] : ['socio_admin'];
          const alvos = await c.query<{ id: string }>(
            `select id from app.usuarios
              where escritorio_id = $1 and ativo and papel = any($2::app.papel[])
                and ($3 = 2 or papel = (select case when exists (select 1 from app.usuarios
                         where escritorio_id = $1 and ativo and papel = 'coordenador'
                           and id <> (select destinatario_id from app.alertas where id = $4))
                       then 'coordenador'::app.papel else 'socio_admin'::app.papel end))
                and id <> (select destinatario_id from app.alertas where id = $4)`,
            [a.escritorio_id, papeis, nivel, a.id]);
          for (const alvo of alvos.rows) {
            await c.query(
              `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, prazo_id,
                                        chave_dedup, escalado_de_id, nivel_escalonamento, escalonar_em)
               values ($1, $2, 'critico', $3, $4, $5, $6, $7, $8, $9, $10, now() + $11::interval)
               on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
              [a.escritorio_id, alvo.id, a.tipo, `Escalado: ${a.titulo.replace(/^Escalado: /, '')}`,
                `Sem ciência a tempo de: ${[...quem(a.corpo), a.destinatario].join(', ')}. ${semQuem(a.corpo)}`, a.processo_id, a.prazo_id,
                `${a.chave_dedup}:esc${nivel}`, a.id, nivel, a.intervalo]);
          }
          await c.query('update app.alertas set escalonado_em = now() where id = $1', [a.id]);
          escalados++;
        }
        // Lembretes de compromisso (backlog 70): na véspera e 2 horas antes, para cada participante.
        const lembretes = await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
           select ev.escritorio_id, ep.usuario_id, j.nivel::app.nivel_alerta, j.tipo,
                  j.prefixo || ev.titulo,
                  to_char(ev.inicio at time zone e.fuso_horario, 'DD/MM "às" HH24:MI')
                    || coalesce(' · ' || ev.endereco, '') || coalesce(' · sala: ' || ev.link_sala, ''),
                  ev.processo_id, j.tipo || ':' || ev.id
             from app.eventos ev
             join app.escritorios e on e.id = ev.escritorio_id
             join app.evento_participantes ep on ep.evento_id = ev.id
             join app.usuarios u on u.id = ep.usuario_id and u.ativo
             cross join lateral (values
               ('lembrete_1d', 'medio', 'Amanhã: ', ev.inicio - interval '24 hours', ev.inicio - interval '2 hours'),
               ('lembrete_2h', 'alto', 'Daqui a pouco: ', ev.inicio - interval '2 hours', ev.inicio)
             ) j(tipo, nivel, prefixo, de, ate)
            where ev.cancelado_em is null and now() >= j.de and now() < j.ate
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`);
        return { criados: (prazos.rowCount ?? 0) + (lembretes.rowCount ?? 0), escalados };
      });
      if (r.criados || r.escalados) this.log.log(`${r.criados} alerta(s) de prazo, ${r.escalados} escalonamento(s)`);
      return r;
    } catch (erro) {
      this.log.error(`Falha na vigia: ${(erro as Error).message}`);
      return { criados: 0, escalados: 0 };
    } finally {
      this.rodando = false;
    }
  }
}
