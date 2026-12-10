// Camada 1 da IA (triagem), sem custo: tira dos andamentos o que é mero expediente antes de mandar
// ao assistente. Juntadas, conclusões, remessas e certidões quase nunca mudam o "pé" do processo e
// eram a maior parte dos tokens do resumo. Regras puras e testadas; na dúvida, o andamento fica.

export interface Andamento { quando: string; descricao: string; complemento: string | null }

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// Sinais de que o andamento importa: vencem o ruído mesmo quando aparecem juntos ("Conclusos para sentença").
const RELEVANTE = /\b(sentenc|acordao|decis|decid|despacho|liminar|tutela|audiencia|sessao|pauta|julgament|julgad|transit|decurso|decorrid|prazo|cita[cd]|intima[cd]|penhora|bloqueio|sisbajud|bacenjud|renajud|acordo|homolog|recurso|apelac|agravo|embargo|contrarraz|contestac|replica|distribu|redistribu|suspens|sobrest|extin|arquiv|baixa|cumprimento|execuc|alvara|pagamento|deposito|levantamento|perici|laudo|calculo|valor|desistencia|revelia|condena|improcedent|procedent|provimento|seguimento|admit|ato ordinatorio|tribunal|\bst[fj]\b|\btst\b|\btr[ft]\b|turma recursal|instancia|outro juizo|outra vara|outra comarca|declin|competencia)/;

// Prazo em dias ou vista a alguém: pode abrir janela de resposta, então nunca é ruído. "Vista" nem
// está na lista de ruído (pode ser à Fazenda, União, INSS...); esta regra cobre o complemento.
const PRAZO_OU_VISTA = /(\b\d+\s*(\([a-z ]+\)\s*)?dias\b|\bvista (a|ao|aos|as|à|às|para (o|a|os|as)) ?(parte|autor|autora|reu|re|requerente|requerid|exequente|executad|reclamante|reclamad|embargante|embargad|apelante|apelad|agravante|agravad|recorrente|recorrid|impetrante|ministerio publico|mp|defensoria|advogad|procurador))/;

const RUIDO = /^(juntada|conclus|remetid|remessa|recebid|recebimento|certid|expedi|publicad|publicacao|disponibiliza|mero expediente|documento|peticao|entrega|devolu|carga|ato do servidor|registro|retificad|anotad|alterad|evoluc|mudanca de classe|digitaliza|processo (importado|migrado))/;

/** true se o andamento é expediente de cartório sem efeito no processo. */
export function ehRuido(a: Pick<Andamento, 'descricao' | 'complemento'>): boolean {
  const desc = normal(a.descricao).trim();
  const tudo = `${desc} ${normal(a.complemento ?? '')}`;
  if (RELEVANTE.test(tudo) || PRAZO_OU_VISTA.test(tudo)) return false;
  return RUIDO.test(desc);
}

/**
 * Lista enxuta para o resumo (mais recentes primeiro, como vieram): os `recentes` mais novos sempre
 * ficam (mostram a situação atual), depois só os relevantes, sem repetidos, até `maximo`.
 */
export function triarAndamentos<T extends Andamento>(lista: T[], o: { recentes?: number; maximo?: number } = {}): { mantidos: T[]; ruido: number; repetidos: number; cortados: number } {
  const recentes = o.recentes ?? 5;
  const maximo = o.maximo ?? 40;
  const vistos = new Set<string>();
  const mantidos: T[] = [];
  let ruido = 0;
  let repetidos = 0;
  let cortados = 0;
  for (const a of lista) {
    if (mantidos.length >= maximo) { cortados++; continue; }
    const chave = `${a.quando}|${normal(a.descricao).trim()}|${normal(a.complemento ?? '').trim()}`;
    if (vistos.has(chave)) { repetidos++; continue; }
    vistos.add(chave);
    if (vistos.size <= recentes || !ehRuido(a)) mantidos.push(a);
    else ruido++;
  }
  return { mantidos, ruido, repetidos, cortados };
}

/** Linhas que dizem ao modelo, com verdade, o que ficou de fora (expediente não é o mesmo que corte). */
export function avisoTriagem(t: { ruido: number; cortados: number }): string[] {
  return [
    ...(t.ruido ? [`(${t.ruido} andamentos de mero expediente omitidos: juntadas, conclusões, remessas, certidões)`] : []),
    ...(t.cortados ? [`(mais ${t.cortados} andamentos mais antigos, inclusive relevantes, não foram enviados; não conclua nada sobre eles)`] : []),
  ];
}
