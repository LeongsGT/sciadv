import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { chaveNaNuvem, definirNuvem, estaCifrado } from '../arquivos.js';
import { BancoService } from '../banco/banco.service.js';
import { destinoDaTela, ErroCopia, type DestinoInformado } from '../backups/copia-externa.js';
import { cifrar, decifrar } from '../cifra.js';
import { config } from '../config.js';
import { S3, type ConfigS3 } from '../s3.js';

// Anexos no armazenamento S3 (backlog 125). Os arquivos continuam sendo gravados primeiro na pasta
// local (cifrados com a chave dos anexos); esta rotina envia cada um para o S3 e, se o escritório
// quiser liberar espaço, apaga a cópia local depois de N dias. A leitura busca no S3 o que não está
// mais na pasta (arquivos.ts). Desligar traz de volta para a pasta o que só estava no S3.

interface ConfigAnexos {
  ativo: boolean;
  endpoint: string; regiao: string; bucket: string; prefixo?: string; chaveAcesso: string; segredoCifrado: string;
  /** null: guarda sempre uma cópia na pasta local. Número: apaga a cópia local depois desses dias. */
  manterLocalDias: number | null;
}

export interface SituacaoAnexos { em: string; ok: boolean; erro?: string; enviados: number; naNuvem: number; soNaNuvem: number; trazidos?: number; pendentes: number; semCifra?: number }

const MANIFESTO = '.sciadv-nuvem.txt';
const LIMITE_POR_RODADA = Number(process.env.SCIADV_COPIA_LIMITE_ARQUIVOS) || 500;

@Injectable()
export class AnexosNuvemService {
  private readonly log = new Logger('AnexosNuvem');
  private carregadaEm = 0;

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

  private s3De(g: ConfigAnexos) {
    const cfg: ConfigS3 = { endpoint: g.endpoint, regiao: g.regiao, bucket: g.bucket, prefixo: g.prefixo, chaveAcesso: g.chaveAcesso, segredo: decifrar(g.segredoCifrado, 'anexos-s3') };
    return new S3(cfg);
  }

  /** Lê a configuração e liga a leitura pelo S3 (no início da API e a cada rodada). */
  async carregar(): Promise<ConfigAnexos | null> {
    const g = await this.ler<ConfigAnexos>('anexos_nuvem');
    definirNuvem(g ? this.s3De(g) : null);
    this.carregadaEm = Date.now();
    return g;
  }

  async situacao() {
    const g = await this.ler<ConfigAnexos>('anexos_nuvem');
    return {
      disponivel: process.env.SCIADV_HOSPEDADO !== 'sim',
      configurada: Boolean(g),
      config: g ? { ativo: g.ativo, endpoint: g.endpoint, regiao: g.regiao, bucket: g.bucket, prefixo: g.prefixo ?? '', chaveAcesso: g.chaveAcesso, manterLocalDias: g.manterLocalDias } : null,
      situacao: await this.ler<SituacaoAnexos>('anexos_nuvem_situacao'),
    };
  }

  async configurar(b: DestinoInformado & { ativo?: unknown; manterLocalDias?: unknown }, usuario: string) {
    const anterior = await this.ler<ConfigAnexos>('anexos_nuvem');
    const ant = anterior ? { tipo: 's3' as const, ...anterior, segredoCifrado: anterior.segredoCifrado } : undefined;
    const d = destinoDaTela({ ...b, tipo: 's3', segredo: b.segredo || (ant && ant.chaveAcesso === b.chaveAcesso ? decifrar(ant.segredoCifrado, 'anexos-s3') : '') });
    if (d.tipo !== 's3') throw new ErroCopia('Informe um S3.');
    const dias = b.manterLocalDias === '' || b.manterLocalDias === null || b.manterLocalDias === undefined ? null : Number(b.manterLocalDias);
    if (dias !== null && (!Number.isInteger(dias) || dias < 1 || dias > 3650)) throw new ErroCopia('Dias na pasta local: de 1 a 3650 (ou em branco para manter sempre).');
    // Confere o acesso: envia e apaga um arquivo de teste.
    const s3 = new S3(d);
    await s3.enviar('anexos/.teste-sciadv', Buffer.from(new Date().toISOString()));
    await s3.apagar('anexos/.teste-sciadv');
    const g: ConfigAnexos = {
      ativo: b.ativo !== false && b.ativo !== 'false',
      endpoint: d.endpoint, regiao: d.regiao, bucket: d.bucket, prefixo: d.prefixo, chaveAcesso: d.chaveAcesso, segredoCifrado: cifrar(d.segredo, 'anexos-s3'),
      manterLocalDias: dias,
    };
    if (!anterior) {
      // Configuração nova: o manifesto de uma configuração antiga (removida) não vale mais.
      rmSync(join(config.pastaArquivos, MANIFESTO), { force: true });
    } else if (anterior.bucket !== g.bucket || anterior.endpoint !== g.endpoint || (anterior.prefixo ?? '') !== (g.prefixo ?? '')) {
      // Outro bucket: tudo vai de novo (o manifesto é do destino anterior).
      if (this.soNaNuvem(this.lerManifesto()).length) throw new ErroCopia('Há anexos que só estão no armazenamento atual. Desligue primeiro (eles voltam para a pasta) e depois troque o destino.');
      rmSync(join(config.pastaArquivos, MANIFESTO), { force: true });
    }
    await this.gravar('anexos_nuvem', g, usuario);
    await this.carregar();
    return { ok: true };
  }

  async desligar(usuario: string) {
    const g = await this.ler<ConfigAnexos>('anexos_nuvem');
    if (g) await this.gravar('anexos_nuvem', { ...g, ativo: false }, usuario);
  }

  /** Remove a configuração (só quando nada depende mais do S3). */
  async remover() {
    if (this.soNaNuvem(this.lerManifesto()).length) throw new ErroCopia('Ainda há anexos que só estão no S3. Desligue e aguarde eles voltarem para a pasta.');
    await this.banco.comoSistema((c) => c.query("delete from app.config_instalacao where chave in ('anexos_nuvem', 'anexos_nuvem_situacao')"));
    rmSync(join(config.pastaArquivos, MANIFESTO), { force: true });
    await this.carregar();
  }

  /** Eliminação (LGPD): apaga do S3 e tira do manifesto. */
  async eliminar(chaves: string[]): Promise<string[]> {
    const g = await this.ler<ConfigAnexos>('anexos_nuvem');
    if (!g || !chaves.length) return [];
    const s3 = this.s3De(g);
    const manifesto = this.lerManifesto();
    const falhas: string[] = [];
    for (const k of chaves) {
      try {
        await s3.apagar(chaveNaNuvem(k));
        manifesto.delete(k);
      } catch (erro) {
        falhas.push(`S3: ${(erro as Error).message}`);
      }
    }
    this.gravarManifesto(manifesto);
    return falhas;
  }

  private lerManifesto(): Set<string> {
    try {
      return new Set(readFileSync(join(config.pastaArquivos, MANIFESTO), 'utf8').split('\n').filter(Boolean));
    } catch {
      return new Set();
    }
  }

  private gravarManifesto(s: Set<string>) {
    const arq = join(config.pastaArquivos, MANIFESTO);
    mkdirSync(config.pastaArquivos, { recursive: true });
    writeFileSync(`${arq}.tmp`, [...s].join('\n'));
    renameSync(`${arq}.tmp`, arq);
  }

  private locais(): string[] {
    const raiz = config.pastaArquivos;
    const lista: string[] = [];
    const andar = (p: string) => {
      if (!existsSync(p)) return;
      for (const e of readdirSync(p, { withFileTypes: true })) {
        const c = join(p, e.name);
        if (e.isDirectory()) andar(c);
        else if (!e.name.startsWith('.') && !/\.tmp(-\d+)?$/.test(e.name)) lista.push(relative(raiz, c).split(sep).join('/'));
      }
    };
    andar(raiz);
    return lista;
  }

  private soNaNuvem(manifesto: Set<string>) {
    return [...manifesto].filter((rel) => !existsSync(join(config.pastaArquivos, ...rel.split('/'))));
  }

  /** Rotina (vigia): envia os novos, libera a pasta local ou, desligado, traz de volta. */
  async rodar(): Promise<SituacaoAnexos | null> {
    const g = await this.carregar();
    if (!g) return null;
    const s3 = this.s3De(g);
    const manifesto = this.lerManifesto();
    const s: SituacaoAnexos = { em: new Date().toISOString(), ok: false, enviados: 0, naNuvem: manifesto.size, soNaNuvem: 0, pendentes: 0 };
    try {
      if (g.ativo) {
        // Só vão os já cifrados (a rotina "Cifrar anexos antigos" cifra os que estão em texto aberto).
        const novos = this.locais().filter((rel) => !manifesto.has(rel));
        let vistos = 0;
        for (const rel of novos) {
          if (s.enviados >= LIMITE_POR_RODADA) break;
          vistos++;
          const dados = readFileSync(join(config.pastaArquivos, ...rel.split('/')));
          if (!estaCifrado(dados)) { s.semCifra = (s.semCifra ?? 0) + 1; continue; }
          await s3.enviar(chaveNaNuvem(rel), dados);
          manifesto.add(rel);
          s.enviados++;
          if (s.enviados % 50 === 0) this.gravarManifesto(manifesto);
        }
        this.gravarManifesto(manifesto);
        s.pendentes = novos.length - vistos;
        // Liberar espaço: apaga a cópia local antiga, só se o S3 tem o mesmo tamanho.
        if (g.manterLocalDias !== null) {
          const limite = Date.now() - g.manterLocalDias * 24 * 60 * 60 * 1000;
          const candidatos = [...manifesto].filter((rel) => {
            const c = join(config.pastaArquivos, ...rel.split('/'));
            return existsSync(c) && statSync(c).mtimeMs < limite;
          });
          if (candidatos.length) {
            const remotos = new Map((await s3.listar('anexos/')).map((i) => [i.chave.slice('anexos/'.length), i.tamanho]));
            for (const rel of candidatos) {
              const c = join(config.pastaArquivos, ...rel.split('/'));
              if (remotos.get(rel) === statSync(c).size) rmSync(c);
            }
          }
        }
      } else {
        // Desligado: traz de volta para a pasta o que só está no S3.
        let trazidos = 0;
        for (const rel of this.soNaNuvem(manifesto).slice(0, LIMITE_POR_RODADA)) {
          const dados = await s3.baixarBuffer(chaveNaNuvem(rel));
          if (!dados) continue;
          const c = join(config.pastaArquivos, ...rel.split('/'));
          mkdirSync(dirname(c), { recursive: true });
          writeFileSync(`${c}.tmp`, dados);
          renameSync(`${c}.tmp`, c);
          trazidos++;
        }
        s.trazidos = trazidos;
      }
      s.naNuvem = manifesto.size;
      s.soNaNuvem = this.soNaNuvem(manifesto).length;
      s.ok = true;
      if (s.enviados) this.log.log(`${s.enviados} anexo(s) enviado(s) para o S3`);
    } catch (erro) {
      s.erro = (erro as Error).message;
    }
    await this.gravar('anexos_nuvem_situacao', s);
    if (!s.ok) throw new Error(s.erro);
    return s;
  }
}
