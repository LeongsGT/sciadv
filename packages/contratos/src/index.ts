// Contratos da API (backlog 213): os tipos das respostas, num pacote só. A web usa todos; a API
// declara o retorno das rotas com eles, e o compilador confere que a resposta bate com o contrato.

export type Papel = 'socio_admin' | 'coordenador' | 'associado' | 'estagiario';

export type Permissao = 'financeiro' | 'dar_baixa' | 'triar_intimacoes' | 'excluir' | 'sigilo' | 'auditoria' | 'relatorios';
export interface PainelPessoa {
  id: string; nome: string; papel: Papel; cumpridos: number; no_prazo: number; abertos: number; vencidos: number;
  tarefas_concluidas: number; tarefas_atrasadas: number; processos: number;
}
export interface Painel {
  hoje: string; de: string; ate: string; intimacoes: number; pessoas: PainelPessoa[];
  areas: { area: string; ativos: number; valor_causa: string; provisionado: string; novos: number; encerrados: number }[];
  risco: { risco: string; processos: number; provisionado: string }[];
}
export interface LinhaExito { nome: string; favoravel: number; parcial: number; desfavoravel: number; acordo: number; outros: number; total: number; taxa: number | null }
export interface Exito { de: string | null; ate: string | null; area: LinhaExito[]; vara: LinhaExito[]; juiz: LinhaExito[]; tipo?: LinhaExito[] }
export interface RelatorioProcessos {
  escritorio: string; hoje: string; cliente: { nome: string; documento: string | null } | null;
  linhas: {
    id: string; cliente: string; numero_cnj: string; classe: string | null; assunto: string | null; area: string | null; tribunal: string | null;
    orgao_julgador: string | null; juiz: string | null; fase: string | null; status: string; responsavel: string | null; valor_causa: string | null;
    risco: string | null; valor_provisionado: string | null; parte_contraria: string | null; ultimo_andamento: string | null;
    ultimo_andamento_em: string | null; proximo_prazo: string | null; proximo_prazo_em: string | null; resultado: string | null;
    encerrado_em: string | null; criado_em: string; chance_exito?: number | null;
  }[];
  resumo?: ResumoCarteira;
}
export interface ResumoCarteira {
  total: number; emAndamento: number; encerrados: number; valorCausas: number; provisaoTotal: number;
  porRisco: { risco: string | null; processos: number; provisao: number }[];
  porArea: { nome: string | null; processos: number }[];
  porTribunal: { nome: string | null; processos: number }[];
  maioresProvisoes: { cliente: string; numero_cnj: string; valor: number }[];
  periodo: { de: string; ate: string; novos: number; encerrados: number } | null;
}
export interface MarcaImplantacao { situacao: 'feito' | 'testado' | 'dispensado'; observacao: string | null; marcado_em: string; por: string }
export interface Implantacao {
  passos: { id: string; titulo: string; descricao: string; automatico: boolean; feito: boolean; marca: MarcaImplantacao | null }[];
  validacoes: { chave: string; item: number; titulo: string; descricao: string; automatico: 'nao_configurado' | 'configurado' | 'testado' | null;
    marca: MarcaImplantacao | null; situacao: 'pendente' | 'configurado' | 'testado' | 'dispensado'; diasSemFalta?: number }[];
  progresso: { passos: number; totalPassos: number; validacoes: number; totalValidacoes: number };
  primeirosPassosConcluidos: boolean;
  demonstracao: { existe: boolean; ativa: boolean; ehEsta: boolean };
}
export interface Eu {
  id: string; nome: string; email: string; papel: Papel; escritorio: string;
  permissoes: Permissao[]; totpAtivo: boolean; senhaVencida: boolean; precisa2fa: boolean; inatividadeMinutos: number | null;
  tourConcluido: boolean;
  /** Termos de uso da versão atual ainda não aceitos (backlog 207). */
  termosPendentes?: boolean;
  /** Chaves de segurança cadastradas; somente leitura e fim do acesso temporário (backlog 139 e 140). */
  passkeys?: number; somenteLeitura?: boolean; acessoAte?: string | null; whatsapp?: string | null;
  /** Modo jurídico interno do escritório (backlog 397): a tela fala em áreas da empresa, não em clientes. */
  juridicoInterno?: boolean;
}
export interface RelatorioTitular {
  pessoa: { id: string; nome: string; eliminada: boolean };
  campos: { campo: string; rotulo: string; valor: string }[];
  processos: { id: string; numero: string; status: string; papel: string; encerrado_em: string | null }[];
  quantidades: Record<string, number>;
  guarda: { motivo: string; ate: string | null }[];
  solicitacoes: { id: string; tipo: string; status: string; recebida_em: string; prazo: string }[];
  podeEliminar: boolean;
}
export interface SolicitacaoTitular {
  id: string; pessoa_id: string | null; titular: string; tipo: string; descricao: string | null; canal: string | null;
  recebida_em: string; prazo: string; status: 'aberta' | 'atendida' | 'negada'; resposta: string | null; respondida_em: string | null;
  respondida_por_nome: string | null; atrasada: boolean;
}
export interface GuardaLgpd { anos: number | null; marcaDagua: boolean; processos: { id: string; numero: string; classe: string | null; encerrado: string; guarda_ate: string; documentos: number }[] }
export interface Ripd {
  escritorio: { nome: string; cnpj: string | null; cidade: string | null; uf: string | null; guarda_anos: number | null; marca_dagua: boolean; acesso_externo: string;
    exigir_2fa: boolean; senha_minima: number; senha_validade_dias: number | null; inatividade_minutos: number | null };
  volumes: Record<string, number>;
  servicos: { ia: boolean; email: boolean; asaas: boolean; zapsign: boolean; google: boolean; microsoft: boolean; push: boolean; copiaExterna: string | null; anexosS3: boolean };
  hospedado: boolean; geradoEm: string;
}
export interface ConsultaNumero {
  numero: string; tribunal: string | null; jaCadastrado: string | null; classe: string | null; assunto: string | null; orgao: string | null;
  juiz: string | null; valor: number | null; partes: { nome: string; tipo: string; polo: 'ativo' | 'passivo' | 'terceiro'; advogados: string[] }[];
  fontes: string[]; avisos: string[];
}
export interface ItemLinhaDoTempo { quando: string; tipo: string; titulo: string; detalhe: string | null; ref: string | null; destaque: boolean }
export interface NoArvore {
  id: string; pai: string | null; tipo: string | null; nivel: number; atual: boolean; numero_cnj: string; classe: string | null; status: string;
  orgao_julgador: string | null; prazos_abertos: number; proximo_prazo: { descricao: string; vencimento: string } | null;
}
export interface Julgado { id: string; tribunal: string; numero: string | null; julgado_em: string | null; ementa: string; link: string | null; observacao: string | null; criado_em: string; criado_por: string }
export interface ResultadoCalculo {
  linhas: { descricao: string; data: string; valor: number; fatorCorrecao: number; corrigido: number; jurosPercentual: number; juros: number; total: number }[];
  subtotal: number; multa: number; honorariosCumprimento: number; honorarios: number; total: number; avisos: string[]; memoria: string[];
}
export interface CaixaIntimacoes { host: string; porta: number; tls: boolean; usuario: string; pasta: string; remetentes: string[]; ativo: boolean; ultima_leitura_em: string | null; ultimo_erro: string | null; importadas: number; processos_por_email?: boolean; emails_arquivados?: number }
export interface Plantao { id: string; usuario_id: string; nome: string; inicio: string; fim: string; agora: boolean }
export interface SessaoAparelho { id: string; meio: string; navegador: string | null; sistema: string | null; ip: string | null; externo: boolean; criada_em: string; ultimo_uso_em: string }
export interface ChaveSeguranca { id: string; nome: string; criada_em: string; ultimo_uso_em: string | null }
export interface PoliticaSeguranca { senha_minima: number; senha_variada: boolean; senha_validade_dias: number | null; exigir_2fa: boolean; inatividade_minutos: number | null; acesso_externo: 'bloqueado' | 'com_2fa' | 'liberado' }
export interface ConfigLoginExterno { googleClientId: string | null; google: boolean; microsoftClientId: string | null; microsoft: boolean; microsoftTenant: string }
export interface PermissaoPapel { papel: 'coordenador' | 'associado' | 'estagiario'; permissao: Permissao; permitido: boolean }
export interface SegurancaPessoa { usuario_id: string; totp_ativo: boolean; senha_definida_em: string | null }
export interface RegistroAuditoria {
  id: string; criado_em: string; usuario_id: string | null; usuario: string | null; ip: string | null; tabela: string; registro_id: string;
  operacao: 'INSERT' | 'UPDATE' | 'DELETE' | 'EVENTO'; campos_alterados: string[] | null; detalhe: Record<string, unknown> | null;
  rotulo: string | null; processo_id: string | null;
}
export interface PaginaAuditoria { pagina: number; temMais: boolean; registros: RegistroAuditoria[] }
export interface Usuario { id: string; nome: string; papel: Papel; eu: boolean }
export interface TipoPrazo { id: string; codigo: string; nome: string; quantidade: number; unidade: string; area: string | null; base_legal: string | null; esteira_modelo_codigo: string | null }
export interface Marco { tipo: string; limite_em: string; concluido: boolean }

export interface PrazoCockpit {
  id: string; descricao: string; data_vencimento: string; numero_cnj: string; classe: string | null;
  responsavel: string; meu: boolean; marcos: Marco[] | null; processo_id?: string;
}

export interface Cockpit {
  usuario: { nome: string; papel: string; escritorio: string };
  hoje: string;
  limitePrazos: string;
  alertasCriticos: { id: string; tipo: string; titulo: string; corpo: string; criado_em: string }[];
  prazos: PrazoCockpit[];
  audienciasHoje: { id: string; titulo: string; inicio: string; fim: string; modalidade: string | null; link_sala: string | null; endereco: string | null; numero_cnj: string | null }[];
  aguardandoRevisao: { id: string; titulo: string; data_interna: string | null; responsavel: string | null; numero_cnj: string | null }[];
  /** Tarefas da própria pessoa: atrasadas, de hoje, dos próximos 7 dias e sem data. */
  minhasTarefas: { id: string; processo_id: string | null; titulo: string; status: string; prioridade: number; data_interna: string | null; numero_cnj: string | null; clientes: string | null }[];
  /** Todos os compromissos de hoje (audiência, reunião, diligência, perícia...). */
  agendaHoje: { id: string; tipo: string; titulo: string; inicio: string; fim: string; modalidade: string | null; link_sala: string | null; endereco: string | null; numero_cnj: string | null }[];
  intimacoes: { pendentes: number; verificar: number };
  aniversariantes: { id: string; nome: string; dia: string; d: number; idade: number; whatsapp: string | null; telefone: string | null; email: string | null }[];
}

export interface ProcessoResumo {
  id: string; numero_cnj: string; classe: string | null; area: string | null; fase: string | null; status: string;
  sigiloso_interno: boolean; tribunal: string | null; responsavel: string | null; clientes: string | null;
  prazos_abertos: number; proximo_vencimento: string | null; tags: string[]; risco: string | null; resultado: string | null; comarca: string | null;
}

export interface PrazoFicha {
  id: string; descricao: string; quantidade: number; unidade: string; em_dobro: boolean; data_publicacao: string | null;
  data_inicio_contagem: string; data_vencimento: string; status: string; justificativa_baixa: string | null;
  baixado_em: string | null; responsavel: string; baixado_por: string | null; comprovante: string | null; marcos: Marco[] | null;
  hora_vencimento?: string | null;
}

export interface TarefaResumo {
  id: string; titulo: string; status: string; prioridade: number; data_interna: string | null; etapa_ordem: number | null;
  responsavel: string | null; revisor: string | null;
}

export interface ProcessoFicha {
  id: string; numero_cnj: string; classe: string | null; assunto: string | null; area: string | null; fase: string | null;
  /**
   * Quando o processo mudou pela última vez. É a referência do aviso "outra pessoa alterou este
   * processo enquanto você o tinha aberto" (backlog 457): a tela guarda este valor ao abrir e
   * compara com o que a batida de presença devolve.
   */
  atualizado_em: string;
  /** Próximo passo explicado ao cliente no portal (backlog 270). */
  proximo_passo_cliente?: string | null;
  valor_causa: string | null; status: string; sigiloso_interno: boolean; responsavel_id: string | null; tribunal: string | null;
  responsavel: string | null; origem: string; criado_em: string; orgao_julgador: string | null; juiz: string | null; comarca: string | null;
  rito: string; tipo_caso: string; resumo_ia: string | null; resumo_ia_em: string | null; ia_ligada: boolean;
  tags: string[]; resultado: string | null; encerrado_em: string | null; motivo_encerramento: string | null; risco: string | null;
  /** Arquivo morto (backlog 229): andamentos compactados e texto dos documentos fora da busca. */
  arquivo_morto_em?: string | null;
  valor_provisionado: string | null; chance_exito?: number | null; vinculo?: 'carteira' | 'acompanhamento'; motivo_acompanhamento?: string | null;
  consulta_publica_em?: string | null; consulta_publica_resultado?: string | null;
  notas: { id: string; corpo: string; criado_em: string; autor: string }[];
  eventos: { id: string; tipo: string; titulo: string; inicio: string; cancelado_em: string | null }[];
  relacionados: { tipo: string; id: string; numero_cnj: string; classe: string | null; status: string; direto: boolean }[];
  acessos: { id: string; nome: string }[];
  origem_campos: Record<string, string>; ultima_movimentacao_em: string | null;
  andamentos_consultados_em: string | null; andamentos_resultado: string | null; andamentos_compactados?: number | null;
  partes: { id: string; nome: string; polo: string; eh_cliente: boolean; pessoa_id: string | null; whatsapp?: string | null }[];
  envolvidos: { id: string; nome: string; papel: string; observacao: string | null; oab: string | null; telefone: string | null; email: string | null }[];
  conflito: { parte: string; clientes: { id: string; nome: string }[] }[];
  documentos: Documento[];
  prazos: PrazoFicha[];
  tarefas: TarefaResumo[];
  andamentos: { id: string; data_hora: string; descricao: string; complemento: string | null; eh_decisao: boolean }[];
  intimacoes: { id: string; data_disponibilizacao: string; tipo_comunicacao: string | null; status: string; resumo: string }[];
}

export interface Documento {
  id: string; tipo: string; nome_arquivo: string; descricao: string | null; mime_type: string; tamanho_bytes: string | number;
  criado_em: string; enviado_por: string; processo_id?: string | null; numero_cnj?: string | null;
  assinatura?: AssinaturaResumo | null;
  compartilhar_cliente?: boolean;
}
export interface LinkPortal { id: string; criado_em: string; expira_em: string; revogado_em: string | null; ultimo_acesso_em: string | null; acessos: number; criado_por: string; valido: boolean }
export interface DadosPortal {
  escritorio: {
    nome: string;
    cidade: string | null;
    uf: string | null;
    marca?: { cor: string | null; cabecalho: string | null; rodape: string | null; temLogo: boolean } | null;
  };
  cliente: string;
  /** Resumo da carteira do cliente (backlog 270). */
  resumo?: { emAndamento: number; encerrados: number; proximasAudiencias: number; movimentados30dias: number };
  processos: { id: string; numero_cnj: string; classe: string | null; assunto: string | null; orgao: string | null; situacao: string;
    fase?: string | null; proximo_passo?: string | null; fase_desde?: string | null; ultima_movimentacao?: string | null;
    andamentos: { data: string; descricao: string }[]; audiencias: { inicio: string; titulo: string; modalidade: string | null; endereco: string | null }[] }[];
  documentos: { id: string; nome: string; descricao: string | null; criado_em: string; numero_cnj: string | null }[];
}
export interface AparelhoPush { id: string; aparelho: string | null; criado_em: string; usado_em: string | null }
export interface SignatarioAssinatura { nome: string; email: string | null; telefone: string | null; status: string; link: string | null; assinado_em: string | null }
export interface AssinaturaResumo {
  id: string; status: 'pendente' | 'assinado' | 'recusado'; provedor: 'zapsign' | 'manual'; signatarios: SignatarioAssinatura[]; documento_assinado_id: string | null;
}
export interface Assinatura extends AssinaturaResumo {
  documento_id: string; documento: string; descricao: string | null; assinado_em: string | null; criado_em: string; criado_por: string;
  processo_id: string | null; numero_cnj: string | null; pessoa_id: string | null; cliente: string | null;
}
export interface ConfigAssinatura { zapsign: boolean; final: string | null; ambiente: 'producao' | 'sandbox'; ligada: boolean }

export interface ClienteResumo {
  id: string; tipo: 'fisica' | 'juridica'; nome: string; documento: string | null; email: string | null; telefone: string | null;
  whatsapp: string | null; cidade: string | null; uf: string | null; ativo: boolean; processos_ativos: number; prazos_abertos: number;
}

export interface ClienteFicha {
  id: string; tipo: 'fisica' | 'juridica'; nome: string; documento: string | null; email: string | null; telefone: string | null;
  whatsapp: string | null; rg: string | null; nascimento: string | null; nacionalidade: string | null; estado_civil: string | null;
  profissao: string | null; representante: string | null; cep: string | null; logradouro: string | null; numero: string | null;
  complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; observacoes: string | null;
  ativo: boolean; criado_em: string; criado_por_nome: string | null;
  /** Boletim por e-mail (backlog 290): consentimento com data e origem. */
  boletim_consentido_em?: string | null; boletim_saiu_em?: string | null; boletim_origem?: string | null;
  processos: { id: string; numero_cnj: string; classe: string | null; status: string; area: string | null; polo: string; tribunal: string | null; responsavel: string | null; parte_contraria: string | null }[];
  prazos: { id: string; descricao: string; data_vencimento: string; processo_id: string; numero_cnj: string; responsavel: string }[];
  documentos: Documento[];
  atendimentos: { id: string; canal: string; data_hora: string; resumo: string; processo_id: string | null; numero_cnj: string | null; atendido_por: string }[];
  conflito: { processo_id: string; numero_cnj: string; nome: string; status: string }[];
}
export interface ContatoResumo { id: string; nome: string; documento: string | null; categorias: string[]; oab: string | null; email: string | null; telefone: string | null; processos: number }
export interface ContatoFicha {
  id: string; nome: string; documento: string | null; tipo: string; categorias: string[]; oab: string | null; email: string | null; telefone: string | null;
  observacoes: string | null; eh_cliente: boolean; criado_em: string;
  processos: { id: string; numero_cnj: string; classe: string | null; status: string; papel: string; clientes: string | null }[];
  conflito: { clientes: { id: string; nome: string; ativo: boolean }[]; contrarias: { processo_id: string; numero_cnj: string; nome: string; status: string }[] };
}
export interface PreviaImportacao {
  colunas: { titulo: string; campo: string | null; rotulo: string | null }[]; total: number; validas: number; importados: number;
  linhas: { linha: number; nome: string; documento: string | null; erro: string | null }[];
}
export interface Oportunidade {
  id: string; titulo: string; area: string | null; origem: string | null; etapa: 'lead' | 'proposta' | 'fechado' | 'perdido'; valor_estimado: string | null;
  proximo_contato: string | null; observacoes: string | null; motivo_perda: string | null; criado_em: string; atualizado_em: string; fechado_em: string | null;
  pessoa_id: string; pessoa: string; telefone: string | null; whatsapp: string | null; email: string | null; eh_cliente: boolean;
  responsavel_id: string | null; responsavel: string | null;
  // Captação (backlog 305, 312, 314): de onde veio, quanto vale, quantas retomadas e a conversa.
  score: string | null;
  score_detalhe: { confianca: string; pontos: { rotulo: string; valor: string }[] } | null;
  origem_detalhe: Record<string, string> | null;
  retomadas: number;
  proxima_retomada: string | null;
  conversa_id: string | null;
}
export interface Funil { janela: number; itens: Oportunidade[]; fechados: number; perdidos: number; valor_fechado: string; porOrigem: { origem: string; total: number; fechados: number }[] }

// --- Servidor e dados (backlog 121 a 130) ------------------------------------------------------

export interface Rotina { nome: string; rotulo: string; iniciada_em: string | null; terminada_em: string | null; ok: boolean | null; erro: string | null; duracao_ms: number | null; execucoes: number; falhas_seguidas: number; emExecucao: boolean }
export interface TesteRestauracao { em: string; arquivo: string | null; ok: boolean; erro?: string; contagens?: Record<string, number>; documentosConferidos?: number; documentosFaltando?: number; ms?: number }
export interface SaudeServidor {
  agora: string;
  disco: { pasta: string; livre: number; total: number } | null;
  banco: { tamanho: number; tipo: string; maioresTabelas: { tabela: string; bytes: number }[] };
  arquivos: { bytes: number; arquivos: number } | null;
  filas: Record<string, number>;
  rotinas: Rotina[];
  backup: { situacao: { em: string; arquivo?: string; tamanho?: number; erro?: string } | null; teste: TesteRestauracao | null; testePendente: boolean; pasta: { bytes: number; arquivos: number } | null } | null;
  compactados: { processos: number; andamentos: number; aposAnos: number | null };
  api: { memoriaMb: number; noArDesde: string; node: string };
}
export interface DestinoS3 { endpoint: string; regiao: string; bucket: string; prefixo?: string; chaveAcesso: string }
export interface CopiaExterna {
  disponivel: boolean; configurada: boolean; ativo: boolean; manter: number;
  destino: ({ tipo: 'pasta'; pasta: string } | ({ tipo: 's3'; temSegredo?: boolean } & DestinoS3)) | null;
  situacao: { em: string; ok: boolean; erro?: string; destino?: string; ultimoBanco?: string; ultimoSucessoEm?: string; documentosEnviados?: number; pendentes?: number;
    verificacao?: { em: string; ok: boolean; arquivo?: string; erro?: string } } | null;
  trazer: { em: string; etapa: string; ok?: boolean; erro?: string; arquivo?: string; documentos?: number; chaveImportada?: boolean; concluidoEm?: string } | null;
}
export interface AnexosNuvem {
  disponivel: boolean; configurada: boolean;
  config: (DestinoS3 & { ativo: boolean; manterLocalDias: number | null }) | null;
  situacao: { em: string; ok: boolean; erro?: string; enviados: number; naNuvem: number; soNaNuvem: number; trazidos?: number; pendentes: number } | null;
}

export interface SituacaoBackups {
  disponivel: boolean; pasta: string | null; pedidoPendente: boolean; intervaloHoras?: number; banco?: 'embutido' | 'postgres';
  backups: { nome: string; tamanho: number; em: string; manual: boolean; externo?: boolean }[];
  situacao: { em: string; arquivo?: string; tamanho?: number; erro?: string; manual?: boolean } | null;
  ultimaRestauracao?: { em: string; arquivo: string } | null;
  restauracaoPendente: { arquivo: string; pedidoEm: string } | null;
}

export interface Lancamento {
  id: string; natureza: 'receita' | 'despesa'; categoria: string; descricao: string; valor: string; vencimento: string;
  pago_em: string | null; valor_pago: string | null; forma_pagamento: string | null; pessoa_id: string | null; pessoa: string | null;
  processo_id: string | null; numero_cnj: string | null; contrato_id: string | null; parcela: number | null; parcelas: number | null;
  reembolsavel: boolean; reembolso_de_id: string | null; observacoes: string | null;
  situacao: 'aberto' | 'vencido' | 'pago' | 'cancelado'; criado_por: string;
  cobranca: CobrancaResumo | null; nota: NotaResumo | null; eh_repasse: boolean;
  eh_fatura_horas?: boolean;
  /** Conta a pagar (backlog 251): aprovação do sócio, boleto anexado e código de barras. */
  aprovacao?: 'pendente' | 'aprovada' | 'recusada' | null; aprovacao_motivo?: string | null; boleto_nome?: string | null; codigo_barras?: string | null;
}
export interface CobrancaResumo {
  id: string; forma: 'boleto' | 'pix' | 'boleto_pix'; status: 'pendente' | 'vencida' | 'paga' | 'estornada'; link: string | null;
  link_boleto: string | null; linha_digitavel: string | null; pix_copia_cola: string | null; vencimento: string;
}
export interface NotaResumo { id: string; status: 'processando' | 'emitida' | 'erro'; numero: string | null; link_pdf: string | null; mensagem: string | null }
export interface NotaFiscal {
  id: string; lancamento_id: string; provedor: string | null; numero: string | null; status: string; valor: string; descricao_servico: string;
  link_pdf: string | null; link_xml: string | null; mensagem: string | null; emitida_em: string | null; criado_em: string;
  cliente: string | null; cliente_documento: string | null; lancamento: string;
}
export interface ParticipanteRateio { usuario_id: string | null; pessoa_id: string | null; nome: string; percentual: string }
export interface Repasse {
  id: string; valor: string; percentual: string; pago_em: string | null; usuario_id: string | null; pessoa_id: string | null;
  beneficiario: string; tipo: 'escritorio' | 'correspondente'; lancamento_id: string; descricao: string; recebido: string;
  recebido_em: string; cliente: string | null; numero_cnj: string | null;
}
export interface Repasses { itens: Repasse[]; totais: { beneficiario: string; tipo: string; pendente: number; pago: number }[] }
export interface ConfigCobranca {
  asaas: boolean; asaasFinal: string | null; ambiente: 'producao' | 'sandbox'; pixChave: string | null; pixNome: string | null;
  pixCidade: string | null; nfseServicoCodigo: string | null; nfseServicoNome: string | null; nfseIss: string | null;
  nfseObservacoes: string | null; atualizadoEm: string | null;
}
export interface PaginaCobranca {
  id: string; descricao: string; valor: string; vencimento: string; pago_em: string | null; cliente: string | null;
  cliente_documento: string | null; escritorio: string; escritorio_cnpj: string | null; numero_cnj: string | null;
  cobranca: (CobrancaResumo & { valor: string }) | null;
}
export interface PixCopiaECola { copiaECola: string; valor: number; descricao: string; cliente: string | null }
interface Totais { previsto: string; realizado: string; pendente: string }
export interface ResumoFinanceiro {
  periodo: { de: string; ate: string; hoje: string };
  receitas: Totais; despesas: Totais; saldo: number;
  atrasado: { receber: { total: string; quantidade: number }; pagar: { total: string; quantidade: number } };
  categorias: { natureza: string; categoria: string; previsto: string; realizado: string }[];
  devedores: { pessoa_id: string; nome: string; total: string; quantidade: number; mais_antigo: string }[];
  proximos: Lancamento[];
}
export interface ContratoHonorarios {
  id: string; tipo: string; descricao: string; valor: string | null; percentual_exito: string | null; assinado_em: string | null;
  status: string; observacoes: string | null; pessoa_id: string; pessoa: string; processo_id: string | null; numero_cnj: string | null;
  lancado: string; recebido: string; parcelas_abertas: number; rateio: ParticipanteRateio[];
  assinatura?: string | null; assinatura_forma?: string | null; valor_hora?: string | null;
}
export interface Recibo {
  id: string; descricao: string; valor_pago: string; pago_em: string; forma_pagamento: string | null; pagador: string | null;
  pagador_documento: string | null; numero_cnj: string | null; escritorio: string; escritorio_cnpj: string | null;
  emitido_por: string | null; valor_extenso: string;
}
export interface PrestacaoContas {
  pessoa: { id: string; nome: string; documento: string | null; escritorio: string; escritorio_cnpj: string | null };
  de: string | null; ate: string | null; itens: Lancamento[];
  totais: { despesasCobradas: number; cobradoCliente: number; pagoCliente: number; emAberto: number };
}

export interface PrazoLista {
  id: string; descricao: string; quantidade: number; unidade: string; em_dobro: boolean; data_publicacao: string | null;
  data_vencimento: string; vencimento_calculado: string; status: string; processo_id: string; numero_cnj: string;
  tribunal: string | null; comarca: string | null; responsavel_id: string; responsavel: string; criado_por: string; criado_por_id: string;
  conferido_em: string | null; conferido_por: string | null; baixado_em: string | null; baixado_por: string | null;
  conferencias_exigidas?: number; conferido2_em?: string | null; conferido2_por?: string | null;
  reaberto_em: string | null; justificativa_reabertura: string | null; recalculado_em: string | null; clientes: string | null;
}
export interface EventoCalendarioEscritorio {
  id: string; descricao: string; efeito: string; data_inicio: string; data_fim: string; abrangencia: string; uf: string | null;
  tribunal: string | null; comarca?: string | null; fonte: string | null; criado_por?: string;
}
export interface PrazoAfetado { id: string; descricao: string; data_vencimento: string; numero_cnj: string; processo_id: string }
export interface PrazoRecalculado { id: string; descricao: string; numero_cnj: string; antes?: string; depois?: string; mudou?: boolean; erro?: string }
export interface HistoricoPrazo { em: string; quem: string; operacao: string; mudancas: { campo: string; rotulo: string; antes: string | null; depois: string | null }[]; justificativa: string | null }
export interface PainelPrazos {
  dias: number;
  pessoas: { id: string; nome: string; papel: string; semana: number; tarefas: number }[];
  prazos: { id: string; descricao: string; data_vencimento: string; responsavel_id: string; processo_id: string; numero_cnj: string; conferido: boolean; vencido: boolean }[];
}
export interface ItemCatalogoFeriado {
  id: number; abrangencia: 'estadual' | 'municipal' | 'movel' | 'forense'; uf: string | null; municipio: string | null; regra: string | null; descricao: string; fonte: string;
  datas: { ano: number; data: string; importado: boolean }[];
}
export interface ModeloEsteira {
  id: string; codigo: string; nome: string; ativo: boolean; tipos_prazo: string | null;
  etapas: { ordem: number; titulo: string; papel: string | null; dias: number }[];
}
export interface TarefaDetalhe {
  id: string; titulo: string; descricao: string | null; status: string; prioridade: number; data_interna: string | null;
  checklist: { texto: string; feito: boolean }[]; recorrencia: string | null; recorrencia_ate: string | null;
  responsavel_id: string | null; revisor_id: string | null; responsavel: string | null; revisor: string | null;
  processo_id: string | null; numero_cnj: string | null; devolucoes: number; criado_em: string; criado_por: string;
  comentarios: { id: string; corpo: string; criado_em: string; autor: string; meu: boolean }[];
}

export interface NomeMonitorado {
  id: string; tipo: 'advogado' | 'parte'; nome: string; monitorar: boolean; ultima_captura_em: string | null;
  ultima_captura_resultado: string | null; falhas_seguidas: number; intimacoes: number;
}
export interface CarteiraOab {
  oab: string; de: string; ate: string; publicacoes: number;
  processos: { numeroCnj: string; tribunal: string | null; orgao: string | null; publicacoes: number; ultima: string; partes: string[]; jaCadastrado: boolean }[];
}
export interface ResultadoImportacao {
  simulado: boolean; importados: number; erros: number;
  resultados: { linha: number; numeroCnj: string; ok: boolean; erro?: string; id?: string }[];
}
export interface EstatisticasIntimacoes {
  dias: { dia: string; recebidas: number }[];
  fontes: { tipo: 'oab' | 'nome'; rotulo: string; monitorar: boolean; ultima_captura_em: string | null; ultima_captura_resultado: string | null; falhas_seguidas: number }[];
}
export interface SugestaoIntimacao {
  prazo: { tipoCodigo: string; tipoPrazoId: string; tipoNome: string; quantidade: number; unidade: string; diasDoTexto: boolean; trecho: string; doInteiroTeor?: boolean } | null;
  audiencia: { data: string; hora: string | null; titulo: string; virtual: boolean; trecho: string } | null;
  /** Sugestão da IA (backlog 141): prazo e tarefa preenchidos, ou o erro da última tentativa. */
  ia?: { erro: string } | SugestaoIaOk | null;
}
export interface SugestaoIaOk {
  erro?: undefined; tipoCodigo: string | null; tipoPrazoId: string | null; tipoNome: string | null; quantidade: number | null; unidade: string;
  motivo: string | null; trecho: string | null; tarefa: { titulo: string; descricao: string | null } | null; usouInteiroTeor: boolean;
}

export interface PreferenciasNotificacao {
  notificar_windows: boolean; som: boolean; nivel_minimo: string; silencio_inicio: string | null; silencio_fim: string | null;
  email_diario: boolean; email_hora: string; email_enviado_em: string | null; email: string; emailConfigurado: boolean; email_semanal?: boolean;
}
export interface ConfigEmail {
  host: string; porta: number; seguro: boolean; usuario: string | null; tem_senha: boolean; remetente: string; ativo: boolean;
  ultimo_teste_em: string | null; ultimo_teste_resultado: string | null;
}

export interface TarefaQuadro extends TarefaResumo {
  descricao: string | null; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null;
  numero_cnj: string | null; prazo: string | null; data_vencimento: string | null;
  // Backlog 341 e 358: o peso da tarefa e o aceite de quem recebeu a delegação.
  pontos: number | null; delegada_em: string | null; aceita_em: string | null; delegada_por: string | null;
}

export interface IntimacaoResumo {
  id: string; data_disponibilizacao: string; data_publicacao: string | null; orgao: string | null; tipo_comunicacao: string | null;
  status: string; criterio_match: string; acao: string | null; resumo: string; processo_id: string | null; numero_cnj: string | null;
  triada_por: string | null; triada_em: string | null; nome_monitorado?: string | null;
  classificacao?: string | null; classificacao_origem?: string | null;
}

export interface Intimacao extends Omit<IntimacaoResumo, 'resumo'> {
  /** Intimação do portal do tribunal (backlog 237). */
  origem?: string; portal_envio?: string | null; portal_consulta?: string | null; portal_sistema?: string | null;
  teor: string; classe: string | null; sugestao: SugestaoIntimacao; responsavel_id: string | null;
  inteiro_teor: string | null; inteiro_teor_status: 'obtido' | 'indisponivel' | 'erro' | null; inteiro_teor_mensagem: string | null;
  inteiro_teor_em: string | null; inteiro_teor_documento_id: string | null; link_teor: string | null;
}

export interface CalculoPrazo {
  dataDisponibilizacao: string | null; dataPublicacao: string; inicioContagem: string; vencimento: string;
  quantidadeEfetiva: number; unidade: string; rito?: string; avisos?: string[]; horaVencimento?: string;
  diasExcluidos: { data: string; motivo: string; descricao?: string }[];
  prorrogacoes: { de: string; para: string; motivo: string; descricao?: string }[];
  marcos: { tipo: string; data: string; horaLimite?: string }[];
}

export interface PessoaEquipe {
  id: string; nome: string; email: string; papel: Papel; ativo: boolean; ultimo_acesso_em: string | null; eu: boolean;
  tem_senha: boolean; convite_expira_em: string | null; somente_leitura?: boolean; acesso_ate?: string | null;
  areas?: string[] | null; so_atribuidos?: boolean; externo?: boolean;
  /** Pediu acesso pela tela de entrada e espera a resposta de um sócio (0.9.7). */
  acesso_pedido_em?: string | null;
}
export interface Escritorio { id: string; nome: string; cnpj: string | null; cidade: string | null; uf: string | null; endereco: string | null; plano: string; fuso_horario: string; marcos_padrao: { tipo: string; dias_antes: number; hora_limite?: string }[]; escalonar_minutos: number }
export interface EventoAgenda {
  id: string; tipo: string; titulo: string; inicio: string; fim: string; modalidade: string | null; endereco: string | null;
  link_sala: string | null; observacoes: string | null; processo_id: string | null; numero_cnj: string | null;
  participantes: { id: string; nome: string }[] | null;
  criado_por: string; data: string; hora_inicio: string; hora_fim: string;
  serie_id: string | null; recorrencia: string | null; sala_id: string | null; sala: string | null;
}
export interface ModeloResumo { id: string; nome: string; categoria: string; descricao: string | null; padrao: boolean; atualizado_em: string }
export interface Modelo extends ModeloResumo { conteudo: string }
export interface GrupoCampos { grupo: string; campos: [string, string][] }
export interface ModeloGerado { texto: string; faltando: string[]; desconhecidos: string[]; erros: string[]; modelo: string; categoria: string; arquivo: string }
export interface BlocoModelo { id: string; nome: string; descricao: string | null; conteudo: string; atualizado_em: string; usado_em: { id: string; nome: string }[] }
export interface PontoRevisado { ponto: string; situacao: 'ok' | 'atencao' | 'ausente'; trecho: string | null; comentario: string }
export interface CertificadoIcp { titular: string; documento: string | null; emissor: string; validoDe: string; validoAte: string; icpBrasil: boolean }
export interface FichaDocumento {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; tamanho_bytes: string; criado_em: string;
  processo_id: string | null; pessoa_id: string | null; pasta: string | null; etiquetas: string[]; versao: number; texto_status: string | null;
  resumo_ia: string | null; resumo_ia_em: string | null; revisao_ia: { pontos: PontoRevisado[]; resumo: string | null } | null; revisao_ia_em: string | null;
  rascunho_ia: boolean; revisado_em: string | null; revisado_por: string | null;
  assinatura_icp: (CertificadoIcp & { motivo: string; assinado_em: string }) | null;
  enviado_por: string | null; numero_cnj: string | null; pessoa: string | null; tamanho_texto: number | null; iaDocumentos: boolean;
  versoes: { versao: number; nome_arquivo: string; tamanho_bytes: string; enviado_em: string; enviado_por: string | null; substituida_em: string; substituida_por: string | null; nota: string | null }[];
}
export type TrechoComparado = { tipo: 'igual' | 'incluido' | 'removido'; texto: string } | { tipo: 'omitido'; quantidade: number };
export interface Comparacao { de: number; para: number; incluidos: number; removidos: number; simplificado: boolean; trechos: TrechoComparado[] }
export interface DocumentoOrganizado {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; criado_em: string; processo_id: string | null; pessoa_id: string | null;
  pasta: string | null; etiquetas: string[]; versao: number; numero_cnj: string | null; pessoa: string | null;
}
export interface RespostaAcervo { resposta: string; documentos: { n: number; id: string; nome: string; numero_cnj: string | null; pessoa: string | null }[]; citados: number[] }

export interface ItemExtrato {
  id: string; conta: string; data: string; valor: number; descricao: string; situacao: string; lancamento_id: string | null; lancamento: string | null;
  sugestoes: { id: string; pontos: number; motivo: string; jaBaixado: boolean; descricao: string; pessoa: string | null; vencimento: string; pago_em: string | null }[];
}
export interface LinhaDre { natureza: string; categoria: string; porMes: number[]; total: number }
export interface Dre { ano: number; meses: string[]; receitas: LinhaDre[]; despesas: LinhaDre[]; totalReceitas: number[]; totalDespesas: number[]; resultado: number[] }
export interface FluxoProjetado {
  hoje: string; saldoInicial: number; meses: string[]; entradas: number[]; mensalidades: number[]; exito: number[]; saidas: number[]; fixasEstimadas: number[]; saldo: number[];
}
export interface HonorarioPrevisto {
  id: string; processo_id: string; numero_cnj: string; tipo: 'exito' | 'sucumbencia'; base: string | null; percentual: string | null; valor: string;
  previsto_para: string | null; observacoes: string | null; chance_exito: number | null; risco: string | null; ponderado: string;
  situacao: 'previsto' | 'lancado' | 'recebido' | 'perdido'; lancamento_id: string | null; vencimento: string | null; recebido_em: string | null; cliente: string | null;
}
export interface Regua { ativa: boolean; dias: number[]; email: boolean; whatsapp: boolean;
  enviados: { dia: number; canal: string; enviado_em: string | null; erro: string | null; descricao: string; valor: string; vencimento: string; cliente: string | null }[] }
export interface HorasCliente { pessoaId: string; cliente: string; minutos: number; valor: number; semValor: number;
  itens: { apontamento_id: string; data: string; usuario: string; descricao: string | null; numero_cnj: string | null; minutos: number; valor_hora: string | null }[] }
export interface FaturaHoras {
  id: string; descricao: string; valor: string; vencimento: string; pago_em: string | null; cancelado_em: string | null; cliente: string | null; documento: string | null;
  escritorio: string; escritorio_cnpj: string | null;
  itens: { data: string; usuario: string; descricao: string | null; numero_cnj: string | null; minutos: number; valor_hora: string; valor: string }[];
}
export interface CentroCusto { id: string; nome: string; usuario_id: string | null; usuario: string | null; ativo: boolean }
export interface MetaFinanceira { id: string; ano: number; alvo: 'escritorio' | 'socio' | 'area'; usuario_id: string | null; usuario: string | null; area: string | null;
  valor: string; realizado: string; percentual: number; esperado: number }
export interface ContaAdiantamento {
  pessoaId: string; nome: string; saldo: number;
  movimentos: { id: string; tipo: 'deposito' | 'uso' | 'devolucao'; valor: string; data: string; descricao: string; forma: string | null; numero_cnj: string | null; cancelado_em: string | null; criado_por: string | null }[];
  reembolsos: { id: string; descricao: string; valor: string; vencimento: string; numero_cnj: string | null }[];
}

export interface PreCadastro {
  id: string; nome_sugerido: string | null; pessoa_id: string | null; pessoa: string | null; status: 'aberto' | 'enviado' | 'aprovado' | 'cancelado';
  nome_enviado: string | null; arquivos: number; expira_em: string; enviado_em: string | null; aprovado_em: string | null; criado_em: string; criado_por: string; vencido: boolean;
}
export interface PreCadastroDetalhe {
  id: string; nome_sugerido: string | null; pessoa_id: string | null; pessoa: string | null; status: string; dados: Record<string, string> | null;
  arquivos: { nome: string; mime: string; tamanho: number }[]; expira_em: string; enviado_em: string | null;
  conflito: { clientes: { id: string; nome: string }[]; contrarias: { processo_id: string; numero_cnj: string; nome: string }[] };
}
export interface MensagemCliente {
  id: string; canal: 'portal' | 'whatsapp' | 'email'; direcao: 'entrada' | 'saida'; texto: string; erro: string | null; lida_em: string | null;
  criado_em: string; processo_id: string | null; numero_cnj: string | null; autor: string | null;
}
export interface AvisoCliente {
  id: string; processo_id: string; numero_cnj: string; pessoa_id: string; cliente: string; marco: string; texto: string; status: string; canais: string[];
  pedir_avaliacao: boolean; criado_em: string; decidido_em: string | null; decidido_por: string | null; andamento: string | null; tem_email: boolean; tem_whatsapp: boolean;
}
export interface Aniversariante { pessoa_id: string; nome: string; titulo: string; data: string; anual: boolean; email: string | null; fone: string | null; dias: number; proxima: string; idade: number | null }
export interface AgendaPublica { ativa: boolean; titulo: string; duracao_min: number; dias_semana: number[]; hora_inicio: string; hora_fim: string; antecedencia_horas: number; janela_dias: number; modalidade: string }
export interface PaginaPublica { ativa: boolean; slug?: string; endereco?: string | null; apresentacao?: string | null; areas?: string | null }

export interface Ausencia {
  id: string; usuario_id: string; nome: string; inicio: string; fim: string; motivo: string; substituto_id: string | null; substituto: string | null;
  observacao: string | null; fora_hoje: boolean; prazos_no_periodo: number; tarefas_abertas: number;
}
export interface Produtividade {
  id: string; nome: string; papel: string; prazos_cumpridos: number; prazos_no_prazo: number; prazos_perdidos: number; prazos_atrasados: number;
  tarefas_concluidas: number; devolucoes: number; minutos: number; carga_prazos_semana: number; carga_tarefas: number; ausente: boolean;
}
export interface Treinamento { perfil: string; titulo: string; concluidos: number; passos: { id: string; titulo: string; texto: string; link: string; concluido: boolean }[] }
export interface Apresentacao {
  escritorio: string; hoje: string; processos: { ativos: number; novos: number; encerrados: number }; porArea: { area: string; n: number }[];
  prazos: { semana: number; vencidos: number; cumpridos_mes: number; no_prazo_mes: number };
  financeiro: { recebido_mes: string; a_receber: string; vencido: string; despesas_mes: string } | null; meta: { valor: string; realizado: string } | null;
  horas: number; nps: { total: number; promotores: number; detratores: number; nps: number | null }; leads: { abertos: number; fechados_mes: number };
}
export interface ResultadoImportacao {
  tipo: string; colunas: { titulo: string; campo: string | null; rotulo: string | null }[]; total: number; validas: number; importadas: number;
  linhas: { linha: number; ok: boolean; erro?: string; resumo: string }[];
}

export interface ResultadoBusca {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; criado_em: string; processo_id: string | null;
  pessoa_id: string | null; texto_status: string | null; numero_cnj: string | null; pessoa: string | null; trecho: string | null;
  /** Documento lido por OCR (backlog 426): em que página da foto o termo aparece. */
  naFoto?: { pagina: number; ocorrencias: number };
}
/** Conversa interna da equipe (backlog 349). */
export interface ConversaEquipe {
  tipo: 'processo' | 'tarefa'; id: string; titulo: string; processo: string | null; ultima: string; ultima_em: string; ultimo_autor: string;
  nao_lidas: number; mencoes_nao_lidas: number;
}
export interface MensagemConversa {
  id: string; corpo: string; criado_em: string; autor: string; minha: boolean; nova: boolean; me_citou: boolean;
  respondendo_a: string | null; respondendo_a_autor: string | null; respondendo_a_trecho: string | null; lida_por: string[];
}
export interface FioConversa { tipo: 'processo' | 'tarefa'; id: string; titulo: string; processoId: string | null; mensagens: MensagemConversa[] }
/** Onboarding do novo colaborador (backlog 356). */
export interface OnboardingPessoa {
  id: string; nome: string; papel: string; desde: string; completo?: boolean;
  trilha: { concluidos: number; total: number };
  acessos: { item: string; titulo: string; automatico: boolean; liberado: boolean; em: string | null; por: string | null }[];
  acessosLiberados: number;
  caso: { processo_id: string; numero_cnj: string | null; mentor_id: string; mentor: string; definido_em: string; concluido_em: string | null; concluido_por: string | null; nota: string | null } | null;
}
/** OCR melhor (backlog 426): caixas em % da página endireitada. */
export interface CaixaOcr { x: number; y: number; l: number; a: number }
export interface ResumoOcr { lido: boolean; comPosicoes: boolean; paginas: number; inclinacoes: number[]; torto: boolean; tabelas: number }
export interface OcorrenciaOcr { pagina: number; caixas: CaixaOcr[]; trecho: string }
export interface TabelaOcr { pagina: number; linhas: string[][]; caixa: CaixaOcr }
export interface ConfigIa {
  ligada: boolean; configurada: boolean; ativo: boolean; classificarComIa: boolean; enviarDocumentos?: boolean;
  chaveFinal: string | null; atualizadoEm: string | null;
  // Backlog 321, 322, 323 e 328: copiloto, resumos em dia, teto de gasto e servidor de IA do escritório.
  copiloto: boolean; resumoAutomatico: boolean; baseUrl: string | null; modeloLocal: string | null; tetoMesCentavos: number | null;
}
export interface Sala { id: string; nome: string; capacidade: number | null; ativa: boolean }
export interface Disponibilidade {
  duracao: number;
  dias: { dia: string; fimDeSemana: boolean; livres: { inicio: string; fim: string }[]; ocupados: { inicio: string; fim: string; titulo: string; quem: string }[] }[];
}
export interface Apontamento {
  id: string; usuario_id: string; usuario: string; processo_id: string | null; numero_cnj: string | null; tarefa_id: string | null; tarefa: string | null;
  descricao: string | null; data: string; minutos: number | null; iniciado_em: string | null; faturavel: boolean; meu: boolean;
  cliente: string | null; cliente_id: string | null;
}
export interface TotalHoras { id: string; nome: string; minutos: number; faturaveis: number }
export interface Timesheet {
  de: string; ate: string; itens: Apontamento[]; total: number; faturavel: number;
  porPessoa: TotalHoras[]; porCliente: TotalHoras[]; porProcesso: TotalHoras[];
}
export interface PrazoAgenda { id: string; descricao: string; data_vencimento: string; processo_id: string; numero_cnj: string; responsavel: string }
export interface TarefaAgenda { id: string; titulo: string; status: string; data: string; processo_id: string | null; numero_cnj: string | null; responsavel: string | null }
export interface ExternoAgenda {
  id: string; titulo: string; local: string | null; dia_inteiro: boolean; inicio: string; fim: string; provedor: string; agenda: string;
  data: string; hora_inicio: string; hora_fim: string;
}
export interface Agenda {
  de: string; ate: string; eventos: EventoAgenda[]; prazos: PrazoAgenda[]; tarefas: TarefaAgenda[];
  /** Compromissos da agenda do Google/Outlook da própria pessoa. */
  externos: ExternoAgenda[];
}
export interface AgendaExternaLigada { id: string; provedor: 'google' | 'outlook' | 'outro'; nome: string; ativo: boolean; ultima_sync_em: string | null; eventos: number; erro: string | null }
export interface EdicaoDiario { data: string; origem: string; status: 'lida' | 'sem_edicao' | 'erro'; paginas: number | null; encontradas: number; erro: string | null }
export interface DiarioComplementar {
  id: string; nome: string; tribunal_sigla: string | null; url_modelo: string | null; ativo: boolean; ultima_leitura_em: string | null;
  falhas_seguidas: number; ultimo_erro: string | null; edicoes: EdicaoDiario[];
}
export interface LeituraDiario { status: 'lida' | 'sem_edicao' | 'erro'; paginas: number; encontradas: number; novas: number; mensagem: string }

export interface Alerta {
  id: string; nivel: 'critico' | 'alto' | 'medio' | 'informativo'; tipo: string; titulo: string; corpo: string;
  criado_em: string; lido_em: string | null; ciente_em: string | null; nivel_escalonamento: number;
  processo_id: string | null; tarefa_id: string | null; prazo_id: string | null;
}

export interface Oab {
  id: string; numero: string; uf: string; nome_advogado: string; monitorar: boolean;
  ultima_captura_em: string | null; ultima_captura_resultado: string | null; usuario_id: string | null; usuario: string | null;
}

// --- Contratos conferidos também pela API (a rota declara o retorno com eles) -------------

export interface Termos { versao: string; aceitoEm: string | null }
export interface SituacaoNovidades { mostrar: boolean; versaoVista: string | null }
export interface DiaConferencia { dia: string; djen_esperado: number; djen_faltando: number; datajud_conferidos: number; datajud_faltando: number; erros: number }
export interface ItemConferencia { dia: string; fonte: string; alvo: string; esperado: number; encontrado: number; faltando: number; erro: string | null }
export interface ConferenciaCaptura { diasSemFalta: number; semanaCompleta: boolean; dias: DiaConferencia[]; itens: ItemConferencia[] }
export interface ResultadoConferencia { escritorios: number; djenFaltando: number; datajudFaltando: number }
export interface SugestaoEnviada { id: string; codigo: string | null; encaminhar: boolean }
export interface SugestaoItem {
  id: string; tipo: string; texto: string; tela: string | null; com_diagnostico: boolean; encaminhada_em: string | null; erro_envio: string | null;
  resolvida_em: string | null; criado_em: string; autor: string; codigo: string | null; resposta: string | null; respondida_em: string | null;
}

// --- Operação (backlog 221 a 230) -----------------------------------------------------------------

export interface Manutencao { aviso: { em: string; mensagem: string } | null; bloqueada: boolean; origem: 'socio' | 'atualizacao' | null; desde: string | null }
export interface LinhaRegistro { em: string; nivel: 'erro' | 'aviso' | 'info' | 'depuracao'; contexto: string | null; mensagem: string; detalhe?: string }
export interface Reinicio { em: string; servico: string; motivo: string }
export interface HistoricoRotina {
  nome: string; rotulo: string; falhas: number; mediaMs: number; maxMs: number;
  execucoes: { em: string; ms: number; ok: boolean; erro: string | null }[];
}
export interface Integridade { em: string; ok: boolean; tabelas: number; linhas: number; erros: string[]; duracaoMs: number }
export interface UsoLimites {
  max_usuarios: number | null; max_armazenamento_mb: number | null; max_ia_mes: number | null;
  usuarios: number; armazenamento_mb: number; ia_mes: number;
}

// --- Prazos e intimações, terceira rodada (backlog 231 a 240) --------------------------------------

export interface RevisaoCalendario { ano: number; nacionais: number; recesso: boolean; locais: number; do_catalogo: number; revisao: { conferido_em: string; observacao: string | null; por: string } | null }
export interface ResultadoPrescricao { natureza: 'prescricao' | 'decadencia'; inicio: string; termo: string; vencimento: string; diasSuspensos: number; prorrogadoDe: string | null; avisos: string[] }
export interface Prescricao {
  id: string; natureza: 'prescricao' | 'decadencia'; descricao: string; fundamento: string | null; marco_inicial: string; anos: number; meses: number; dias: number;
  interrupcao: string | null; suspensoes: { inicio: string; fim: string; motivo?: string }[]; vencimento: string; memoria: ResultadoPrescricao;
  status: 'aberta' | 'resolvida'; resolucao: string | null; processo_id: string | null; numero_cnj: string | null; pessoa_id: string | null; cliente: string | null;
  responsavel_id: string; responsavel: string; dias_restantes: number;
}
export interface CienciaPortal { ciencia: string; motivo: 'consulta' | 'tacita'; limiteConsulta: string; prorrogadoDe: string | null; avisos: string[] }
export interface AcertoLeitura {
  geral: { prazos: number; seguidas: number; acerto: number | null }; ia: { prazos: number; seguidas: number; acerto: number | null }; regras: { prazos: number; seguidas: number; acerto: number | null };
  porTipo: { origem: string; classificacao: string; seguidas: number; corrigidas: number; tipo_trocado: number; quantidade_trocada: number }[];
}
export interface PautaSemana {
  pessoa: { id: string; nome: string }; inicio: string;
  dias: { dia: string; eventos: { hora: string; fim: string | null; tipoRotulo: string; titulo: string; endereco: string | null; link_sala: string | null; sala: string | null; numero_cnj: string | null; cliente: string | null }[];
    prazos: { hora: string | null; descricao: string; numero_cnj: string; conferido: boolean }[]; tarefas: { titulo: string; numero_cnj: string | null }[] }[];
}
