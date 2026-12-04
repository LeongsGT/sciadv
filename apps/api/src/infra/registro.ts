import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ConsoleLogger, type LogLevel } from '@nestjs/common';

// Registro do servidor (backlog 221): cada mensagem da API vira uma linha JSON em
// SCIADV_LOG_DIR/api.jsonl, além da saída de sempre. Passou do limite, o arquivo roda
// (api.1.jsonl, api.2.jsonl...) e só os mais recentes ficam: o registro nunca enche o disco.

export type Nivel = 'erro' | 'aviso' | 'info' | 'depuracao';
export interface LinhaRegistro { em: string; nivel: Nivel; contexto: string | null; mensagem: string; detalhe?: string }

const LIMITE = Number(process.env.SCIADV_LOG_LIMITE_BYTES) || 5 * 1024 * 1024;
const MANTER = 5;
const NIVEL: Record<string, Nivel> = { error: 'erro', fatal: 'erro', warn: 'aviso', log: 'info', debug: 'depuracao', verbose: 'depuracao' };

export const pastaRegistro = () => process.env.SCIADV_LOG_DIR ?? '';
export const arquivoRegistro = (i = 0) => join(pastaRegistro(), i ? `api.${i}.jsonl` : 'api.jsonl');

/** Grava uma linha; roda os arquivos quando passa do limite. Nunca lança (registro não derruba a API). */
export function gravarRegistro(linha: LinhaRegistro) {
  if (!pastaRegistro()) return;
  try {
    mkdirSync(pastaRegistro(), { recursive: true });
    const arq = arquivoRegistro();
    if (existsSync(arq) && statSync(arq).size > LIMITE) {
      rmSync(arquivoRegistro(MANTER), { force: true });
      for (let i = MANTER - 1; i >= 1; i--) if (existsSync(arquivoRegistro(i))) renameSync(arquivoRegistro(i), arquivoRegistro(i + 1));
      renameSync(arq, arquivoRegistro(1));
    }
    appendFileSync(arq, `${JSON.stringify(linha)}\n`);
  } catch { /* disco cheio ou sem permissão: segue só com a saída padrão */ }
}

/** Linhas mais recentes primeiro, com filtro de nível mínimo, texto e período. */
export function lerRegistro(f: { nivel?: Nivel; busca?: string; desde?: string; limite?: number }): LinhaRegistro[] {
  const ordem: Nivel[] = ['erro', 'aviso', 'info', 'depuracao'];
  const max = ordem.indexOf(f.nivel ?? 'depuracao');
  const busca = f.busca?.toLowerCase();
  const limite = Math.min(Math.max(f.limite ?? 200, 1), 1000);
  const saida: LinhaRegistro[] = [];
  for (let i = 0; i <= MANTER && saida.length < limite; i++) {
    const arq = arquivoRegistro(i);
    if (!existsSync(arq)) continue;
    const linhas = readFileSync(arq, 'utf8').split('\n');
    for (let k = linhas.length - 1; k >= 0 && saida.length < limite; k--) {
      if (!linhas[k]) continue;
      let l: LinhaRegistro;
      try { l = JSON.parse(linhas[k]!) as LinhaRegistro; } catch { continue; }
      if (ordem.indexOf(l.nivel) > max) continue;
      if (f.desde && l.em < f.desde) continue;
      if (busca && !`${l.contexto ?? ''} ${l.mensagem} ${l.detalhe ?? ''}`.toLowerCase().includes(busca)) continue;
      saida.push(l);
    }
  }
  return saida;
}

/** Logger da API: o de sempre (console) e, com SCIADV_LOG_DIR, o registro em arquivo. */
export class RegistroLogger extends ConsoleLogger {
  protected override printMessages(mensagens: unknown[], contexto?: string, nivelNest?: LogLevel, saida?: 'stdout' | 'stderr', pilha?: unknown, params?: Record<string, unknown>) {
    super.printMessages(mensagens, contexto, nivelNest, saida, pilha, params);
    for (const m of mensagens) {
      const erro = m instanceof Error ? m : null;
      gravarRegistro({
        em: new Date().toISOString(),
        nivel: NIVEL[nivelNest ?? 'log'] ?? 'info',
        contexto: contexto || null,
        mensagem: String(erro ? erro.message : typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 4000),
        ...(erro?.stack ? { detalhe: erro.stack.slice(0, 4000) } : pilha ? { detalhe: String(pilha).slice(0, 4000) } : {}),
      });
    }
  }
}
