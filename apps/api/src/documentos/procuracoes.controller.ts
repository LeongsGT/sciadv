import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';

/**
 * Procurações, substabelecimentos e validade de documento (backlog 421 e 432).
 *
 * Duas perguntas que o escritório fazia de cabeça e errava: "temos poderes neste processo?" e
 * "este documento ainda vale?". A primeira só se responde se o sistema souber o que é procuração
 * geral do cliente e o que é procuração restrita a processos; a segunda, se alguém avisar antes de
 * vencer — depois de vencido, o aviso é só a notícia do prejuízo.
 *
 * Duas decisões ficam registradas aqui, porque mudam o que a tela mostra:
 *
 * 1. O estado 'vencida' existe na tabela, mas nada aqui muda estado sozinho. Quem está vencida é
 *    calculado na consulta, por `valida_ate < hoje`, e vem no campo `vencida` de cada procuração.
 *    Gatilho que reescreve estado no meio da noite tira do advogado a chance de dizer "esta foi
 *    prorrogada" e apaga o motivo pelo qual a procuração saiu de vigente. Quem quiser marcar
 *    'vencida' marca pelo PATCH, de propósito.
 * 2. Procuração revogada (ou vencida) não se substabelece: quem não tem poderes não os passa
 *    adiante. O pedido é recusado com essa explicação, e não aceito como rascunho.
 */

/** Os poderes gerais: a cláusula ad judicia e o que é praxe constar junto dela. */
const PODERES_GERAIS = [
  { codigo: 'ad_judicia', rotulo: 'Representar em juízo (cláusula ad judicia)', base: 'art. 105 do CPC',
    explicacao: 'Habilita a praticar todos os atos do processo, menos os poderes especiais abaixo.' },
  { codigo: 'ad_judicia_et_extra', rotulo: 'Representar também fora do processo (ad judicia et extra)', base: 'praxe',
    explicacao: 'Repartições públicas, cartórios, bancos. Não vem do art. 105: é cláusula de uso comum.' },
  { codigo: 'substabelecer', rotulo: 'Substabelecer, com ou sem reserva de poderes', base: 'praxe',
    explicacao: 'O CPC não exige cláusula específica para substabelecer, mas a praxe é fazê-la constar.' },
] as const;

/**
 * Os poderes especiais do art. 105 do CPC, na ordem do artigo. É a falta de um deles que invalida
 * o ato praticado — por isso ficam em lista própria, e não misturados na cláusula geral.
 */
const PODERES_ESPECIAIS = [
  { codigo: 'receber_citacao', rotulo: 'Receber citação' },
  { codigo: 'confessar', rotulo: 'Confessar' },
  { codigo: 'reconhecer_procedencia', rotulo: 'Reconhecer a procedência do pedido' },
  { codigo: 'transigir', rotulo: 'Transigir' },
  { codigo: 'desistir', rotulo: 'Desistir' },
  { codigo: 'renunciar_direito', rotulo: 'Renunciar ao direito sobre o qual se funda a ação' },
  { codigo: 'receber', rotulo: 'Receber' },
  { codigo: 'dar_quitacao', rotulo: 'Dar quitação' },
  { codigo: 'firmar_compromisso', rotulo: 'Firmar compromisso' },
  { codigo: 'declarar_hipossuficiencia', rotulo: 'Assinar declaração de hipossuficiência econômica' },
] as const;

const CODIGOS_PODER: string[] = [...PODERES_GERAIS.map((p) => p.codigo), ...PODERES_ESPECIAIS.map((p) => p.codigo)];

const ESTADOS = ['rascunho', 'aguardando_assinatura', 'vigente', 'revogada', 'vencida', 'substituida'] as const;
/**
 * O nome de quem outorga. A coluna exige de 3 a 200 caracteres, e o helper de texto só impõe o
 * máximo: sem este mínimo, um nome de uma letra chega ao banco e volta como erro cru.
 */
function nomeDeOutorgante(v: unknown): string | null {
  const nome = texto(v, 'o nome de quem outorga', { obrigatorio: false, max: 200 });
  if (nome && nome.trim().length < 3) {
    throw new BadRequestException('O nome de quem outorga a procuração precisa de ao menos 3 letras.');
  }
  return nome;
}

/** Estados que o PATCH aceita: para revogar existe o endpoint próprio, que exige motivo. */
const ESTADOS_EDITAVEIS = ['rascunho', 'aguardando_assinatura', 'vigente', 'vencida', 'substituida'] as const;
const ABRANGENCIAS = ['geral', 'processos'] as const;

/** Vigente de verdade: o estado diz vigente e a validade (quando há) ainda não passou. */
const VIGENTE_DE_FATO = `(q.estado = 'vigente' and (q.valida_ate is null or q.valida_ate >= current_date))`;

/** As colunas de uma procuração como a tela lê, com o "está vencida" calculado. */
const COLUNAS = `q.id, q.especie, q.pessoa_id, q.outorgante_nome, q.origem_id, q.com_reserva, q.outorgados,
  q.poderes, q.poderes_texto, q.abrangencia, q.assinada_em, q.valida_ate, q.documento_id, q.estado,
  q.revogada_em, q.revogacao_motivo, q.observacao, q.criado_em,
  (q.valida_ate is not null and q.valida_ate < current_date) vencida,
  ${VIGENTE_DE_FATO} vale_hoje,
  case when q.valida_ate is null then null else q.valida_ate - current_date end dias_para_vencer,
  coalesce(pe.nome, q.outorgante_nome) outorgante,
  (select count(*)::int from app.procuracao_processos pp where pp.procuracao_id = q.id) processos_vinculados`;

/** Lê e confere a lista de outorgados: quem recebe os poderes, nomeado. */
function lerOutorgados(v: unknown, obrigatorio: boolean): string | null {
  if (v === undefined || v === null) {
    if (obrigatorio) throw new BadRequestException('Diga para quem vão os poderes (os outorgados).');
    return null;
  }
  if (!Array.isArray(v) || v.length === 0) throw new BadRequestException('Diga para quem vão os poderes (os outorgados).');
  if (v.length > 20) throw new BadRequestException('No máximo 20 outorgados por procuração.');
  const lista = v.map((item, i) => {
    if (typeof item !== 'object' || item === null) throw new BadRequestException(`O ${i + 1}º outorgado está sem nome.`);
    const o = item as Record<string, unknown>;
    return {
      nome: texto(o.nome, `o nome do ${i + 1}º outorgado`, { max: 200 })!,
      oab: texto(o.oab, 'a OAB', { obrigatorio: false, max: 20 }),
      uf: texto(o.uf, 'a UF da OAB', { obrigatorio: false, max: 2 }),
      usuarioId: uuid(o.usuarioId, 'o advogado da equipe', { obrigatorio: false }),
    };
  });
  return JSON.stringify(lista);
}

/** Lê a lista de poderes por código, recusando o que o sistema não conhece. */
function lerPoderes(v: unknown, obrigatorio: boolean): string[] | null {
  if (v === undefined || v === null) {
    if (obrigatorio) throw new BadRequestException('Escolha os poderes da procuração.');
    return null;
  }
  if (!Array.isArray(v)) throw new BadRequestException('Os poderes devem vir em lista.');
  const codigos = [...new Set(v.map((x) => texto(x, 'o poder', { max: 60 })!))];
  const estranho = codigos.find((x) => !CODIGOS_PODER.includes(x));
  if (estranho) throw new BadRequestException(`Poder desconhecido: ${estranho}. Veja a lista em "poderes".`);
  return codigos;
}

const nDias = (v: unknown, padrao: number) => Math.min(365, Math.max(1, Number(v) || padrao));

/**
 * Avisa antes de vencer: procuração vigente e documento com validade chegando (backlog 421 e 432).
 *
 * Mesmo desenho do aviso do cofre: um insert por família de coisa que vence, nível alto a 7 dias e
 * médio a 30, chave de dedução composta com a data e a faixa, e `on conflict do nothing`. Rodar
 * duas vezes no mesmo dia não cria alerta repetido, e isso é o que torna seguro chamá-la pelo
 * vigia a cada volta.
 */
@Injectable()
export class ProcuracoesService {
  constructor(private readonly banco: BancoService) {}

  /**
   * Cria os alertas de validade e devolve quantos criou.
   *
   * Sem cliente, roda como sistema e atravessa os escritórios (é como o vigia chama). Com cliente,
   * roda no contexto de quem pediu — é o "avisar agora" da tela, limitado ao escritório pela RLS.
   */
  async avisarVencimentos(cliente?: pg.PoolClient): Promise<number> {
    const trabalho = async (c: pg.PoolClient) => {
      const faixa = (campo: string) => `case when ${campo} <= current_date + 7 then '7' else '30' end`;

      const procuracoes = (await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
         select q.escritorio_id, u.id, (case when q.valida_ate <= current_date + 7 then 'alto' else 'medio' end)::app.nivel_alerta,
                'procuracao_vencendo',
                left('Procuração de ' || coalesce(pe.nome, q.outorgante_nome, 'cliente sem nome')
                     || ' vence em ' || (q.valida_ate - current_date) || ' dia(s)', 200),
                'Peça a procuração nova antes do vencimento: depois dele, o ato praticado pode ser questionado.',
                'procuracao_vencendo:' || q.id || ':' || q.valida_ate || ':' || ${faixa('q.valida_ate')}
           from app.procuracoes q
           left join app.pessoas pe on pe.escritorio_id = q.escritorio_id and pe.id = q.pessoa_id
           join app.usuarios u on u.escritorio_id = q.escritorio_id and u.ativo and u.papel = 'socio_admin'
          where q.estado = 'vigente' and q.valida_ate between current_date and current_date + 30
         on conflict do nothing`)).rowCount ?? 0;

      const documentos = (await c.query(
        `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup, processo_id)
         select d.escritorio_id, u.id, (case when d.valido_ate <= current_date + 7 then 'alto' else 'medio' end)::app.nivel_alerta,
                'documento_vencendo',
                left('Documento "' || coalesce(d.descricao, d.nome_arquivo) || '" vence em ' || (d.valido_ate - current_date) || ' dia(s)', 200),
                'Peça a via nova antes de precisar dela: certidão e documento vencidos não servem para instruir o processo.',
                'documento_vencendo:' || d.id || ':' || d.valido_ate || ':' || ${faixa('d.valido_ate')},
                d.processo_id
           from app.documentos d
           join app.usuarios u on u.escritorio_id = d.escritorio_id and u.ativo and u.papel = 'socio_admin'
          where d.excluido_em is null and d.valido_ate between current_date and current_date + 30
            and (d.validade_avisada_em is null or d.validade_avisada_em < current_date)
         on conflict do nothing`)).rowCount ?? 0;

      // Marca o documento como avisado hoje: na volta seguinte ele sai da varredura, mesmo que o
      // alerta já tenha sido lido e apagado da caixa de quem recebeu.
      await c.query(
        `update app.documentos set validade_avisada_em = current_date
          where excluido_em is null and valido_ate between current_date and current_date + 30
            and (validade_avisada_em is null or validade_avisada_em < current_date)`);

      return procuracoes + documentos;
    };
    return cliente ? trabalho(cliente) : this.banco.comoSistema(trabalho);
  }
}

@Controller()
@UseGuards(ContextoGuard)
export class ProcuracoesController {
  constructor(private readonly banco: BancoService, private readonly procuracoes: ProcuracoesService) {}

  /**
   * A lista de poderes que o sistema conhece, separada em gerais e especiais (backlog 421).
   *
   * A separação não é enfeite: o que a cláusula geral não cobre precisa de poder especial escrito,
   * e é a falta dele que invalida o ato. A lista dos especiais é a do art. 105 do CPC, inteira; a
   * dos gerais tem a cláusula ad judicia e duas de praxe, marcadas como praxe. Não é lista
   * exaustiva de tudo que uma procuração pode conter — o texto livre em `poderesTexto` existe
   * justamente para o que o escritório escreve à mão.
   */
  @Get('poderes')
  poderes() {
    return {
      exaustiva: false,
      observacao: 'Os especiais são os do art. 105 do CPC. Poder que não está aqui vai no texto livre da procuração.',
      gerais: PODERES_GERAIS.map((p) => ({ ...p, grupo: 'geral' })),
      especiais: PODERES_ESPECIAIS.map((p) => ({
        ...p, grupo: 'especial', base: 'art. 105 do CPC',
        explicacao: 'Precisa de cláusula específica: sem ela, o ato praticado pode ser desfeito.',
      })),
    };
  }

  /** As procurações do escritório, com filtro por cliente, estado e o que vence em N dias. */
  @Get('procuracoes')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query() q: Record<string, string | undefined>) {
    const pessoaId = uuid(q.pessoaId, 'o cliente', { obrigatorio: false });
    const estado = umDe(q.estado, 'o estado', ESTADOS, { obrigatorio: false });
    const especie = umDe(q.especie, 'a espécie', ['procuracao', 'substabelecimento'] as const, { obrigatorio: false });
    const processoId = uuid(q.processoId, 'o processo', { obrigatorio: false });
    const vencendoEm = q.vencendoEm === undefined || q.vencendoEm === '' ? null : nDias(q.vencendoEm, 30);
    return this.banco.comEscritorio(ctx, async (c) => ({
      vencendoEm,
      procuracoes: (await c.query(
        `select ${COLUNAS} from app.procuracoes q
           left join app.pessoas pe on pe.id = q.pessoa_id
          where ($1::uuid is null or q.pessoa_id = $1)
            and ($2::text is null or q.estado = $2)
            and ($3::text is null or q.especie = $3)
            and ($4::int is null or (q.valida_ate is not null and q.valida_ate <= current_date + $4))
            and ($5::uuid is null or exists (select 1 from app.procuracao_processos pp
                                              where pp.procuracao_id = q.id and pp.processo_id = $5))
          order by q.estado = 'vigente' desc, q.valida_ate nulls last, q.criado_em desc
          limit 300`, [pessoaId, estado, especie, vencendoEm, processoId])).rows,
    }));
  }

  /**
   * O painel do item 421: processo por processo, se há procuração que o cubra.
   *
   * Cobertura direta é a procuração vinculada ao processo; cobertura geral é a procuração do cliente
   * do processo com abrangência 'geral' — essa vale sem vínculo nenhum, e é por isso que o painel
   * não pode se resumir à tabela de vínculos. Quem é o cliente do processo sai das partes marcadas
   * com `eh_cliente`. Só processos da carteira: no acompanhamento o escritório não atua.
   */
  @Get('o-que-falta')
  async oQueFalta(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const prazo = nDias(dias, 30);
    return this.banco.comEscritorio(ctx, async (c) => {
      const processos = (await c.query<{
        id: string; numero: string; classe: string | null; clientes: string | null;
        cobertura: string | null; vence_em: string | null; vencendo: boolean; procuracao_id: string | null;
      }>(
        `with cliente as (
           select pp.processo_id, pp.pessoa_id, pp.nome
             from app.processo_partes pp where pp.eh_cliente
         ),
         cobertura as (
           -- Direta: procuração juntada ou vinculada àquele processo.
           select v.processo_id, q.id procuracao_id, 'direta' origem, q.valida_ate
             from app.procuracao_processos v
             join app.procuracoes q on q.id = v.procuracao_id
            where ${VIGENTE_DE_FATO}
           union all
           -- Geral: a procuração do cliente do processo, que vale para todos os casos dele.
           select cl.processo_id, q.id, 'geral', q.valida_ate
             from cliente cl
             join app.procuracoes q on q.pessoa_id = cl.pessoa_id and q.abrangencia = 'geral'
            where cl.pessoa_id is not null and ${VIGENTE_DE_FATO}
         )
         select p.id, app.cnj_formatar(p.numero_cnj) numero, p.classe,
                (select string_agg(cl.nome, ', ') from cliente cl where cl.processo_id = p.id) clientes,
                melhor.origem cobertura, melhor.valida_ate::text vence_em, melhor.procuracao_id,
                (melhor.valida_ate is not null and melhor.valida_ate <= current_date + $1::int) vencendo
           from app.processos p
           left join lateral (
             -- A melhor cobertura é a que dura mais: é dela que depende a próxima data a vigiar.
             select cb.* from cobertura cb where cb.processo_id = p.id
              order by cb.valida_ate is null desc, cb.valida_ate desc limit 1
           ) melhor on true
          where p.vinculo = 'carteira' and p.status <> 'arquivado' and p.arquivo_morto_em is null
          order by melhor.procuracao_id is null desc, melhor.valida_ate nulls last, p.numero_cnj
          limit 500`, [prazo])).rows;

      const semProcuracao = processos.filter((p) => !p.procuracao_id);
      const vencendo = processos.filter((p) => p.procuracao_id && p.vencendo);
      return {
        dias: prazo,
        resumo: {
          processos: processos.length,
          cobertos: processos.length - semProcuracao.length,
          semProcuracao: semProcuracao.length,
          cobertosPorProcuracaoGeral: processos.filter((p) => p.cobertura === 'geral').length,
          vencendo: vencendo.length,
        },
        // A lista que faz o escritório agir hoje.
        semProcuracao,
        vencendo,
        processos,
      };
    });
  }

  /** Uma procuração, com os processos em que vale e os substabelecimentos que dela saíram. */
  @Get('procuracoes/:id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const procuracao = (await c.query(
        `select ${COLUNAS} from app.procuracoes q left join app.pessoas pe on pe.id = q.pessoa_id
          where q.id = $1 limit 1`, [id])).rows[0];
      if (!procuracao) throw new NotFoundException('Procuração não encontrada.');
      const processos = (await c.query(
        `select pp.processo_id, app.cnj_formatar(p.numero_cnj) numero, p.classe, pp.juntada_em, pp.documento_id
           from app.procuracao_processos pp join app.processos p on p.id = pp.processo_id
          where pp.procuracao_id = $1 order by p.numero_cnj limit 200`, [id])).rows;
      const derivados = (await c.query(
        `select q.id, q.com_reserva, q.estado, q.outorgados, q.assinada_em,
                (q.valida_ate is not null and q.valida_ate < current_date) vencida
           from app.procuracoes q where q.origem_id = $1 order by q.criado_em limit 100`, [id])).rows;
      return { ...procuracao, processos, substabelecimentos: derivados };
    });
  }

  /** Cadastra uma procuração. Substabelecimento não entra por aqui: tem endpoint próprio. */
  @Post('procuracoes')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    const outorganteNome = nomeDeOutorgante(b.outorganteNome);
    if (!pessoaId && !outorganteNome) throw new BadRequestException('Diga quem outorga a procuração: o cliente cadastrado ou o nome.');
    const assinadaEm = lerData(b.assinadaEm, 'a data da assinatura', { obrigatorio: false });
    const validaAte = lerData(b.validaAte, 'a validade', { obrigatorio: false });
    if (assinadaEm && validaAte && validaAte < assinadaEm) throw new BadRequestException('A validade não pode ser anterior à assinatura.');
    const valores = [
      pessoaId, outorganteNome, lerOutorgados(b.outorgados, true), lerPoderes(b.poderes, true),
      texto(b.poderesTexto, 'o texto dos poderes', { obrigatorio: false, max: 4000 }),
      umDe(b.abrangencia, 'a abrangência', ABRANGENCIAS) ?? 'geral',
      assinadaEm, validaAte, uuid(b.documentoId, 'o documento assinado', { obrigatorio: false }),
      umDe(b.estado, 'o estado', ['rascunho', 'aguardando_assinatura', 'vigente'] as const, { obrigatorio: false }) ?? 'vigente',
      texto(b.observacao, 'a observação', { obrigatorio: false, max: 2000 }),
    ];
    return this.banco.comEscritorio(ctx, async (c) => {
      if (pessoaId && !(await c.query('select 1 from app.pessoas where id = $1', [pessoaId])).rowCount) {
        throw new NotFoundException('Cliente não encontrado.');
      }
      return (await c.query(
        `insert into app.procuracoes (pessoa_id, outorgante_nome, outorgados, poderes, poderes_texto,
                                      abrangencia, assinada_em, valida_ate, documento_id, estado, observacao)
         values ($1, $2, $3::jsonb, $4::text[], $5, $6, $7, $8, $9, $10, $11)
         returning id, especie, estado, abrangencia, valida_ate`, valores)).rows[0];
    });
  }

  /**
   * Corrige a procuração. Revogar não entra aqui: exige motivo e vira evento de auditoria, então
   * tem endpoint próprio — ninguém revoga uma procuração por descuido num campo de formulário.
   */
  @Patch('procuracoes/:id')
  async alterar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos = new Map<string, unknown>();
    const por = (chave: string, coluna: string, ler: (v: unknown) => unknown) => {
      if (chave in b) campos.set(coluna, ler(b[chave]));
    };
    por('outorganteNome', 'outorgante_nome', (v) => nomeDeOutorgante(v));
    por('outorgados', 'outorgados', (v) => lerOutorgados(v, true));
    por('poderes', 'poderes', (v) => lerPoderes(v, true));
    por('poderesTexto', 'poderes_texto', (v) => texto(v, 'o texto dos poderes', { obrigatorio: false, max: 4000 }));
    por('abrangencia', 'abrangencia', (v) => umDe(v, 'a abrangência', ABRANGENCIAS));
    por('assinadaEm', 'assinada_em', (v) => lerData(v, 'a data da assinatura', { obrigatorio: false }));
    por('validaAte', 'valida_ate', (v) => lerData(v, 'a validade', { obrigatorio: false }));
    por('documentoId', 'documento_id', (v) => uuid(v, 'o documento assinado', { obrigatorio: false }));
    por('observacao', 'observacao', (v) => texto(v, 'a observação', { obrigatorio: false, max: 2000 }));
    if ('estado' in b) {
      if (b.estado === 'revogada') throw new BadRequestException('Para revogar, use "revogar": a revogação exige motivo.');
      campos.set('estado', umDe(b.estado, 'o estado', ESTADOS_EDITAVEIS));
    }
    if (!campos.size) throw new BadRequestException('Nada para alterar.');
    const colunas = [...campos.keys()];
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ estado: string; pessoa_id: string | null }>(
        'select estado, pessoa_id from app.procuracoes where id = $1 limit 1', [id])).rows[0];
      if (!atual) throw new NotFoundException('Procuração não encontrada.');
      if (atual.estado === 'revogada') throw new BadRequestException('Procuração revogada não se altera: cadastre a nova.');
      // Toda procuração tem de ter outorgante: o cliente cadastrado ou o nome escrito. O criar já
      // critica isso; aqui faltava. Numa procuração que só tem o nome, limpar o nome deixaria a
      // linha sem outorgante nenhum — e o banco recusaria com erro cru.
      if (campos.get('outorgante_nome') === null && !atual.pessoa_id) {
        throw new BadRequestException('A procuração precisa de um outorgante: esta só tem o nome de quem outorga, então ele não pode ficar em branco. Escreva o nome ou vincule o cliente cadastrado.');
      }
      const linha = (await c.query(
        `update app.procuracoes set ${colunas.map((x, i) => `${x} = $${i + 2}${x === 'outorgados' ? '::jsonb' : x === 'poderes' ? '::text[]' : ''}`).join(', ')}
          where id = $1 returning id, estado, abrangencia, valida_ate`, [id, ...campos.values()])).rows[0];
      if (!linha) throw new NotFoundException('Procuração não encontrada.');
      return linha;
    });
  }

  /**
   * Revoga a procuração (backlog 421): exige motivo e registra o evento na trilha.
   *
   * A revogação não derruba os substabelecimentos que saíram dela — o banco nem deixaria apagá-los.
   * O que a resposta faz é dizer quais continuam de pé, porque é isso que alguém precisa resolver
   * em seguida.
   */
  @Post('procuracoes/:id/revogar')
  async revogar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const motivo = texto(b.motivo, 'o motivo da revogação', { max: 1000 })!;
    if (motivo.length < 3) throw new BadRequestException('Escreva o motivo da revogação (ao menos 3 letras).');
    const quando = lerData(b.revogadaEm, 'a data da revogação', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ estado: string }>('select estado from app.procuracoes where id = $1 limit 1', [id])).rows[0];
      if (!atual) throw new NotFoundException('Procuração não encontrada.');
      if (atual.estado === 'revogada') throw new BadRequestException('Esta procuração já estava revogada.');
      const linha = (await c.query<{ id: string; revogada_em: string }>(
        `update app.procuracoes set estado = 'revogada', revogada_em = coalesce($2::date, current_date), revogacao_motivo = $3
          where id = $1 returning id, revogada_em`, [id, quando, motivo])).rows[0]!;
      await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
        ['procuracao_revogada', JSON.stringify({ procuracao_id: id, motivo, revogada_em: linha.revogada_em })]);
      const derivados = (await c.query<{ id: string }>(
        `select id from app.procuracoes where origem_id = $1 and estado = 'vigente' limit 50`, [id])).rows;
      return {
        id: linha.id, estado: 'revogada', revogadaEm: linha.revogada_em,
        substabelecimentosAindaVigentes: derivados.map((d) => d.id),
        aviso: derivados.length
          ? 'Os substabelecimentos que saíram desta procuração continuam cadastrados como vigentes: revogue-os também, se for o caso.'
          : null,
      };
    });
  }

  /**
   * Substabelece: cria a procuração derivada, com ou sem reserva de poderes (backlog 421).
   *
   * Três regras que o banco não impõe e a tela precisa:
   * - a reserva tem de ser dita, sim ou não — "não informou" não é um estado aceitável num ato que
   *   decide se o advogado original continua no caso;
   * - não se substabelece procuração revogada nem vencida: quem não tem poderes não os transfere;
   * - não se substabelece poder que a origem não tem.
   */
  @Post('procuracoes/:id/substabelecer')
  async substabelecer(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.comReserva !== 'boolean') {
      throw new BadRequestException('Diga se o substabelecimento é com reserva de poderes (comReserva: true ou false).');
    }
    const outorgados = lerOutorgados(b.outorgados, true);
    const poderesPedidos = lerPoderes(b.poderes, false);
    const assinadaEm = lerData(b.assinadaEm, 'a data da assinatura', { obrigatorio: false });
    const validaAte = lerData(b.validaAte, 'a validade', { obrigatorio: false });
    if (assinadaEm && validaAte && validaAte < assinadaEm) throw new BadRequestException('A validade não pode ser anterior à assinatura.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const origem = (await c.query<{
        estado: string; poderes: string[]; pessoa_id: string | null; outorgante_nome: string | null;
        abrangencia: string; valida_ate: string | null; vencida: boolean;
      }>(
        `select estado, poderes, pessoa_id, outorgante_nome, abrangencia, valida_ate,
                (valida_ate is not null and valida_ate < current_date) vencida
           from app.procuracoes where id = $1 limit 1`, [id])).rows[0];
      if (!origem) throw new NotFoundException('Procuração de origem não encontrada.');
      if (origem.estado === 'revogada') {
        throw new BadRequestException('Esta procuração foi revogada: não há poderes a substabelecer. Peça uma procuração nova ao cliente.');
      }
      if (origem.estado !== 'vigente') throw new BadRequestException('Só se substabelece procuração vigente.');
      if (origem.vencida) throw new BadRequestException('Esta procuração está vencida: não há poderes a substabelecer.');

      const poderes = poderesPedidos ?? origem.poderes;
      const demais = poderes.filter((p) => !origem.poderes.includes(p));
      if (demais.length) {
        throw new BadRequestException(`A procuração de origem não tem estes poderes, então não pode passá-los adiante: ${demais.join(', ')}.`);
      }
      if (validaAte && origem.valida_ate && validaAte > origem.valida_ate) {
        throw new BadRequestException(`O substabelecimento não pode valer além da procuração de origem (${origem.valida_ate}).`);
      }
      // Sem validade informada, o substabelecimento herda a da origem — e a herdada pode já ter
      // passado na data em que ele é assinado. Isso não se resolve informando outra validade: ela
      // teria de ser posterior à assinatura e, ao mesmo tempo, não passar da origem.
      const validadeFinal = validaAte ?? origem.valida_ate;
      if (assinadaEm && validadeFinal && validadeFinal < assinadaEm) {
        throw new BadRequestException(`A procuração de origem vale até ${origem.valida_ate}, antes da data de assinatura do substabelecimento (${assinadaEm}): não se substabelece com validade já vencida na data da assinatura. Peça uma procuração nova ao cliente ou corrija a data da assinatura.`);
      }
      const novo = (await c.query(
        `insert into app.procuracoes (especie, origem_id, com_reserva, pessoa_id, outorgante_nome, outorgados,
                                      poderes, poderes_texto, abrangencia, assinada_em, valida_ate, documento_id, estado, observacao)
         values ('substabelecimento', $1, $2, $3, $4, $5::jsonb, $6::text[], $7, $8, $9, $10, $11, $12, $13)
         returning id, especie, com_reserva, origem_id, estado, poderes, valida_ate`,
        [id, b.comReserva, origem.pessoa_id, origem.outorgante_nome, outorgados, poderes,
          texto(b.poderesTexto, 'o texto dos poderes', { obrigatorio: false, max: 4000 }),
          umDe(b.abrangencia, 'a abrangência', ABRANGENCIAS, { obrigatorio: false }) ?? origem.abrangencia,
          assinadaEm, validadeFinal,
          uuid(b.documentoId, 'o documento assinado', { obrigatorio: false }),
          umDe(b.estado, 'o estado', ['rascunho', 'aguardando_assinatura', 'vigente'] as const, { obrigatorio: false }) ?? 'vigente',
          texto(b.observacao, 'a observação', { obrigatorio: false, max: 2000 })])).rows[0];
      // Sem reserva, quem substabeleceu sai do caso: a tela avisa, mas não decide pelo advogado.
      return { ...(novo as object), aviso: b.comReserva ? null : 'Sem reserva de poderes: quem substabeleceu deixa de atuar no caso.' };
    });
  }

  /** Vincula a procuração a um processo, com a data da juntada. Repetir só atualiza a juntada. */
  @Post('procuracoes/:id/processos')
  async vincular(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo')!;
    const juntadaEm = lerData(b.juntadaEm, 'a data da juntada', { obrigatorio: false });
    const documentoId = uuid(b.documentoId, 'o documento da juntada', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.procuracoes where id = $1', [id])).rowCount) {
        throw new NotFoundException('Procuração não encontrada.');
      }
      if (!(await c.query('select 1 from app.processos where id = $1', [processoId])).rowCount) {
        throw new NotFoundException('Processo não encontrado.');
      }
      return (await c.query(
        `insert into app.procuracao_processos (procuracao_id, processo_id, juntada_em, documento_id)
         values ($1, $2, $3, $4)
         on conflict (escritorio_id, procuracao_id, processo_id)
           do update set juntada_em = coalesce(excluded.juntada_em, app.procuracao_processos.juntada_em),
                         documento_id = coalesce(excluded.documento_id, app.procuracao_processos.documento_id)
         returning procuracao_id, processo_id, juntada_em, documento_id`,
        [id, processoId, juntadaEm, documentoId])).rows[0];
    });
  }

  /** Desfaz o vínculo com o processo (erro de cadastro; a procuração em si continua). */
  @Delete('procuracoes/:id/processos/:processoId')
  async desvincular(
    @Contexto() ctx: ContextoRequisicao,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('processoId', ParseUUIDPipe) processoId: string,
  ) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('delete from app.procuracao_processos where procuracao_id = $1 and processo_id = $2', [id, processoId]);
      if (!r.rowCount) throw new NotFoundException('Esta procuração não estava vinculada a este processo.');
      return { removido: true };
    });
  }

  /** Os documentos com validade chegando ou já vencidos (backlog 432). */
  @Get('documentos-vencendo')
  async documentosVencendo(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const prazo = nDias(dias, 30);
    return this.banco.comEscritorio(ctx, async (c) => ({
      dias: prazo,
      documentos: (await c.query(
        `select d.id, d.nome_arquivo, d.descricao, d.tipo::text tipo, d.valido_ate, d.validade_avisada_em,
                d.valido_ate - current_date dias_para_vencer, d.valido_ate < current_date vencido,
                d.processo_id, app.cnj_formatar(p.numero_cnj) numero, pe.nome pessoa
           from app.documentos d
           left join app.processos p on p.id = d.processo_id
           left join app.pessoas pe on pe.id = d.pessoa_id
          where d.excluido_em is null and d.valido_ate is not null and d.valido_ate <= current_date + $1::int
          order by d.valido_ate limit 300`, [prazo])).rows,
    }));
  }

  /** Grava (ou limpa, com validoAte nulo) a validade de um documento. */
  @Patch('documentos/:id/validade')
  async validade(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    if (!('validoAte' in b)) throw new BadRequestException('Informe a validade (ou validoAte nulo para limpar).');
    const validoAte = lerData(b.validoAte, 'a validade', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      // Validade nova apaga o "já avisei": o aviso é da data antiga e não serve para esta.
      const linha = (await c.query<{ id: string; valido_ate: string | null }>(
        `update app.documentos set valido_ate = $2 , validade_avisada_em = null
          where id = $1 and excluido_em is null returning id, valido_ate`, [id, validoAte])).rows[0];
      if (!linha) throw new NotFoundException('Documento não encontrado.');
      return { id: linha.id, validoAte: linha.valido_ate };
    });
  }

  /**
   * Varre as validades agora e cria os alertas (backlog 421 e 432).
   *
   * A rotina do vigia faz isto sozinha; este endpoint é o "conferir agora" da tela, e roda no
   * contexto de quem pediu — então só alcança o escritório dele. É da gestão porque o alerta cai
   * na caixa do sócio.
   */
  @Post('procuracoes/avisar-vencimentos')
  async avisarAgora(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string | null }>('select app.papel_atual()::text p')).rows[0]?.p ?? null;
      if (!['socio_admin', 'coordenador'].includes(papel ?? '')) {
        throw new ForbiddenException('Somente sócio ou coordenação dispara os avisos de validade.');
      }
      return { alertas: await this.procuracoes.avisarVencimentos(c) };
    });
  }
}
