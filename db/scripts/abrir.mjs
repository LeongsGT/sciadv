// Abre a pasta do banco (PGlite). Banco novo nasce numa pasta ao lado e só troca de nome quando
// está completo: uma queda de energia (ou o processo derrubado) no meio da criação deixava uma
// pasta pela metade que o PGlite não abria mais ("PGlite failed to initialize properly"), e o
// SciAdv não subia na abertura seguinte. Agora a sobra é descartada e a criação recomeça.
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const vazia = (pasta) => !existsSync(pasta) || readdirSync(pasta).length === 0;

export async function abrirBanco(pasta, opcoes = {}) {
  if (vazia(pasta) && !opcoes.loadDataDir) {
    const criando = `${pasta}.criando`;
    rmSync(criando, { recursive: true, force: true });
    const novo = await PGlite.create({ dataDir: criando });
    await novo.close();
    rmSync(pasta, { recursive: true, force: true });
    // No Windows, o antivírus pode segurar a pasta por um instante logo depois de criada.
    for (let tentativa = 1; ; tentativa++) {
      try { renameSync(criando, pasta); break; } catch (erro) {
        if (tentativa >= 10) throw erro;
        await new Promise((ok) => setTimeout(ok, 300));
      }
    }
  }
  return PGlite.create({ dataDir: pasta, ...opcoes });
}
