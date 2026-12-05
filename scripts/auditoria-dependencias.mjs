// Verificação de segurança das dependências no CI (backlog 275): roda o "pnpm audit" das
// dependências de produção e falha se aparecer falha alta ou crítica que não esteja na lista
// revisada (.github/dependencias-aceitas.json), ou se uma aceita passou da data de revisão.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const lista = JSON.parse(readFileSync(join(raiz, '.github', 'dependencias-aceitas.json'), 'utf8'));
const aceitas = new Map(lista.aceitas.map((a) => [a.id, a]));

let saida;
try {
  saida = execFileSync('pnpm', ['audit', '--prod', '--json'], { cwd: raiz, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' });
} catch (erro) {
  // O pnpm audit sai com código diferente de zero quando acha qualquer falha: o JSON vem no stdout.
  saida = erro.stdout;
  if (!saida) throw erro;
}
const relatorio = JSON.parse(saida);
const graves = Object.values(relatorio.advisories ?? {}).filter((a) => a.severity === 'high' || a.severity === 'critical');
const hoje = new Date().toISOString().slice(0, 10);
const novas = graves.filter((a) => !aceitas.has(a.github_advisory_id));
const vencidas = graves.filter((a) => aceitas.get(a.github_advisory_id)?.revisarAte < hoje);

console.log(`Falhas altas e críticas: ${graves.length} (aceitas e revisadas: ${graves.length - novas.length}).`);
for (const a of novas) {
  const caminhos = [...new Set(a.findings.flatMap((f) => f.paths))].slice(0, 3).join('; ');
  console.log(`NOVA ${a.severity}: ${a.module_name} ${a.vulnerable_versions} (${a.github_advisory_id}) em ${caminhos}\n  ${a.title}\n  ${a.url}`);
}
for (const a of vencidas) console.log(`REVISAR: ${a.github_advisory_id} (${a.module_name}) passou da data de revisão ${aceitas.get(a.github_advisory_id).revisarAte}.`);
const resolvidas = [...aceitas.keys()].filter((id) => !graves.some((a) => a.github_advisory_id === id));
if (resolvidas.length) console.log(`Já resolvidas (podem sair da lista): ${resolvidas.join(', ')}`);
if (novas.length || vencidas.length) {
  console.log('\nAtualize a dependência (respeitando os 14 dias de espera) ou, se não houver risco real, registre o motivo em .github/dependencias-aceitas.json.');
  process.exit(1);
}
