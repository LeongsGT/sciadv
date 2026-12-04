import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { cifrar, decifrar } from '../cifra.js';
import { ErroIa, IaService } from './ia.service.js';

const sim = (v: unknown) => v === true || v === 'true' || v === 'on';
export const amigavel = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroIa) throw new BadRequestException(erro.message);
    throw erro;
  }
};

/** Assistente de IA do escritório: chave da Anthropic, teste e resumo do processo (backlog 42 e 51). */
@Controller()
@UseGuards(ContextoGuard)
export class IaController {
  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  @Get('ia/config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const ligada = (await c.query<{ ok: boolean }>('select app.ia_configurada() ok')).rows[0]!.ok;
      // Só a gestão vê os detalhes (a RLS esconde a linha dos demais).
      const cfg = (await c.query<{ chave_cifrada: string; ativo: boolean; classificar_com_ia: boolean; enviar_documentos: boolean; atualizado_em: string }>(
        'select chave_cifrada, ativo, classificar_com_ia, enviar_documentos, atualizado_em from app.config_ia')).rows[0];
      let final: string | null = null;
      try {
        final = cfg ? decifrar(cfg.chave_cifrada, 'anthropic').slice(-4) : null;
      } catch {
        final = null;
      }
      return { ligada, configurada: !!cfg, ativo: cfg?.ativo ?? false, classificarComIa: cfg?.classificar_com_ia ?? false, enviarDocumentos: cfg?.enviar_documentos ?? false, chaveFinal: final, atualizadoEm: cfg?.atualizado_em ?? null };
    });
  }

  /** Só o sócio administrador cadastra ou troca a chave (a política do banco também exige). */
  @Put('ia/config')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const chave = typeof b.chave === 'string' ? b.chave.trim() : '';
    if (chave && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(chave)) throw new BadRequestException('A chave da API da Anthropic começa com "sk-ant-". Confira se copiou inteira.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador configura o assistente de IA.');
      const existe = (await c.query('select 1 from app.config_ia')).rowCount;
      if (!existe && !chave) throw new BadRequestException('Cole a chave da API da Anthropic.');
      if (existe) {
        await c.query(
          `update app.config_ia set chave_cifrada = coalesce($1, chave_cifrada), ativo = $2, classificar_com_ia = $3, enviar_documentos = $4, atualizado_em = now()`,
          [chave ? cifrar(chave, 'anthropic') : null, sim(b.ativo), sim(b.classificarComIa), sim(b.enviarDocumentos)]);
      } else {
        await c.query('insert into app.config_ia (chave_cifrada, ativo, classificar_com_ia, enviar_documentos) values ($1, $2, $3, $4)',
          [cifrar(chave, 'anthropic'), sim(b.ativo), sim(b.classificarComIa), sim(b.enviarDocumentos)]);
      }
      return { ok: true };
    });
  }

  @Delete('ia/config')
  async apagar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador remove a chave.');
      await c.query('delete from app.config_ia');
      return { ok: true };
    });
  }

  @Post('ia/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, async (c) =>
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel));
    await amigavel(() => this.ia.testar(ctx.escritorioId));
    return { mensagem: 'Conexão com a API da Anthropic funcionando.' };
  }

  /** Resumo dos andamentos do processo pelo assistente; fica guardado na ficha. */
  @Post('processos/:id/resumo-ia')
  @HttpCode(200)
  async resumo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return amigavel(() => this.ia.resumir(ctx, id));
  }
}
