import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { AndamentosService } from '../andamentos/andamentos.service.js';
import { BancoService } from '../banco/banco.service.js';
import { ProcuracoesService } from '../documentos/procuracoes.controller.js';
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
import { RotinasService } from '../infra/rotinas.service.js';
import { InfraService } from '../infra/infra.service.js';
import { OperacaoService } from '../infra/operacao.js';
import { avisarPrescricoes } from '../prazos/prescricoes.controller.js';
import { avisarCienciaPortal } from '../intimacoes/portal.controller.js';
import { LembretesAudienciaService } from '../agenda/pauta.js';
import { PlantaoService, WhatsappService } from './plantao.js';
import { CaixaEmailService } from '../captura/caixa-email.js';
import { FeriadosService } from '../calendario/catalogo.js';
import { FinanceiroRotinasService } from '../financeiro/financeiro-rotinas.service.js';
import { OpenFinanceService } from '../financeiro/contas.controller.js';
import { FinanceiroGestaoService } from '../financeiro/gestao.service.js';
import { IndicadoresService } from '../relatorios/indicadores.service.js';
import { Integracoes3Service } from '../integracoes/integracoes3.service.js';
import { avisarValidadesCofre } from '../seguranca/seguranca3.controller.js';
import { RelacionamentoService } from '../clientes/relacionamento.service.js';
import { AtendimentoService } from '../atendimento/atendimento.service.js';
import { RegrasService } from '../ia/regras.service.js';
import { ResumosService } from '../ia/resumos.service.js';
import { EquipeService } from '../equipe/equipe.service.js';
import { ChatService } from '../equipe/chat.service.js';
import { SugestoesService } from '../infra/sugestoes.js';
import { ConferenciaService } from '../infra/conferencia.js';
import { SatisfacaoEmpresaService } from '../empresa/satisfacao.service.js';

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

  constructor(
    private readonly banco: BancoService,
    private readonly procuracoes: ProcuracoesService,
    private readonly satisfacaoEmpresa: SatisfacaoEmpresaService,
    private readonly financeiroGestao: FinanceiroGestaoService,
    private readonly openFinance: OpenFinanceService,
    private readonly indicadores: IndicadoresService,
    private readonly integracoes3: Integracoes3Service,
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
    private readonly rotinas: RotinasService,
    private readonly infra: InfraService,
    private readonly plantao: PlantaoService,
    private readonly whatsapp: WhatsappService,
    private readonly caixa: CaixaEmailService,
    private readonly feriados: FeriadosService,
    private readonly financeiro: FinanceiroRotinasService,
    private readonly relacionamento: RelacionamentoService,
    private readonly chat: ChatService,
    private readonly sugestoes: SugestoesService,
    private readonly operacao: OperacaoService,
    private readonly lembretes: LembretesAudienciaService,
    private readonly conferencia: ConferenciaService,
    private readonly atendimento: AtendimentoService,
    private readonly regras: RegrasService,
    private readonly resumosIa: ResumosService,
    private readonly equipe: EquipeService,
  ) {}

  /**
   * Rotinas que falam com a internet ou com o disco rodam em paralelo às checagens, sem segurar o
   * vigia (cada consulta pode levar alguns segundos). Cada uma fica registrada em app.rotinas
   * (painel de saúde do servidor) e nunca roda duas vezes ao mesmo tempo.
   */
  private capturarEmSegundoPlano() {
    const r = this.rotinas;
    r.disparar('captura_djen', () => this.captura.capturarPendentes());
    r.disparar('emails', () => this.email.resumosPendentes());
    r.disparar('texto_documentos', async () => {
      await this.documentos.extrairPendentes();
      await r.executar('ocr', () => this.documentos.ocrPendentes());
    });
    r.disparar('cifrar_anexos', () => this.documentos.cifrarPendentes());
    r.disparar('classificar', () => this.ia.classificarPendentes());
    r.disparar('sugestoes_ia', () => this.ia.sugerirPendentes());
    r.disparar('push', () => this.push.enviarPendentes());
    r.disparar('inteiro_teor', () => this.inteiroTeor.buscarPendentes());
    r.disparar('assinaturas', () => this.assinaturas.atualizarPendentes());
    r.disparar('agendas', () => this.agendas.sincronizar());
    r.disparar('diarios', () => this.diarios.lerPendentes());
    // Mensalidades novas primeiro, para a consulta das cobranças já pegar as do mês.
    r.disparar('cobrancas', async () => { await r.executar('assinaturas_asaas', () => this.financeiro.assinaturas()); return this.cobrancas.atualizarPendentes(); });
    r.disparar('regua_cobranca', () => this.financeiro.regua());
    // 401: as contas com consentimento de Open Finance puxam o extrato sozinhas. Repetir não
    // duplica nada: o item do extrato tem chave única por conta e identificador da transação.
    r.disparar('open_finance', () => this.openFinance.puxar());
    // 410: o reajuste anual do contrato mensal é proposto no mês combinado, nunca aplicado sozinho.
    r.disparar('reajustes', () => this.financeiro.reajustes());
    // 415: a política de inadimplência avisa o que já pode ser aplicado; aplicar é da gestão.
    r.disparar('inadimplencia', () => this.financeiroGestao.avisarInadimplencia());
    r.disparar('contas_pagar', () => this.financeiroGestao.avisarContasPagar());
    r.disparar('relatorio_financeiro', () => this.financeiroGestao.relatorioMensal());
    r.disparar('relatorios_clientes', () => this.indicadores.relatoriosClientes());
    r.disparar('resumo_semanal', () => this.indicadores.resumosSemanais());
    r.disparar('relatorios_salvos', () => this.indicadores.relatoriosSalvos());
    r.disparar('exportacao_bi', () => this.indicadores.exportarBi());
    r.disparar('cofre_validade', () => this.banco.comoSistema((c) => avisarValidadesCofre(c)));
    // Procuração e documento com validade (432): avisa antes de vencer, como o cofre já fazia.
    r.disparar('validades_documento', () => this.procuracoes.avisarVencimentos());
    r.disparar('webhooks', async () => { await this.integracoes3.emitirPrazosVencendo(); return this.integracoes3.entregarWebhooks(); });
    r.disparar('correios', () => this.integracoes3.rastrear());
    r.disparar('atendimento', () => this.atendimento.atenderPendentes());
    r.disparar('regras', () => this.regras.aplicarPendentes());
    r.disparar('resumos_ia', () => this.resumosIa.rodar());
    r.disparar('equipe', () => this.equipe.rodar());
    r.disparar('avisos_cliente', () => this.relacionamento.prepararAvisos());
    r.disparar('datas_clientes', () => this.relacionamento.lembrarDatas());
    // 399: a satisfação do mês anterior de cada cliente empresa vai ao sócio responsável.
    r.disparar('satisfacao_empresa', () => this.satisfacaoEmpresa.mensal());
    r.disparar('chat', () => this.chat.enviarPendentes());
    r.disparar('sugestoes', () => this.sugestoes.encaminharPendentes());
    r.disparar('conferencia_captura', () => this.conferencia.conferir());
    r.disparar('andamentos', () => this.andamentos.atualizarPendentes());
    // Infraestrutura (backlog 121 a 130): cada uma decide sozinha se já está na hora.
    r.disparar('verificacoes', () => this.infra.verificar());
    r.disparar('copia_externa', () => this.infra.copiaExterna());
    r.disparar('anexos_nuvem', () => this.infra.anexosNuvem());
    r.disparar('compactacao', () => this.infra.compactar());
    r.disparar('lgpd', () => this.infra.lgpd());
    r.disparar('integridade', () => this.operacao.integridade());
    r.disparar('integridade_arquivos', () => this.operacao.integridadeArquivos());
    r.disparar('relatorio_saude', () => this.operacao.relatorioMensal());
    r.disparar('limites', () => this.operacao.conferirLimites());
    r.disparar('prescricoes', () => this.banco.comoSistema((c) => avisarPrescricoes(c)));
    r.disparar('ciencia_portal', () => this.banco.comoSistema((c) => avisarCienciaPortal(c)));
    r.disparar('lembretes_audiencia', () => this.lembretes.enviar());
    // Intimações e prazos (backlog 143, 146, 148, 149): plantão antes do WhatsApp, para a cópia ir junto.
    r.disparar('whatsapp', async () => { await r.executar('plantao', () => this.plantao.repassar()); return this.whatsapp.enviarPendentes(); });
    r.disparar('caixa_email', () => this.caixa.lerPendentes());
    r.disparar('feriados', () => this.feriados.renovar());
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
      const r = await this.rotinas.executar('prazos', () => this.banco.comoSistema(async (c) => {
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
        // Conferência pendente perto do vencimento (backlog 142): a gestão é avisada 2 dias úteis antes.
        const conferencia = await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, processo_id, prazo_id, chave_dedup)
           select p.escritorio_id, u.id, 'alto', 'conferencia_pendente', 'Prazo sem conferência: ' || p.descricao,
                  'Vence em ' || to_char(p.data_vencimento, 'DD/MM') || ' e ainda falta ' ||
                  case when p.conferido_em is null then 'a conferência' else 'a segunda conferência' end || ' do cálculo.',
                  p.processo_id, p.id, 'conferencia:' || p.id
             from app.prazos p
             join app.escritorios e on e.id = p.escritorio_id
             join app.usuarios u on u.escritorio_id = p.escritorio_id and u.ativo and u.papel in ('socio_admin', 'coordenador')
            where p.status = 'aberto' and p.data_vencimento <= (now() at time zone e.fuso_horario)::date + 2
              and (p.conferido_em is null and p.conferencias_exigidas = 2 or p.conferencias_exigidas = 2 and p.conferido2_em is null)
              and u.id <> p.responsavel_id
           on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`);
        return { criados: (prazos.rowCount ?? 0) + (lembretes.rowCount ?? 0) + (conferencia.rowCount ?? 0), escalados };
      }));
      if (!r) return { criados: 0, escalados: 0 };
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
