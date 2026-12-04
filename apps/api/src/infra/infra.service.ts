import { existsSync, readdirSync, readFileSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { CopiaExternaService, type SituacaoCopia } from '../backups/copia-externa.js';
import { config } from '../config.js';
import { EstadoService } from '../estado.js';
import { AnexosNuvemService } from './anexos-nuvem.service.js';

const UMA_HORA = 60 * 60 * 1000;
const INTERVALO_VERIFICACOES = Number(process.env.SCIADV_VERIFICACOES_INTERVALO_MS) || 30 * 60 * 1000;
const INTERVALO_LGPD = Number(process.env.SCIADV_LGPD_INTERVALO_MS) || 60 * 60 * 1000;
const INTERVALO_COMPACTACAO = Number(process.env.SCIADV_COMPACTACAO_INTERVALO_MS) || 24 * UMA_HORA;
/** Aviso de disco: menos de 10% livre ou menos de 2 GB (o que vier primeiro). */
const DISCO_MINIMO_PCT = Number(process.env.SCIADV_DISCO_MINIMO_PCT) || 10;
const DISCO_MINIMO_BYTES = (Number(process.env.SCIADV_DISCO_MINIMO_GB) || 2) * 1024 ** 3;

export const pastaBackups = () => process.env.SCIADV_BACKUP_DIR ?? '';
export const hospedado = () => process.env.SCIADV_HOSPEDADO === 'sim';

export function lerJson<T>(arquivo: string): T | null {
  try {
    return JSON.parse(readFileSync(arquivo, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Espaço do disco onde ficam os dados (a pasta de arquivos, ou a de backups). */
export function disco(): { pasta: string; livre: number; total: number } | null {
  const pasta = [config.pastaArquivos, pastaBackups(), process.cwd()].find((p) => p && existsSync(p));
  if (!pasta) return null;
  try {
    const s = statfsSync(pasta);
    return { pasta, livre: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

export interface SituacaoBackupLocal { em: string; arquivo?: string; tamanho?: number; erro?: string }
export interface TesteRestauracao { em: string; arquivo: string | null; ok: boolean; erro?: string; contagens?: Record<string, number>; documentosConferidos?: number; documentosFaltando?: number; ms?: number }

/**
 * Infraestrutura em segundo plano (backlog 121 a 130): avisos de disco e de backup, cópia externa,
 * anexos no S3 e compactação de dados antigos. O vigia chama a cada 5 minutos; cada parte decide
 * se já está na hora.
 */
@Injectable()
export class InfraService implements OnApplicationBootstrap {
  private readonly log = new Logger('Infra');
  private ultimaVerificacao = 0;
  private ultimaCompactacao = 0;
  private ultimaLgpd = 0;

  constructor(
    private readonly banco: BancoService,
    private readonly estado: EstadoService,
    private readonly copia: CopiaExternaService,
    private readonly anexos: AnexosNuvemService,
  ) {}

  async onApplicationBootstrap() {
    // A leitura dos anexos pelo S3 precisa estar ligada antes do primeiro pedido.
    await this.anexos.carregar().catch((erro) => this.log.error(`Anexos no S3: ${(erro as Error).message}`));
  }

  copiaExterna() {
    return this.copia.rodar();
  }

  anexosNuvem() {
    return this.anexos.rodar();
  }

  /** Grava um aviso para cada sócio administrador ativo (de todos os escritórios desta instalação). */
  private async avisarSocios(nivel: 'critico' | 'alto' | 'medio', tipo: string, titulo: string, corpo: string, chave: string) {
    if (hospedado()) return 0;
    return this.banco.comoSistema(async (c) => (await c.query(
      `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
       select u.escritorio_id, u.id, $1::app.nivel_alerta, $2, $3, $4, $5
         from app.usuarios u where u.ativo and u.papel = 'socio_admin'
       on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
      [nivel, tipo, titulo, corpo, chave])).rowCount ?? 0);
  }

  /** Avisos (backlog 127): disco quase cheio, backup que não rodou ou falhou, teste de restauração e cópia externa. */
  async verificar(forcar = false) {
    if (!forcar && Date.now() - this.ultimaVerificacao < INTERVALO_VERIFICACOES) return null;
    this.ultimaVerificacao = Date.now();
    const hoje = new Date().toISOString().slice(0, 10);
    const avisos: string[] = [];
    await this.estado.limparVencidos();

    const d = disco();
    if (d && d.total > 0 && (d.livre / d.total * 100 < DISCO_MINIMO_PCT || d.livre < DISCO_MINIMO_BYTES)) {
      const gb = (d.livre / 1024 ** 3).toFixed(1);
      await this.avisarSocios('alto', 'disco_cheio', `Disco do servidor quase cheio: ${gb} GB livres`,
        `Restam ${gb} GB (${Math.round(d.livre / d.total * 100)}%) no disco onde ficam os dados do SciAdv (${d.pasta}). Sem espaço, os backups e os anexos novos falham. Libere espaço ou use os anexos no S3 (Configurações → Servidor).`,
        `disco_cheio:${hoje}`);
      avisos.push('disco');
    }

    const pasta = pastaBackups();
    if (pasta && existsSync(pasta)) {
      const s = lerJson<SituacaoBackupLocal>(join(pasta, 'situacao.json'));
      if (s?.erro) {
        await this.avisarSocios('alto', 'backup_falhou', 'O backup do SciAdv falhou', `Última tentativa em ${new Date(s.em).toLocaleString('pt-BR')}: ${s.erro}`, `backup_falhou:${s.em}`);
        avisos.push('backup_falhou');
      }
      const ultimo = readdirSync(pasta).filter((n) => /^sciadv-.*\.tar\.gz$/.test(n) && !n.includes('-externo')).sort().at(-1);
      const idade = ultimo ? Date.now() - statSync(join(pasta, ultimo)).mtimeMs : null;
      // Sem backup há mais de 2 dias (o automático é diário). Sem nenhum: só depois de 1 dia no ar.
      if (process.env.SCIADV_BANCO_TIPO !== 'postgres' && ((idade !== null && idade > 48 * UMA_HORA) || (idade === null && process.uptime() * 1000 > 24 * UMA_HORA))) {
        await this.avisarSocios('alto', 'backup_atrasado', 'Backup atrasado', ultimo
          ? `O último backup é de ${Math.floor(idade! / (24 * UMA_HORA))} dia(s) atrás. Confira se o SciAdv do servidor está aberto e se há espaço em disco.`
          : 'Ainda não foi feito nenhum backup. Confira em Configurações → Servidor.', `backup_atrasado:${hoje}`);
        avisos.push('backup_atrasado');
      }
      const t = lerJson<TesteRestauracao>(join(pasta, 'teste-restauracao.json'));
      if (t && !t.ok) {
        await this.avisarSocios('alto', 'teste_restauracao', 'O teste de restauração do backup falhou',
          `O backup ${t.arquivo ?? ''} não pôde ser restaurado no teste automático: ${t.erro}. Faça um backup agora e teste de novo em Configurações → Servidor.`, `teste_restauracao:${t.em}`);
        avisos.push('teste_restauracao');
      }
    }

    const c = (await this.copia.situacao()).ativo ? await this.banco.comoSistema(async (cl) => (await cl.query<{ valor: SituacaoCopia }>(
      "select valor from app.config_instalacao where chave = 'copia_externa_situacao'")).rows[0]?.valor ?? null) : null;
    if (c && !c.ok && (!c.ultimoSucessoEm || Date.now() - Date.parse(c.ultimoSucessoEm) > 24 * UMA_HORA)) {
      await this.avisarSocios('alto', 'copia_externa', 'A cópia externa do backup não está sendo feita', `Erro: ${c.erro}. Confira o destino em Configurações → Servidor.`, `copia_externa:${hoje}`);
      avisos.push('copia_externa');
    }
    if (c?.verificacao && !c.verificacao.ok) {
      await this.avisarSocios('alto', 'copia_externa', 'A conferência da cópia externa falhou', `${c.verificacao.erro}`, `copia_verificacao:${c.verificacao.em}`);
      avisos.push('copia_verificacao');
    }
    return { avisos };
  }

  /**
   * Avisos da LGPD (backlog 131 e 132), uma vez por hora: pedido de titular com prazo terminando
   * (3 dias) para a gestão, e processos com a guarda terminando nos próximos 30 dias (um aviso por mês)
   * para o sócio administrador. Vale também na versão hospedada.
   */
  async lgpd(forcar = false) {
    if (!forcar && Date.now() - this.ultimaLgpd < INTERVALO_LGPD) return null;
    this.ultimaLgpd = Date.now();
    return this.banco.comoSistema(async (c) => {
      const prazos = await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select s.escritorio_id, u.id, 'alto', 'lgpd_prazo', 'Pedido de titular (LGPD) vence em ' || to_char(s.prazo, 'DD/MM'),
                s.titular || ' pediu ' || s.tipo || ' em ' || to_char(s.recebida_em, 'DD/MM') || '. A LGPD dá 15 dias para responder. Veja em LGPD.',
                'lgpd_prazo:' || s.id
           from app.solicitacoes_titular s
           join app.escritorios e on e.id = s.escritorio_id
           join app.usuarios u on u.escritorio_id = s.escritorio_id and u.ativo and u.papel in ('socio_admin', 'coordenador')
          where s.status = 'aberta' and s.prazo <= (now() at time zone e.fuso_horario)::date + 3
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`);
      const guarda = await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select e.id, u.id, 'medio', 'guarda_terminando', x.n || ' processo(s) encerrado(s) com a guarda terminando',
                'A guarda de ' || e.guarda_anos || ' anos dos dados desses processos termina nos próximos 30 dias (ou já terminou). Revise em LGPD e elimine os documentos que não precisam mais ficar.',
                'guarda:' || to_char(now(), 'YYYY-MM')
           from app.escritorios e
           cross join lateral (select count(*) n from app.processos pr where pr.escritorio_id = e.id and pr.status = 'arquivado'
                                  and pr.dados_eliminados_em is null
                                  and coalesce(pr.encerrado_em, pr.atualizado_em::date) + make_interval(years => e.guarda_anos) <= current_date + 30) x
           join app.usuarios u on u.escritorio_id = e.id and u.ativo and u.papel = 'socio_admin'
          where e.guarda_anos is not null and x.n > 0
         on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`);
      return { prazos: prazos.rowCount ?? 0, guarda: guarda.rowCount ?? 0 };
    });
  }

  /**
   * Compactação de dados antigos (backlog 130): andamentos de processos arquivados (encerrados) há mais
   * de N anos (padrão 5, por escritório) viram uma linha só. Uma vez por dia, 200 por vez.
   */
  async compactar(forcar = false): Promise<{ processos: number; andamentos: number } | null> {
    if (!forcar && Date.now() - this.ultimaCompactacao < INTERVALO_COMPACTACAO) return null;
    this.ultimaCompactacao = Date.now();
    return this.banco.comoSistema(async (c) => {
      const r = await c.query<{ n: number }>(
        // Arquivo morto (backlog 229): andamentos compactados e texto dos documentos fora da busca.
        `select app.arquivar_processo(p.id) n
           from app.processos p join app.escritorios e on e.id = p.escritorio_id
          where p.status = 'arquivado' and p.arquivo_morto_em is null and e.compactar_apos_anos is not null
            and coalesce(p.encerrado_em::timestamptz, p.ultima_movimentacao_em, p.atualizado_em) < now() - make_interval(years => e.compactar_apos_anos)
          limit 200`);
      // Histórico das rotinas (backlog 223): 60 dias bastam para o gráfico e para o relatório mensal.
      await c.query(`delete from app.rotinas_execucoes where iniciada_em < now() - interval '60 days'`);
      const andamentos = r.rows.reduce((t, x) => t + Number(x.n), 0);
      if (r.rowCount) this.log.log(`${r.rowCount} processo(s) antigo(s) no arquivo morto (${andamentos} registro(s) fora do dia a dia)`);
      return { processos: r.rowCount ?? 0, andamentos };
    });
  }
}
