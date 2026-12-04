import 'reflect-metadata';
import { takeCoverage } from 'node:v8';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { config } from './config.js';
import { AppModule } from './app.module.js';
import { ErrosFilter } from './erros.filter.js';
import { RegistroLogger } from './infra/registro.js';
import { medirPedido } from './infra/operacao.js';

async function iniciar() {
  // rawBody: a assinatura do WhatsApp (backlog 182) é conferida sobre os bytes exatos do aviso.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: new RegistroLogger() });
  // Comprovantes chegam em base64 dentro do JSON (até 50 MB de arquivo).
  app.useBodyParser('json', { limit: '70mb' });
  app.useGlobalFilters(new ErrosFilter());
  // Métricas (backlog 227): tempo e situação de cada resposta.
  app.use((req: { method: string }, res: { statusCode: number; on: (e: string, f: () => void) => void }, seguir: () => void) => {
    const inicio = process.hrtime.bigint();
    res.on('finish', () => medirPedido(req.method, res.statusCode, Number(process.hrtime.bigint() - inicio) / 1e6));
    seguir();
  });
  app.enableCors({ origin: config.origemWeb });
  app.enableShutdownHooks();
  await app.listen(config.porta, '127.0.0.1');
  Logger.log(`API em http://localhost:${config.porta} (auth: ${config.modoAuth})`, 'SciAdv');
}

// Cobertura dos testes (backlog 214): o ambiente de testes pede, pelo canal entre processos, que a
// cobertura seja gravada antes de encerrar a API (no Windows o encerramento não passa por sinais).
if (process.env.NODE_V8_COVERAGE && process.send) {
  process.on('message', (m) => {
    if (m !== 'gravar-cobertura') return;
    takeCoverage();
    process.send?.('cobertura-gravada');
  });
}

await iniciar();
