// Contas do bloco Atendimento e captação sem banco (backlog 303, 306, 307, 310, 312, 314, 320):
// horário de atendimento, modelo aprovado do WhatsApp, rodízio de leads, score do caso, datas de
// retomada e a conferência da publicidade pelo Provimento 205/2021 da OAB.
// Testado em atendimento.test.ts.

const sem = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// --- 306: horário de atendimento ---------------------------------------------------------------

export interface HorarioAtendimento {
  diasSemana: number[];          // 0 = domingo
  horaInicio: string;            // HH:MM
  horaFim: string;               // HH:MM
}

/** Dia da semana e minutos do dia no fuso do escritório. */
export function localNoFuso(quando: Date, fuso: string): { diaSemana: number; minutos: number; data: string; hora: string } {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(quando).map((x) => [x.type, x.value]));
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    diaSemana: dias[p.weekday as string] ?? 0,
    minutos: Number(p.hour) * 60 + Number(p.minute),
    data: `${p.year}-${p.month}-${p.day}`,
    hora: `${p.hour}:${p.minute}`,
  };
}

const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Está no horário de atendimento do escritório? */
export function dentroDoHorario(h: HorarioAtendimento, quando: Date, fuso: string): boolean {
  const l = localNoFuso(quando, fuso);
  if (!h.diasSemana.includes(l.diaSemana)) return false;
  const i = minutos(h.horaInicio);
  const f = minutos(h.horaFim);
  // Expediente que vira a noite (raro, mas o escritório pode cadastrar).
  return i <= f ? l.minutos >= i && l.minutos < f : l.minutos >= i || l.minutos < f;
}

const DIA_NOME = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** Quando o escritório volta a atender, a partir de agora. Devolve null se o horário é impossível. */
export function proximoAtendimento(h: HorarioAtendimento, quando: Date, fuso: string): { emDias: number; diaSemana: number; hora: string } | null {
  if (!h.diasSemana.length) return null;
  const l = localNoFuso(quando, fuso);
  for (let d = 0; d <= 7; d++) {
    const dia = (l.diaSemana + d) % 7;
    if (!h.diasSemana.includes(dia)) continue;
    if (d === 0 && l.minutos >= minutos(h.horaInicio)) continue;   // hoje já passou da abertura
    return { emDias: d, diaSemana: dia, hora: h.horaInicio };
  }
  return null;
}

/** Texto honesto para quem escreve fora do horário: quando o escritório responde, de fato. */
export function textoForaHorario(h: HorarioAtendimento, quando: Date, fuso: string, o: { escritorio: string; proprio?: string | null; linkAgenda?: string | null }): string {
  const p = proximoAtendimento(h, quando, fuso);
  const volta = !p ? 'no próximo dia útil'
    : p.emDias === 0 ? `hoje a partir das ${p.hora}`
      : p.emDias === 1 ? `amanhã a partir das ${p.hora}`
        : `na ${DIA_NOME[p.diaSemana]} a partir das ${p.hora}`;
  const linhas = [
    `Olá! Aqui é o atendimento do ${o.escritorio}.`,
    `Recebemos a sua mensagem fora do horário de atendimento. Nós respondemos ${volta}.`,
  ];
  if (o.proprio?.trim()) linhas.push(o.proprio.trim());
  if (o.linkAgenda) linhas.push(`Se preferir, marque um horário agora: ${o.linkAgenda}`);
  linhas.push('Se for urgente, escreva "urgente" nesta conversa que a mensagem entra na frente.');
  return linhas.join('\n\n');
}

// --- 303: modelo aprovado pela Meta ------------------------------------------------------------

export type CampoModelo = 'titulo' | 'texto' | 'cliente' | 'processo' | 'data' | 'escritorio' | 'link' | 'livre';

/**
 * Monta os parâmetros do modelo na ordem que a Meta espera ({{1}}, {{2}}...). O WhatsApp recusa
 * parâmetro vazio, com quebra de linha ou com tabulação, por isso cada valor é limpo aqui.
 */
export function parametrosDoModelo(campos: CampoModelo[], valores: Partial<Record<CampoModelo, string>> & { livres?: string[] }): string[] {
  let livre = 0;
  return campos.map((campo) => {
    const bruto = campo === 'livre' ? valores.livres?.[livre++] ?? '' : valores[campo] ?? '';
    const limpo = bruto.replace(/\s+/g, ' ').trim().slice(0, 900);
    if (!limpo) throw new Error(`O modelo espera o campo "${campo}", que está vazio.`);
    return limpo;
  });
}

/** O texto do modelo com os parâmetros no lugar, para mostrar na tela o que vai ser enviado. */
export function previaDoModelo(corpo: string, parametros: string[]): string {
  return corpo.replace(/\{\{(\d+)\}\}/g, (todo, n) => parametros[Number(n) - 1] ?? todo);
}

/** Quantos {{n}} o corpo usa, para conferir contra a lista de campos cadastrada. */
export function camposDoCorpo(corpo: string): number {
  const ns = [...corpo.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  return ns.length ? Math.max(...ns) : 0;
}

// --- 310: rodízio de leads ---------------------------------------------------------------------

export interface Candidato {
  id: string;
  nome: string;
  areas: string[] | null;        // null = todas
  ausente: boolean;
  abertos: number;               // conversas abertas agora
}

/**
 * Quem recebe o próximo lead. Rodízio de verdade: entre quem pode atender a área e não está fora,
 * pega quem está com menos conversa aberta; empatando, segue a ordem circular a partir do último.
 */
export function escolherAtendente(candidatos: Candidato[], o: { area?: string | null; ultimoId?: string | null }): Candidato | null {
  const aptos = candidatos.filter((c) => !c.ausente && (!o.area || !c.areas || c.areas.includes(o.area)));
  if (!aptos.length) return null;
  const menor = Math.min(...aptos.map((c) => c.abertos));
  const empate = aptos.filter((c) => c.abertos === menor);
  if (empate.length === 1) return empate[0]!;
  const ordem = [...empate].sort((a, b) => a.id.localeCompare(b.id));
  const i = o.ultimoId ? ordem.findIndex((c) => c.id === o.ultimoId) : -1;
  return ordem[(i + 1) % ordem.length]!;
}

// --- 312: score do caso na captação ------------------------------------------------------------

export interface HistoricoArea {
  casos: number;                 // casos encerrados da área
  exitos: number;                // quantos deram certo para o cliente
  honorarioMedio: number | null; // recebido por caso
  mesesMedios: number | null;    // do cadastro ao encerramento
}

export interface Score {
  nota: number;                  // 0 a 100
  confianca: 'baixa' | 'media' | 'alta';
  pontos: { rotulo: string; valor: string }[];
}

/**
 * Nota de 0 a 100 para o lead, com o histórico do próprio escritório: chance de êxito na área,
 * valor contra o honorário médio e o tempo que casos daquela área costumam levar. Nunca decide
 * nada sozinha: é um número ao lado do lead, com a conta aberta.
 */
export function scoreDoCaso(h: HistoricoArea, o: { valorEstimado?: number | null }): Score {
  const pontos: Score['pontos'] = [];
  // Sem histórico, a nota é a neutra: 50. Com pouco histórico, puxa para o meio.
  const exito = h.casos ? h.exitos / h.casos : 0.5;
  const peso = Math.min(1, h.casos / 20);
  const exitoAjustado = exito * peso + 0.5 * (1 - peso);
  pontos.push({ rotulo: 'Êxito na área', valor: h.casos ? `${Math.round(exito * 100)}% em ${h.casos} caso(s) encerrado(s)` : 'sem caso encerrado nesta área' });

  let nota = exitoAjustado * 60;

  const valor = o.valorEstimado ?? null;
  if (valor !== null && h.honorarioMedio) {
    const razao = valor / h.honorarioMedio;
    const parte = Math.max(0, Math.min(1, Math.log10(Math.max(razao, 0.1)) / 1 + 0.5)); // 0,1x → 0; 1x → 0,5; 10x → 1
    nota += parte * 30;
    pontos.push({ rotulo: 'Valor', valor: `${razao >= 1 ? `${razao.toFixed(1)}×` : `${Math.round(razao * 100)}% d`}o honorário médio da área` });
  } else {
    nota += 15;
    pontos.push({ rotulo: 'Valor', valor: valor === null ? 'não estimado' : 'sem honorário médio na área para comparar' });
  }

  if (h.mesesMedios) {
    // Caso que arrasta vale menos: 12 meses não tira nada, 60 meses tira tudo.
    const parte = Math.max(0, Math.min(1, (60 - h.mesesMedios) / 48));
    nota += parte * 10;
    pontos.push({ rotulo: 'Duração', valor: `${Math.round(h.mesesMedios)} meses em média na área` });
  } else {
    nota += 5;
    pontos.push({ rotulo: 'Duração', valor: 'sem caso encerrado para medir' });
  }

  return {
    nota: Math.round(Math.max(0, Math.min(100, nota)) * 100) / 100,
    confianca: h.casos >= 20 ? 'alta' : h.casos >= 5 ? 'media' : 'baixa',
    pontos,
  };
}

// --- 314: retomada do lead parado --------------------------------------------------------------

/**
 * A próxima data de retomada: o primeiro degrau da régua ainda não usado, contado do último
 * contato. Devolve null quando a régua acabou (o lead sai da fila e espera decisão de gente).
 */
export function proximaRetomada(regua: number[], retomadas: number, ultimoContato: string): string | null {
  const dias = regua[retomadas];
  if (dias === undefined) return null;
  const d = new Date(`${ultimoContato.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// --- 320: publicidade pelo Provimento 205/2021 da OAB -----------------------------------------

export interface PontoPublicidade {
  regra: string;
  trecho: string;
  gravidade: 'impedimento' | 'atencao';
  explicacao: string;
}

const REGRAS: { regra: string; padrao: RegExp; gravidade: 'impedimento' | 'atencao'; explicacao: string }[] = [
  {
    regra: 'Promessa de resultado',
    padrao: /\b(garant\w+|assegur\w+|100% de (exito|sucesso)|voce vai (ganhar|receber)|resultado garantido|ganho garantido|certeza de (exito|sucesso|ganho))\b/,
    gravidade: 'impedimento',
    explicacao: 'O Provimento 205/2021 proíbe garantir resultado. Troque por "vamos analisar a viabilidade do seu caso".',
  },
  {
    regra: 'Captação de clientela',
    padrao: /\b(fale com (a gente|nos) agora e (ganhe|receba)|clique (aqui|no link) e receba (seu|o) (dinheiro|valor)|descubra quanto voce tem a receber|consulte (gratis|gratuitamente) quanto)\b/,
    gravidade: 'impedimento',
    explicacao: 'Oferecer dinheiro a receber como chamariz é captação de clientela, vedada pelo art. 7º do Provimento 205/2021.',
  },
  {
    regra: 'Mercantilização',
    padrao: /\b(promocao|desconto|oferta|imperdivel|black friday|a partir de r\$|so hoje|ultimas vagas|parcelamos em ate \d+x)\b/,
    gravidade: 'impedimento',
    explicacao: 'Preço, promoção e desconto na publicidade caracterizam mercantilização da advocacia (art. 5º do Provimento 205/2021).',
  },
  {
    regra: 'Comparação e superlativo',
    padrao: /\b(o melhor (advogado|escritorio)|melhores advogados|o maior escritorio|numero 1|n[º°]? ?1 em|lider em|mais eficiente do (brasil|pais|estado)|imbativel)\b/,
    gravidade: 'impedimento',
    explicacao: 'Comparar-se com outros advogados ou usar superlativo é vedado: a publicidade deve ser informativa e discreta.',
  },
  {
    regra: 'Sensacionalismo',
    padrao: /\b(urgente!+|corra|nao perca|ultima chance|aproveite agora|fature|dinheiro facil|ganhe (dinheiro|muito))\b/,
    gravidade: 'atencao',
    explicacao: 'Tom de urgência e apelo ao lucro fácil contrariam a moderação exigida na publicidade da advocacia.',
  },
  {
    regra: 'Caso concreto identificável',
    padrao: /\b(processo n[º°]? ?\d|conseguimos para (o|a) (cliente|sr|sra|dona|seu) [a-z]+|nosso cliente [a-z]+ (recebeu|ganhou))\b/,
    gravidade: 'atencao',
    explicacao: 'Divulgar caso concreto exige sigilo e autorização; sem isso, tire a identificação e o número do processo.',
  },
  {
    regra: 'Valor obtido como chamariz',
    padrao: /\b(r\$ ?[\d.]+(,\d{2})? (recebidos|conquistados|para (o|a) cliente|de indenizacao garantidos))\b/,
    gravidade: 'atencao',
    explicacao: 'Anunciar valores obtidos como resultado é divulgação de êxito, admitida apenas de forma informativa e sem apelo.',
  },
];

/** Precisa estar escrito em qualquer peça de publicidade: quem é o advogado e a OAB. */
const EXIGE_OAB = /\boab[\s/:-]*[a-z]{0,2}\s*\d|\binscri(cao|to)\b.{0,20}\boab\b/;

/**
 * Lê o texto e aponta o que o Provimento 205/2021 não aceita. Não aprova nem reprova nada: quem
 * decide é o escritório, e a decisão fica registrada ao lado dos pontos.
 */
export function conferirPublicidade(texto: string, o: { exigeOab?: boolean } = {}): PontoPublicidade[] {
  const t = sem(texto);
  const pontos: PontoPublicidade[] = [];
  for (const r of REGRAS) {
    const m = new RegExp(r.padrao, 'g').exec(t);
    if (!m) continue;
    // O trecho vem do texto original, para a pessoa achar onde está.
    const inicio = Math.max(0, m.index - 20);
    pontos.push({ regra: r.regra, gravidade: r.gravidade, explicacao: r.explicacao, trecho: texto.slice(inicio, m.index + m[0].length + 20).trim() });
  }
  if ((o.exigeOab ?? true) && !EXIGE_OAB.test(t)) {
    pontos.push({
      regra: 'Falta a identificação',
      trecho: '',
      gravidade: 'atencao',
      explicacao: 'A publicidade precisa trazer o nome do advogado ou da sociedade e o número de inscrição na OAB.',
    });
  }
  return pontos;
}
