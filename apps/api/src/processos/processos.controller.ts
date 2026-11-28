import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';

@Controller('processos')
@UseGuards(ContextoGuard)
export class ProcessosController {
  constructor(private readonly banco: BancoService) {}

  /** Diretório de processos (busca por número CNJ, classe ou parte). */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string) {
    const termo = busca?.trim() ? busca.trim() : null;
    const digitos = termo ? termo.replace(/\D/g, '') : '';
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.area, pr.fase, pr.status,
                pr.sigiloso_interno, t.sigla tribunal, u.nome responsavel,
                (select count(*)::int from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') prazos_abertos,
                (select min(p.data_vencimento) from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') proximo_vencimento
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where $1::text is null
             or ($2 <> '' and pr.numero_cnj like $2 || '%')
             or pr.classe ilike '%' || $1 || '%'
             or exists (select 1 from app.processo_partes pp
                         where pp.processo_id = pr.id and pp.nome ilike '%' || $1 || '%')
          order by proximo_vencimento nulls last, pr.criado_em desc
          limit 50`,
        [termo, digitos],
      );
      return rows;
    });
  }
}
