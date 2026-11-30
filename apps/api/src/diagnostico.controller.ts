import { Body, Controller, Get, HttpCode, Logger, Post, Req, UseGuards } from '@nestjs/common';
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
