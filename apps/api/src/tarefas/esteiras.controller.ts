import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';

const PAPEIS = ['socio_admin', 'coordenador', 'associado', 'estagiario'];

/**
 * Modelos de esteira (backlog 63): as etapas que o SciAdv cria como tarefas ao cadastrar um
 * prazo do tipo correspondente (contestação, recurso...). Só gestão altera.
 */
@Controller('esteiras')
@UseGuards(ContextoGuard)
export class EsteirasController {
  constructor(private readonly banco: BancoService) {}

  @Get('modelos')
  async modelos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select m.id, m.codigo, m.nome, m.ativo,
              (select string_agg(t.nome, ', ' order by t.nome) from app.tipos_prazo t
                where t.esteira_modelo_codigo = m.codigo and (t.escritorio_id is null or t.escritorio_id = m.escritorio_id)) tipos_prazo,
              coalesce((select json_agg(json_build_object('ordem', e.ordem, 'titulo', e.titulo, 'papel', e.papel_sugerido,
                                                          'dias', e.dias_uteis_antes_do_fatal) order by e.ordem)
                          from app.esteira_modelo_etapas e where e.modelo_id = m.id), '[]') etapas
         from app.esteira_modelos m order by m.nome`)).rows);
  }

  /** Troca as etapas do modelo. Prazos já criados não mudam; vale para os próximos. */
  @Put('modelos/:id/etapas')
  async salvar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const lista = Array.isArray(b.etapas) ? b.etapas : null;
    if (!lista || lista.length < 1 || lista.length > 8) throw new BadRequestException('A esteira precisa ter de 1 a 8 etapas.');
    const etapas = lista.map((e, i) => {
      const titulo = typeof e?.titulo === 'string' ? e.titulo.trim() : '';
      if (titulo.length < 3 || titulo.length > 200) throw new BadRequestException(`Etapa ${i + 1}: escreva o que deve ser feito.`);
      const dias = Number(e?.dias);
      if (!Number.isInteger(dias) || dias < 0 || dias > 60) throw new BadRequestException(`Etapa ${i + 1}: dias úteis antes do fatal entre 0 e 60.`);
      const papel = e?.papel && PAPEIS.includes(e.papel) ? String(e.papel) : null;
      return { titulo, dias, papel };
    });
    for (let i = 1; i < etapas.length; i++) {
      if (etapas[i]!.dias > etapas[i - 1]!.dias) {
        throw new BadRequestException(`A etapa ${i + 1} não pode terminar antes da etapa ${i}: os dias antes do fatal devem diminuir ou se manter.`);
      }
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      if (!(await c.query('select 1 from app.esteira_modelos where id = $1', [id])).rowCount) throw new NotFoundException('Modelo não encontrado.');
      await c.query('delete from app.esteira_modelo_etapas where modelo_id = $1', [id]);
      for (const [i, e] of etapas.entries()) {
        await c.query(
          `insert into app.esteira_modelo_etapas (modelo_id, ordem, titulo, papel_sugerido, dias_uteis_antes_do_fatal, status_inicial)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, i + 1, e.titulo, e.papel, e.dias, i === 0 ? 'a_fazer' : 'bloqueada']);
      }
      return { id, etapas: etapas.length };
    });
  }
}
