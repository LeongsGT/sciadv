import { Controller, Get, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';

@Controller()
@UseGuards(ContextoGuard)
export class UsuariosController {
  constructor(private readonly banco: BancoService) {}

  /** Usuários ativos do escritório (para escolher responsável e revisor). */
  @Get('usuarios')
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, nome, papel, id = app.usuario_atual() as eu
           from app.usuarios where ativo order by nome`,
      )).rows,
    );
  }

  /** Tipos de prazo disponíveis (globais e do escritório). */
  @Get('tipos-prazo')
  async tiposPrazo(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, codigo, nome, quantidade, unidade, area, base_legal, esteira_modelo_codigo
           from app.tipos_prazo where ativo order by nome`,
      )).rows,
    );
  }

  /** Tribunais (para cadastro de processo). */
  @Get('tribunais')
  async tribunais(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query('select id, sigla, nome, segmento_j, codigo_tr from ref.tribunais order by sigla')).rows,
    );
  }
}
