import { APP_GUARD } from '@nestjs/core';
import { RecursoGuard } from './infra/recurso.guard.js';
import { Module } from '@nestjs/common';
import { AgendaController } from './agenda/agenda.controller.js';
import { IcalController } from './agenda/ical.controller.js';
import { SalasController } from './agenda/salas.controller.js';
import { TimesheetController } from './timesheet/timesheet.controller.js';
import { ModelosController } from './modelos/modelos.controller.js';
import { ContatosController } from './clientes/contatos.controller.js';
import { ImportarClientesController } from './clientes/importar.controller.js';
import { FunilController } from './clientes/funil.controller.js';
import { IaController } from './ia/ia.controller.js';
import { ExportacaoController } from './exportacao/exportacao.controller.js';
import { DiagnosticoController } from './diagnostico.controller.js';
import { IaService } from './ia/ia.service.js';
import { IaDocumentosService } from './ia/ia-documentos.service.js';
import { AcervoController } from './documentos/acervo.controller.js';
import { OcrController } from './documentos/ocr.controller.js';
import { ConversasController } from './equipe/conversas.controller.js';
import { OnboardingColaboradorController } from './equipe/onboarding.controller.js';
import { ArquivoFisicoController } from './documentos/arquivo-fisico.controller.js';
import { ProcuracoesController, ProcuracoesService } from './documentos/procuracoes.controller.js';
import { TimbreController } from './documentos/timbre.controller.js';
import { ConciliacaoController } from './financeiro/conciliacao.controller.js';
import { ReceitasController } from './financeiro/receitas.controller.js';
import { ResultadosController } from './financeiro/resultados.controller.js';
import { RelacionamentoController } from './clientes/relacionamento.controller.js';
import { PublicoController } from './clientes/publico.controller.js';
import { RelacionamentoService } from './clientes/relacionamento.service.js';
import { EquipeController } from './equipe/equipe.controller.js';
import { ImportarOutrosController } from './equipe/importar-outros.controller.js';
import { ApiPublicaController, ChaveApiGuard } from './equipe/api-publica.controller.js';
import { ChatService } from './equipe/chat.service.js';
import { SugestoesController, SugestoesService } from './infra/sugestoes.js';
import { ConferenciaController, ConferenciaService } from './infra/conferencia.js';
import { ImplantacaoController } from './infra/implantacao.js';
import { ManutencaoGuard, OperacaoController, OperacaoService } from './infra/operacao.js';
import { PrescricoesController } from './prazos/prescricoes.controller.js';
import { PortalIntimacoesController } from './intimacoes/portal.controller.js';
import { LembretesAudienciaService, PautaController } from './agenda/pauta.js';
import { FinanceiroRotinasService } from './financeiro/financeiro-rotinas.service.js';
import { DocumentosService } from './documentos/documentos.service.js';
import { AlertasController } from './alertas/alertas.controller.js';
import { VigiaService } from './alertas/vigia.service.js';
import { AndamentosService } from './andamentos/andamentos.service.js';
import { BackupsController } from './backups/backups.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { OnboardingController } from './auth/onboarding.controller.js';
import { CapturaService } from './captura/captura.service.js';
import { NomesController } from './captura/nomes.controller.js';
import { OabsController } from './captura/oabs.controller.js';
import { EmailService } from './notificacoes/email.service.js';
import { NotificacoesController } from './notificacoes/notificacoes.controller.js';
import { BancoModule } from './banco/banco.module.js';
import { CalendarioController } from './calendario/calendario.controller.js';
import { CalendarioService } from './calendario/calendario.service.js';
import { ClientesController } from './clientes/clientes.controller.js';
import { CockpitController } from './cockpit/cockpit.controller.js';
import { BuscaController } from './cockpit/busca.controller.js';
import { DocumentosController } from './documentos/documentos.controller.js';
import { FinanceiroController } from './financeiro/financeiro.controller.js';
import { CobrancasController } from './financeiro/cobrancas.controller.js';
import { RepassesController } from './financeiro/repasses.controller.js';
import { CobrancasService } from './financeiro/cobrancas.service.js';
import { DiariosController } from './captura/diarios.controller.js';
import { DiariosService } from './captura/diarios.service.js';
import { LoginExternoController } from './auth/externo.controller.js';
import { OfflineController } from './offline.controller.js';
import { PortalController } from './clientes/portal.controller.js';
import { PushController, PushService } from './notificacoes/push.js';
import { InteiroTeorController, InteiroTeorService } from './intimacoes/inteiro-teor.js';
import { AssinaturasController, AssinaturasService } from './documentos/assinaturas.js';
import { AssinaturaPropriaController } from './documentos/assinatura-propria.controller.js';
import { LinkDocumentoController } from './documentos/link-documento.controller.js';
import { LixeiraDuplicadosController } from './documentos/lixeira-duplicados.controller.js';
import { AgendasExternasController, AgendasExternasService } from './agenda/agendas-externas.js';
import { IntimacoesController } from './intimacoes/intimacoes.controller.js';
import { PrazosController } from './prazos/prazos.controller.js';
import { PrazosCalculoService } from './prazos/calculo.service.js';
import { FeriadosService } from './calendario/catalogo.js';
import { PlantaoController, PlantaoService, WhatsappService } from './alertas/plantao.js';
import { CaixaEmailController, CaixaEmailService } from './captura/caixa-email.js';
import { ProcessoVisoesController } from './processos/visoes.controller.js';
import { CalculosController, IndicesService } from './calculos/calculos.controller.js';
import { FiltrosController } from './processos/filtros.controller.js';
import { ProcessosController } from './processos/processos.controller.js';
import { ProcessoDetalhesController } from './processos/processo-detalhes.controller.js';
import { SaudeController } from './saude/saude.controller.js';
import { EsteirasController } from './tarefas/esteiras.controller.js';
import { TarefasController } from './tarefas/tarefas.controller.js';
import { SegurancaController } from './seguranca/seguranca.controller.js';
import { RelatoriosController } from './relatorios/relatorios.controller.js';
import { UsuariosController } from './usuarios/usuarios.controller.js';
import { EstadoService } from './estado.js';
import { RotinasService } from './infra/rotinas.service.js';
import { InfraService } from './infra/infra.service.js';
import { AnexosNuvemService } from './infra/anexos-nuvem.service.js';
import { ServidorController } from './infra/servidor.controller.js';
import { CopiaExternaService } from './backups/copia-externa.js';
import { ContaController } from './seguranca/conta.controller.js';
import { EliminacaoService, LgpdController } from './lgpd/lgpd.controller.js';
import { PecasController } from './documentos/pecas.controller.js';
import { FinanceiroGestaoController } from './financeiro/gestao.controller.js';
import { FinanceiroGestaoService } from './financeiro/gestao.service.js';
import { IndicadoresController } from './relatorios/indicadores.controller.js';
import { JurimetriaController } from './relatorios/jurimetria.controller.js';
import { Seguranca3Controller } from './seguranca/seguranca3.controller.js';
import { Integracoes3Controller } from './integracoes/integracoes3.controller.js';
import { Integracoes3Service } from './integracoes/integracoes3.service.js';
import { OpenApiController } from './equipe/openapi.js';
import { CelularController } from './celular/celular.controller.js';
import { IndicadoresService } from './relatorios/indicadores.service.js';
import { ProtocoloPecasController } from './processos/protocolo-pecas.controller.js';
import { AlvarasController } from './processos/alvaras.controller.js';
import { PedidosDocumentosController } from './clientes/pedidos-documentos.controller.js';
import { AtendimentoController } from './atendimento/atendimento.controller.js';
import { CaptacaoController } from './atendimento/captacao.controller.js';
import { AtendimentoService } from './atendimento/atendimento.service.js';
import { CopilotoController } from './ia/copiloto.controller.js';
import { CopilotoService } from './ia/copiloto.service.js';
import { RegrasService } from './ia/regras.service.js';
import { ResumosService } from './ia/resumos.service.js';
import { IaGestaoController } from './ia/ia-gestao.controller.js';
import { IaTextosController } from './ia/ia-textos.controller.js';
import { PontosController } from './equipe/pontos.controller.js';
import { Equipe2Controller } from './equipe/equipe2.controller.js';
import { EquipeService } from './equipe/equipe.service.js';
import { AreasController } from './areas/areas.controller.js';
import { AcordosController } from './areas/acordos.controller.js';
import { MassificadoController, TriagemController } from './areas/massificado.controller.js';
import { RegistrosController } from './areas/registros.controller.js';
import { ContratoAssinaturaController } from './areas/contrato-assinatura.controller.js';
import { EmpresaController } from './empresa/empresa.controller.js';
import { SatisfacaoEmpresaService } from './empresa/satisfacao.service.js';
import { DemandasController } from './empresa/demandas.controller.js';
import { FaturaController } from './empresa/fatura.controller.js';
import { DenunciasController } from './empresa/denuncias.controller.js';
import { Financeiro4Controller } from './financeiro/financeiro4.controller.js';
import { ContasController, OpenFinanceService } from './financeiro/contas.controller.js';
import { CaixaController } from './financeiro/caixa.controller.js';
import { InterfaceUsoController } from './cockpit/interface-uso.controller.js';
import { MigracaoImplantacaoController } from './equipe/migracao-implantacao.controller.js';
import { ServidorOperacaoController } from './infra/servidor-operacao.controller.js';
import { LicencaController } from './infra/licenca.controller.js';

@Module({
  imports: [BancoModule],
  controllers: [
    SaudeController, AuthController, UsuariosController, CockpitController,
    ProcessosController, ProcessoDetalhesController, PrazosController, TarefasController, IntimacoesController, AgendaController, AlertasController, OabsController,
    ClientesController, DocumentosController, BackupsController, OnboardingController, FinanceiroController, CobrancasController, RepassesController, DiariosController, AgendasExternasController, LoginExternoController, OfflineController, InteiroTeorController, AssinaturasController, PortalController, PushController, CalendarioController, EsteirasController, NomesController, FiltrosController, NotificacoesController, SegurancaController, RelatoriosController, SalasController, IcalController, TimesheetController, ModelosController, ContatosController, ImportarClientesController, FunilController, IaController, ExportacaoController, DiagnosticoController, ServidorController, ContaController, LgpdController, PlantaoController, CaixaEmailController, ProcessoVisoesController, CalculosController, AcervoController, OcrController, ConversasController, OnboardingColaboradorController, ConciliacaoController, ResultadosController, ReceitasController, RelacionamentoController, PublicoController, EquipeController, ImportarOutrosController, ApiPublicaController, SugestoesController, ConferenciaController, ImplantacaoController, OperacaoController, PrescricoesController, PortalIntimacoesController, PautaController,
    PecasController, ProtocoloPecasController, AlvarasController, PedidosDocumentosController, FinanceiroGestaoController, IndicadoresController, Seguranca3Controller, Integracoes3Controller, OpenApiController, CelularController, AtendimentoController, CaptacaoController, CopilotoController, IaGestaoController, IaTextosController, PontosController, Equipe2Controller, AreasController, AcordosController, MassificadoController, TriagemController, RegistrosController, ContratoAssinaturaController, EmpresaController, DemandasController, FaturaController, DenunciasController, Financeiro4Controller, ContasController, CaixaController,
    ArquivoFisicoController, ProcuracoesController, TimbreController, AssinaturaPropriaController, LixeiraDuplicadosController, LinkDocumentoController, JurimetriaController, BuscaController, InterfaceUsoController, MigracaoImplantacaoController, ServidorOperacaoController, LicencaController,
  ],
  providers: [{ provide: APP_GUARD, useClass: ManutencaoGuard }, RecursoGuard, SatisfacaoEmpresaService, OpenFinanceService, FinanceiroGestaoService, IndicadoresService, Integracoes3Service, OperacaoService, LembretesAudienciaService, CalendarioService, PrazosCalculoService, FeriadosService, PlantaoService, WhatsappService, CaixaEmailService, IndicesService, VigiaService, CapturaService, AndamentosService, EmailService, DocumentosService, IaService, IaDocumentosService, FinanceiroRotinasService, RelacionamentoService, AtendimentoService, CopilotoService, RegrasService, ResumosService, EquipeService, ChatService, ChaveApiGuard, SugestoesService, ConferenciaService, CobrancasService, DiariosService, AgendasExternasService, InteiroTeorService, AssinaturasService, PushService,
    EstadoService, RotinasService, InfraService, AnexosNuvemService, CopiaExternaService, EliminacaoService,
    ProcuracoesService],
})
export class AppModule {}
