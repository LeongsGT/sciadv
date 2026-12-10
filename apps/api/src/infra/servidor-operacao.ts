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
  { passo: 3, titulo: 'Instalar o SciAdv no computador novo', descricao: 'Instale a mesma versão (ou mais recente) no servidor novo, aplicando as exclusões de antivírus e porta 47801.' },
  { passo: 4, titulo: 'Restaurar a cópia no primeiro acesso', descricao: 'Na tela inicial do servidor novo, escolha "Trazer cópia externa" e aponte para a pasta ou S3.' },
  { passo: 5, titulo: 'Conferir contagens e integridade dos arquivos', descricao: 'Compare o total de processos e documentos com o servidor antigo e rode a conferência de integridade em /lixeira.' },
  { passo: 6, titulo: 'Desligar o servidor antigo e atualizar o endereço na rede', descricao: 'Pare o serviço no computador antigo para evitar uso em paralelo e avise a equipe sobre o novo endereço.' },
] as const;

export const GUIA_TI = {
  portas: [
    { porta: 47801, protocolo: 'TCP', uso: 'Interface Web do SciAdv na rede local (abrir no firewall apenas para a rede privada do escritório)' },
    { porta: 47800, protocolo: 'TCP', uso: 'API interna (mantida em 127.0.0.1; não precisa abrir para a rede)' },
  ],
  exclusoesAntivirus: [
    'Pasta de dados do banco (ex.: C:\\ProgramData\\SciAdv\\banco ou %LOCALAPPDATA%\\SciAdv\\banco)',
    'Pasta de anexos cifrados (ex.: C:\\ProgramData\\SciAdv\\arquivos)',
    'Pasta de backups locais (ex.: C:\\ProgramData\\SciAdv\\backups)',
  ],
  comandoFirewallWindows:
    'New-NetFirewallRule -DisplayName "SciAdv (Rede Local)" -Direction Inbound -Protocol TCP -LocalPort 47801 -Profile Private -Action Allow',
  terminalRemoto:
    'Em servidor compartilhado (RDP / Terminal Services), defina SCIADV_DADOS em uma pasta de máquina (ex.: C:\\ProgramData\\SciAdv) e rode o SciAdv como serviço único para todos os usuários acessarem pelo navegador em http://localhost:47801.',
  macLinux:
    'O servidor SciAdv roda nativamente em macOS e Linux via Node.js 22+ ou Docker Compose (docker-compose.yml na raiz do repositório).',
} as const;
