// Detecção de cadastros duplicados de clientes/pessoas e processos (backlog 429).
// Puro: sem NestJS e sem banco.

export interface PessoaResumoDup {
  id: string;
  nome: string;
  documento: string | null;
  email: string | null;
  telefone: string | null;
}

export interface ProcessoResumoDup {
  id: string;
  numero_cnj: string;
  classe: string | null;
  orgao_julgador: string | null;
  cliente: string | null;
}

export interface ParDuplicado {
  a: { id: string; rotulo: string; detalhe: string | null };
  b: { id: string; rotulo: string; detalhe: string | null };
  motivo: string;
}

export function normalizarTexto(s: string | null | undefined): string {
  if (!s) return '';
  return s
    // NFKD, e não NFD: o ordinal "ª" não tem decomposição canônica, então com NFD a "1ª Vara Cível"
    // virava "1 vara civel" e a "1a Vara Civel" virava "1a vara civel" — diferentes, e o detector
    // deixava passar exatamente o caso para o qual existe (a mesma vara digitada de dois jeitos).
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const soDigitos = (s: string | null | undefined) => (s ? s.replace(/\D/g, '') : '');

/** Encontra pares de pessoas que provavelmente são o mesmo cadastro (mesmo CPF/CNPJ, nome ou e-mail). */
export function acharDuplicadosPessoas(pessoas: PessoaResumoDup[]): ParDuplicado[] {
  const pares: ParDuplicado[] = [];
  const vistos = new Set<string>();
  const registrar = (a: PessoaResumoDup, b: PessoaResumoDup, motivo: string) => {
    const chave = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    pares.push({
      a: { id: a.id, rotulo: a.nome, detalhe: a.documento ?? a.email ?? a.telefone },
      b: { id: b.id, rotulo: b.nome, detalhe: b.documento ?? b.email ?? b.telefone },
      motivo,
    });
  };

  for (let i = 0; i < pessoas.length; i++) {
    const a = pessoas[i]!;
    const docA = soDigitos(a.documento);
    const nomeA = normalizarTexto(a.nome);
    const emailA = a.email?.trim().toLowerCase() ?? '';
    for (let j = i + 1; j < pessoas.length; j++) {
      const b = pessoas[j]!;
      const docB = soDigitos(b.documento);
      if (docA && docB && docA === docB) {
        registrar(a, b, 'Mesmo CPF/CNPJ');
        continue;
      }
      const nomeB = normalizarTexto(b.nome);
      if (nomeA.length >= 5 && nomeA === nomeB) {
        registrar(a, b, 'Mesmo nome');
        continue;
      }
      const emailB = b.email?.trim().toLowerCase() ?? '';
      if (emailA && emailB && emailA === emailB) {
        registrar(a, b, 'Mesmo e-mail');
      }
    }
  }
  return pares;
}

/** Encontra pares de processos candidatos a duplicado (mesmo CNJ ou mesmo cliente + classe + vara). */
export function acharDuplicadosProcessos(processos: ProcessoResumoDup[]): ParDuplicado[] {
  const pares: ParDuplicado[] = [];
  const vistos = new Set<string>();
  const registrar = (a: ProcessoResumoDup, b: ProcessoResumoDup, motivo: string) => {
    const chave = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    pares.push({
      a: { id: a.id, rotulo: a.numero_cnj, detalhe: [a.cliente, a.classe, a.orgao_julgador].filter(Boolean).join(' · ') || null },
      b: { id: b.id, rotulo: b.numero_cnj, detalhe: [b.cliente, b.classe, b.orgao_julgador].filter(Boolean).join(' · ') || null },
      motivo,
    });
  };

  for (let i = 0; i < processos.length; i++) {
    const a = processos[i]!;
    const cnjA = soDigitos(a.numero_cnj);
    const cliA = normalizarTexto(a.cliente);
    const clsA = normalizarTexto(a.classe);
    const varaA = normalizarTexto(a.orgao_julgador);
    for (let j = i + 1; j < processos.length; j++) {
      const b = processos[j]!;
      const cnjB = soDigitos(b.numero_cnj);
      if (cnjA.length === 20 && cnjA === cnjB) {
        registrar(a, b, 'Mesmo número CNJ');
        continue;
      }
      if (cliA && clsA && varaA && cliA === normalizarTexto(b.cliente) && clsA === normalizarTexto(b.classe) && varaA === normalizarTexto(b.orgao_julgador)) {
        registrar(a, b, 'Mesmo cliente, classe e vara');
      }
    }
  }
  return pares;
}
