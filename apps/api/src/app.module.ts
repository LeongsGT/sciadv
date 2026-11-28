import { Module } from '@nestjs/common';
import { AgendaController } from './agenda/agenda.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { BancoModule } from './banco/banco.module.js';
import { CalendarioService } from './calendario/calendario.service.js';
import { CockpitController } from './cockpit/cockpit.controller.js';
import { IntimacoesController } from './intimacoes/intimacoes.controller.js';
import { PrazosController } from './prazos/prazos.controller.js';
import { ProcessosController } from './processos/processos.controller.js';
import { SaudeController } from './saude/saude.controller.js';
import { TarefasController } from './tarefas/tarefas.controller.js';
import { UsuariosController } from './usuarios/usuarios.controller.js';

@Module({
  imports: [BancoModule],
  controllers: [
    SaudeController, AuthController, UsuariosController, CockpitController,
    ProcessosController, PrazosController, TarefasController, IntimacoesController, AgendaController,
  ],
  providers: [CalendarioService],
})
export class AppModule {}
