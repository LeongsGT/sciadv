import { Module } from '@nestjs/common';
import { BancoModule } from './banco/banco.module.js';
import { CalendarioService } from './calendario/calendario.service.js';
import { CockpitController } from './cockpit/cockpit.controller.js';
import { PrazosController } from './prazos/prazos.controller.js';
import { ProcessosController } from './processos/processos.controller.js';
import { SaudeController } from './saude/saude.controller.js';

@Module({
  imports: [BancoModule],
  controllers: [SaudeController, CockpitController, ProcessosController, PrazosController],
  providers: [CalendarioService],
})
export class AppModule {}
