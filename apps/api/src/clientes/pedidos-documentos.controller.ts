import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data, texto, uuid } from '../validacao.js';

// Pedido de documentos ao cliente (backlog 250): o escritório lista o que precisa, o cliente envia
// cada item pelo portal, o item é baixado sozinho e, quando chega o último, o pedido se conclui e
// o responsável recebe o alerta (a parte do portal fica no controle público).

/** Listas prontas para começar o pedido. */
export const LISTAS_PRONTAS: Record<string, { titulo: string; itens: string[] }> = {
  peticao_inicial: { titulo: 'Documentos para a petição inicial', itens: ['RG e CPF (ou CNH)', 'Comprovante de endereço recente', 'Procuração assinada', 'Declaração de hipossuficiência (se pedir justiça gratuita)', 'Documentos que provam o caso'] },
  trabalhista: { titulo: 'Documentos para a ação trabalhista', itens: ['Carteira de trabalho (páginas de identificação e contratos)', 'Holerites dos últimos meses', 'Termo de rescisão (TRCT)', 'Extrato do FGTS', 'Comprovante de endereço'] },
  previdenciario: { titulo: 'Documentos para o pedido no INSS', itens: ['RG e CPF', 'Carteira de trabalho', 'Extrato do CNIS', 'Laudos e exames médicos', 'Comprovante de endereço'] },
  familia: { titulo: 'Documentos para a ação de família', itens: ['RG e CPF', 'Certidão de casamento ou de nascimento', 'Comprovantes de renda', 'Comprovantes de despesas dos filhos', 'Comprovante de endereço'] },
};

/** Itens: lista (ou texto com um por linha), sem vazios e sem repetidos. */
export function itensDoPedido(v: unknown): string[] {
  const lista = (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []).map((x) => String(x).trim().slice(0, 300)).filter((x) => x.length >= 2);
  const unicos = [...new Set(lista)];
  if (!unicos.length) throw new BadRequestException('Liste pelo menos um documento.');
  if (unicos.length > 30) throw new BadRequestException('Até 30 documentos por pedido.');
  return unicos;
}

@Controller()
@UseGuards(ContextoGuard)
export class PedidosDocumentosController {
  constructor(private readonly banco: BancoService) {}

  @Get('pedidos-documentos/listas')
  listas() {
    return LISTAS_PRONTAS;
  }

  @Get('clientes/:id/pedidos-documentos')
  async doCliente(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.titulo, p.prazo::text, p.status, p.criado_em, p.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome criado_por,
              coalesce((select json_agg(json_build_object('id', i.id, 'descricao', i.descricao, 'recebidoEm', i.recebido_em, 'documentoId', i.documento_id) order by i.ordem)
                          from app.pedidos_documentos_itens i where i.pedido_id = p.id), '[]') itens
         from app.pedidos_documentos p left join app.processos pr on pr.id = p.processo_id join app.usuarios u on u.id = p.criado_por
        where p.pessoa_id = $1 order by (p.status = 'aberto') desc, p.criado_em desc limit 50`, [id])).rows);
  }

  @Post('clientes/:id/pedidos-documentos')
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    if (titulo.length < 3) throw new BadRequestException('O título precisa de pelo menos 3 letras.');
    const itens = itensDoPedido(b.itens);
    const prazo = data(b.prazo, 'o prazo', { obrigatorio: false });
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.pessoas where id = $1', [id])).rowCount) throw new NotFoundException('Cliente não encontrado.');
      if (processoId && !(await c.query('select 1 from app.processo_partes where processo_id = $1 and pessoa_id = $2', [processoId, id])).rowCount) {
        throw new BadRequestException('O processo escolhido não é deste cliente.');
      }
      const p = (await c.query<{ id: string }>(
        'insert into app.pedidos_documentos (pessoa_id, processo_id, titulo, prazo) values ($1, $2, $3, $4) returning id', [id, processoId, titulo, prazo])).rows[0]!;
      for (const [i, descricao] of itens.entries()) {
        await c.query('insert into app.pedidos_documentos_itens (pedido_id, ordem, descricao) values ($1, $2, $3)', [p.id, i + 1, descricao]);
      }
      const portal = (await c.query('select 1 from app.portal_acessos where pessoa_id = $1 and revogado_em is null and expira_em > now()', [id])).rowCount;
      return { id: p.id, itens: itens.length, temPortal: Boolean(portal) };
    });
  }

  /** O escritório recebeu o item por outro meio (e-mail, balcão): baixa à mão. */
  @Post('pedidos-documentos/itens/:id/recebido')
  async recebido(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const i = (await c.query<{ pedido_id: string }>(
        `update app.pedidos_documentos_itens i set recebido_em = coalesce(recebido_em, now())
          from app.pedidos_documentos p where i.id = $1 and p.id = i.pedido_id and p.status = 'aberto' returning i.pedido_id`, [id])).rows[0];
      if (!i) throw new NotFoundException('Item não encontrado ou pedido já encerrado.');
      const concluido = (await c.query(
        `update app.pedidos_documentos set status = 'concluido' where id = $1
            and not exists (select 1 from app.pedidos_documentos_itens where pedido_id = $1 and recebido_em is null)`, [i.pedido_id])).rowCount;
      return { concluido: Boolean(concluido) };
    });
  }

  @Post('pedidos-documentos/:id/cancelar')
  async cancelar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(`update app.pedidos_documentos set status = 'cancelado' where id = $1 and status = 'aberto'`, [id]);
      if (!r.rowCount) throw new BadRequestException('Só o pedido aberto pode ser cancelado.');
      return { status: 'cancelado' };
    });
  }
}
