// Backup do banco do app de desktop (backlog 4).
//
// Fica em SCIADV_BACKUP_DIR:
//   sciadv-AAAA-MM-DD-HHMM[-manual].tar.gz   cópia completa do banco (PGlite dumpDataDir)
//   arquivos/                                cópia dos documentos (só os novos a cada vez)
//   situacao.json                            último backup: quando, arquivo, tamanho ou erro
//   pedido-backup                            criado pela API em "Fazer backup agora"
//   restaurar.json                           criado pela API: restaurar ao abrir de novo
//   teste-restauracao.json                   último teste de restauração (backlog 122)
//   pedido-teste-restauracao                 criado pela API em "Testar agora"
// Automático: um por dia, ou a cada N horas (agenda-backup.json, escolhido na tela: útil com
// servidor reserva). Ficam todos os das últimas 48 horas e o último de cada um dos 14 dias mais
// recentes (os feitos à mão ficam até alguém apagar).
// Teste de restauração: uma vez por mês, abre o backup mais novo num banco separado, na memória,
// e confere se as tabelas principais e os documentos estão lá. O resultado aparece no painel de
// saúde do servidor, e a API avisa os sócios se falhar.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const MANTER_DIAS = 14;
const MANTER_TODOS_MS = 48 * 60 * 60 * 1000;
const UM_DIA_MS = 24 * 60 * 60 * 1000;
const TESTAR_A_CADA_MS = 30 * UM_DIA_MS;

const carimbo = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** Data e hora pelo nome (sciadv-AAAA-MM-DD-HHMMSS). */
const quando = (nome) => {
  const m = /^sciadv-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(nome);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
};

/** Automáticos que saem: fora das últimas 48 h, só fica o último de cada dia, até 14 dias. */
export function aApagar(automaticos, agora = Date.now()) {
  const ordenados = [...automaticos].sort();
  const ultimoDoDia = new Map();
  for (const n of ordenados) ultimoDoDia.set(n.slice(7, 17), n);
  const dias = [...ultimoDoDia.keys()].sort().slice(-MANTER_DIAS);
  const ficam = new Set(dias.map((d) => ultimoDoDia.get(d)));
  return ordenados.filter((n) => !ficam.has(n) && agora - quando(n) > MANTER_TODOS_MS);
}

/** Automático: sem sufixo (os feitos à mão e os trazidos de uma cópia externa não entram na conta). */
const automatico = (nome) => !/-(manual|externo)\.tar\.gz$/.test(nome);

export const ehBackup = (nome) => /^sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual|-externo)?\.tar\.gz$/.test(nome);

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
    } else if (!entrada.name.endsWith('.copiando') && !existsSync(para)) {
      // Copia com outro nome e só depois renomeia (backlog 225): se o processo cair no meio, não
      // fica um documento cortado com o nome certo (que nunca mais seria copiado de novo).
      const temporario = `${para}.copiando`;
      copyFileSync(de, temporario);
      renameSync(temporario, para);
      n++;
    }
  }
  return n;
}

export async function fazerBackup(db, pasta, pastaArquivos, { manual = false } = {}) {
  mkdirSync(pasta, { recursive: true });
  const nome = `sciadv-${carimbo()}${manual ? '-manual' : ''}.tar.gz`;
  const inicio = Date.now();
  // Sobra de um backup interrompido (queda de energia, processo derrubado): não serve para nada.
  for (const sobra of readdirSync(pasta).filter((n) => n.endsWith('.parcial'))) rmSync(join(pasta, sobra), { force: true });
  try {
    const blob = await db.dumpDataDir('gzip');
    const temporario = join(pasta, `${nome}.parcial`);
    writeFileSync(temporario, Buffer.from(await blob.arrayBuffer()));
    renameSync(temporario, join(pasta, nome));
    const documentos = copiarArquivos(pastaArquivos, join(pasta, 'arquivos'));
    // Limpeza: só os automáticos entram na conta.
    for (const antigo of aApagar(listar(pasta).filter(automatico))) rmSync(join(pasta, antigo), { force: true });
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

/**
 * Teste de restauração: carrega o backup mais novo num PGlite separado, na memória (o banco em uso
 * não é tocado), e confere as tabelas principais e uma amostra dos documentos copiados.
 */
export async function testarRestauracao(pasta) {
  const inicio = Date.now();
  const arquivo = listar(pasta).at(-1);
  const resultado = { em: new Date().toISOString(), arquivo: arquivo ?? null, ok: false };
  let teste;
  try {
    if (!arquivo) throw new Error('Ainda não há backup para testar.');
    teste = await PGlite.create({ loadDataDir: new Blob([readFileSync(join(pasta, arquivo))]) });
    const r = (await teste.query(
      `select (select count(*) from public.sciadv_migracoes)::int migracoes, (select count(*) from app.escritorios)::int escritorios,
              (select count(*) from app.usuarios)::int usuarios, (select count(*) from app.processos)::int processos,
              (select count(*) from app.prazos)::int prazos, (select count(*) from app.documentos)::int documentos`)).rows[0];
    if (!r.escritorios || !r.usuarios) throw new Error('O backup abriu, mas não tem escritório ou usuários.');
    const amostra = (await teste.query(
      'select storage_key from app.documentos where excluido_em is null order by random() limit 20')).rows;
    const faltando = amostra.filter((d) => !existsSync(join(pasta, 'arquivos', ...String(d.storage_key).split('/')))).length;
    Object.assign(resultado, { ok: true, contagens: r, documentosConferidos: amostra.length, documentosFaltando: faltando });
  } catch (erro) {
    const msg = String(erro?.message ?? erro);
    resultado.erro = teste ? msg : `Não foi possível abrir o backup (arquivo danificado?): ${msg}`;
  } finally {
    await teste?.close().catch(() => {});
  }
  resultado.ms = Date.now() - inicio;
  writeFileSync(join(pasta, 'teste-restauracao.json'), JSON.stringify(resultado, null, 2));
  console[resultado.ok ? 'log' : 'error'](`[db] Teste de restauração de ${arquivo ?? '(nenhum)'}: ${resultado.ok ? 'ok' : resultado.erro}`);
  return resultado;
}

function lerJson(arquivo) {
  try {
    return JSON.parse(readFileSync(arquivo, 'utf8'));
  } catch {
    return null;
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
      const ultimo = listar(pasta).filter(automatico).at(-1);
      const idade = ultimo ? Date.now() - statSync(join(pasta, ultimo)).mtimeMs : Infinity;
      const horas = Number(lerJson(join(pasta, 'agenda-backup.json'))?.horas) || 24;
      if (idade > Math.max(1, Math.min(24, horas)) * 60 * 60 * 1000 - 60_000) {
        await fazerBackup(db, pasta, pastaArquivos);
        return;
      }
      // Teste de restauração: pedido na tela ou o último tem mais de um mês.
      const pedidoTeste = join(pasta, 'pedido-teste-restauracao');
      const ultimoTeste = lerJson(join(pasta, 'teste-restauracao.json'));
      if (existsSync(pedidoTeste) || (listar(pasta).length && (!ultimoTeste?.em || Date.now() - Date.parse(ultimoTeste.em) > TESTAR_A_CADA_MS))) {
        rmSync(pedidoTeste, { force: true });
        await testarRestauracao(pasta);
      }
    } finally {
      rodando = false;
    }
  };
  setTimeout(verificar, 30_000).unref();
  setInterval(verificar, Number(process.env.SCIADV_BACKUP_INTERVALO_MS) || 60_000).unref();
  return verificar;
}

/**
 * Com PostgreSQL externo (backlog 123), o backup do banco é do próprio PostgreSQL (pg_dump); aqui
 * só os documentos são copiados, uma vez por dia (ou quando pedido), e situacao.json diz isso.
 */
export function agendarCopiaDocumentos(pasta, pastaArquivos) {
  mkdirSync(pasta, { recursive: true });
  let ultima = 0;
  const verificar = () => {
    const pedido = join(pasta, 'pedido-backup');
    if (!existsSync(pedido) && Date.now() - ultima < UM_DIA_MS) return;
    rmSync(pedido, { force: true });
    ultima = Date.now();
    try {
      const documentos = copiarArquivos(pastaArquivos, join(pasta, 'arquivos'));
      writeFileSync(join(pasta, 'situacao.json'), JSON.stringify({ em: new Date().toISOString(), banco: 'postgres', documentosNovos: documentos }, null, 2));
    } catch (erro) {
      writeFileSync(join(pasta, 'situacao.json'), JSON.stringify({ em: new Date().toISOString(), banco: 'postgres', erro: String(erro?.message ?? erro) }, null, 2));
    }
  };
  setTimeout(verificar, 30_000).unref();
  setInterval(verificar, Number(process.env.SCIADV_BACKUP_INTERVALO_MS) || 60_000).unref();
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
