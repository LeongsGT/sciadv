import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { data, texto } from '../validacao.js';
import { urlDaEdicao } from './diario.js';
import { DiariosService } from './diarios.service.js';

const sim = (v: unknown) => v === true || v === 'true' || v === 'on';

function urlModelo(v: unknown): string | null {
  const url = texto(v, 'o endereço do diário', { obrigatorio: false, max: 500 });
  if (!url) return null;
  if (!/^https?:\/\/[^\s]+$/.test(url)) throw new BadRequestException('O endereço precisa começar com http:// ou https://.');
  if (!/\{(AAAA|AA|MM|DD|DDMMAAAA|AAAAMMDD)\}/.test(url)) {
    throw new BadRequestException('Coloque a data no endereço com {AAAA}, {MM} e {DD} (ou {DDMMAAAA}), no lugar onde ela aparece no link da edição.');
  }
  return url;
}

/** Diários fora do DJEN (backlog 45): cadastro, leitura de uma data e envio do PDF da edição. */
@Controller('diarios')
@UseGuards(ContextoGuard)
export class DiariosController {
  constructor(private readonly banco: BancoService, private readonly diarios: DiariosService) {}

  private async gestor(c: pg.PoolClient) {
    exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select d.id, d.nome, d.tribunal_sigla, d.url_modelo, d.ativo, d.ultima_leitura_em, d.falhas_seguidas, d.ultimo_erro,
              (select coalesce(json_agg(x order by x.data desc), '[]'::json) from (
                 select ed.data::text data, ed.origem, ed.status, ed.paginas, ed.encontradas, ed.erro
                   from app.diario_edicoes ed where ed.diario_id = d.id order by ed.data desc limit 7) x) edicoes
         from app.diarios_complementares d order by d.nome`)).rows);
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do diário', { max: 120 })!;
    const sigla = texto(b.tribunalSigla, 'o tribunal', { obrigatorio: false, max: 20 })?.toUpperCase() ?? null;
    const url = urlModelo(b.urlModelo);
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestor(c);
      if (sigla && !(await c.query('select 1 from ref.tribunais where sigla = $1', [sigla])).rowCount) {
        throw new BadRequestException(`Tribunal "${sigla}" não encontrado. Use a sigla (ex.: TJMG) ou deixe em branco.`);
      }
      try {
        const r = await c.query<{ id: string }>(
          'insert into app.diarios_complementares (nome, tribunal_sigla, url_modelo, criado_por) values ($1, $2, $3, app.usuario_atual()) returning id',
          [nome, sigla, url]);
        return { id: r.rows[0]!.id, exemplo: url ? urlDaEdicao(url, new Date().toISOString().slice(0, 10)) : null };
      } catch (erro) {
        if ((erro as { code?: string }).code === '23505') throw new BadRequestException('Já existe um diário com esse nome.');
        throw erro;
      }
    });
  }

  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('nome' in b) campos.push(['nome', texto(b.nome, 'o nome do diário', { max: 120 })]);
    if ('urlModelo' in b) campos.push(['url_modelo', urlModelo(b.urlModelo)]);
    if ('ativo' in b) campos.push(['ativo', sim(b.ativo)]);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestor(c);
      const r = await c.query(
        `update app.diarios_complementares set ${campos.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, falhas_seguidas = 0 where id = $1`,
        [id, ...campos.map(([, v]) => v)]);
      if (!r.rowCount) throw new NotFoundException('Diário não encontrado.');
      return { id };
    });
  }

  /** Remove o diário. As intimações já criadas continuam na Central. */
  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.gestor(c);
      if (!(await c.query('delete from app.diarios_complementares where id = $1', [id])).rowCount) throw new NotFoundException('Diário não encontrado.');
      return { id };
    });
  }

  private async conferir(ctx: ContextoRequisicao, id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      await this.gestor(c);
      if (!(await c.query('select 1 from app.diarios_complementares where id = $1', [id])).rowCount) throw new NotFoundException('Diário não encontrado.');
    });
  }

  /** Baixa e lê agora a edição de uma data (padrão: hoje). */
  @Post(':id/ler')
  @HttpCode(200)
  async ler(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dia = data(b.data, 'a data da edição', { obrigatorio: false });
    await this.conferir(ctx, id);
    const hoje = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ d: string }>(
      'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d);
    if (dia && dia > hoje) throw new BadRequestException('A data da edição não pode ser no futuro.');
    return this.diarios.lerEdicao(id, dia ?? hoje, 'manual');
  }

  /** PDF da edição enviado pela pessoa (diário sem endereço fixo, ou site que bloqueia o download). */
  @Post(':id/enviar')
  @HttpCode(200)
  async enviar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dia = data(b.data, 'a data da edição')!;
    const pdf = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!pdf.length) throw new BadRequestException('Anexe o PDF da edição.');
    if (pdf.length > 80 * 1024 * 1024) throw new BadRequestException('O PDF pode ter no máximo 80 MB.');
    await this.conferir(ctx, id);
    return this.diarios.lerEdicao(id, dia, 'manual', pdf);
  }
}
