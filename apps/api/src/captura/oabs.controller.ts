import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { texto, umDe, uuid } from '../validacao.js';
import { CapturaService } from './captura.service.js';

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB',
  'PR','PE','PI','RJ','RN','RS','RO','RR','SC','SE','SP','TO'] as const;

@Controller('oabs')
@UseGuards(ContextoGuard)
export class OabsController {
  constructor(
    private readonly banco: BancoService,
    private readonly captura: CapturaService,
  ) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select o.id, o.numero, o.uf, o.nome_advogado, o.monitorar, o.ultima_captura_em, o.ultima_captura_resultado,
                o.usuario_id, u.nome usuario
           from app.oabs o left join app.usuarios u on u.id = o.usuario_id
          order by o.nome_advogado`,
      )).rows);
  }

  /** Cadastro de OAB monitorada (sócio ou coordenação). */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const numero = typeof b.numero === 'string' ? b.numero.replace(/\D/g, '') : '';
    if (!/^\d{1,7}$/.test(numero)) throw new BadRequestException('Informe o número da OAB (só os dígitos).');
    const uf = umDe(typeof b.uf === 'string' ? b.uf.toUpperCase() : b.uf, 'a UF', UFS)!;
    const nome = texto(b.nomeAdvogado, 'o nome do advogado', { max: 200 })!;
    const usuarioId = uuid(b.usuarioId, 'o usuário', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const { rows } = await c.query<{ id: string }>(
        `insert into app.oabs (numero, uf, nome_advogado, usuario_id, importacao_status) values ($1, $2, $3, $4, 'concluida') returning id`,
        [numero, uf, nome, usuarioId]);
      return { id: rows[0]!.id };
    });
  }

  /** Liga ou desliga o monitoramento automático. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const r = await c.query('update app.oabs set monitorar = $2 where id = $1 returning id', [id, b.monitorar === true || b.monitorar === 'true']);
      if (!r.rows[0]) throw new NotFoundException('OAB não encontrada.');
      return { id };
    });
  }

  /** Carteira (backlog 32): processos com publicação desta OAB nos últimos 90 dias, para escolher o que cadastrar. */
  @Get(':id/carteira')
  async carteira(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const existe = await this.banco.comEscritorio(ctx, async (c) => (await c.query('select 1 from app.oabs where id = $1', [id])).rowCount);
    if (!existe) throw new NotFoundException('OAB não encontrada.');
    try {
      const r = await this.captura.carteiraPorOab(id, ctx.escritorioId);
      if (!r) throw new NotFoundException('OAB não encontrada.');
      return r;
    } catch (erro) {
      if (erro instanceof NotFoundException) throw erro;
      throw new BadRequestException(`Não foi possível consultar o DJEN agora: ${(erro as Error).message}`);
    }
  }

  /** "Buscar agora": consulta o DJEN para esta OAB, desde a última busca que deu certo (30 dias na primeira). */
  @Post(':id/capturar')
  @HttpCode(200)
  async capturar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const existe = await this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select 1 from app.oabs where id = $1', [id])).rows.length > 0);
    if (!existe) throw new NotFoundException('OAB não encontrada.');
    return this.captura.capturarOab(id);
  }
}
