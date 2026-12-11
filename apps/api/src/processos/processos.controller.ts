import { BadRequestException, Body, Controller, Get, HttpCode, Logger, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { AndamentosService } from '../andamentos/andamentos.service.js';
import { BancoService } from '../banco/banco.service.js';
import { emSequencia } from '../sequencia.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { texto, umDe, uuid } from '../validacao.js';
import { conflitos } from '../clientes/contatos.controller.js';

const AREAS = ['civel', 'trabalhista', 'previdenciario', 'tributario', 'criminal', 'familia',
  'consumidor', 'administrativo', 'empresarial', 'outra'] as const;
const STATUS = ['ativo', 'suspenso', 'arquivado'] as const;
const POLOS = ['ativo', 'passivo'] as const;

/** Valida o número CNJ (dígito verificador módulo 97) e devolve os 20 dígitos. */
export function numeroCnj(v: unknown): string {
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

const RISCOS = ['provavel', 'possivel', 'remoto'] as const;
const RITOS = ['comum', 'juizado_especial', 'juizado_fazenda', 'trabalhista', 'penal'] as const;
const TIPOS_CASO = ['judicial', 'consultivo', 'administrativo', 'extrajudicial'] as const;

/** Número interno de caso sem CNJ (segmento 0, que não existe no Judiciário), com dígito verificador. */
function numeroDeCaso(sequencial: number, ano: string): string {
  const nnnnnnn = String(sequencial).padStart(7, '0');
  const dv = 98n - (BigInt(`${nnnnnnn}${ano}0000000` + '00') % 97n);
  return `${nnnnnnn}${String(dv).padStart(2, '0')}${ano}0000000`;
}
export const RESULTADOS = ['procedente', 'parcialmente_procedente', 'improcedente', 'acordo', 'extinto_sem_merito', 'desistencia', 'outro'] as const;

export interface DadosProcesso {
  numero: string; classe: string | null; assunto: string | null; area: string | null; fase: string | null; comarca: string | null;
  responsavel: string; clienteId: string | null; cliente: string | null; polo: string; contraria: string | null;
  valorCausa: number | null; tags: string[]; rito: string; tipoCaso: string;
  /** Acompanhamento de processo de terceiros (backlog 153): sem cliente. */
  acompanhamento: boolean; motivo: string | null;
}

/** Valida os campos do cadastro (tela ou importação). */
export function lerProcesso(b: Record<string, unknown>, usuarioPadrao: string): DadosProcesso {
  const clienteId = uuid(b.clienteId, 'o cliente', { obrigatorio: false });
  const tipoCaso = umDe(b.tipoCaso, 'o tipo de caso', TIPOS_CASO, { obrigatorio: false }) ?? 'judicial';
  const acompanhamento = b.acompanhamento === true || b.acompanhamento === 'true' || b.acompanhamento === 'on';
  if (acompanhamento && tipoCaso !== 'judicial') throw new BadRequestException('Só processos judiciais podem ser acompanhados.');
  return {
    acompanhamento,
    motivo: acompanhamento ? texto(b.motivo, 'o motivo do acompanhamento', { obrigatorio: false, max: 500 }) : null,
    // Caso sem processo judicial (consultivo, administrativo...): o número interno nasce no cadastro.
    numero: tipoCaso === 'judicial' ? numeroCnj(b.numeroCnj) : '',
    tipoCaso,
    rito: umDe(b.rito, 'o rito', RITOS, { obrigatorio: false }) ?? 'comum',
    classe: texto(b.classe, 'a classe', { obrigatorio: false, max: 200 }),
    assunto: texto(b.assunto, 'o assunto', { obrigatorio: false, max: 300 }),
    area: umDe(b.area, 'a área', AREAS, { obrigatorio: false }),
    fase: texto(b.fase, 'a fase', { obrigatorio: false, max: 100 }),
    comarca: texto(b.comarca, 'a comarca', { obrigatorio: false, max: 120 }),
    responsavel: uuid(b.responsavelId, 'o responsável', { obrigatorio: false }) ?? usuarioPadrao,
    clienteId,
    cliente: clienteId || acompanhamento ? null : texto(b.cliente, 'o nome do cliente (ou escolha um cadastrado)', { max: 200 }),
    polo: umDe(typeof b.poloCliente === 'string' ? b.poloCliente.toLowerCase() : b.poloCliente, 'o polo do cliente', POLOS, { obrigatorio: false }) ?? 'ativo',
    contraria: texto(b.parteContraria, 'a parte contrária', { obrigatorio: false, max: 200 }),
    valorCausa: valor(b.valorCausa),
    tags: lerEtiquetas(b.etiquetas),
  };
}

/** Etiquetas: lista ou texto separado por vírgula; minúsculas, sem repetição, até 10. */
function lerEtiquetas(v: unknown): string[] {
  const lista = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[,;]/) : [];
  const limpas = [...new Set(lista.map((t) => t.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean))];
  if (limpas.some((t) => t.length > 40)) throw new BadRequestException('Cada etiqueta pode ter até 40 caracteres.');
  if (limpas.length > 10) throw new BadRequestException('No máximo 10 etiquetas por processo.');
  return limpas;
}

/** Grava processo, cliente (cadastrado ou novo), parte contrária e liga as intimações que já chegaram. */
/**
 * Cadastra o processo e, quando o cliente ainda não existe, cadastra o cliente também. Devolve
 * clienteCriadoId nesse caso: quem importa em lote precisa saber disso para o "desfazer" não
 * deixar atrás um cliente que só nasceu por causa da importação.
 */
export async function inserirProcesso(c: pg.PoolClient, d: DadosProcesso, origem: 'manual' | 'csv' | 'oab'): Promise<{ id: string; clienteCriadoId?: string }> {
  if (d.tipoCaso !== 'judicial') {
    if (!d.classe && !d.assunto) throw new BadRequestException('Descreva o caso (assunto ou tipo de serviço).');
    const ano = (await c.query<{ ano: string }>(
      `select to_char(now() at time zone fuso_horario, 'YYYY') ano from app.escritorios where id = app.tenant_atual()`)).rows[0]!.ano;
    const ultimo = (await c.query<{ n: number }>(
      `select coalesce(max(substr(numero_cnj, 1, 7)::int), 0)::int n from app.processos
        where substr(numero_cnj, 14, 1) = '0' and substr(numero_cnj, 10, 4) = $1`, [ano])).rows[0]!.n;
    d.numero = numeroDeCaso(ultimo + 1, ano);
  }
  const tribunal = d.tipoCaso === 'judicial' ? await c.query<{ id: number }>(
    'select id from ref.tribunais where segmento_j = $1 and codigo_tr = $2', [d.numero.slice(13, 14), d.numero.slice(14, 16)]) : { rows: [] };
  const { rows } = await c.query<{ id: string }>(
    `insert into app.processos (numero_cnj, tribunal_id, classe, assunto, area, fase, valor_causa,
                                responsavel_id, comarca, tags, origem, criado_por, rito, tipo_caso, monitorado, vinculo, motivo_acompanhamento)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, app.usuario_atual(), $12, $13, $14, $15, $16) returning id`,
    [d.numero, tribunal.rows[0]?.id ?? null, d.classe, d.assunto, d.area, d.fase, d.valorCausa, d.responsavel, d.comarca, d.tags, origem,
      d.rito, d.tipoCaso, d.tipoCaso === 'judicial', d.acompanhamento ? 'acompanhamento' : 'carteira', d.motivo]);
  const id = rows[0]!.id;
  if (d.acompanhamento && !d.clienteId && !d.cliente) {
    // Acompanhamento: sem cliente. As partes chegam da consulta pública do tribunal (ou são cadastradas à mão).
    if (d.contraria) await c.query('insert into app.processo_partes (processo_id, nome, polo, eh_cliente) values ($1, $2, $3, false)', [id, d.contraria, 'passivo']);
    return { id };
  }
  const cadastrado = d.clienteId
    ? (await c.query<{ id: string; nome: string }>('select id, nome from app.pessoas where id = $1 and eh_cliente', [d.clienteId])).rows[0]
    : undefined;
  if (d.clienteId && !cadastrado) throw new NotFoundException('Cliente não encontrado.');
  const pessoa = cadastrado ? { rows: [{ ...cadastrado, nasceu_aqui: false }] } : await c.query<{ id: string; nasceu_aqui: boolean }>(
    `with existente as (select id from app.pessoas where lower(nome) = lower($1) and eh_cliente and excluido_em is null limit 1),
          nova as (insert into app.pessoas (tipo, nome, eh_cliente)
                   select $2, $1, true where not exists (select 1 from existente) returning id)
     select id, false nasceu_aqui from existente union all select id, true nasceu_aqui from nova`,
    [d.cliente, /\b(ltda|s\.?a\.?|eireli|me|epp)\b/i.test(d.cliente!) ? 'juridica' : 'fisica']);
  const clienteCriadoId = pessoa.rows[0]!.nasceu_aqui ? pessoa.rows[0]!.id : undefined;
  await c.query(
    'insert into app.processo_partes (processo_id, pessoa_id, nome, polo, eh_cliente) values ($1, $2, $3, $4, true)',
    [id, pessoa.rows[0]!.id, cadastrado?.nome ?? d.cliente, d.polo]);
  // Intimações que já chegaram para este número (ex.: capturadas no DJEN antes do cadastro).
  await c.query(
    `update app.intimacoes set processo_id = $1, criterio_match = case when criterio_match = 'incerto' then 'cnj_carteira' else criterio_match end,
            status = case when status = 'verificar' then 'pendente' else status end
      where processo_id is null and numero_cnj = $2 and status in ('pendente', 'verificar')`, [id, d.numero]);
  if (d.contraria) {
    await c.query('insert into app.processo_partes (processo_id, nome, polo, eh_cliente) values ($1, $2, $3, false)',
      [id, d.contraria, d.polo === 'ativo' ? 'passivo' : 'ativo']);
  }
  return clienteCriadoId ? { id, clienteCriadoId } : { id };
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
  async listar(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const termo = q.busca?.trim() ? q.busca.trim() : null;
    const digitos = termo ? termo.replace(/\D/g, '') : '';
    const status = q.status === 'todos' ? null : umDe(q.status, 'a situação', STATUS, { obrigatorio: false }) ?? 'ativo';
    const etiqueta = q.etiqueta?.trim() || null;
    const area = umDe(q.area, 'a área', AREAS, { obrigatorio: false });
    const responsavel = uuid(q.responsavelId, 'o responsável', { obrigatorio: false });
    const risco = umDe(q.risco, 'o risco', RISCOS, { obrigatorio: false });
    // Carteira (padrão), só os acompanhados (backlog 153) ou todos.
    const vinculo = q.vinculo === 'todos' ? null : q.vinculo === 'acompanhamento' ? 'acompanhamento' : 'carteira';
    return this.banco.comEscritorio(ctx, async (c) => {
      const { rows } = await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.area, pr.fase, pr.status, pr.vinculo, pr.motivo_acompanhamento,
                pr.sigiloso_interno, t.sigla tribunal, u.nome responsavel, pr.tags, pr.risco, pr.resultado, pr.comarca,
                (select string_agg(pp.nome, ', ') from app.processo_partes pp
                  where pp.processo_id = pr.id and pp.eh_cliente) clientes,
                (select count(*)::int from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') prazos_abertos,
                (select min(p.data_vencimento) from app.prazos p where p.processo_id = pr.id and p.status = 'aberto') proximo_vencimento
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where pr.excluido_em is null
            and ($1::text is null
                 or ($2 <> '' and pr.numero_cnj like '%' || $2 || '%')
                 or pr.classe ilike '%' || $1 || '%'
                 or exists (select 1 from app.processo_partes pp
                             where pp.processo_id = pr.id and pp.nome ilike '%' || $1 || '%'))
            and ($3::app.status_processo is null or pr.status = $3)
            and ($4::text is null or $4 = any(pr.tags))
            and ($5::app.area_direito is null or pr.area = $5)
            and ($6::uuid is null or pr.responsavel_id = $6)
            and ($7::text is null or pr.risco = $7)
            and ($8::text is null or pr.vinculo = $8)
          order by proximo_vencimento nulls last, pr.criado_em desc
          limit 300`,
        [termo, digitos, status, etiqueta, area, responsavel, risco, vinculo],
      );
      return rows;
    });
  }

  /**
   * Cadastro pelo número (backlog 152): antes de salvar, mostra o que o DataJud e a consulta pública do
   * tribunal trazem (classe, assunto, vara, juiz, valor e partes), para a pessoa conferir e completar.
   */
  @Get('consulta-numero')
  async consultaNumero(@Contexto() ctx: ContextoRequisicao, @Query('numero') n?: string) {
    const numero = numeroCnj(n);
    const sigla = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ sigla: string }>(
      'select sigla from ref.tribunais where segmento_j = $1 and codigo_tr = $2', [numero.slice(13, 14), numero.slice(14, 16)])).rows[0]?.sigla ?? null);
    const ja = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rows[0]?.id ?? null);
    return { numero, tribunal: sigla, jaCadastrado: ja, ...(await this.andamentos.previa(numero, sigla)) };
  }

  /** Cadastro manual de processo, com cliente e parte contrária. */
  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dados = lerProcesso(b, ctx.usuarioId);
    const criado = await this.banco.comEscritorio(ctx, (c) => inserirProcesso(c, dados, 'manual'));
    // Classe, assunto, órgão e andamentos chegam do DataJud em segundo plano, sem segurar o cadastro.
    if (dados.tipoCaso === 'judicial') this.andamentos.atualizar(criado.id).catch((erro) => this.log.error(`DataJud: ${(erro as Error).message}`));
    return criado;
  }

  /**
   * Importação em lote (backlog 32 e 33): linhas vindas da carteira da OAB ou de planilha.
   * simular=true só valida. Cada linha é independente: as válidas entram, as outras voltam com o erro.
   */
  @Post('importar')
  @HttpCode(200)
  async importar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const linhas = Array.isArray(b.linhas) ? b.linhas : [];
    if (!linhas.length) throw new BadRequestException('Nada para importar.');
    if (linhas.length > 500) throw new BadRequestException('No máximo 500 processos por vez.');
    const simular = b.simular === true;
    const origem = b.origem === 'oab' ? 'oab' : 'csv';
    const resultados: { linha: number; numeroCnj: string; ok: boolean; erro?: string; id?: string }[] = [];
    const criados: string[] = [];
    await this.banco.comEscritorio(ctx, async (c) => {
      const usuarios = (await c.query<{ id: string; nome: string; email: string }>('select id, nome, email from app.usuarios where ativo')).rows;
      const vistos = new Set<string>();
      for (const [i, bruto] of linhas.entries()) {
        const l = (bruto ?? {}) as Record<string, unknown>;
        const numeroTexto = String(l.numeroCnj ?? '');
        try {
          // Responsável pode vir como e-mail ou nome (planilha).
          const resp = typeof l.responsavel === 'string' && l.responsavel.trim()
            ? usuarios.find((u) => u.email.toLowerCase() === String(l.responsavel).trim().toLowerCase()
                || u.nome.toLowerCase() === String(l.responsavel).trim().toLowerCase())
            : undefined;
          if (typeof l.responsavel === 'string' && l.responsavel.trim() && !resp) throw new BadRequestException(`responsável "${l.responsavel}" não encontrado na equipe`);
          const dados = lerProcesso({ ...l, responsavelId: resp?.id ?? l.responsavelId }, ctx.usuarioId);
          if (vistos.has(dados.numero)) throw new BadRequestException('número repetido nesta importação');
          vistos.add(dados.numero);
          if ((await c.query('select 1 from app.processos where numero_cnj = $1', [dados.numero])).rowCount) {
            throw new BadRequestException('já está cadastrado');
          }
          if (simular) {
            resultados.push({ linha: i + 1, numeroCnj: dados.numero, ok: true });
            continue;
          }
          await c.query('savepoint linha');
          try {
            const r = await inserirProcesso(c, dados, origem);
            await c.query('release savepoint linha');
            criados.push(r.id);
            resultados.push({ linha: i + 1, numeroCnj: dados.numero, ok: true, id: r.id });
          } catch (erro) {
            await c.query('rollback to savepoint linha');
            throw erro;
          }
        } catch (erro) {
          const msg = (erro as { response?: { message?: string } }).response?.message ?? (erro as Error).message;
          resultados.push({ linha: i + 1, numeroCnj: numeroTexto, ok: false, erro: String(msg) });
        }
      }
    });
    // DataJud em segundo plano, um processo por vez (o CNJ limita a taxa).
    void (async () => {
      for (const id of criados) {
        await this.andamentos.atualizar(id).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return { simulado: simular, importados: criados.length, erros: resultados.filter((r) => !r.ok).length, resultados };
  }

  /** Ficha completa do processo. */
  @Get(':id')
  async ficha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      // Processo aberto na auditoria (backlog 272): base do alerta de muitos processos em pouco tempo.
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)', ['processo_aberto', { processo_id: id }]);
      const proc = await c.query(
        `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.assunto, pr.area, pr.fase,
                pr.valor_causa, pr.status, pr.sigiloso_interno, pr.responsavel_id, pr.tribunal_id, pr.comarca_id,
                pr.orgao_julgador, pr.juiz, pr.comarca, pr.rito, pr.tipo_caso, pr.resumo_ia, pr.resumo_ia_em, app.ia_configurada() ia_ligada, pr.origem, pr.origem_campos, pr.tags, pr.resultado, pr.encerrado_em::text encerrado_em, pr.arquivo_morto_em::text arquivo_morto_em,
                pr.motivo_encerramento, pr.risco, pr.valor_provisionado, pr.chance_exito, pr.vinculo, pr.motivo_acompanhamento,
                pr.consulta_publica_em, pr.consulta_publica_resultado, pr.criado_em, pr.ultima_movimentacao_em, pr.proximo_passo_cliente,
                -- atualizado_em é a referência do aviso "outra pessoa alterou este processo" (457):
                -- sem ele aqui, a tela abria sem referência e o aviso nunca aparecia.
                pr.atualizado_em,
                pr.andamentos_consultados_em, pr.andamentos_resultado, t.sigla tribunal, u.nome responsavel,
                (select quantidade from app.andamentos_compactados ac where ac.processo_id = pr.id) andamentos_compactados
           from app.processos pr
           left join ref.tribunais t on t.id = pr.tribunal_id
           left join app.usuarios u on u.id = pr.responsavel_id
          where pr.id = $1 and pr.excluido_em is null`,
        [id],
      );
      if (!proc.rows[0]) throw new NotFoundException('Processo não encontrado.');

      const [partes, prazos, tarefas, andamentos, intimacoes, documentos, notas, eventos, relacionados, acessos] = await emSequencia([
        () => c.query(`select pp.id, pp.nome, pp.polo, pp.eh_cliente, pp.pessoa_id, pe.whatsapp from app.processo_partes pp
          left join app.pessoas pe on pe.id = pp.pessoa_id where pp.processo_id = $1 order by pp.eh_cliente desc, pp.polo`, [id]),
        () => c.query(
          `select p.id, p.descricao, p.quantidade, p.unidade, p.em_dobro, p.data_publicacao, p.data_inicio_contagem,
                  p.data_vencimento, p.hora_vencimento::text hora_vencimento, p.status, p.justificativa_baixa, p.baixado_em, p.memoria_calculo,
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
        // Andamentos compactados (processo arquivado há anos, backlog 130) aparecem junto, normalmente.
        () => c.query(
          `select id, data_hora, descricao, complemento, eh_decisao from (
             select id, data_hora, descricao, complemento, eh_decisao from app.andamentos where processo_id = $1
             union all
             select (e->>'id')::uuid, (e->>'data_hora')::timestamptz, e->>'descricao', e->>'complemento', (e->>'eh_decisao')::boolean
               from app.andamentos_compactados ac cross join jsonb_array_elements(ac.dados) e where ac.processo_id = $1
           ) a order by data_hora desc limit 200`, [id]),
        () => c.query('select id, data_disponibilizacao, tipo_comunicacao, status, left(teor, 160) resumo from app.intimacoes where processo_id = $1 order by data_disponibilizacao desc', [id]),
        () => c.query(
          `select d.id, d.compartilhar_cliente, d.tipo, d.nome_arquivo, d.descricao, d.mime_type, d.tamanho_bytes, d.criado_em, u.nome enviado_por,
                  (select json_build_object('id', a.id, 'status', a.status, 'provedor', a.provedor, 'signatarios', a.signatarios, 'documento_assinado_id', a.documento_assinado_id)
                     from app.assinaturas a where a.documento_id = d.id and a.status <> 'cancelado' order by a.criado_em desc limit 1) assinatura
             from app.documentos d join app.usuarios u on u.id = d.enviado_por
            where d.processo_id = $1 and d.excluido_em is null order by d.criado_em desc`, [id]),
        () => c.query(
          `select cm.id, cm.corpo, cm.criado_em, u.nome autor from app.comentarios cm join app.usuarios u on u.id = cm.autor_id
            where cm.processo_id = $1 order by cm.criado_em desc`, [id]),
        () => c.query(
          `select ev.id, ev.tipo, ev.titulo, ev.inicio, ev.cancelado_em from app.eventos ev where ev.processo_id = $1 order by ev.inicio desc`, [id]),
        () => c.query(
          `select r.tipo, o.id, app.cnj_formatar(o.numero_cnj) numero_cnj, o.classe, o.status, r.processo_id = $1 direto
             from app.processo_relacoes r join app.processos o on o.id = case when r.processo_id = $1 then r.relacionado_id else r.processo_id end
            where r.processo_id = $1 or r.relacionado_id = $1`, [id]),
        () => c.query(
          `select a.usuario_id id, u.nome from app.processo_acessos a join app.usuarios u on u.id = a.usuario_id where a.processo_id = $1 order by u.nome`, [id]),
      ]);
      // Envolvidos (advogado da outra parte, perito, testemunha...) e conflito de interesses (backlog 25 e 30).
      const envolvidos = (await c.query(
        `select pc.pessoa_id id, pe.nome, pc.papel, pc.observacao, pe.oab, pe.telefone, pe.email
           from app.processo_contatos pc join app.pessoas pe on pe.id = pc.pessoa_id where pc.processo_id = $1 order by pc.papel, pe.nome`, [id])).rows;
      const conflito: { parte: string; clientes: { id: string; nome: string }[] }[] = [];
      for (const pt of partes.rows as { nome: string; eh_cliente: boolean; polo: string; pessoa_id: string | null }[]) {
        if (pt.eh_cliente || pt.polo === 'terceiro') continue;
        const doc = (await c.query<{ documento: string | null }>('select documento from app.processo_partes where processo_id = $1 and nome = $2 limit 1', [id, pt.nome])).rows[0]?.documento ?? null;
        const r = await conflitos(c, pt.nome, doc, id);
        if (r.clientes.length) conflito.push({ parte: pt.nome, clientes: r.clientes.map((x) => ({ id: x.id, nome: x.nome })) });
      }
      return { ...proc.rows[0], envolvidos, conflito, partes: partes.rows, prazos: prazos.rows, tarefas: tarefas.rows, andamentos: andamentos.rows, intimacoes: intimacoes.rows, documentos: documentos.rows,
        notas: notas.rows, eventos: eventos.rows, relacionados: relacionados.rows, acessos: acessos.rows };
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
    if ('proximoPassoCliente' in b) campos.push(['proximo_passo_cliente', texto(b.proximoPassoCliente, 'o próximo passo para o cliente', { obrigatorio: false, max: 500 })]);
    if ('comarca' in b) campos.push(['comarca', texto(b.comarca, 'a comarca', { obrigatorio: false, max: 120 })]);
    if ('orgaoJulgador' in b) campos.push(['orgao_julgador', texto(b.orgaoJulgador, 'a vara', { obrigatorio: false, max: 200 })]);
    if ('juiz' in b) campos.push(['juiz', texto(b.juiz, 'o juiz', { obrigatorio: false, max: 200 })]);
    if ('rito' in b) campos.push(['rito', umDe(b.rito, 'o rito', RITOS)]);
    if ('etiquetas' in b) campos.push(['tags', lerEtiquetas(b.etiquetas)]);
    if ('risco' in b) campos.push(['risco', umDe(b.risco, 'o risco', RISCOS, { obrigatorio: false })]);
    if ('chanceExito' in b) {
      const ch = b.chanceExito === '' || b.chanceExito === null ? null : Number(b.chanceExito);
      if (ch !== null && (!Number.isInteger(ch) || ch < 0 || ch > 100)) throw new BadRequestException('Chance de êxito de 0 a 100%.');
      campos.push(['chance_exito', ch]);
    }
    if ('vinculo' in b) campos.push(['vinculo', umDe(b.vinculo, 'o vínculo', ['carteira', 'acompanhamento'] as const)]);
    if ('valorProvisionado' in b) campos.push(['valor_provisionado', valor(b.valorProvisionado)]);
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
