import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Post, Put, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { CopiaExternaService, ErroCopia } from '../backups/copia-externa.js';
import { config } from '../config.js';
import { AnexosNuvemService } from './anexos-nuvem.service.js';
import { disco, hospedado, InfraService, lerJson, pastaBackups, type SituacaoBackupLocal, type TesteRestauracao } from './infra.service.js';
import { ROTINAS, RotinasService } from './rotinas.service.js';

/** Tamanho e quantidade dos arquivos de uma pasta (com cache de 10 minutos: pode ser grande). */
const cacheTamanho = new Map<string, { em: number; v: { bytes: number; arquivos: number } }>();
function tamanhoPasta(pasta: string) {
  const c = cacheTamanho.get(pasta);
  if (c && Date.now() - c.em < 10 * 60_000) return c.v;
  const v = { bytes: 0, arquivos: 0 };
  const andar = (p: string) => {
    if (!existsSync(p)) return;
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const caminho = join(p, e.name);
      if (e.isDirectory()) andar(caminho);
      else if (!e.name.startsWith('.')) { v.bytes += statSync(caminho).size; v.arquivos++; }
    }
  };
  andar(pasta);
  cacheTamanho.set(pasta, { em: Date.now(), v });
  return v;
}

/** Erros da cópia externa e dos anexos (destino fora do ar, senha, S3) viram 400 com a mensagem para a tela. */
async function amigavel<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof HttpException) throw erro;
    throw new BadRequestException(erro instanceof ErroCopia ? erro.message : `Não deu certo: ${(erro as Error).message}`);
  }
}

/**
 * Servidor e dados (backlog 121 a 130): saúde do servidor, cópia externa do backup, teste de
 * restauração, anexos no S3 e compactação. Ver: sócio ou coordenação. Mudar: sócio administrador.
 * Na versão hospedada, a infraestrutura é do provedor e estas telas não aparecem.
 */
@Controller('servidor')
@UseGuards(ContextoGuard)
export class ServidorController {
  constructor(
    private readonly banco: BancoService,
    private readonly rotinas: RotinasService,
    private readonly infra: InfraService,
    private readonly copia: CopiaExternaService,
    private readonly anexos: AnexosNuvemService,
  ) {}

  private async papel(ctx: ContextoRequisicao) {
    if (hospedado()) throw new ForbiddenException('Na versão hospedada, o servidor é cuidado pelo provedor.');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  private async exigirSocio(ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador muda a configuração do servidor.');
  }

  /** Painel de saúde do servidor (backlog 126). */
  @Get('saude')
  async saude(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const bancoInfo = await this.banco.comoSistema(async (c) => {
      const r = (await c.query<{ tamanho: string; versao: string }>('select pg_database_size(current_database())::text tamanho, version() versao')).rows[0]!;
      const filas = (await c.query<Record<string, string>>(
        `select (select count(*) from app.documentos where texto_status is null and excluido_em is null) texto,
                (select count(*) from app.documentos where excluido_em is null and ocr_em is null
                    and (texto_status = 'sem_texto' or (texto_status = 'nao_suportado' and mime_type ~* '^image/(png|jpe?g|bmp|tiff|webp)$'))) ocr,
                (select count(*) from app.documentos where not arquivo_cifrado) cifrar,
                (select count(*) from app.intimacoes where classificacao is null) classificar,
                (select count(*) from app.alertas where push_em is null and nivel in ('critico', 'alto') and criado_em > now() - interval '2 hours') push,
                (select count(*) from app.intimacoes where inteiro_teor_status is null and criado_em > now() - interval '7 days') inteiro_teor,
                (select count(*) from app.cobrancas where status in ('pendente', 'vencida', 'processando') and provedor = 'asaas') cobrancas,
                (select count(*) from app.assinaturas where status = 'pendente' and provedor = 'zapsign') assinaturas`)).rows[0]!;
      const rotinas = (await c.query<{ nome: string; iniciada_em: Date; terminada_em: Date; ok: boolean; erro: string | null; duracao_ms: number; execucoes: string; falhas_seguidas: number }>(
        'select * from app.rotinas order by nome')).rows;
      const compactados = (await c.query<{ processos: string; andamentos: string }>(
        'select count(*) processos, coalesce(sum(quantidade), 0) andamentos from app.andamentos_compactados')).rows[0]!;
      const maiores = (await c.query<{ tabela: string; bytes: string }>(
        `select relname tabela, pg_total_relation_size(c.oid)::text bytes from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname in ('app', 'ingest', 'audit') and c.relkind = 'r' order by pg_total_relation_size(c.oid) desc limit 6`)).rows;
      return { tamanho: Number(r.tamanho), tipo: process.env.SCIADV_BANCO_TIPO ?? (/PGlite|wasm/i.test(r.versao) ? 'embutido' : 'postgres'), filas, rotinas, compactados, maiores };
    });
    const pasta = pastaBackups();
    const compactarAposAnos = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ anos: number | null }>(
      'select compactar_apos_anos anos from app.escritorios where id = app.tenant_atual()')).rows[0]?.anos ?? null);
    return {
      agora: new Date().toISOString(),
      disco: disco(),
      banco: { tamanho: bancoInfo.tamanho, tipo: bancoInfo.tipo, maioresTabelas: bancoInfo.maiores.map((m) => ({ tabela: m.tabela, bytes: Number(m.bytes) })) },
      arquivos: existsSync(config.pastaArquivos) ? tamanhoPasta(config.pastaArquivos) : null,
      filas: Object.fromEntries(Object.entries(bancoInfo.filas).map(([k, v]) => [k, Number(v)])),
      rotinas: bancoInfo.rotinas.map((r) => ({ ...r, execucoes: Number(r.execucoes), rotulo: ROTINAS[r.nome] ?? r.nome, emExecucao: this.rotinas.emExecucao(r.nome) })),
      backup: pasta ? {
        situacao: lerJson<SituacaoBackupLocal>(join(pasta, 'situacao.json')),
        teste: lerJson<TesteRestauracao>(join(pasta, 'teste-restauracao.json')),
        testePendente: existsSync(join(pasta, 'pedido-teste-restauracao')),
        pasta: existsSync(pasta) ? tamanhoPasta(pasta) : null,
      } : null,
      compactados: { processos: Number(bancoInfo.compactados.processos), andamentos: Number(bancoInfo.compactados.andamentos), aposAnos: compactarAposAnos },
      api: { memoriaMb: Math.round(process.memoryUsage().rss / 1024 / 1024), noArDesde: new Date(Date.now() - process.uptime() * 1000).toISOString(), node: process.version },
    };
  }

  /** "Testar agora": o processo do banco atende em até um minuto (backlog 122). */
  @Post('teste-restauracao')
  @HttpCode(202)
  async testarRestauracao(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const pasta = pastaBackups();
    if (!pasta || !existsSync(pasta)) throw new BadRequestException('O teste de restauração é do app de desktop (servidor ou uso local).');
    if (process.env.SCIADV_BANCO_TIPO === 'postgres') throw new BadRequestException('Com PostgreSQL, teste a restauração com pg_restore (veja docs/POSTGRES.md).');
    writeFileSync(join(pasta, 'pedido-teste-restauracao'), new Date().toISOString());
    return { ok: true };
  }

  @Post('verificar')
  @HttpCode(200)
  async verificar(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return (await this.rotinas.executarAgora('verificacoes', () => this.infra.verificar(true))) ?? { avisos: [] };
  }

  // --- Cópia externa (backlog 121) ---------------------------------------------------------

  @Get('copia-externa')
  async copiaExterna(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.copia.situacao();
  }

  @Put('copia-externa')
  async configurarCopia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    return amigavel(() => this.copia.configurar(b, ctx.usuarioId));
  }

  @Delete('copia-externa')
  async desligarCopia(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    await this.copia.desligar(ctx.usuarioId);
    return { ok: true };
  }

  @Post('copia-externa/agora')
  @HttpCode(200)
  async copiarAgora(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    return amigavel(async () => (await this.rotinas.executarAgora('copia_externa', () => this.copia.rodar(true))) ?? (await this.copia.situacao()).situacao);
  }

  @Post('copia-externa/listar')
  @HttpCode(200)
  async listarCopias(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    return amigavel(() => this.copia.listarCopias(b));
  }

  @Post('copia-externa/trazer')
  @HttpCode(202)
  async trazerCopia(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'RESTAURAR') throw new BadRequestException('Digite RESTAURAR para confirmar.');
    return amigavel(() => this.copia.trazer(b, ctx.usuarioId));
  }

  // --- Anexos no S3 (backlog 125) ------------------------------------------------------------

  @Get('anexos-nuvem')
  async anexosNuvem(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    return this.anexos.situacao();
  }

  @Put('anexos-nuvem')
  async configurarAnexos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    await this.exigirSocio(ctx);
    return amigavel(() => this.anexos.configurar(b, ctx.usuarioId));
  }

  @Post('anexos-nuvem/desligar')
  @HttpCode(200)
  async desligarAnexos(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    await this.anexos.desligar(ctx.usuarioId);
    return { ok: true };
  }

  @Delete('anexos-nuvem')
  async removerAnexos(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    await amigavel(() => this.anexos.remover());
    return { ok: true };
  }

  @Post('anexos-nuvem/agora')
  @HttpCode(200)
  async anexosAgora(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    return amigavel(async () => (await this.rotinas.executarAgora('anexos_nuvem', () => this.anexos.rodar())) ?? (await this.anexos.situacao()).situacao);
  }

  // --- Dados antigos (backlog 130) -----------------------------------------------------------

  @Put('compactacao')
  async configurarCompactacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if ((await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel)) !== 'socio_admin') {
      throw new ForbiddenException('Somente o sócio administrador muda isso.');
    }
    const anos = b.anos === '' || b.anos === null || b.anos === 'nunca' ? null : Number(b.anos);
    if (anos !== null && (!Number.isInteger(anos) || anos < 1 || anos > 50)) throw new BadRequestException('Informe de 1 a 50 anos (ou "nunca").');
    await this.banco.comEscritorio(ctx, (c) => c.query('update app.escritorios set compactar_apos_anos = $1 where id = app.tenant_atual()', [anos]));
    return { anos };
  }

  @Post('compactacao/agora')
  @HttpCode(200)
  async compactarAgora(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    return (await this.rotinas.executarAgora('compactacao', () => this.infra.compactar(true))) ?? { processos: 0, andamentos: 0 };
  }
}
