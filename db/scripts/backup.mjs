// Backup do banco do app de desktop (backlog 4).
//
// Fica em SCIADV_BACKUP_DIR:
//   sciadv-AAAA-MM-DD-HHMM[-manual].tar.gz   cópia completa do banco (PGlite dumpDataDir)
//   arquivos/                                cópia dos documentos (só os novos a cada vez)
//   situacao.json                            último backup: quando, arquivo, tamanho ou erro
//   pedido-backup                            criado pela API em "Fazer backup agora"
//   restaurar.json                           criado pela API: restaurar ao abrir de novo
// Automático: um por dia; guarda os 14 mais recentes (os manuais ficam até alguém apagar).

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MANTER_AUTOMATICOS = 14;
const UM_DIA_MS = 24 * 60 * 60 * 1000;

const carimbo = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export const ehBackup = (nome) => /^sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual)?\.tar\.gz$/.test(nome);

function listar(pasta) {
  return readdirSync(pasta).filter(ehBackup).sort();
}

/** Copia os documentos novos (os nomes têm UUID e nunca mudam: basta copiar o que falta). */
function copiarArquivos(origem, destino) {
  if (!origem || !existsSync(origem)) return 0;
  let n = 0;
  for (const entrada of readdirSync(origem, { withFileTypes: true })) {
    const de = join(origem, entrada.name);
    const para = join(destino, entrada.name);
    if (entrada.isDirectory()) {
      mkdirSync(para, { recursive: true });
      n += copiarArquivos(de, para);
    } else if (!existsSync(para)) {
      copyFileSync(de, para);
      n++;
    }
  }
  return n;
}

export async function fazerBackup(db, pasta, pastaArquivos, { manual = false } = {}) {
  mkdirSync(pasta, { recursive: true });
  const nome = `sciadv-${carimbo()}${manual ? '-manual' : ''}.tar.gz`;
  const inicio = Date.now();
  try {
    const blob = await db.dumpDataDir('gzip');
    const temporario = join(pasta, `${nome}.parcial`);
    writeFileSync(temporario, Buffer.from(await blob.arrayBuffer()));
    renameSync(temporario, join(pasta, nome));
    const documentos = copiarArquivos(pastaArquivos, join(pasta, 'arquivos'));
    // Limpeza: só os automáticos entram na conta dos 14.
    const automaticos = listar(pasta).filter((n) => !n.includes('-manual'));
    for (const antigo of automaticos.slice(0, Math.max(0, automaticos.length - MANTER_AUTOMATICOS))) {
      rmSync(join(pasta, antigo), { force: true });
    }
    const situacao = { em: new Date().toISOString(), arquivo: nome, tamanho: statSync(join(pasta, nome)).size, documentosNovos: documentos, ms: Date.now() - inicio, manual };
    writeFileSync(join(pasta, 'situacao.json'), JSON.stringify(situacao, null, 2));
    console.log(`[db] Backup ${nome} (${Math.round(situacao.tamanho / 1024)} KB, ${documentos} documento(s) novo(s))`);
    return situacao;
  } catch (erro) {
    const situacao = { em: new Date().toISOString(), erro: String(erro?.message ?? erro), manual };
    writeFileSync(join(pasta, 'situacao.json'), JSON.stringify(situacao, null, 2));
    console.error(`[db] Falha no backup: ${situacao.erro}`);
    return situacao;
  }
}

/** Agenda: confere a cada minuto se há pedido manual ou se o último automático tem mais de um dia. */
export function agendarBackups(db, pasta, pastaArquivos) {
  mkdirSync(pasta, { recursive: true });
  let rodando = false;
  const verificar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const pedido = join(pasta, 'pedido-backup');
      if (existsSync(pedido)) {
        rmSync(pedido, { force: true });
        await fazerBackup(db, pasta, pastaArquivos, { manual: true });
        return;
      }
      const ultimo = listar(pasta).filter((n) => !n.includes('-manual')).at(-1);
      const idade = ultimo ? Date.now() - statSync(join(pasta, ultimo)).mtimeMs : Infinity;
      if (idade > UM_DIA_MS) await fazerBackup(db, pasta, pastaArquivos);
    } finally {
      rodando = false;
    }
  };
  setTimeout(verificar, 30_000).unref();
  setInterval(verificar, Number(process.env.SCIADV_BACKUP_INTERVALO_MS) || 60_000).unref();
  return verificar;
}

/**
 * Restauração pedida pela API (restaurar.json): antes de abrir o banco, guarda a pasta atual
 * como banco-antes-da-restauracao-<data> e devolve o arquivo para carregar no lugar.
 */
export function prepararRestauracao(pastaBackups, pastaBanco) {
  const marcador = join(pastaBackups, 'restaurar.json');
  if (!existsSync(marcador)) return null;
  let pedido;
  try {
    pedido = JSON.parse(readFileSync(marcador, 'utf8'));
  } catch {
    rmSync(marcador, { force: true });
    return null;
  }
  rmSync(marcador, { force: true });
  const arquivo = join(pastaBackups, String(pedido.arquivo ?? ''));
  if (!ehBackup(String(pedido.arquivo ?? '')) || !existsSync(arquivo)) {
    console.error(`[db] Restauração ignorada: backup ${pedido.arquivo} não encontrado.`);
    return null;
  }
  if (existsSync(pastaBanco)) renameSync(pastaBanco, `${pastaBanco}-antes-da-restauracao-${carimbo()}`);
  writeFileSync(join(pastaBackups, 'ultima-restauracao.json'), JSON.stringify({ em: new Date().toISOString(), arquivo: pedido.arquivo, por: pedido.por ?? null }, null, 2));
  console.log(`[db] Restaurando o backup ${pedido.arquivo}`);
  return new Blob([readFileSync(arquivo)]);
}
