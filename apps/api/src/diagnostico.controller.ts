import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Logger, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { BancoService } from './banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from './auth/contexto.js';
import { config } from './config.js';

const curto = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').slice(0, max) : '');

/**
 * Registro de erros (backlog 9): erros de tela vindos da interface vão para o registro da API
 * (pasta de registros do app), junto com os dela, para o pacote de suporte. Nada sai do computador.
 */
@Controller('diagnostico')
export class DiagnosticoController {
  private readonly log = new Logger('Interface');
  private recentes: number[] = [];

  constructor(private readonly banco: BancoService) {}

  @Post('erro')
  @HttpCode(204)
  registrar(@Body() b: Record<string, unknown>, @Req() req: Request) {
    // No máximo 30 erros por minuto, para um laço de erro não encher o disco.
    const agora = Date.now();
    this.recentes = this.recentes.filter((t) => agora - t < 60_000);
    if (this.recentes.length >= 30) return;
    this.recentes.push(agora);
    this.log.error(`${curto(b.mensagem, 500)} | tela: ${curto(b.url, 200)} | ref: ${curto(b.digest, 60)} | ${curto(req.headers['user-agent'], 120)}`);
    const pilha = curto(b.pilha, 2000);
    if (pilha) this.log.error(`  pilha: ${pilha}`);
    // Também no banco, para o painel do suporte (backlog 116). Sem esperar: não segura a tela.
    void this.banco.comoSistema(async (c) => {
      await c.query('insert into app.erros_interface (mensagem, tela, referencia, navegador, pilha) values ($1, $2, $3, $4, $5)',
        [curto(b.mensagem, 500) || '(sem mensagem)', curto(b.url, 200) || null, curto(b.digest, 60) || null, curto(req.headers['user-agent'], 200) || null, pilha || null]);
      if (Math.random() < 0.05) await c.query("delete from app.erros_interface where criado_em < now() - interval '90 days'");
    }).catch((erro) => this.log.warn(`Erro de tela não guardado: ${(erro as Error).message}`));
  }

  private async exigirSocio(ctx: ContextoRequisicao) {
    const papel = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
    if (papel !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador vê os erros do sistema.');
  }

  /** Painel de erros de tela (backlog 116): os mais frequentes dos últimos 30 dias, agrupados pela mensagem. */
  @Get('erros')
  @UseGuards(ContextoGuard)
  async erros(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    return this.banco.comoSistema(async (c) => (await c.query(
      `select mensagem, count(*)::int vezes, max(criado_em) ultimo, min(criado_em) primeiro,
              (array_agg(tela order by criado_em desc))[1] tela, (array_agg(referencia order by criado_em desc))[1] referencia,
              (array_agg(navegador order by criado_em desc))[1] navegador
         from app.erros_interface where criado_em > now() - interval '30 days'
        group by mensagem order by max(criado_em) desc limit 50`)).rows);
  }

  @Delete('erros')
  @UseGuards(ContextoGuard)
  async limpar(@Contexto() ctx: ContextoRequisicao) {
    await this.exigirSocio(ctx);
    await this.banco.comoSistema((c) => c.query('delete from app.erros_interface'));
    return { ok: true };
  }

  /** Dados para a tela "Sobre": versões e situação do banco. */
  @Get()
  @UseGuards(ContextoGuard)
  async sobre(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ versao: string; migracoes: number; documentos: number; cifrados: number }>(
        `select version() versao,
                (select count(*)::int from app.documentos where excluido_em is null) documentos,
                (select count(*)::int from app.documentos where excluido_em is null and arquivo_cifrado) cifrados,
                0 migracoes`)).rows[0]!;
      return {
        banco: r.versao.split(',')[0],
        node: process.version,
        modoAuth: config.modoAuth,
        documentos: r.documentos,
        documentosCifrados: r.cifrados,
        noArSeg: Math.round(process.uptime()),
      };
    });
  }
}
