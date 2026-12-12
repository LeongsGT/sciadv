// Regras do escritório (backlog 326 e 327): "quando acontecer isso, faça aquilo", montadas na tela
// e sem programar. Aqui fica só o que não depende do banco: os gatilhos, os campos de cada um, a
// comparação das condições e a conferência da regra antes de ela ser guardada.
// Testado em regras.test.ts.

export const GATILHOS = [
  'intimacao_nova', 'prazo_criado', 'prazo_vencendo', 'fase_mudou',
  'tarefa_concluida', 'processo_encerrado', 'cliente_novo', 'mensagem_recebida',
] as const;
export type Gatilho = (typeof GATILHOS)[number];

export const ROTULO_GATILHO: Record<Gatilho, string> = {
  intimacao_nova: 'Chegou uma intimação',
  prazo_criado: 'Um prazo foi cadastrado',
  prazo_vencendo: 'Um prazo está vencendo',
  fase_mudou: 'O processo mudou de fase',
  tarefa_concluida: 'Uma tarefa foi concluída',
  processo_encerrado: 'O processo foi encerrado',
  cliente_novo: 'Entrou um cliente novo',
  mensagem_recebida: 'Chegou mensagem de alguém',
};

/** Os campos que cada gatilho oferece para as condições. */
export const CAMPOS: Record<Gatilho, { campo: string; rotulo: string; numero?: boolean }[]> = {
  intimacao_nova: [
    { campo: 'classificacao', rotulo: 'Classificação (sentenca, despacho…)' },
    { campo: 'tipo', rotulo: 'Tipo da comunicação' },
    { campo: 'teor', rotulo: 'Teor da intimação' },
    { campo: 'area', rotulo: 'Área do processo' },
  ],
  // Não há "é fatal" aqui porque não há esse dado: todo prazo do SciAdv tem data de vencimento, e
  // nada na tabela separa fatal de não fatal. Oferecer a condição na tela era prometer um filtro
  // que nunca filtrou nada — a consulta sequer rodava.
  prazo_criado: [
    { campo: 'tipo', rotulo: 'Tipo do prazo' },
    { campo: 'area', rotulo: 'Área do processo' }, { campo: 'dias', rotulo: 'Dias até o vencimento', numero: true },
  ],
  prazo_vencendo: [
    { campo: 'tipo', rotulo: 'Tipo do prazo' },
    { campo: 'dias', rotulo: 'Dias até vencer', numero: true }, { campo: 'area', rotulo: 'Área do processo' },
  ],
  fase_mudou: [
    { campo: 'fase', rotulo: 'Fase nova' }, { campo: 'fase_anterior', rotulo: 'Fase anterior' },
    { campo: 'area', rotulo: 'Área do processo' },
  ],
  tarefa_concluida: [
    { campo: 'titulo', rotulo: 'Título da tarefa' }, { campo: 'area', rotulo: 'Área do processo' },
    { campo: 'etiqueta', rotulo: 'Etiqueta do processo' },
  ],
  processo_encerrado: [
    { campo: 'resultado', rotulo: 'Resultado' }, { campo: 'area', rotulo: 'Área do processo' },
  ],
  cliente_novo: [{ campo: 'nome', rotulo: 'Nome' }, { campo: 'tipo', rotulo: 'Pessoa física ou jurídica' }],
  mensagem_recebida: [
    { campo: 'canal', rotulo: 'Canal (whatsapp, portal, email)' }, { campo: 'eh_cliente', rotulo: 'É cliente (sim/não)' },
    { campo: 'texto', rotulo: 'Texto da mensagem' },
  ],
};

export const OPERADORES = ['igual', 'diferente', 'contem', 'nao_contem', 'maior', 'menor'] as const;
export type Operador = (typeof OPERADORES)[number];

export interface Condicao { campo: string; operador: Operador; valor: string }

export type Acao =
  | { tipo: 'criar_tarefa'; titulo: string; descricao?: string; dias?: number; responsavel?: string }
  | { tipo: 'avisar'; quem: 'responsavel' | 'socios' | 'coordenacao'; titulo: string; corpo?: string }
  | { tipo: 'etiquetar'; etiqueta: string }
  | { tipo: 'mudar_responsavel'; usuarioId: string };

export const TIPOS_ACAO = ['criar_tarefa', 'avisar', 'etiquetar', 'mudar_responsavel'] as const;

const sem = (t: unknown) => String(t ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();

/** Uma condição bate com o fato? Comparação sem acento e sem caixa; número quando os dois são número. */
export function bate(c: Condicao, fato: Record<string, unknown>): boolean {
  const bruto = fato[c.campo];
  const a = sem(bruto);
  const b = sem(c.valor);
  const na = Number(bruto);
  const nb = Number(c.valor);
  const numeros = Number.isFinite(na) && Number.isFinite(nb) && a !== '' && b !== '';
  switch (c.operador) {
    case 'igual': return numeros ? na === nb : a === b;
    case 'diferente': return numeros ? na !== nb : a !== b;
    case 'contem': return a.includes(b);
    case 'nao_contem': return !a.includes(b);
    case 'maior': return numeros && na > nb;
    case 'menor': return numeros && na < nb;
    default: return false;
  }
}

/** Todas as condições precisam bater (E, nunca OU: a regra tem de ser previsível). */
export const casa = (condicoes: Condicao[], fato: Record<string, unknown>) => condicoes.every((c) => bate(c, fato));

/** Confere a regra antes de guardar. Devolve a lista de problemas, em português. */
export function conferirRegra(r: { gatilho: string; condicoes: unknown; acoes: unknown }): string[] {
  const erros: string[] = [];
  if (!(GATILHOS as readonly string[]).includes(r.gatilho)) erros.push('Escolha um gatilho da lista.');
  const campos = new Set((CAMPOS[r.gatilho as Gatilho] ?? []).map((c) => c.campo));
  const condicoes = Array.isArray(r.condicoes) ? r.condicoes : [];
  if (condicoes.length > 5) erros.push('A regra aceita no máximo 5 condições.');
  for (const [i, bruta] of condicoes.entries()) {
    const c = bruta as Partial<Condicao>;
    if (!c.campo || !campos.has(c.campo)) erros.push(`A condição ${i + 1} usa um campo que este gatilho não tem.`);
    if (!c.operador || !(OPERADORES as readonly string[]).includes(c.operador)) erros.push(`A condição ${i + 1} precisa de uma comparação.`);
    if (c.valor === undefined || String(c.valor).trim() === '') erros.push(`A condição ${i + 1} está sem valor.`);
    if (String(c.valor ?? '').length > 200) erros.push(`O valor da condição ${i + 1} é longo demais.`);
  }
  const acoes = Array.isArray(r.acoes) ? r.acoes : [];
  if (!acoes.length) erros.push('A regra precisa de pelo menos uma ação.');
  if (acoes.length > 5) erros.push('A regra aceita no máximo 5 ações.');
  for (const [i, bruta] of acoes.entries()) {
    const a = bruta as Partial<Acao> & { tipo?: string };
    if (!a.tipo || !(TIPOS_ACAO as readonly string[]).includes(a.tipo)) {
      erros.push(`A ação ${i + 1} precisa ser uma da lista.`);
      continue;
    }
    if (a.tipo === 'criar_tarefa') {
      const t = (a as { titulo?: string }).titulo;
      if (!t || !t.trim()) erros.push(`A ação ${i + 1} (criar tarefa) está sem título.`);
      if ((t ?? '').length > 200) erros.push(`O título da ação ${i + 1} é longo demais.`);
      const dias = (a as { dias?: number }).dias;
      if (dias !== undefined && (!Number.isInteger(dias) || dias < 0 || dias > 365)) erros.push(`Os dias da ação ${i + 1} precisam ser de 0 a 365.`);
    }
    if (a.tipo === 'avisar') {
      if (!['responsavel', 'socios', 'coordenacao'].includes((a as { quem?: string }).quem ?? '')) erros.push(`A ação ${i + 1} (avisar) precisa dizer quem.`);
      if (!(a as { titulo?: string }).titulo?.trim()) erros.push(`A ação ${i + 1} (avisar) está sem título.`);
    }
    if (a.tipo === 'etiquetar' && !(a as { etiqueta?: string }).etiqueta?.trim()) erros.push(`A ação ${i + 1} (etiquetar) está sem a etiqueta.`);
    if (a.tipo === 'mudar_responsavel' && !/^[0-9a-f-]{36}$/i.test((a as { usuarioId?: string }).usuarioId ?? '')) {
      erros.push(`A ação ${i + 1} (mudar responsável) precisa de uma pessoa.`);
    }
  }
  // Ações que não fazem sentido para o gatilho.
  const temProcesso = ['intimacao_nova', 'prazo_criado', 'prazo_vencendo', 'fase_mudou', 'tarefa_concluida', 'processo_encerrado'];
  if (!temProcesso.includes(r.gatilho)) {
    for (const bruta of acoes) {
      const t = (bruta as { tipo?: string }).tipo;
      if (t === 'etiquetar' || t === 'mudar_responsavel') erros.push('Etiquetar e mudar o responsável só valem para gatilhos de processo.');
    }
  }
  return [...new Set(erros)];
}

/** Texto curto da regra, para a tela e para o registro: "Quando X, se Y, então Z". */
export function regraEmPalavras(gatilho: string, condicoes: Condicao[], acoes: Acao[]): string {
  const quando = ROTULO_GATILHO[gatilho as Gatilho] ?? gatilho;
  const comp: Record<Operador, string> = {
    igual: 'é', diferente: 'não é', contem: 'contém', nao_contem: 'não contém', maior: 'é maior que', menor: 'é menor que',
  };
  const se = condicoes.length
    ? ` e ${condicoes.map((c) => `${c.campo} ${comp[c.operador] ?? c.operador} "${c.valor}"`).join(' e ')}`
    : '';
  const entao = acoes.map((a) => {
    switch (a.tipo) {
      case 'criar_tarefa': return `criar a tarefa "${a.titulo}"${a.dias ? ` para daqui a ${a.dias} dia(s)` : ''}`;
      case 'avisar': return `avisar ${a.quem === 'responsavel' ? 'o responsável' : a.quem === 'socios' ? 'os sócios' : 'a coordenação'}`;
      case 'etiquetar': return `pôr a etiqueta "${a.etiqueta}"`;
      case 'mudar_responsavel': return 'trocar o responsável pelo processo';
      default: return 'fazer algo';
    }
  }).join(', ');
  return `Quando ${quando.toLowerCase()}${se}, ${entao}.`;
}
