import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';

@Controller('saude')
export class SaudeController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  async verificar() {
    try {
      const tribunais = await this.banco.semEscritorio(async (c) =>
        Number((await c.query<{ n: string }>('select count(*) n from ref.tribunais')).rows[0]?.n ?? 0),
      );
      return { status: 'ok', banco: 'ok', tribunais };
    } catch (erro) {
      throw new ServiceUnavailableException({ status: 'erro', banco: (erro as Error).message });
    }
  }
}
