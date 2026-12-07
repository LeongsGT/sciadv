// Criminal: execução penal (backlog 369) e os prazos de prisão (370). Funções puras.
//
// - LEP, art. 112 (redação da Lei 13.964/2019): as frações da progressão de regime.
// - LEP, art. 126: remição de um dia de pena por três dias trabalhados, e um por doze horas de
//   estudo cumpridas em três dias ou mais.
// - LEP, art. 127 e Súmula 534 do STJ: a falta grave faz perder até um terço dos dias remidos e
//   reinicia a contagem do prazo da progressão.
// - CP, art. 42: detração do tempo de prisão provisória.
// - CP, art. 83: livramento condicional — um terço, metade ou dois terços, conforme o caso.
// - CPP, arts. 287 e 310: audiência de custódia em 24 horas da prisão em flagrante.
// - Lei 7.960/1989, art. 2º: prisão temporária de 5 dias, prorrogáveis; 30 dias nos hediondos.

export interface Execucao {
  penaDias: number;
  inicio: string;                        // AAAA-MM-DD
  regimeInicial: 'fechado' | 'semiaberto' | 'aberto';
  primario: boolean;
  violencia: boolean;
  hediondo: boolean;
  reincidenteEspecifico: boolean;
  resultadoMorte?: boolean;
}

export type TipoEvento = 'detracao' | 'remicao_trabalho' | 'remicao_estudo' | 'falta_grave' | 'nova_condenacao' | 'progressao' | 'livramento';
export interface Evento { tipo: TipoEvento; data: string; quantidade: number }

export interface Atestado {
  penaTotalDias: number;
  detracaoDias: number;
  remicaoDias: number;
  remicaoPerdidaDias: number;
  cumpridoDias: number;
  restanteDias: number;
  terminoPrevisto: string;
  marcoProgressao: string;               // de quando conta a fração (reinicia na falta grave)
  progressao: { fracao: number; fundamento: string; dias: number; data: string } | null;
  livramento: { fracao: number; fundamento: string; dias: number; data: string } | null;
  avisos: string[];
  memoria: string[];
}

const DIA = 86_400_000;
const ts = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const maisDias = (iso: string, n: number) => new Date(ts(iso) + Math.round(n) * DIA).toISOString().slice(0, 10);
const diasEntre = (de: string, ate: string) => Math.max(0, Math.round((ts(ate) - ts(de)) / DIA));
const br = (iso: string) => iso.split('-').reverse().join('/');
const emTempo = (dias: number) => {
  const anos = Math.floor(dias / 365);
  const meses = Math.floor((dias - anos * 365) / 30);
  return `${anos} ano(s), ${meses} mês(es) e ${dias - anos * 365 - meses * 30} dia(s)`;
};

/** A fração da progressão (LEP, art. 112) e o inciso que a sustenta. */
export function fracaoProgressao(e: Execucao): { fracao: number; fundamento: string; aviso?: string } {
  if (e.hediondo) {
    if (e.resultadoMorte && e.reincidenteEspecifico) return { fracao: 0.7, fundamento: 'LEP, art. 112, VIII (reincidente em hediondo com resultado morte)' };
    if (e.resultadoMorte && e.primario) return { fracao: 0.5, fundamento: 'LEP, art. 112, VI, "a" (hediondo com resultado morte, primário)' };
    if (e.reincidenteEspecifico) return { fracao: 0.6, fundamento: 'LEP, art. 112, VII (reincidente específico em hediondo)' };
    if (e.primario) return { fracao: 0.4, fundamento: 'LEP, art. 112, V (hediondo, primário)' };
    return {
      fracao: 0.4, fundamento: 'LEP, art. 112, V, aplicado por analogia',
      aviso: 'Reincidente não específico em crime hediondo: a Lei 13.964/2019 não previu a fração, e os tribunais divergem entre 40% e 60%. Aqui vai 40%, a mais favorável — confira como a vara decide.',
    };
  }
  if (e.violencia) return e.primario
    ? { fracao: 0.25, fundamento: 'LEP, art. 112, III (com violência ou grave ameaça, primário)' }
    : { fracao: 0.3, fundamento: 'LEP, art. 112, IV (com violência ou grave ameaça, reincidente)' };
  return e.primario
    ? { fracao: 0.16, fundamento: 'LEP, art. 112, I (sem violência, primário)' }
    : { fracao: 0.2, fundamento: 'LEP, art. 112, II (sem violência, reincidente)' };
}

/** A fração do livramento condicional (CP, art. 83), ou nulo quando é vedado. */
export function fracaoLivramento(e: Execucao): { fracao: number; fundamento: string } | null {
  if (e.hediondo && (e.reincidenteEspecifico || e.resultadoMorte)) return null;   // CP, art. 83, V, e LEP, art. 112, § 5º
  if (e.hediondo) return { fracao: 2 / 3, fundamento: 'CP, art. 83, V (hediondo, não reincidente específico)' };
  if (!e.primario) return { fracao: 0.5, fundamento: 'CP, art. 83, II (reincidente em crime doloso)' };
  return { fracao: 1 / 3, fundamento: 'CP, art. 83, I (primário, bons antecedentes)' };
}

export function atestado(e: Execucao, eventos: Evento[], data: string): Atestado {
  const avisos: string[] = [];
  const ordenados = [...eventos].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)).filter((x) => x.data <= data);
  const detracao = ordenados.filter((x) => x.tipo === 'detracao').reduce((s, x) => s + x.quantidade, 0);
  const novasCondenacoes = ordenados.filter((x) => x.tipo === 'nova_condenacao').reduce((s, x) => s + x.quantidade, 0);
  const penaTotal = e.penaDias + novasCondenacoes;

  // Remição: 1 dia por 3 trabalhados; 1 por 12 horas de estudo.
  const trabalho = Math.floor(ordenados.filter((x) => x.tipo === 'remicao_trabalho').reduce((s, x) => s + x.quantidade, 0) / 3);
  const estudo = Math.floor(ordenados.filter((x) => x.tipo === 'remicao_estudo').reduce((s, x) => s + x.quantidade, 0) / 12);
  const remicaoBruta = trabalho + estudo;

  // Falta grave: perde até 1/3 dos dias remidos até ali e reinicia a contagem da progressão.
  let perdida = 0;
  let marco = e.inicio;
  for (const f of ordenados.filter((x) => x.tipo === 'falta_grave')) {
    const remidosAte = Math.floor(ordenados.filter((x) => (x.tipo === 'remicao_trabalho' || x.tipo === 'remicao_estudo') && x.data <= f.data)
      .reduce((s, x) => s + (x.tipo === 'remicao_trabalho' ? x.quantidade / 3 : x.quantidade / 12), 0));
    perdida += Math.floor(Math.max(0, remidosAte - perdida) / 3);
    marco = f.data;
  }
  if (perdida) avisos.push(`A falta grave fez perder ${perdida} dia(s) remido(s) (LEP, art. 127: até um terço) e reiniciou a contagem da progressão em ${br(marco)} (Súmula 534 do STJ).`);
  const remicao = Math.max(0, remicaoBruta - perdida);

  const cumprido = diasEntre(e.inicio, data) + detracao + remicao;
  const restante = Math.max(0, penaTotal - cumprido);
  const terminoPrevisto = maisDias(data, restante);

  // A fração incide sobre o restante no marco, somando o que falta a partir dele.
  const penaNoMarco = penaTotal - (diasEntre(e.inicio, marco) + detracao);
  const fp = fracaoProgressao(e);
  if (fp.aviso) avisos.push(fp.aviso);
  const diasProgressao = Math.ceil(Math.max(0, marco === e.inicio ? penaTotal : penaNoMarco) * fp.fracao);
  const progressao = e.regimeInicial === 'aberto' ? null : {
    fracao: fp.fracao, fundamento: fp.fundamento, dias: diasProgressao,
    data: maisDias(marco, Math.max(0, diasProgressao - (marco === e.inicio ? detracao + remicao : remicao))),
  };

  const fl = fracaoLivramento(e);
  const diasLivramento = fl ? Math.ceil(penaTotal * fl.fracao) : 0;
  const livramento = fl ? {
    fracao: fl.fracao, fundamento: fl.fundamento, dias: diasLivramento,
    data: maisDias(e.inicio, Math.max(0, diasLivramento - detracao - remicao)),
  } : null;
  if (!fl) avisos.push('Livramento condicional vedado (CP, art. 83, V, e LEP, art. 112, § 5º).');

  const memoria = [
    `Pena: ${emTempo(penaTotal)}${novasCondenacoes ? ` (inclui ${emTempo(novasCondenacoes)} de condenação somada)` : ''}, iniciada em ${br(e.inicio)} no regime ${e.regimeInicial}.`,
    `Detração (CP, art. 42): ${detracao} dia(s).`,
    `Remição (LEP, art. 126): ${trabalho} dia(s) por trabalho e ${estudo} por estudo${perdida ? `, menos ${perdida} perdido(s) por falta grave` : ''} = ${remicao} dia(s).`,
    `Cumprido até ${br(data)}: ${emTempo(cumprido)}. Falta: ${emTempo(restante)}; término previsto em ${br(terminoPrevisto)}.`,
    progressao ? `Progressão: ${Math.round(fp.fracao * 100)}% (${fp.fundamento}) = ${emTempo(diasProgressao)}, atingidos em ${br(progressao.data)}.` : 'Já está no regime aberto: não há progressão a calcular.',
    livramento ? `Livramento condicional: ${Math.round((fl!.fracao) * 100)}% (${fl!.fundamento}) = ${emTempo(diasLivramento)}, em ${br(livramento.data)}.` : 'Sem livramento condicional neste caso.',
  ];
  return {
    penaTotalDias: penaTotal, detracaoDias: detracao, remicaoDias: remicao, remicaoPerdidaDias: perdida,
    cumpridoDias: cumprido, restanteDias: restante, terminoPrevisto, marcoProgressao: marco,
    progressao, livramento, avisos, memoria,
  };
}

// --- Prisão e custódia (370) --------------------------------------------------------------------

export interface Prisao { tipo: 'flagrante' | 'preventiva' | 'temporaria' | 'definitiva'; presoEm: string; custodiaEm?: string | null; hediondo?: boolean; prazoAte?: string | null }
export interface PrazoPrisao { o_que: string; vence: string; fundamento: string; vencido: boolean; horasRestantes: number | null }

/** Os prazos que correm de uma prisão, para o plantão saber o que não espera o dia seguinte. */
export function prazosDaPrisao(p: Prisao, agora: Date): PrazoPrisao[] {
  const saida: PrazoPrisao[] = [];
  const marcar = (o_que: string, vence: Date, fundamento: string) => {
    const horas = (vence.getTime() - agora.getTime()) / 3_600_000;
    saida.push({
      o_que, vence: vence.toISOString(), fundamento,
      vencido: horas < 0, horasRestantes: Math.round(horas * 10) / 10,
    });
  };
  const preso = new Date(p.presoEm);
  if (p.tipo === 'flagrante' && !p.custodiaEm) {
    marcar('Audiência de custódia', new Date(preso.getTime() + 24 * 3_600_000), 'CPP, art. 310: em até 24 horas da prisão em flagrante.');
    marcar('Comunicação ao juiz e entrega do auto', new Date(preso.getTime() + 24 * 3_600_000), 'CPP, art. 306, § 1º.');
  }
  if (p.tipo === 'temporaria') {
    const dias = p.hediondo ? 30 : 5;
    marcar(`Fim da prisão temporária (${dias} dias)`, new Date(preso.getTime() + dias * 24 * 3_600_000),
      p.hediondo ? 'Lei 8.072/1990, art. 2º, § 4º: 30 dias, prorrogáveis uma vez.' : 'Lei 7.960/1989, art. 2º: 5 dias, prorrogáveis uma vez.');
  }
  if (p.tipo === 'preventiva') {
    // Lei 13.964/2019: a preventiva precisa ser revista de ofício a cada 90 dias.
    marcar('Revisão da preventiva', new Date(preso.getTime() + 90 * 24 * 3_600_000), 'CPP, art. 316, parágrafo único: revisão de ofício a cada 90 dias.');
  }
  if (p.prazoAte) marcar('Prazo anotado no caso', new Date(`${p.prazoAte}T23:59:59Z`), 'Prazo lançado pelo escritório.');
  return saida.sort((a, b) => (a.vence < b.vence ? -1 : 1));
}
