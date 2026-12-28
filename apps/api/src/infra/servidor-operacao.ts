// Regras puras de servidor, TI e operação corporativa (backlog 477 a 488).
import { createHash, randomBytes } from 'node:crypto';

export interface JanelaAtualizacao {
  ativa: boolean;
  /** Dias da semana ISO (1 = segunda ... 7 = domingo). */
  diasSemana: number[];
  horaInicio: string; // HH:MM
  horaFim: string; // HH:MM
  avisarEquipeAntesMin: number;
}

export const JANELA_PADRAO: JanelaAtualizacao = {
  ativa: true,
  diasSemana: [6, 7], // Sábado e domingo
  horaInicio: '20:00',
  horaFim: '06:00',
  avisarEquipeAntesMin: 30,
};

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const paraMinutos = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

/** Verifica se o instante `agora` cai dentro da janela de atualização permitida (backlog 484). */
export function dentroDaJanelaAtualizacao(janela: JanelaAtualizacao, agora: Date): boolean {
  if (!janela.ativa) return false;
  if (!HORA_RE.test(janela.horaInicio) || !HORA_RE.test(janela.horaFim)) return false;
  const diaIso = agora.getDay() === 0 ? 7 : agora.getDay();
  if (!janela.diasSemana.includes(diaIso)) return false;

  const atual = agora.getHours() * 60 + agora.getMinutes();
  const ini = paraMinutos(janela.horaInicio);
  const fim = paraMinutos(janela.horaFim);
  if (ini <= fim) {
    return atual >= ini && atual <= fim;
  }
  // Janela que cruza a meia-noite (ex.: 20:00 às 06:00).
  return atual >= ini || atual <= fim;
}

/**
 * Quando a janela abre de novo, a partir de `agora`. Devolve null se a janela não tem dia nenhum
 * (configuração impossível) ou está desligada. Varre os próximos sete dias, minuto a minuto não:
 * basta olhar o início da janela em cada dia que ela permite.
 */
export function proximaAberturaDaJanela(janela: JanelaAtualizacao, agora: Date): Date | null {
  if (!janela.ativa || janela.diasSemana.length === 0) return null;
  if (!HORA_RE.test(janela.horaInicio)) return null;
  const [h, m] = janela.horaInicio.split(':').map(Number);
  for (let adiante = 0; adiante <= 7; adiante += 1) {
    const d = new Date(agora);
    d.setDate(d.getDate() + adiante);
    d.setHours(h!, m!, 0, 0);
    const diaIso = d.getDay() === 0 ? 7 : d.getDay();
    if (janela.diasSemana.includes(diaIso) && d.getTime() > agora.getTime()) return d;
  }
  return null;
}

export interface EstadoAtualizacao {
  /** A atualização já está baixada e esperando para entrar. */
  baixada: boolean;
  /** Quando a equipe foi avisada desta atualização (ISO), ou null se ainda não foi. */
  avisadaEm: string | null;
}

export interface DecisaoAtualizacao {
  podeBaixar: boolean;
  podeInstalar: boolean;
  /** True quando é a hora de avisar a equipe: o aviso prévio começa a contar agora. */
  avisarEquipe: boolean;
  /** Quando a instalação pode acontecer (ISO), se já há aviso dado. */
  instalaEm: string | null;
  /** Quando a janela abre de novo (ISO), se agora está fora dela. */
  proximaJanela: string | null;
  /** Frase para o registro do app de desktop e para a tela: por que agora sim ou agora não. */
  motivo: string;
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const DIAS = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
const quando = (d: Date) => `${DIAS[d.getDay() === 0 ? 7 : d.getDay()]} às ${hhmm(d)}`;

/**
 * O que o atualizador do app de desktop pode fazer agora (backlog 484).
 *
 * A decisão fica aqui, e não no app de desktop, por dois motivos: é regra de escritório, que se
 * testa sem subir nada, e o app de desktop é um processo em JavaScript puro que não importa este
 * módulo. Ele pergunta e obedece.
 *
 * Baixar fora da janela também não serve: o download pesa na mesma internet que o escritório usa
 * para peticionar. Por isso a janela vale para as duas coisas, baixar e instalar.
 */
export function decidirAtualizacao(
  janela: JanelaAtualizacao, agora: Date, estado: EstadoAtualizacao,
): DecisaoAtualizacao {
  if (!janela.ativa) {
    return {
      podeBaixar: true, podeInstalar: estado.baixada, avisarEquipe: false, instalaEm: null, proximaJanela: null,
      motivo: 'Sem janela de atualização: a atualização entra a qualquer hora, como antes.',
    };
  }

  if (!dentroDaJanelaAtualizacao(janela, agora)) {
    const proxima = proximaAberturaDaJanela(janela, agora);
    return {
      podeBaixar: false, podeInstalar: false, avisarEquipe: false, instalaEm: null,
      proximaJanela: proxima ? proxima.toISOString() : null,
      motivo: proxima
        ? `Fora da janela de atualização. A próxima abre ${quando(proxima)}.`
        : 'Fora da janela de atualização, e a janela configurada não tem dia nenhum válido.',
    };
  }

  if (!estado.baixada) {
    return {
      podeBaixar: true, podeInstalar: false, avisarEquipe: false, instalaEm: null, proximaJanela: null,
      motivo: 'Dentro da janela de atualização: pode baixar.',
    };
  }

  const esperaMs = janela.avisarEquipeAntesMin * 60_000;
  if (!estado.avisadaEm) {
    const instala = new Date(agora.getTime() + esperaMs);
    return {
      podeBaixar: true, podeInstalar: false, avisarEquipe: true, instalaEm: instala.toISOString(), proximaJanela: null,
      motivo: `Atualização pronta. A equipe vai ser avisada agora e a instalação acontece em ${janela.avisarEquipeAntesMin} minuto(s), às ${hhmm(instala)}.`,
    };
  }

  const instala = new Date(new Date(estado.avisadaEm).getTime() + esperaMs);
  if (agora.getTime() >= instala.getTime()) {
    return {
      podeBaixar: true, podeInstalar: true, avisarEquipe: false, instalaEm: instala.toISOString(), proximaJanela: null,
      motivo: 'Dentro da janela, aviso prévio cumprido: pode instalar.',
    };
  }
  return {
    podeBaixar: true, podeInstalar: false, avisarEquipe: false, instalaEm: instala.toISOString(), proximaJanela: null,
    motivo: `A equipe foi avisada. A instalação acontece às ${hhmm(instala)}.`,
  };
}

const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Gera código temporário de autorização de suporte remoto (backlog 482) e seu SHA-256. */
export function gerarCodigoSuporte(): { codigo: string; hash: string } {
  const bytes = randomBytes(8);
  const chars = Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]!).join('');
  const codigo = `SUP-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  const hash = createHash('sha256').update(codigo).digest('hex');
  return { codigo, hash };
}

export interface ResumoRotina24h {
  nome: string;
  rotulo: string;
  estado: 'funcionando' | 'lento' | 'falhou';
  ultimaDuracaoMs: number;
  falhas24h: number;
  ultimoErro: string | null;
}

/** Classifica cada rotina nas últimas 24h em funcionando, lento (>= 5s) ou falhou (backlog 487). */
export function classificarSituacao24h(
  rotinas: { nome: string; rotulo: string; ok: boolean; duracao_ms: number; falhas24h: number; erro: string | null }[],
): ResumoRotina24h[] {
  return rotinas.map((r) => {
    const estado: ResumoRotina24h['estado'] =
      !r.ok || r.falhas24h > 0 ? 'falhou'
        : r.duracao_ms >= 5000 ? 'lento'
          : 'funcionando';
    return {
      nome: r.nome,
      rotulo: r.rotulo,
      estado,
      ultimaDuracaoMs: r.duracao_ms,
      falhas24h: r.falhas24h,
      ultimoErro: r.erro,
    };
  });
}

export const PASSOS_TROCA_SERVIDOR = [
  { passo: 1, titulo: 'Confirmar cópia externa recente', descricao: 'Verifique se a cópia externa (e a secundária, se ativa) concluiu hoje sem erro.' },
  { passo: 2, titulo: 'Guardar senha da cópia e chave de cifragem', descricao: 'Confirme que o sócio tem em mãos a senha usada na cópia cifrada antes de desligar o computador antigo.' },
  { passo: 3, titulo: 'Instalar o SciAdv no computador novo', descricao: 'Instale a mesma versão (ou mais recente) no servidor novo, aplicando as exclusões de antivírus e liberando a porta 47800 para a rede privada.' },
  { passo: 4, titulo: 'Restaurar a cópia no primeiro acesso', descricao: 'Na tela inicial do servidor novo, escolha "Trazer cópia externa" e aponte para a pasta ou S3.' },
  { passo: 5, titulo: 'Conferir contagens e integridade dos arquivos', descricao: 'Compare o total de processos e documentos com o servidor antigo e rode a conferência de integridade em /lixeira.' },
  { passo: 6, titulo: 'Desligar o servidor antigo e atualizar o endereço na rede', descricao: 'Pare o serviço no computador antigo para evitar uso em paralelo e avise a equipe sobre o novo endereço.' },
] as const;

// As portas aqui têm de ser as que o SciAdv realmente escuta (ver apps/desktop/src/main.cjs e
// externo.cjs). Um guia com a porta errada é pior que nenhum: o escritório abre no firewall uma
// porta que ninguém usa, a interface continua inacessível aos outros computadores, e a conclusão de
// quem está no suporte é que "o SciAdv não funciona em rede".
export const GUIA_TI = {
  portas: [
    { porta: 47800, protocolo: 'TCP', uso: 'Interface Web do SciAdv na rede local, no modo servidor (escuta em todos os endereços; abrir no firewall apenas para a rede privada do escritório)' },
    { porta: 47801, protocolo: 'TCP', uso: 'Acesso de fora do escritório, para o túnel apontar. Escuta só em 127.0.0.1: NÃO abrir no firewall — abrir não dá acesso a ninguém e só aumenta a exposição' },
  ],
  // A API não tem porta fixa: o SciAdv escolhe uma livre a cada abertura e ela escuta só em
  // 127.0.0.1. Não há nada a liberar para ela, e nada a configurar.
  apiInterna: 'A API interna usa uma porta livre escolhida a cada abertura, sempre em 127.0.0.1. Não precisa abrir nada no firewall para ela.',
  exclusoesAntivirus: [
    'Pasta de dados do banco (ex.: C:\\ProgramData\\SciAdv\\banco ou %LOCALAPPDATA%\\SciAdv\\banco)',
    'Pasta de anexos cifrados (ex.: C:\\ProgramData\\SciAdv\\arquivos)',
    'Pasta de backups locais (ex.: C:\\ProgramData\\SciAdv\\backups)',
  ],
  comandoFirewallWindows:
    'New-NetFirewallRule -DisplayName "SciAdv (Rede Local)" -Direction Inbound -Protocol TCP -LocalPort 47800 -Profile Private -Action Allow',
  terminalRemoto:
    'Em servidor compartilhado (RDP / Terminal Services), aponte a pasta de dados da máquina ao abrir o SciAdv (--dados "C:\\ProgramData\\SciAdv") e rode-o como serviço único, com apps\\desktop\\servico-windows.ps1; todos acessam pelo navegador em http://localhost:47800.',
  macLinux:
    'O servidor SciAdv roda nativamente em macOS e Linux via Node.js 22+ ou Docker Compose (docker-compose.yml na raiz do repositório).',
} as const;
