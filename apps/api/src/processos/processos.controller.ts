import { BadRequestException, Body, Controller, Get, HttpCode, Logger, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AndamentosService } from '../andamentos/andamentos.service.js';
import { BancoService } from '../banco/banco.service.js';
import { emSequencia } from '../sequencia.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { texto, umDe, uuid } from '../validacao.js';

const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia',
  'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
const STATUS = ['ativo', 'suspenso', 'arquivado'] as const;
const POLOS = ['ativo', 'passivo'] as const;

/** Valida o número CNJ (dígito verificador módulo 97) e devolve os 20 dígitos. */
function numeroCnj(v: unknown): string {
  const n = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  if (n.length !== 20) throw new BadRequestException('O número CNJ precisa ter 20 dígitos (NNNNNNN-DD.AAAA.J.TR.OOOO).');
  const base = BigInt(n.slice(0, 7) + n.slice(9, 13) + n.slice(13, 14) + n.slice(14, 16) + n.slice(16, 20) + '00');
  if (98n - (base % 97n) !== BigInt(n.slice(7, 9))) {
    throw new BadRequestException('Número CNJ inválido: o dígito verificador não confere. Confira o número.');
  }
  return n;
}

function valor(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Valor da causa inválido.');
  return Math.round(n * 100) / 100;
}

@Controller('processos')
@UseGuards(ContextoGuard)
export class ProcessosController {
  private readonly log = new Logger('Processos');

  constructor(
    private readonly banco: BancoService,
    private readonly andamentos: AndamentosService,
  ) {}

  /** Diretório de processos (busca por número CNJ, classe ou parte). */
  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string) {
    const termo = busca?.trim() ? busca.trim() : null;
    const digitos = termo ? termo.replace(/\D/g, '') : '';
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.area, pr.fase, pr.status,
                pr.sigiloso_interno, t.sigla tribunal, u.nome responsavel,
                (select string_agg(pp.nome, ', ') from app.processo_partes pp
                  where pp.processo_id = pr.id and pp.eh_cliente) clientes,
                (select count(*)::int from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') prazos_abertos,
                (select min(p.data_vencimento) from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') proximo_vencimento
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where $1::text is null
             or ($2 <> '' and pr.numero_cnj like '%' || $2 || '%')
             or pr.classe ilike '%' || $1 || '%'
             or exists (select 1 from app.processo_partes pp
                         where pp.processo_id = pr.id and pp.nome ilike '%' || $1 || '%')
          order by proximo_vencimento nulls last, pr.criado_em desc
          limit 100`,
        [termo, digitos],
      );
      return rows;
    });
  }

  /** Cadastro manual de processo, com cliente e parte contrária. */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const numero = numeroCnj(b.numeroCnj);
    const classe = texto(b.classe, 'a classe', { obrigatorio: false, max: 200 });
    const assunto = texto(b.assunto, 'o assunto', { obrigatorio: false, max: 300 });
    const area = umDe(b.area, 'a área', AREAS, { obrigatorio: false });
    const fase = texto(b.fase, 'a fase', { obrigatorio: false, max: 100 });
    const comarca = texto(b.comarca, 'a comarca', { obrigatorio: false, max: 120 });
    const responsavel = uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? ctx.usuarioId;
    const clienteId = uuid(b.clienteId, 'o cliente', { obrigatorio: false });
    const cliente = clienteId ? null : texto(b.cliente, 'o nome do cliente (ou escolha um cadastrado)', { max: 200 });
    const polo = umDe(b.poloCliente, 'o polo do cliente', POLOS, { obrigatorio: false }) ?? 'ativo';
    const contraria = texto(b.parteContraria, 'a parte contrária', { obrigatorio: false, max: 200 });

    const criado = await this.banco.comEscritorio(ctx, async (c) => {
      const tribunal = await c.query<{ id: number }>(
        'select id from ref.tribunais where segmento_j = $1 and codigo_tr = $2',
        [numero.slice(13, 14), numero.slice(14, 16)],
      );
      const { rows } = await c.query<{ id: string }>(
        `insert into app.processos (numero_cnj, tribunal_id, classe, assunto, area, fase, valor_causa,
                                    responsavel_id, comarca, origem, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'manual', app.usuario_atual()) returning id`,
        [numero, tribunal.rows[0]?.id ?? null, classe, assunto, area, fase, valor(b.valorCausa), responsavel, comarca],
      );
      const id = rows[0]!.id;

      const cadastrado = clienteId
        ? (await c.query<{ id: string; nome: string }>('select id, nome from app.pessoas where id = $1 and eh_cliente', [clienteId])).rows[0]
        : undefined;
      if (clienteId && !cadastrado) throw new NotFoundException('Cliente não encontrado.');
      const pessoa = cadastrado ? { rows: [cadastrado] } : await c.query<{ id: string }>(
        `with existente as (select id from app.pessoas where lower(nome) = lower($1) and eh_cliente limit 1),
              nova as (insert into app.pessoas (tipo, nome, eh_cliente)
                       select $2, $1, true where not exists (select 1 from existente) returning id)
         select id from existente union all select id from nova`,
        [cliente, /\b(ltda|s\.?a\.?|eireli|me|epp)\b/i.test(cliente!) ? 'juridica' : 'fisica'],
      );
      await c.query(
        `insert into app.processo_partes (processo_id, pessoa_id, nome, polo, eh_cliente) values ($1, $2, $3, $4, true)`,
        [id, pessoa.rows[0]!.id, cadastrado?.nome ?? cliente, polo],
      );
      // Intimações que já chegaram para este número (ex.: capturadas no DJEN antes do cadastro).
      await c.query(
        `update app.intimacoes set processo_id = $1, criterio_match = case when criterio_match = 'incerto' then 'cnj_carteira' else criterio_match end,
                status = case when status = 'verificar' then 'pendente' else status end
          where processo_id is null and numero_cnj = $2 and status in ('pendente', 'verificar')`,
        [id, numero]);
      if (contraria) {
        await c.query(
          `insert into app.processo_partes (processo_id, nome, polo, eh_cliente) values ($1, $2, $3, false)`,
          [id, contraria, polo === 'ativo' ? 'passivo' : 'ativo'],
        );
      }
      return { id };
    });
    // Classe, assunto, órgão e andamentos chegam do DataJud em segundo plano, sem segurar o cadastro.
    this.andamentos.atualizar(criado.id).catch((erro) => this.log.error(`DataJud: ${(erro as Error).message}`));
    return criado;
  }

  /** "Atualizar andamentos": consulta o DataJud agora. O RLS confirma que o usuário enxerga o processo. */
  @Post(':id/andamentos')
  @HttpCode(200)
  async atualizarAndamentos(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const visivel = await this.banco.comEscritorio(ctx, async (c) => (await c.query('select 1 from app.processos where id = $1', [id])).rowCount);
    if (!visivel) throw new NotFoundException('Processo não encontrado.');
    return this.andamentos.atualizar(id);
  }

  /** Ficha completa do processo. */
  @Get(':id')
  async ficha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const proc = await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.assunto, pr.area, pr.fase,
                pr.valor_causa, pr.status, pr.sigiloso_interno, pr.responsavel_id, pr.tribunal_id, pr.comarca_id,
                pr.orgao_julgador, pr.comarca, pr.origem, pr.origem_campos, pr.criado_em, pr.ultima_movimentacao_em,
                pr.andamentos_consultados_em, pr.andamentos_resultado, t.sigla tribunal, u.nome responsavel
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where pr.id = $1`,
        [id],
      );
      if (!proc.rows[0]) throw new NotFoundException('Processo não encontrado.');

      const [partes, prazos, tarefas, andamentos, intimacoes, documentos] = await emSequencia([
        () => c.query('select id, nome, polo, eh_cliente, pessoa_id from app.processo_partes where processo_id = $1 order by eh_cliente desc, polo', [id]),
        () => c.query(
          `select p.id, p.descricao, p.quantidade, p.unidade, p.em_dobro, p.data_publicacao, p.data_inicio_contagem,
                  p.data_vencimento, p.status, p.justificativa_baixa, p.baixado_em, p.memoria_calculo,
                  u.nome responsavel, b.nome baixado_por, d.nome_arquivo comprovante,
                  (select json_agg(json_build_object('tipo', m.tipo, 'limite_em', m.limite_em, 'concluido', m.concluido_em is not null)
                                   order by m.limite_em)
                     from app.prazo_marcos m where m.prazo_id = p.id) marcos
             from app.prazos p
             join app.usuarios u on u.id = p.responsavel_id
             left join app.usuarios b on b.id = p.baixado_por
             left join app.documentos d on d.id = p.comprovante_id
            where p.processo_id = $1
            order by (p.status = 'aberto') desc, p.data_vencimento`,
          [id],
        ),
        () => c.query(
          `select t.id, t.titulo, t.status, t.prioridade, t.data_interna, t.etapa_ordem,
                  r.nome responsavel, v.nome revisor
             from app.tarefas t
             left join app.usuarios r on r.id = t.responsavel_id
             left join app.usuarios v on v.id = t.revisor_id
            where t.processo_id = $1 and t.status <> 'cancelada'
            order by (t.status = 'concluida'), t.data_interna nulls last`,
          [id],
        ),
        () => c.query('select id, data_hora, descricao, complemento, eh_decisao from app.andamentos where processo_id = $1 order by data_hora desc limit 200', [id]),
        () => c.query('select id, data_disponibilizacao, tipo_comunicacao, status, left(teor, 160) resumo from app.intimacoes where processo_id = $1 order by data_disponibilizacao desc', [id]),
        () => c.query(
          `select d.id, d.tipo, d.nome_arquivo, d.descricao, d.mime_type, d.tamanho_bytes, d.criado_em, u.nome enviado_por
             from app.documentos d join app.usuarios u on u.id = d.enviado_por
            where d.processo_id = $1 and d.excluido_em is null order by d.criado_em desc`, [id]),
      ]);
      return { ...proc.rows[0], partes: partes.rows, prazos: prazos.rows, tarefas: tarefas.rows, andamentos: andamentos.rows, intimacoes: intimacoes.rows, documentos: documentos.rows };
    });
  }

  /** Edição dos dados básicos. */
  @Patch(':id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('classe' in b) campos.push(['classe', texto(b.classe, 'a classe', { obrigatorio: false, max: 200 })]);
    if ('assunto' in b) campos.push(['assunto', texto(b.assunto, 'o assunto', { obrigatorio: false, max: 300 })]);
    if ('area' in b) campos.push(['area', umDe(b.area, 'a área', AREAS, { obrigatorio: false })]);
    if ('fase' in b) campos.push(['fase', texto(b.fase, 'a fase', { obrigatorio: false, max: 100 })]);
    if ('comarca' in b) campos.push(['comarca', texto(b.comarca, 'a comarca', { obrigatorio: false, max: 120 })]);
    if ('valorCausa' in b) campos.push(['valor_causa', valor(b.valorCausa)]);
    if ('responsavelId' in b) campos.push(['responsavel_id', uuid(b.responsavelId, 'o responsável')]);
    if ('status' in b) campos.push(['status', umDe(b.status, 'o status', STATUS)]);
    if (campos.length === 0) throw new BadRequestException('Nada para alterar.');

    return this.banco.comEscritorio(ctx, async (c) => {
      const sets = campos.map(([col], i) => `${col} = $${i + 2}`).join(', ');
      const r = await c.query(`update app.processos set ${sets} where id = $1 returning id`, [id, ...campos.map(([, v]) => v)]);
      if (!r.rows[0]) throw new NotFoundException('Processo não encontrado.');
      return { id };
    });
  }
}
