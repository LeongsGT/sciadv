import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { config } from './config.js';
import { AppModule } from './app.module.js';
import { ErrosFilter } from './erros.filter.js';

async function iniciar() {
  // rawBody: a assinatura do WhatsApp (backlog 182) é conferida sobre os bytes exatos do aviso.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Comprovantes chegam em base64 dentro do JSON (até 50 MB de arquivo).
  app.useBodyParser('json', { limit: '70mb' });
  app.useGlobalFilters(new ErrosFilter());
  app.enableCors({ origin: config.origemWeb });
  app.enableShutdownHooks();
  await app.listen(config.porta, '127.0.0.1');
  Logger.log(`API em http://localhost:${config.porta} (auth: ${config.modoAuth})`, 'SciAdv');
}

await iniciar();
