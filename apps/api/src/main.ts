import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { config } from './config.js';
import { AppModule } from './app.module.js';

async function iniciar() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: config.origemWeb });
  app.enableShutdownHooks();
  await app.listen(config.porta);
  Logger.log(`API em http://localhost:${config.porta} (auth: ${config.modoAuth})`, 'SciAdv');
}

await iniciar();
