// Aplica migrações, seeds e dados de demonstração numa instância PGlite (ou qualquer objeto
// com exec() e query()).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const raizDb = join(dirname(fileURLToPath(import.meta.url)), '..');

const arquivosDe = (pasta) =>
  readdirSync(join(raizDb, pasta)).filter((f) => f.endsWith('.sql')).sort().map((f) => `${pasta}/${f}`);

async function executar(db, chave) {
  try {
    await db.exec(readFileSync(join(raizDb, chave), 'utf8'));
  } catch (e) {
    throw new Error(`Erro em ${chave}: ${e.message}`);
  }
}

/** Aplica todos os arquivos das pastas, em ordem, sem registrar nada (testes e banco em memória). */
export async function aplicarSql(db, pastas = ['migrations', 'seeds']) {
  for (const pasta of pastas) {
    for (const chave of arquivosDe(pasta)) await executar(db, chave);
  }
}

// Arquivos que existiam até a v0.2.1, quando ainda não havia registro de migrações.
// Um banco criado por essas versões já tem todos eles aplicados.
const ATE_V021 = [
  ...Array.from({ length: 12 }, (_, i) => `migrations/${String(i + 1).padStart(4, '0')}_`),
  'seeds/0001_', 'seeds/0002_', 'seeds/0003_', 'dev/demo.sql',
];

const DEMO = '5c1ad000-0000-4000-8000-000000000001';
const demonstracaoExiste = async (db) =>
  (await db.query('select exists (select 1 from app.escritorios where id = $1) as existe', [DEMO])).rows[0]?.existe === true;

/**
 * Há escritório de verdade (fora a demonstração e as filiais dela)? A mesma regra do primeiro
 * acesso (onboarding.controller.ts). Numa instalação em uso, os arquivos de demonstração não rodam:
 * eles foram escritos para os dados de exemplo recém-criados, não para um banco que viveu meses.
 */
const escritorioDeVerdade = async (db) => (await db.query(
  `select exists (select 1 from app.escritorios e where e.id <> $1
     and (e.grupo_id is null or e.grupo_id is distinct from (select grupo_id from app.escritorios where id = $1))) as existe`,
  [DEMO])).rows[0]?.existe === true;

/**
 * Aplica só o que ainda não foi aplicado, registrando cada arquivo em public.sciadv_migracoes.
 * Usado pelo banco persistente do app de desktop: atualizar o app atualiza o banco.
 * Devolve a lista de arquivos aplicados nesta chamada.
 */
export async function aplicarPendentes(db, pastas = ['migrations', 'seeds', 'dev']) {
  await db.exec(`create table if not exists public.sciadv_migracoes (
                   arquivo text primary key, aplicado_em timestamptz not null default now())`);
  const ja = new Set((await db.query('select arquivo from public.sciadv_migracoes')).rows.map((r) => r.arquivo));
  const todos = pastas.flatMap(arquivosDe);

  if (ja.size === 0) {
    const legado = (await db.query(`select to_regclass('app.escritorios') is not null as existe`)).rows[0]?.existe;
    if (legado) {
      for (const chave of todos.filter((c) => ATE_V021.some((p) => c.startsWith(p)))) {
        await db.query('insert into public.sciadv_migracoes (arquivo) values ($1)', [chave]);
        ja.add(chave);
      }
    }
  }

  const aplicados = [];
  const registrar = (chave) => db.query('insert into public.sciadv_migracoes (arquivo) values ($1)', [chave]);
  for (const chave of todos) {
    if (ja.has(chave)) continue;
    if (chave.startsWith('dev/') && chave !== 'dev/demo.sql') {
      // Demonstração apagada pelo escritório (backlog 205), ou instalação que já tem escritório de
      // verdade: os arquivos novos de demonstração ficam registrados sem rodar. Na 0.9.4, um deles
      // (demo_datas_uteis.sql) apagava um alerta da demonstração que um alerta escalado apontava,
      // e o banco do escritório não abria mais.
      if (!(await demonstracaoExiste(db)) || (await escritorioDeVerdade(db))) {
        await registrar(chave);
        continue;
      }
      // Instalação ainda só com a demonstração: roda, mas um arquivo de exemplo nunca impede o
      // banco de abrir. Se falhar, volta atrás, fica registrado e o motivo vai para o registro.
      await db.exec('begin');
      try {
        await executar(db, chave);
        await registrar(chave);
        await db.exec('commit');
        aplicados.push(chave);
      } catch (erro) {
        await db.exec('rollback').catch(() => {});
        await registrar(chave);
        console.warn(`[db] Arquivo de demonstração pulado (${chave}): ${erro.message}`);
      }
      continue;
    }
    // Arquivo e registro na mesma transação (backlog 225): se o processo cair no meio, nada do
    // arquivo fica pela metade e ele roda inteiro na próxima abertura.
    await db.exec('begin');
    try {
      await executar(db, chave);
      await db.query('insert into public.sciadv_migracoes (arquivo) values ($1)', [chave]);
      await db.exec('commit');
    } catch (erro) {
      await db.exec('rollback').catch(() => {});
      throw erro;
    }
    aplicados.push(chave);
  }
  return aplicados;
}
