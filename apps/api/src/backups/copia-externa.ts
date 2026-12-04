import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Injectable, Logger } from '@nestjs/common';
import { chaveAnexosAtual } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { config } from '../config.js';
import { abrirDestino, type ConfigDestino, type Destino } from './destinos.js';
import { abrirIndice, cifradorCopia, cifrarCopia, decifradorCopia, decifrarCopia, EXTRA_COPIA, INDICE_COPIA, type IndiceCopia, novoIndice } from './formato-copia.js';

// Cópia externa do backup (backlog 121): depois de cada backup local, o banco e os documentos novos
// vão cifrados para um destino fora do computador. Ficam as 30 cópias do banco mais recentes; os
// documentos nunca são apagados no destino (os nomes têm UUID e não mudam).

export const ehBackup = (nome: string) => /^sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual|-externo)?\.tar\.gz$/.test(nome);
const ehCopiaBanco = (nome: string) => /^banco\/sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual|-externo)?\.tar\.gz\.cop$/.test(nome);
const MANTER_PADRAO = 30;
const VERIFICAR_A_CADA_MS = 30 * 24 * 60 * 60 * 1000;
const LIMITE_POR_RODADA = Number(process.env.SCIADV_COPIA_LIMITE_ARQUIVOS) || 500;

/** Configuração guardada (segredos cifrados). */
interface ConfigGuardada {
  ativo: boolean;
  destino: { tipo: 'pasta'; pasta: string } | { tipo: 's3'; endpoint: string; regiao: string; bucket: string; prefixo?: string; chaveAcesso: string; segredoCifrado: string };
  senhaCifrada: string;
  manter?: number;
}

export interface SituacaoCopia {
  em: string;
  ok: boolean;
  erro?: string;
  destino?: string;
  ultimoBanco?: string;
  ultimoSucessoEm?: string;
  documentosEnviados?: number;
  pendentes?: number;
  chaveHash?: string;
  verificacao?: { em: string; ok: boolean; arquivo?: string; erro?: string };
}

export interface SituacaoTrazer { em: string; etapa: string; ok?: boolean; erro?: string; arquivo?: string; documentos?: number; chaveImportada?: boolean; concluidoEm?: string }

/** Campos que a tela manda (segredos em branco = manter os que já estão guardados). */
export interface DestinoInformado {
  tipo?: unknown; pasta?: unknown; endpoint?: unknown; regiao?: unknown; bucket?: unknown; prefixo?: unknown; chaveAcesso?: unknown; segredo?: unknown;
}

const pastaBackups = () => process.env.SCIADV_BACKUP_DIR ?? '';
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export class ErroCopia extends Error {}

/** Valida o destino informado na tela, usando o segredo guardado quando o campo vem em branco. */
export function destinoDaTela(b: DestinoInformado, anterior?: ConfigGuardada['destino']): ConfigDestino {
  if (b.tipo === 'pasta') {
    const pasta = str(b.pasta);
    if (!pasta || pasta.length > 400) throw new ErroCopia('Informe a pasta da cópia (ex.: a pasta do OneDrive, do Google Drive ou de um HD externo).');
    if (pastaBackups() && pasta.toLowerCase().startsWith(pastaBackups().toLowerCase())) throw new ErroCopia('A cópia externa precisa ficar fora da pasta de backups do SciAdv.');
    return { tipo: 'pasta', pasta };
  }
  if (b.tipo === 's3') {
    const endpoint = str(b.endpoint);
    if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(endpoint)) throw new ErroCopia('Informe o endereço do S3 (ex.: https://s3.sa-east-1.amazonaws.com).');
    if (endpoint.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(endpoint)) throw new ErroCopia('Use um endereço https:// para o S3.');
    const bucket = str(b.bucket);
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new ErroCopia('Nome do bucket inválido (letras minúsculas, números, ponto e hífen).');
    const chaveAcesso = str(b.chaveAcesso);
    if (!/^[\w+/=-]{8,128}$/.test(chaveAcesso)) throw new ErroCopia('Informe a chave de acesso (Access Key ID).');
    const segredo = str(b.segredo) || (anterior?.tipo === 's3' && anterior.chaveAcesso === chaveAcesso ? decifrar(anterior.segredoCifrado, 'copia') : '');
    if (segredo.length < 8 || segredo.length > 200) throw new ErroCopia('Informe o segredo da chave de acesso (Secret Access Key).');
    const prefixo = str(b.prefixo).replace(/^\/+/, '');
    if (prefixo.length > 200 || /\.\.|[\\]/.test(prefixo)) throw new ErroCopia('Pasta dentro do bucket inválida.');
    return { tipo: 's3', endpoint, regiao: str(b.regiao) || 'us-east-1', bucket, prefixo, chaveAcesso, segredo };
  }
  throw new ErroCopia('Escolha o tipo de destino: pasta ou S3.');
}

/** Lê o índice do destino e confere a senha; cria o índice se o destino estiver vazio. */
export async function chaveDoDestino(destino: Destino, senha: string, criar: boolean): Promise<Buffer> {
  const bruto = await destino.baixarBuffer(INDICE_COPIA);
  if (!bruto) {
    if (!criar) throw new ErroCopia('Não há cópia do SciAdv neste destino.');
    const { indice, chave } = await novoIndice(senha);
    await destino.enviarBuffer(INDICE_COPIA, Buffer.from(JSON.stringify(indice, null, 2)));
    return chave;
  }
  let indice: IndiceCopia;
  try {
    indice = JSON.parse(bruto.toString('utf8')) as IndiceCopia;
  } catch {
    throw new ErroCopia('O arquivo sciadv-copia.json do destino está danificado.');
  }
  const chave = await abrirIndice(indice, senha);
  if (!chave) throw new ErroCopia('A senha não confere com a das cópias que já estão neste destino.');
  return chave;
}

@Injectable()
export class CopiaExternaService {
  private readonly log = new Logger('CopiaExterna');
  private chaveCache?: { id: string; chave: Buffer };
  private trazendo = false;

  constructor(private readonly banco: BancoService) {}

  private async ler<T>(chave: string): Promise<T | null> {
    return this.banco.comoSistema(async (c) => (await c.query<{ valor: T }>('select valor from app.config_instalacao where chave = $1', [chave])).rows[0]?.valor ?? null);
  }

  private async gravar(chave: string, valor: unknown, usuario: string | null = null) {
    await this.banco.comoSistema((c) => c.query(
      `insert into app.config_instalacao (chave, valor, atualizado_por) values ($1, $2, $3)
       on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
      [chave, JSON.stringify(valor), usuario]));
  }

  disponivel() {
    return Boolean(pastaBackups()) && process.env.SCIADV_HOSPEDADO !== 'sim';
  }

  private destinoDe(g: ConfigGuardada): ConfigDestino {
    return g.destino.tipo === 'pasta' ? g.destino : { ...g.destino, segredo: decifrar(g.destino.segredoCifrado, 'copia') };
  }

  /** Para a tela: sem segredos. */
  async situacao() {
    const g = await this.ler<ConfigGuardada>('copia_externa');
    const destino = g ? (g.destino.tipo === 'pasta' ? g.destino : { ...g.destino, segredoCifrado: undefined, temSegredo: true }) : null;
    return {
      disponivel: this.disponivel(),
      configurada: Boolean(g),
      ativo: g?.ativo ?? false,
      manter: g?.manter ?? MANTER_PADRAO,
      destino,
      situacao: await this.ler<SituacaoCopia>('copia_externa_situacao'),
      trazer: await this.ler<SituacaoTrazer>('copia_externa_trazer'),
    };
  }

  /** Salva a configuração. Confere o acesso ao destino e a senha antes de guardar. */
  async configurar(b: DestinoInformado & { ativo?: unknown; senha?: unknown; manter?: unknown }, usuario: string) {
    if (!this.disponivel()) throw new ErroCopia('A cópia externa é do app de desktop (servidor ou uso local).');
    const anterior = await this.ler<ConfigGuardada>('copia_externa');
    const destino = destinoDaTela(b, anterior?.destino);
    const senha = str(b.senha) || (anterior ? decifrar(anterior.senhaCifrada, 'copia') : '');
    if (senha.length < 12) throw new ErroCopia('A senha da cópia precisa ter pelo menos 12 caracteres. Anote-a e guarde fora do computador: sem ela não dá para restaurar.');
    const manter = Number(b.manter) || MANTER_PADRAO;
    if (manter < 3 || manter > 365) throw new ErroCopia('Guarde entre 3 e 365 cópias do banco.');
    await chaveDoDestino(abrirDestino(destino), senha, true);
    const guardada: ConfigGuardada = {
      ativo: b.ativo !== false && b.ativo !== 'false',
      destino: destino.tipo === 'pasta' ? destino : { tipo: 's3', endpoint: destino.endpoint, regiao: destino.regiao, bucket: destino.bucket, prefixo: destino.prefixo, chaveAcesso: destino.chaveAcesso, segredoCifrado: cifrar(destino.segredo, 'copia') },
      senhaCifrada: cifrar(senha, 'copia'),
      manter,
    };
    // Destino novo: os documentos vão todos de novo.
    if (!anterior || JSON.stringify(this.destinoDe(anterior)) !== JSON.stringify(destino)) {
      rmSync(join(pastaBackups(), 'copia-externa-enviados.txt'), { force: true });
      await this.gravar('copia_externa_situacao', null);
    }
    this.chaveCache = undefined;
    await this.gravar('copia_externa', guardada, usuario);
    return { ok: true };
  }

  async desligar(usuario: string) {
    const g = await this.ler<ConfigGuardada>('copia_externa');
    if (g) await this.gravar('copia_externa', { ...g, ativo: false }, usuario);
  }

  private async chave(destino: Destino, g: ConfigGuardada): Promise<Buffer> {
    const id = hash(Buffer.from(JSON.stringify(g)));
    if (this.chaveCache?.id === id) return this.chaveCache.chave;
    const chave = await chaveDoDestino(destino, decifrar(g.senhaCifrada, 'copia'), true);
    this.chaveCache = { id, chave };
    return chave;
  }

  /** Rodada automática (vigia, a cada 5 minutos): envia o que falta. */
  async rodar(forcar = false): Promise<SituacaoCopia | null> {
    if (!this.disponivel()) return null;
    const g = await this.ler<ConfigGuardada>('copia_externa');
    if (!g?.ativo) return null;
    const anterior = await this.ler<SituacaoCopia>('copia_externa_situacao');
    const pasta = pastaBackups();
    const locais = existsSync(pasta) ? readdirSync(pasta).filter(ehBackup).sort() : [];
    const maisNovo = locais.at(-1);
    const enviados = this.lerEnviados();
    const novos = this.documentosNovos(enviados);
    const chaveAtual = hash(chaveAnexosAtual());
    const precisaVerificar = !anterior?.verificacao || Date.now() - Date.parse(anterior.verificacao.em) > VERIFICAR_A_CADA_MS;
    if (!forcar && anterior?.ok && anterior.ultimoBanco === maisNovo && !novos.length && anterior.chaveHash === chaveAtual && !precisaVerificar) return anterior;

    const destino = abrirDestino(this.destinoDe(g));
    const s: SituacaoCopia = { ...(anterior ?? {}), em: new Date().toISOString(), ok: false, destino: destino.descricao };
    delete s.erro;
    try {
      const chave = await this.chave(destino, g);
      // 1. Banco: o backup mais novo, se ainda não foi.
      if (maisNovo && (anterior?.ultimoBanco !== maisNovo || forcar)) {
        const arquivo = join(pasta, maisNovo);
        await destino.enviar(`banco/${maisNovo}.cop`, createReadStream(arquivo).pipe(cifradorCopia(chave)), statSync(arquivo).size + EXTRA_COPIA);
        s.ultimoBanco = maisNovo;
        // Só as N mais recentes ficam no destino.
        const noDestino = (await destino.listar('banco/')).map((i) => i.nome).filter(ehCopiaBanco).sort();
        for (const velho of noDestino.slice(0, Math.max(0, noDestino.length - (g.manter ?? MANTER_PADRAO)))) await destino.apagar(velho);
      }
      // 2. Documentos novos (já cifrados com a chave dos anexos; ganham a segunda camada da senha).
      let n = 0;
      for (const rel of novos.slice(0, LIMITE_POR_RODADA)) {
        const dados = readFileSync(join(config.pastaArquivos, ...rel.split('/')));
        await destino.enviarBuffer(`arquivos/${rel}.cop`, cifrarCopia(chave, dados));
        enviados.add(rel);
        n++;
        if (n % 50 === 0) this.gravarEnviados(enviados);
      }
      this.gravarEnviados(enviados);
      s.documentosEnviados = enviados.size;
      s.pendentes = Math.max(0, novos.length - n);
      // 3. Chave dos anexos (sem ela, os documentos não abrem num computador novo).
      if (s.chaveHash !== chaveAtual) {
        await destino.enviarBuffer('chave-anexos.cop', cifrarCopia(chave, chaveAnexosAtual()));
        s.chaveHash = chaveAtual;
      }
      // 4. Uma vez por mês: baixa a cópia mais nova e confere com o backup local.
      if (precisaVerificar && s.ultimoBanco) s.verificacao = await this.verificar(destino, chave, s.ultimoBanco);
      s.ok = true;
      s.ultimoSucessoEm = s.em;
      if (n) this.log.log(`Cópia externa: ${n} documento(s) enviado(s) para ${destino.descricao}`);
    } catch (erro) {
      s.erro = (erro as Error).message;
      this.log.error(`Cópia externa: ${s.erro}`);
    }
    await this.gravar('copia_externa_situacao', s);
    if (!s.ok) throw new Error(s.erro);
    return s;
  }

  private async verificar(destino: Destino, chave: Buffer, nome: string): Promise<NonNullable<SituacaoCopia['verificacao']>> {
    const em = new Date().toISOString();
    try {
      const fluxo = await destino.baixar(`banco/${nome}.cop`);
      if (!fluxo) return { em, ok: false, arquivo: nome, erro: 'A cópia não foi encontrada no destino.' };
      const h = createHash('sha256');
      await pipeline(fluxo, decifradorCopia(chave), async (fonte: AsyncIterable<Buffer>) => { for await (const p of fonte) h.update(p); });
      const local = join(pastaBackups(), nome);
      if (existsSync(local) && hash(readFileSync(local)) !== h.digest('hex')) return { em, ok: false, arquivo: nome, erro: 'A cópia no destino é diferente do backup local.' };
      return { em, ok: true, arquivo: nome };
    } catch (erro) {
      return { em, ok: false, arquivo: nome, erro: (erro as Error).message };
    }
  }

  /** Eliminação (LGPD): apaga os documentos da cópia externa (o banco antigo sai pela retenção). */
  async eliminar(chaves: string[]): Promise<string[]> {
    const g = await this.ler<ConfigGuardada>('copia_externa');
    if (!g || !chaves.length || !this.disponivel()) return [];
    const destino = abrirDestino(this.destinoDe(g));
    const enviados = this.lerEnviados();
    const falhas: string[] = [];
    for (const k of chaves) {
      try {
        await destino.apagar(`arquivos/${k}.cop`);
        enviados.delete(k);
      } catch (erro) {
        falhas.push(`Cópia externa: ${(erro as Error).message}`);
      }
    }
    this.gravarEnviados(enviados);
    return falhas;
  }

  private arquivoEnviados() {
    return join(pastaBackups(), 'copia-externa-enviados.txt');
  }

  private lerEnviados(): Set<string> {
    try {
      return new Set(readFileSync(this.arquivoEnviados(), 'utf8').split('\n').filter(Boolean));
    } catch {
      return new Set();
    }
  }

  private gravarEnviados(s: Set<string>) {
    writeFileSync(`${this.arquivoEnviados()}.tmp`, [...s].join('\n'));
    renameSync(`${this.arquivoEnviados()}.tmp`, this.arquivoEnviados());
  }

  private documentosNovos(enviados: Set<string>): string[] {
    const raiz = config.pastaArquivos;
    const novos: string[] = [];
    const andar = (p: string) => {
      if (!existsSync(p)) return;
      for (const e of readdirSync(p, { withFileTypes: true })) {
        const c = join(p, e.name);
        if (e.isDirectory()) andar(c);
        else if (!/\.tmp-\d+$/.test(e.name) && !e.name.startsWith('.')) {
          const rel = relative(raiz, c).split(sep).join('/');
          if (!enviados.has(rel)) novos.push(rel);
        }
      }
    };
    andar(raiz);
    return novos;
  }

  // --- Trazer uma cópia (computador novo, ou o servidor reserva) ------------------------------

  /** Cópias do banco que existem no destino (o salvo, ou outro informado com a senha). */
  async listarCopias(b: DestinoInformado & { senha?: unknown; usarSalvo?: unknown }) {
    const { destino, senha } = await this.destinoESenha(b);
    await chaveDoDestino(destino, senha, false);
    const itens = (await destino.listar('banco/')).filter((i) => ehCopiaBanco(i.nome))
      .map((i) => ({ nome: i.nome.slice('banco/'.length, -'.cop'.length), tamanho: i.tamanho - EXTRA_COPIA, em: i.em }))
      .sort((a, b2) => b2.nome.localeCompare(a.nome));
    return { destino: destino.descricao, copias: itens };
  }

  private async destinoESenha(b: DestinoInformado & { senha?: unknown; usarSalvo?: unknown }) {
    const g = await this.ler<ConfigGuardada>('copia_externa');
    if (b.usarSalvo === true || b.usarSalvo === 'true') {
      if (!g) throw new ErroCopia('A cópia externa ainda não foi configurada.');
      return { destino: abrirDestino(this.destinoDe(g)), senha: decifrar(g.senhaCifrada, 'copia') };
    }
    const senha = str(b.senha);
    if (!senha) throw new ErroCopia('Informe a senha da cópia.');
    return { destino: abrirDestino(destinoDaTela(b, g?.destino)), senha };
  }

  /**
   * Traz a cópia escolhida: o banco vai para a pasta de backups (como "-externo") com a restauração
   * agendada, os documentos que faltam vão para a pasta de arquivos e a chave dos anexos, se for
   * outra, fica para o app de desktop importar na próxima abertura. Roda em segundo plano.
   */
  async trazer(b: DestinoInformado & { senha?: unknown; usarSalvo?: unknown; nome?: unknown }, usuario: string | null) {
    if (!this.disponivel()) throw new ErroCopia('Disponível só no app de desktop.');
    const nome = str(b.nome);
    if (!ehBackup(nome)) throw new ErroCopia('Escolha uma das cópias da lista.');
    if (this.trazendo) throw new ErroCopia('Já há uma cópia sendo trazida. Aguarde terminar.');
    const { destino, senha } = await this.destinoESenha(b);
    const chave = await chaveDoDestino(destino, senha, false);
    this.trazendo = true;
    const s: SituacaoTrazer = { em: new Date().toISOString(), etapa: 'Baixando o banco…', arquivo: nome };
    await this.gravar('copia_externa_trazer', s, usuario);
    void (async () => {
      try {
        const local = nome.replace(/(-manual|-externo)?\.tar\.gz$/, '-externo.tar.gz');
        const final = join(pastaBackups(), local);
        const fluxo = await destino.baixar(`banco/${nome}.cop`);
        if (!fluxo) throw new Error('A cópia não está mais no destino.');
        mkdirSync(pastaBackups(), { recursive: true });
        await pipeline(fluxo, decifradorCopia(chave), createWriteStream(`${final}.parcial`));
        renameSync(`${final}.parcial`, final);

        await this.gravar('copia_externa_trazer', { ...s, etapa: 'Baixando os documentos…' }, usuario);
        let documentos = 0;
        for (const item of await destino.listar('arquivos/')) {
          if (!item.nome.endsWith('.cop')) continue;
          const rel = item.nome.slice('arquivos/'.length, -'.cop'.length);
          const alvo = join(config.pastaArquivos, ...rel.split('/'));
          if (!alvo.startsWith(config.pastaArquivos) || existsSync(alvo)) continue;
          const dados = await destino.baixarBuffer(item.nome);
          if (!dados) continue;
          mkdirSync(dirname(alvo), { recursive: true });
          writeFileSync(alvo, decifrarCopia(chave, dados));
          documentos++;
        }

        // A chave dos anexos da origem: se for outra, o desktop importa ao abrir de novo.
        let chaveImportada = false;
        const chaveCifrada = await destino.baixarBuffer('chave-anexos.cop');
        if (chaveCifrada) {
          const k = decifrarCopia(chave, chaveCifrada);
          if (!k.equals(chaveAnexosAtual())) {
            writeFileSync(join(pastaBackups(), 'chave-anexos.importar'), k.toString('base64'), { mode: 0o600 });
            chaveImportada = true;
          }
        }
        writeFileSync(join(pastaBackups(), 'restaurar.json'), JSON.stringify({ arquivo: local, por: usuario, pedidoEm: new Date().toISOString(), externo: true }));
        await this.gravar('copia_externa_trazer', { ...s, etapa: 'Pronto: feche e abra o SciAdv para concluir.', ok: true, arquivo: local, documentos, chaveImportada, concluidoEm: new Date().toISOString() }, usuario);
      } catch (erro) {
        await this.gravar('copia_externa_trazer', { ...s, etapa: 'Falhou', ok: false, erro: (erro as Error).message, concluidoEm: new Date().toISOString() }, usuario).catch(() => undefined);
      } finally {
        this.trazendo = false;
      }
    })();
    return { ok: true };
  }
}
