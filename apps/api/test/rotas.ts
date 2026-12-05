// Levantamento das rotas da API pelo código-fonte (backlog 275): para cada rota, se está atrás de
// uma guarda (na classe ou no método). Usado pela varredura de segurança das rotas.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Rota { metodo: string; caminho: string; protegida: boolean; arquivo: string }

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((n) => {
    const p = join(pasta, n);
    return statSync(p).isDirectory() ? arquivos(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const juntar = (a: string, b: string) => `/${[a, b].map((x) => x.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
const HTTP = /^@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/;

/** Lê cada controle linha a linha: os decoradores da classe e os de cada método. */
export function levantarRotas(): Rota[] {
  const rotas: Rota[] = [];
  for (const f of arquivos(src)) {
    const codigo = readFileSync(f, 'utf8');
    if (!codigo.includes('@Controller(')) continue;
    let prefixo = '';
    let guardaClasse = false;
    let antesDaClasse: string[] = [];
    let decoradores: string[] = [];
    for (const linha of codigo.split('\n')) {
      const t = linha.trim();
      if (t.startsWith('@Controller(')) { antesDaClasse = [t]; continue; }
      if (antesDaClasse.length && !t.startsWith('export class')) {
        if (t.startsWith('@')) antesDaClasse.push(t);
        continue;
      }
      if (t.startsWith('export class') && antesDaClasse.length) {
        prefixo = /^@Controller\('([^']*)'\)/.exec(antesDaClasse[0]!)?.[1] ?? '';
        guardaClasse = antesDaClasse.some((d) => d.startsWith('@UseGuards('));
        antesDaClasse = [];
        decoradores = [];
        continue;
      }
      if (t.startsWith('@')) { decoradores.push(t); continue; }
      if (!t || t.startsWith('//') || t.startsWith('/**') || t.startsWith('*')) continue;
      const http = decoradores.map((d) => HTTP.exec(d)).find(Boolean);
      if (http) {
        rotas.push({
          metodo: http[1]!.toUpperCase(), caminho: juntar(prefixo, http[2] ?? ''),
          protegida: guardaClasse || decoradores.some((d) => d.startsWith('@UseGuards(')), arquivo: relative(src, f).split('\\').join('/'),
        });
      }
      decoradores = [];
    }
  }
  return rotas;
}
