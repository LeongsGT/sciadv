import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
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
@UseGuards(ContextoGuard, RecursoGuard)
export class IaController {
  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  @Get('ia/config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const ligada = (await c.query<{ ok: boolean }>('select app.ia_configurada() ok')).rows[0]!.ok;
      // Só a gestão vê os detalhes (a RLS esconde a linha dos demais).
      const cfg = (await c.query<{ chave_cifrada: string; ativo: boolean; classificar_com_ia: boolean; enviar_documentos: boolean; atualizado_em: string;
        copiloto: boolean; resumo_automatico: boolean; base_url: string | null; modelo_local: string | null; teto_mes_centavos: number | null }>(
        'select chave_cifrada, ativo, classificar_com_ia, enviar_documentos, atualizado_em, copiloto, resumo_automatico, base_url, modelo_local, teto_mes_centavos from app.config_ia')).rows[0];
      let final: string | null = null;
      try {
        final = cfg ? decifrar(cfg.chave_cifrada, 'anthropic').slice(-4) : null;
      } catch {
        final = null;
      }
      return { ligada, configurada: !!cfg, ativo: cfg?.ativo ?? false, classificarComIa: cfg?.classificar_com_ia ?? false, enviarDocumentos: cfg?.enviar_documentos ?? false, chaveFinal: final, atualizadoEm: cfg?.atualizado_em ?? null,
        copiloto: cfg?.copiloto ?? false, resumoAutomatico: cfg?.resumo_automatico ?? false, baseUrl: cfg?.base_url ?? null, modeloLocal: cfg?.modelo_local ?? null, tetoMesCentavos: cfg?.teto_mes_centavos ?? null };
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
      // 323: servidor de IA no próprio escritório, compatível com a API de mensagens.
      const baseUrl = typeof b.baseUrl === 'string' && b.baseUrl.trim() ? b.baseUrl.trim() : null;
      if (baseUrl && !/^https?:\/\/[^\s]+$/.test(baseUrl)) throw new BadRequestException('O endereço do servidor de IA começa com http:// ou https://.');
      const modeloLocal = typeof b.modeloLocal === 'string' && b.modeloLocal.trim() ? b.modeloLocal.trim().slice(0, 100) : null;
      if (baseUrl && !modeloLocal) throw new BadRequestException('Diga o nome do modelo que o servidor de IA do escritório atende.');
      // 322: teto de gasto do mês, em reais.
      const teto = b.tetoMesReais === undefined || b.tetoMesReais === null || b.tetoMesReais === ''
        ? null
        : Math.round(Number(String(b.tetoMesReais).replace(/[R$\s.]/g, '').replace(',', '.')) * 100);
      if (teto !== null && (!Number.isFinite(teto) || teto < 0 || teto > 100_000_000)) throw new BadRequestException('Teto do mês inválido.');
      const extras = [sim(b.copiloto), sim(b.resumoAutomatico), baseUrl, modeloLocal, teto];
      if (existe) {
        await c.query(
          `update app.config_ia set chave_cifrada = coalesce($1, chave_cifrada), ativo = $2, classificar_com_ia = $3, enviar_documentos = $4,
                  copiloto = $5, resumo_automatico = $6, base_url = $7, modelo_local = $8, teto_mes_centavos = $9, atualizado_em = now()`,
          [chave ? cifrar(chave, 'anthropic') : null, sim(b.ativo), sim(b.classificarComIa), sim(b.enviarDocumentos), ...extras]);
      } else {
        await c.query(
          `insert into app.config_ia (chave_cifrada, ativo, classificar_com_ia, enviar_documentos, copiloto, resumo_automatico, base_url, modelo_local, teto_mes_centavos)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [cifrar(chave, 'anthropic'), sim(b.ativo), sim(b.classificarComIa), sim(b.enviarDocumentos), ...extras]);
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

  // Uso da IA, e não configuração: ver a tela de Licença e plano é sempre possível, mas gastar
  // com a IA depende de o plano incluir a IA.
  @ExigirRecurso('ia')
  @Post('ia/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao) {
    await this.banco.comEscritorio(ctx, async (c) =>
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel));
    await amigavel(() => this.ia.testar(ctx.escritorioId));
    return { mensagem: 'Conexão com a API da Anthropic funcionando.' };
  }

  /** Resumo dos andamentos do processo pelo assistente; fica guardado na ficha. */
  @ExigirRecurso('ia')
  @Post('processos/:id/resumo-ia')
  @HttpCode(200)
  async resumo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return amigavel(() => this.ia.resumir(ctx, id));
  }
}
