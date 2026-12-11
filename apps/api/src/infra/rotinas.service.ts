import { Injectable, Logger } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';

/** Nome de cada rotina de fundo, como aparece no painel de saúde do servidor (backlog 126). */
export const ROTINAS: Record<string, string> = {
  prazos: 'Alertas de prazo e escalonamento',
  captura_djen: 'Captura do DJEN',
  andamentos: 'Andamentos do DataJud',
  diarios: 'Diários oficiais',
  emails: 'Resumos por e-mail',
  texto_documentos: 'Texto dos documentos',
  ocr: 'OCR (documentos digitalizados)',
  cifrar_anexos: 'Cifrar anexos antigos',
  classificar: 'Classificação das intimações',
  sugestoes_ia: 'Sugestão de prazos pela IA',
  feriados: 'Renovação dos feriados do catálogo',
  plantao: 'Plantão (alertas fora do horário)',
  whatsapp: 'Lembretes por WhatsApp',
  caixa_email: 'Intimações por e-mail',
  push: 'Avisos no celular',
  inteiro_teor: 'Inteiro teor',
  assinaturas: 'Assinaturas (ZapSign)',
  agendas: 'Agendas externas',
  cobrancas: 'Cobranças (Asaas)',
  open_finance: 'Extrato pelo Open Finance',
  reajustes: 'Reajuste anual dos contratos mensais',
  inadimplencia: 'Inadimplência: o que o combinado já permite',
  regua_cobranca: 'Régua de cobrança (lembretes aos clientes)',
  contas_pagar: 'Aviso das contas a pagar que vencem',
  relatorio_financeiro: 'Relatório financeiro do mês aos sócios',
  relatorios_clientes: 'Relatório periódico aos clientes empresa',
  resumo_semanal: 'Resumo semanal de cada advogado',
  relatorios_salvos: 'Envio dos relatórios salvos',
  exportacao_bi: 'Arquivos para BI',
  cofre_validade: 'Validade dos certificados do cofre',
  validades_documento: 'Validade de procuração, certidão e contrato',
  webhooks: 'Entrega dos webhooks',
  correios: 'Rastreio dos Correios',
  atendimento: 'Caixa de atendimento (triagem, demora, retomada, avaliação)',
  regras: 'Regras do escritório (quando acontecer isso, faça aquilo)',
  resumos_ia: 'Resumos da IA (processo e semana) e acerto',
  equipe: 'Equipe (aceite da delegação, meta, jornada e carteira)',
  avisos_cliente: 'Avisos de andamento ao cliente (rascunhos)',
  datas_clientes: 'Aniversários e datas dos clientes',
  satisfacao_empresa: 'Satisfação do cliente empresa ao sócio responsável',
  chat: 'Alertas no Teams e no Slack',
  sugestoes: 'Sugestões encaminhadas ao suporte',
  conferencia_captura: 'Conferência diária do DJEN e do DataJud',
  assinaturas_asaas: 'Mensalidades recorrentes (Asaas)',
  copia_externa: 'Cópia externa do backup',
  anexos_nuvem: 'Anexos no armazenamento S3',
  verificacoes: 'Disco, backup e avisos',
  compactacao: 'Compactação de dados antigos',
  lgpd: 'Avisos da LGPD (pedidos e guarda)',
  integridade: 'Integridade do banco de dados',
  integridade_arquivos: 'Conferência de integridade dos documentos',
  relatorio_saude: 'Relatório mensal da saúde do servidor',
  limites: 'Limites do plano',
  prescricoes: 'Avisos de prescrição e decadência',
  ciencia_portal: 'Ciência automática no portal',
  lembretes_audiencia: 'Lembretes de audiência ao cliente e às testemunhas',
};

/**
 * Registra o início, o fim e o resultado de cada rotina em app.rotinas. Uma rotina que já está
 * rodando não começa de novo (cada uma roda uma vez por vez).
 */
@Injectable()
export class RotinasService {
  private readonly log = new Logger('Rotinas');
  private readonly rodando = new Map<string, Promise<unknown>>();

  constructor(private readonly banco: BancoService) {}

  emExecucao(nome: string) {
    return this.rodando.has(nome);
  }

  /** Roda fn como a rotina `nome`. Devolve undefined se ela já estava rodando ou se falhou. */
  executar<T>(nome: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.rodando.has(nome)) return Promise.resolve(undefined);
    const p = this.rodar(nome, fn);
    this.rodando.set(nome, p);
    return p;
  }

  /** "Fazer agora" na tela: espera a rodada automática em curso terminar e roda de novo. */
  async executarAgora<T>(nome: string, fn: () => Promise<T>): Promise<T | undefined> {
    for (let i = 0; i < 20 && this.rodando.has(nome); i++) await this.rodando.get(nome)!.catch(() => undefined);
    return this.executar(nome, fn);
  }

  private async rodar<T>(nome: string, fn: () => Promise<T>): Promise<T | undefined> {
    const inicio = new Date();
    let erro: string | null = null;
    let resultado: T | undefined;
    try {
      resultado = await fn();
    } catch (e) {
      erro = (e as Error).message || String(e);
      this.log.error(`${ROTINAS[nome] ?? nome}: ${erro}`);
    } finally {
      this.rodando.delete(nome);
    }
    await this.banco.comoSistema((c) => c.query(
      `insert into app.rotinas (nome, iniciada_em, terminada_em, ok, erro, duracao_ms, execucoes, falhas_seguidas)
       values ($1, $2, now(), $3, $4, $5, 1, case when $3 then 0 else 1 end)
       on conflict (nome) do update set iniciada_em = excluded.iniciada_em, terminada_em = now(), ok = excluded.ok,
              erro = excluded.erro, duracao_ms = excluded.duracao_ms, execucoes = app.rotinas.execucoes + 1,
              falhas_seguidas = case when excluded.ok then 0 else app.rotinas.falhas_seguidas + 1 end`,
      [nome, inicio, erro === null, erro?.slice(0, 500) ?? null, Date.now() - inicio.getTime()])).catch(() => undefined);
    // Histórico de todas as execuções (backlog 223), para o gráfico da tela Servidor e dados.
    await this.banco.comoSistema((c) => c.query(
      'insert into app.rotinas_execucoes (nome, iniciada_em, duracao_ms, ok, erro) values ($1, $2, $3, $4, $5)',
      [nome, inicio, Date.now() - inicio.getTime(), erro === null, erro?.slice(0, 500) ?? null])).catch(() => undefined);
    return resultado;
  }

  /** Dispara sem esperar (para o vigia não ficar preso numa rotina lenta). */
  disparar(nome: string, fn: () => Promise<unknown>) {
    void this.executar(nome, fn);
  }
}
