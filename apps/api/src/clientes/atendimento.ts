// Contas do bloco Clientes e atendimento sem banco (backlog 183, 185, 186 e 187): marcos do
// processo que merecem aviso ao cliente, o texto do aviso, horários livres para agendar, NPS e
// aniversários. Testado em clientes2.test.ts.

const sem = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export type Marco = 'sentenca' | 'acordao' | 'audiencia' | 'liminar' | 'transito' | 'acordo' | 'alvara' | 'pericia';

const MARCOS: { marco: Marco; rotulo: string; padrao: RegExp; nps: boolean }[] = [
  { marco: 'transito', rotulo: 'Trânsito em julgado', padrao: /transit(ou|o) em julgado|certidao de transito/, nps: true },
  { marco: 'acordo', rotulo: 'Acordo homologado', padrao: /homologa\w* (o |do |de )?acordo|acordo homologado|homologacao de acordo/, nps: true },
  { marco: 'alvara', rotulo: 'Alvará / levantamento de valores', padrao: /alvara|levantamento de (valor|deposito|quantia)|expedi\w* (de )?mandado de levantamento/, nps: true },
  { marco: 'acordao', rotulo: 'Julgamento do recurso', padrao: /acordao|recurso (nao )?provido|negado provimento|dado provimento|deram provimento|negaram provimento/, nps: false },
  { marco: 'sentenca', rotulo: 'Sentença', padrao: /sentenca|julgad[oa] (procedente|improcedente|parcialmente)|julgo (procedente|improcedente)|extin\w* (o processo|com|sem) /, nps: true },
  { marco: 'liminar', rotulo: 'Decisão sobre liminar', padrao: /(liminar|tutela (de urgencia|antecipada|provisoria)).{0,40}(deferid|indeferid|concedid|negad)|(deferid|indeferid|concedid|negad)\w*.{0,30}(liminar|tutela)/, nps: false },
  { marco: 'audiencia', rotulo: 'Audiência marcada', padrao: /audiencia.{0,40}(designad|marcad|redesignad|agendad)|(designad|redesignad)\w* (a )?audiencia/, nps: false },
  { marco: 'pericia', rotulo: 'Perícia marcada', padrao: /pericia.{0,40}(designad|marcad|agendad)|(designad|agendad)\w* (a )?pericia/, nps: false },
];

/** O marco mais importante citado no andamento (ou null quando é só movimentação de rotina). */
export function marcoDoAndamento(descricao: string, complemento?: string | null): { marco: Marco; rotulo: string; nps: boolean } | null {
  const t = sem(`${descricao} ${complemento ?? ''}`);
  if (/^(juntada|conclusos|remessa|recebidos os autos|publicad|disponibilizad|certidao de publicacao|expedicao de (intimacao|certidao))/.test(t.trim())
    && !/sentenca|acordao|transit|homologa|alvara|audiencia|liminar|tutela/.test(t)) return null;
  const achado = MARCOS.find((m) => m.padrao.test(t));
  return achado ? { marco: achado.marco, rotulo: achado.rotulo, nps: achado.nps } : null;
}

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Texto simples, sem juridiquês, para o advogado revisar antes de mandar ao cliente. */
export function textoAviso(m: Marco, d: { cliente: string; numero: string; data: string; descricao: string; escritorio: string }): string {
  const primeiro = d.cliente.split(/\s+/)[0] ?? d.cliente;
  const explicacao: Record<Marco, string> = {
    sentenca: 'Saiu a sentença, que é a decisão do juiz sobre o pedido. Vamos analisar o resultado e o que cabe fazer agora, inclusive recurso, e entramos em contato com os próximos passos.',
    acordao: 'O tribunal julgou o recurso. Vamos analisar o resultado e o que cabe fazer agora, e entramos em contato com os próximos passos.',
    audiencia: 'Foi marcada uma audiência. Vamos confirmar com você a data, o local (ou o link) e o que é preciso levar.',
    liminar: 'O juiz decidiu o pedido urgente (liminar). Vamos explicar o que muda a partir de agora.',
    transito: 'A decisão ficou definitiva (não cabe mais recurso). Vamos orientar sobre o cumprimento e os próximos passos.',
    acordo: 'O acordo foi aprovado (homologado) pelo juiz. Vamos acompanhar o cumprimento do que foi combinado.',
    alvara: 'Foi liberada a ordem para levantar valores no processo. Vamos orientar sobre o recebimento.',
    pericia: 'Foi marcada a perícia. Vamos confirmar com você a data, o local e o que levar.',
  };
  return [
    `Olá, ${primeiro}.`,
    `Novidade no seu processo nº ${d.numero} (${br(d.data)}): ${d.descricao.replace(/\s+/g, ' ').trim().slice(0, 300)}.`,
    explicacao[m],
    'Qualquer dúvida, é só responder esta mensagem.',
    d.escritorio,
  ].join('\n\n');
}

// --- 187: horários livres ---------------------------------------------------------------------

export interface ConfigAgenda {
  duracaoMin: number; diasSemana: number[]; horaInicio: string; horaFim: string; antecedenciaHoras: number; janelaDias: number;
}

const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const somarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/**
 * Horários livres no horário local do escritório ("AAAA-MM-DDTHH:MM"), em passos do tamanho do
 * atendimento, sem bater com nada ocupado e respeitando a antecedência mínima.
 */
export function horariosLivres(c: ConfigAgenda, ocupados: { inicio: string; fim: string }[], agoraLocal: string, feriados: string[] = []): string[] {
  const hoje = agoraLocal.slice(0, 10);
  const limite = Date.parse(`${agoraLocal}:00Z`) + c.antecedenciaHoras * 3_600_000;
  const ocup = ocupados.map((o) => [Date.parse(`${o.inicio}:00Z`), Date.parse(`${o.fim}:00Z`)] as const);
  const livres: string[] = [];
  for (let d = 0; d <= c.janelaDias; d++) {
    const dia = somarDias(hoje, d);
    if (!c.diasSemana.includes(diaSemana(dia)) || feriados.includes(dia)) continue;
    for (let m = minutos(c.horaInicio); m + c.duracaoMin <= minutos(c.horaFim); m += c.duracaoMin) {
      const ini = Date.parse(`${dia}T${hhmm(m)}:00Z`);
      const fim = ini + c.duracaoMin * 60_000;
      if (ini < limite) continue;
      if (ocup.some(([a, b]) => ini < b && fim > a)) continue;
      livres.push(`${dia}T${hhmm(m)}`);
    }
  }
  return livres;
}

// --- 185: NPS ---------------------------------------------------------------------------------

export function calcularNps(notas: number[]) {
  const total = notas.length;
  const promotores = notas.filter((n) => n >= 9).length;
  const detratores = notas.filter((n) => n <= 6).length;
  return {
    total, promotores, detratores, neutros: total - promotores - detratores,
    nps: total ? Math.round(((promotores - detratores) / total) * 100) : null,
    media: total ? Math.round((notas.reduce((s, n) => s + n, 0) / total) * 10) / 10 : null,
  };
}

// --- 186: aniversários e datas ------------------------------------------------------------------

/** Dias até a próxima ocorrência (dia e mês) de uma data, a partir de hoje; 29/02 cai em 28/02 nos anos comuns. */
export function diasAte(hoje: string, data: string): { dias: number; proxima: string } {
  const ano = Number(hoje.slice(0, 4));
  const ocorrencia = (a: number) => {
    const bissexto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    const md = data.slice(5) === '02-29' && !bissexto ? '02-28' : data.slice(5);
    return `${a}-${md}`;
  };
  let proxima = ocorrencia(ano);
  if (proxima < hoje) proxima = ocorrencia(ano + 1);
  return { dias: Math.round((Date.parse(`${proxima}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000), proxima };
}
