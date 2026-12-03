import { spawn } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ambiente } from '../api/test/ambiente.ts';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const web = join(raiz, 'apps', 'web');

async function portaLivre(): Promise<number> {
  const { createServer } = await import('node:net');
  return new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
}

/** Dados de partida: uma intimação do DJEN de um processo da carteira (Marcos), pendente de prazo. */
async function semear(amb: Ambiente) {
  const helena = await amb.entrar('helena@demo.sciadv.test');
  const processo = (await amb.req('GET', '/processos/5c1ad000-0000-4000-8000-00000000f002', undefined, helena)).corpo as { numero_cnj: string };
  amb.djenItens = [{
    id: 880001, numero_processo: processo.numero_cnj.replace(/\D/g, ''), data_disponibilizacao: '2026-12-01',
    texto: 'Intime-se a parte autora para apresentar contrarrazões ao recurso no prazo de 15 dias. (teste no navegador)',
  }];
  const oab = await amb.req('POST', '/oabs', { numero: '55501', uf: 'MG', nomeAdvogado: 'OAB do teste no navegador' }, helena);
  const r = await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena);
  if (!r.corpo?.novas) throw new Error(`Semear: a intimação de teste não foi criada (${JSON.stringify(r.corpo)})`);
}

/** Sobe banco + API (como nos testes da API) e o servidor standalone do Next apontando para ela. */
export default async function preparar() {
  const servidorWeb = join(web, '.next', 'standalone', 'apps', 'web');
  if (!existsSync(join(servidorWeb, 'server.js'))) throw new Error('Rode antes: pnpm --filter @sciadv/web build');
  cpSync(join(web, '.next', 'static'), join(servidorWeb, '.next', 'static'), { recursive: true });
  cpSync(join(web, 'public'), join(servidorWeb, 'public'), { recursive: true });

  const amb = new Ambiente();
  await amb.iniciar();
  await semear(amb);
  const porta = await portaLivre();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: servidorWeb, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production', PORT: String(porta), HOSTNAME: '127.0.0.1', SCIADV_API_URL: amb.api },
  });
  const saida: string[] = [];
  proc.stdout!.on('data', (d) => saida.push(String(d)));
  proc.stderr!.on('data', (d) => saida.push(String(d)));
  const url = `http://127.0.0.1:${porta}`;
  const ate = Date.now() + 60_000;
  for (;;) {
    try { if ((await fetch(`${url}/entrar`)).ok) break; } catch { /* subindo */ }
    if (Date.now() > ate) throw new Error(`A interface web não subiu:\n${saida.join('')}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  process.env.SCIADV_E2E_WEB = url;
  process.env.SCIADV_E2E_API = amb.api;
  process.env.SCIADV_E2E_SITE = amb.siteFalso;

  return async () => {
    proc.kill();
    await amb.parar();
  };
}
