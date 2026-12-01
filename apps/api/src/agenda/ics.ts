// Leitura de agendas no formato iCalendar (RFC 5545), como as do Google e do Outlook (backlog 71).
// Só o necessário para saber quando a pessoa está ocupada: eventos, fuso, dia inteiro, repetição
// (RRULE com FREQ, INTERVAL, COUNT, UNTIL, BYDAY e BYMONTHDAY), exceções (EXDATE) e ocorrências
// alteradas (RECURRENCE-ID). Eventos cancelados ou marcados como "livre" ficam de fora.

export type Ocorrencia = { uid: string; inicio: Date; fim: Date; diaInteiro: boolean; titulo: string; local: string | null };

type Prop = { nome: string; params: Record<string, string>; valor: string };
type Local = { a: number; m: number; d: number; h: number; mi: number; s: number };
type Data = { local: Local; tz: string | null; utc: boolean; soData: boolean };

// Fusos com nome do Windows (o Outlook usa estes) para o nome IANA.
const WINDOWS: Record<string, string> = {
  'E. South America Standard Time': 'America/Sao_Paulo', 'SA Eastern Standard Time': 'America/Fortaleza',
  'Bahia Standard Time': 'America/Bahia', 'Tocantins Standard Time': 'America/Araguaina', 'Central Brazilian Standard Time': 'America/Cuiaba',
  'SA Western Standard Time': 'America/Manaus', 'SA Pacific Standard Time': 'America/Rio_Branco', 'UTC-02': 'America/Noronha',
  'Mid-Atlantic Standard Time': 'America/Noronha', 'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'Pacific SA Standard Time': 'America/Santiago', 'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'GTB Standard Time': 'Europe/Athens',
  UTC: 'UTC', 'Coordinated Universal Time': 'UTC', 'Greenwich Standard Time': 'UTC',
};

const fusoValido = (tz: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

export function fusoIana(tz: string | null | undefined, padrao: string): string {
  if (!tz) return padrao;
  const limpo = tz.replace(/^"|"$/g, '').replace(/^\/[^/]+\/[^/]+\//, ''); // "/mozilla.org/20050126_1/America/Sao_Paulo"
  if (fusoValido(limpo)) return limpo;
  return WINDOWS[limpo] ?? padrao;
}

/** Diferença (ms) entre a hora local do fuso e UTC num instante. */
function deslocamento(instante: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - instante;
}

/** Hora local (no fuso) para o instante em UTC. */
export function localParaUtc(l: Local, tz: string): Date {
  const ingenuo = Date.UTC(l.a, l.m - 1, l.d, l.h, l.mi, l.s);
  let t = ingenuo - deslocamento(ingenuo, tz);
  t = ingenuo - deslocamento(t, tz); // segunda passada acerta a virada do horário de verão
  return new Date(t);
}

function desdobrar(texto: string): Prop[] {
  const linhas = texto.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const props: Prop[] = [];
  for (const linha of linhas) {
    if (!linha) continue;
    // Nome e parâmetros vão até o primeiro ":" fora de aspas.
    let i = 0; let aspas = false;
    for (; i < linha.length; i++) {
      if (linha[i] === '"') aspas = !aspas;
      else if (linha[i] === ':' && !aspas) break;
    }
    const cabeca = linha.slice(0, i);
    const valor = linha.slice(i + 1);
    const [nome, ...ps] = cabeca.split(';');
    const params: Record<string, string> = {};
    for (const p of ps) {
      const j = p.indexOf('=');
      if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, '');
    }
    props.push({ nome: (nome ?? '').toUpperCase(), params, valor });
  }
  return props;
}

const textoIcs = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

function lerData(p: Prop): Data | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(p.valor.trim());
  if (!m) return null;
  const soData = !m[4] || p.params.VALUE === 'DATE';
  return {
    local: { a: +m[1]!, m: +m[2]!, d: +m[3]!, h: soData ? 0 : +m[4]!, mi: soData ? 0 : +m[5]!, s: soData ? 0 : +m[6]! },
    tz: p.params.TZID ?? null, utc: !!m[7], soData,
  };
}

function instante(d: Data, l: Local, padrao: string): Date {
  if (d.utc) return new Date(Date.UTC(l.a, l.m - 1, l.d, l.h, l.mi, l.s));
  return localParaUtc(l, fusoIana(d.tz, padrao));
}

const DIAS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const somarDias = (l: Local, n: number): Local => {
  const t = new Date(Date.UTC(l.a, l.m - 1, l.d + n));
  return { ...l, a: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const diaSemana = (l: Local) => new Date(Date.UTC(l.a, l.m - 1, l.d)).getUTCDay();
const chave = (l: Local) => `${l.a}${String(l.m).padStart(2, '0')}${String(l.d).padStart(2, '0')}T${String(l.h).padStart(2, '0')}${String(l.mi).padStart(2, '0')}`;
const diasNoMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** Datas (hora local) de uma regra de repetição, a partir do início, até o limite. */
function expandir(inicio: Local, regra: string, limite: Local, untilUtc: (l: Local) => boolean): Local[] {
  const r = Object.fromEntries(regra.split(';').map((x) => x.split('=') as [string, string]));
  const freq = r.FREQ;
  const intervalo = Math.max(1, Number(r.INTERVAL) || 1);
  const contagem = r.COUNT ? Number(r.COUNT) : Infinity;
  const byday = r.BYDAY ? r.BYDAY.split(',') : [];
  const bymonthday = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : [];
  const saida: Local[] = [];
  const passou = (l: Local) => chave(l) > chave(limite) || untilUtc(l);
  const aceitar = (l: Local) => {
    if (chave(l) < chave(inicio)) return true;
    if (passou(l) || saida.length >= contagem) return false;
    saida.push(l);
    return true;
  };
  for (let n = 0; n < 2000 && saida.length < contagem; n++) {
    let candidatos: Local[] = [];
    if (freq === 'DAILY') candidatos = [somarDias(inicio, n * intervalo)];
    else if (freq === 'WEEKLY') {
      const semana = somarDias(inicio, n * 7 * intervalo - diaSemana(inicio)); // domingo da semana
      const dias = byday.length ? byday.map((x) => DIAS.indexOf(x.slice(-2))).filter((x) => x >= 0) : [diaSemana(inicio)];
      candidatos = dias.sort((a, b) => a - b).map((x) => somarDias(semana, x));
    } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
      const total = (inicio.m - 1) + n * intervalo * (freq === 'YEARLY' ? 12 : 1);
      const a = inicio.a + Math.floor(total / 12);
      const m = (total % 12) + 1;
      const base: Local = { ...inicio, a, m, d: 1 };
      if (byday.length && freq === 'MONTHLY') {
        for (const x of byday) {
          const mm = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x);
          if (!mm) continue;
          const alvo = DIAS.indexOf(mm[2]!);
          const todos = Array.from({ length: diasNoMes(a, m) }, (_, i) => ({ ...base, d: i + 1 })).filter((l) => diaSemana(l) === alvo);
          const ord = mm[1] ? Number(mm[1]) : 0;
          if (!ord) candidatos.push(...todos);
          else { const l = ord > 0 ? todos[ord - 1] : todos[todos.length + ord]; if (l) candidatos.push(l); }
        }
      } else {
        const dias = bymonthday.length ? bymonthday : [inicio.d];
        for (const d of dias) {
          const real = d < 0 ? diasNoMes(a, m) + d + 1 : d;
          if (real >= 1 && real <= diasNoMes(a, m)) candidatos.push({ ...base, d: real });
        }
      }
      candidatos.sort((x, y) => chave(x).localeCompare(chave(y)));
    } else {
      return [inicio];
    }
    for (const l of candidatos) if (!aceitar(l)) return saida;
  }
  return saida;
}

/**
 * Ocorrências entre "de" e "ate" (instantes). padraoTz: fuso do escritório, para horários sem fuso.
 */
export function lerIcs(texto: string, de: Date, ate: Date, padraoTz: string): Ocorrencia[] {
  if (!/BEGIN:VCALENDAR/i.test(texto)) throw new Error('O endereço não devolveu uma agenda iCal.');
  const props = desdobrar(texto);
  const eventos: Prop[][] = [];
  let atual: Prop[] | null = null;
  let profundidade = 0;
  for (const p of props) {
    if (p.nome === 'BEGIN' && p.valor.toUpperCase() === 'VEVENT') { atual = []; profundidade = 0; continue; }
    if (atual && p.nome === 'BEGIN') { profundidade++; continue; }       // VALARM dentro do evento
    if (atual && p.nome === 'END' && profundidade > 0) { profundidade--; continue; }
    if (p.nome === 'END' && p.valor.toUpperCase() === 'VEVENT' && atual) { eventos.push(atual); atual = null; continue; }
    if (atual && profundidade === 0) atual.push(p);
  }

  const um = (ev: Prop[], nome: string) => ev.find((p) => p.nome === nome);
  const alterados = new Map<string, Set<string>>(); // uid → início (chave local) das ocorrências substituídas
  for (const ev of eventos) {
    const rid = um(ev, 'RECURRENCE-ID');
    const uid = um(ev, 'UID')?.valor;
    const d = rid ? lerData(rid) : null;
    if (uid && d) alterados.set(uid, (alterados.get(uid) ?? new Set()).add(chave(d.local)));
  }

  const saida: Ocorrencia[] = [];
  const limiteLocal = (() => {
    const t = new Date(ate.getTime() + 2 * 86_400_000);
    return { a: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: 23, mi: 59, s: 59 };
  })();
  for (const ev of eventos) {
    const status = um(ev, 'STATUS')?.valor.toUpperCase();
    if (status === 'CANCELLED' || um(ev, 'TRANSP')?.valor.toUpperCase() === 'TRANSPARENT') continue;
    const ini = um(ev, 'DTSTART');
    const dIni = ini ? lerData(ini) : null;
    if (!dIni) continue;
    const uid = um(ev, 'UID')?.valor ?? `${chave(dIni.local)}-${um(ev, 'SUMMARY')?.valor ?? ''}`;
    const fimProp = um(ev, 'DTEND');
    const dFim = fimProp ? lerData(fimProp) : null;
    const t0 = instante(dIni, dIni.local, padraoTz);
    let duracao = dFim ? instante(dFim, dFim.local, padraoTz).getTime() - t0.getTime() : (dIni.soData ? 86_400_000 : 0);
    const dur = um(ev, 'DURATION')?.valor;
    if (!dFim && dur) {
      const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(dur);
      if (m) duracao = ((+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * 86_400 + +(m[3] ?? 0) * 3600 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0)) * 1000;
    }
    if (duracao <= 0) duracao = dIni.soData ? 86_400_000 : 30 * 60_000;
    const titulo = textoIcs(um(ev, 'SUMMARY')?.valor ?? '') || 'Ocupado';
    const local = um(ev, 'LOCATION') ? textoIcs(um(ev, 'LOCATION')!.valor) || null : null;

    const rrule = um(ev, 'RRULE')?.valor;
    const ehAlteracao = !!um(ev, 'RECURRENCE-ID');
    let datas: Local[] = [dIni.local];
    if (rrule && !ehAlteracao) {
      const until = /UNTIL=([0-9TZ]+)/.exec(rrule)?.[1];
      const dUntil = until ? lerData({ nome: 'UNTIL', params: {}, valor: until }) : null;
      const limiteUntil = dUntil ? instante(dUntil, dUntil.local, padraoTz).getTime() + (dUntil.soData ? 86_399_000 : 0) : Infinity;
      datas = expandir(dIni.local, rrule, limiteLocal, (l) => instante(dIni, l, padraoTz).getTime() > limiteUntil);
      const excluidas = new Set(ev.filter((p) => p.nome === 'EXDATE')
        .flatMap((p) => p.valor.split(',').map((v) => lerData({ ...p, valor: v })))
        .filter((x): x is Data => !!x).map((x) => (x.utc ? chave(localDoUtc(instante(x, x.local, padraoTz), dIni, padraoTz)) : chave(x.local)).slice(0, x.soData ? 8 : 13)));
      const trocadas = alterados.get(uid) ?? new Set<string>();
      datas = datas.filter((l) => ![...excluidas].some((x) => chave(l).startsWith(x)) && !trocadas.has(chave(l)));
    }
    for (const l of datas) {
      const inicio = instante(dIni, l, padraoTz);
      const fim = new Date(inicio.getTime() + duracao);
      if (fim <= de || inicio >= ate) continue;
      saida.push({ uid: `${uid}|${chave(l)}`, inicio, fim, diaInteiro: dIni.soData, titulo: titulo.slice(0, 200), local: local?.slice(0, 200) ?? null });
    }
  }
  return saida.sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
}

/** Hora local, no fuso do evento, de um instante (para comparar EXDATE em UTC com a série). */
function localDoUtc(t: Date, ref: Data, padrao: string): Local {
  const tz = ref.utc ? 'UTC' : fusoIana(ref.tz, padrao);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(t).map((x) => [x.type, x.value]));
  return { a: +p.year!, m: +p.month!, d: +p.day!, h: +p.hour!, mi: +p.minute!, s: +p.second! };
}
