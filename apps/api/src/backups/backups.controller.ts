import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';

// Os backups são feitos pelo processo do banco (db/scripts/backup.mjs). A API só lista,
// pede um backup na hora (arquivo "pedido-backup") e agenda a restauração (restaurar.json).
const pasta = () => process.env.SCIADV_BACKUP_DIR ?? '';
const ehBackup = (nome: string) => /^sciadv-\d{4}-\d{2}-\d{2}-\d{6}(-manual|-externo)?\.tar\.gz$/.test(nome);

function lerJson(arquivo: string): unknown {
  try {
    return JSON.parse(readFileSync(arquivo, 'utf8'));
  } catch {
    return null;
  }
}

@Controller('backups')
@UseGuards(ContextoGuard)
export class BackupsController {
  constructor(private readonly banco: BancoService) {}

  private async papel(ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const p = pasta();
    if (!p || !existsSync(p)) return { disponivel: Boolean(p), pasta: p || null, backups: [], situacao: null, pedidoPendente: false, restauracaoPendente: null };
    const backups = readdirSync(p).filter(ehBackup).sort().reverse().map((nome) => {
      const s = statSync(join(p, nome));
      return { nome, tamanho: s.size, em: s.mtime.toISOString(), manual: nome.includes('-manual'), externo: nome.includes('-externo') };
    });
    return {
      disponivel: true, pasta: p, backups,
      situacao: lerJson(join(p, 'situacao.json')),
      ultimaRestauracao: lerJson(join(p, 'ultima-restauracao.json')),
      pedidoPendente: existsSync(join(p, 'pedido-backup')),
      intervaloHoras: Number((lerJson(join(p, 'agenda-backup.json')) as { horas?: number } | null)?.horas) || 24,
      banco: process.env.SCIADV_BANCO_TIPO === 'postgres' ? 'postgres' : 'embutido',
      restauracaoPendente: lerJson(join(p, 'restaurar.json')),
    };
  }

  /** "Fazer backup agora": o processo do banco atende em até um minuto. */
  @Post()
  @HttpCode(202)
  async pedir(@Contexto() ctx: ContextoRequisicao) {
    exigirGestor(await this.papel(ctx));
    const p = pasta();
    if (!p || !existsSync(p)) throw new BadRequestException('Backup disponível só no app de desktop (servidor ou uso local).');
    writeFileSync(join(p, 'pedido-backup'), new Date().toISOString());
    return { ok: true };
  }

  /**
   * Frequência do backup automático (backlog 129): 24 h (padrão) ou menos, para um servidor reserva
   * com a cópia externa mais em dia. O processo do banco lê agenda-backup.json a cada minuto.
   */
  @Put('agenda')
  async agenda(@Contexto() ctx: ContextoRequisicao, @Body() b: { horas?: unknown }) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente sócio administrador muda a frequência do backup.');
    const horas = Number(b.horas);
    if (![1, 2, 4, 6, 12, 24].includes(horas)) throw new BadRequestException('Escolha 1, 2, 4, 6, 12 ou 24 horas.');
    const p = pasta();
    if (!p || !existsSync(p)) throw new BadRequestException('Backup disponível só no app de desktop (servidor ou uso local).');
    writeFileSync(join(p, 'agenda-backup.json'), JSON.stringify({ horas, por: ctx.usuarioId, em: new Date().toISOString() }));
    return { horas };
  }

  /** Agenda a restauração para a próxima abertura do SciAdv (só sócio administrador). */
  @Post(':nome/restaurar')
  @HttpCode(202)
  async restaurar(@Contexto() ctx: ContextoRequisicao, @Param('nome') nome: string) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente sócio administrador pode restaurar um backup.');
    const p = pasta();
    if (process.env.SCIADV_BANCO_TIPO === 'postgres') throw new BadRequestException('Com PostgreSQL, a restauração é feita pelo próprio PostgreSQL (pg_restore). Veja docs/POSTGRES.md.');
    if (!ehBackup(nome)) throw new BadRequestException('Backup inválido.');
    if (!p || !existsSync(join(p, nome))) throw new NotFoundException('Backup não encontrado.');
    writeFileSync(join(p, 'restaurar.json'), JSON.stringify({ arquivo: nome, por: ctx.usuarioId, pedidoEm: new Date().toISOString() }));
    return { ok: true };
  }

  /** Desiste da restauração agendada. */
  @Post('restaurar/cancelar')
  @HttpCode(200)
  async cancelarRestauracao(@Contexto() ctx: ContextoRequisicao) {
    if ((await this.papel(ctx)) !== 'socio_admin') throw new ForbiddenException('Somente sócio administrador pode fazer isso.');
    if (pasta()) rmSync(join(pasta(), 'restaurar.json'), { force: true });
    return { ok: true };
  }
}
