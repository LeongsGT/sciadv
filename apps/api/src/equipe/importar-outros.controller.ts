import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { lerTabela } from '../clientes/importacao.js';
import { ErroZipGrande, lerZip } from '../documentos/texto.js';
import { inserirProcesso, lerProcesso } from '../processos/processos.controller.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe } from '../validacao.js';
import {
  areaImportada, categoriaImportada, dataImportada, mapearColunas, naturezaImportada, numeroCnj, ROTULOS_IMPORTACAO,
  SISTEMAS_ORIGEM, statusImportado, type TipoImportacao, valorImportado,
} from './importar-outros.js';

const MAX_LINHAS = 3000;
const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822',
};

type Linha = { linha: number; ok: boolean; duplicado?: boolean; erro?: string; resumo: string };
interface CriadosLote {
  processos: string[];
  andamentos: string[];
  prazos: string[];
  lancamentos: string[];
  documentos: string[];
  /** Clientes que só existem porque a importação os cadastrou; somem junto no "desfazer". */
  clientes: string[];
}

/**
 * Importação de outros sistemas e implantação (backlog 200 e 467 a 475):
 * - Suporta processos, andamentos, prazos, financeiro e documentos (.zip) com mapeamento manual de colunas.
 * - Ensaio sem gravar nada (confirmar=false, 471), modo coexistência sem duplicar prazos/andamentos (472),
 *   relatório de conferência com assinatura do escritório (470) e desfazer importação inteira (475).
 */
@Controller('importar')
@UseGuards(ContextoGuard)
export class ImportarOutrosController {
  constructor(private readonly banco: BancoService) {}

  @Post('outros')
  @HttpCode(200)
  async importar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o que importar', ['processos', 'andamentos', 'prazos', 'financeiro', 'documentos'] as const)!;
    const sistemaOrigem = umDe(b.sistemaOrigem ?? 'outro', 'o sistema de origem', SISTEMAS_ORIGEM)!;
    const coexistencia = b.coexistencia === true || b.coexistencia === 'true';
    const nome = typeof b.arquivoNome === 'string' ? b.arquivoNome : '';
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Anexe o arquivo.');
    if (dados.length > 50 * 1024 * 1024) throw new BadRequestException('O arquivo pode ter no máximo 50 MB.');
    const confirmar = b.confirmar === true || b.confirmar === 'true';
    if (tipo === 'documentos') return this.documentos(ctx, nome, dados, confirmar, sistemaOrigem, coexistencia);

    let tabela: string[][];
    try {
      tabela = lerTabela(dados, nome);
    } catch (e) {
      throw new BadRequestException((e as Error).message.startsWith('zip') ? 'Não consegui abrir a planilha. Salve de novo em .xlsx ou .csv.' : (e as Error).message);
    }
    if (tabela.length < 2) throw new BadRequestException('A planilha precisa ter a linha de títulos e ao menos uma linha.');
    if (tabela.length - 1 > MAX_LINHAS) throw new BadRequestException(`No máximo ${MAX_LINHAS} linhas por vez.`);

    const mapeamentoManual = b.mapeamento && typeof b.mapeamento === 'object' && !Array.isArray(b.mapeamento)
      ? Object.fromEntries(Object.entries(b.mapeamento as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : null;

    const { colunas, faltando } = mapearColunas(tabela[0]!, tipo, mapeamentoManual);
    if (faltando.length) {
      throw new BadRequestException(`Não achei a coluna de: ${faltando.map((f) => ROTULOS_IMPORTACAO[f]).join(', ')}. Renomeie o título da coluna ou ajuste o mapeamento na tela.`);
    }
    const linhas = tabela.slice(1).map((l) => Object.fromEntries(colunas.filter((c) => c.campo).map((c) => [c.campo!, (l[c.indice] ?? '').trim()])) as Record<string, string>);

    const { res, importacaoId } = await this.banco.comEscritorio(ctx, async (c) => {
      if (tipo === 'financeiro') await exigirPermissao(c, 'financeiro', 'Você não tem permissão para o financeiro.');
      const usuarios = (await c.query<{ id: string; nome: string; email: string }>('select id, nome, email from app.usuarios where ativo')).rows;
      const responsavel = (v: string | undefined) => {
        if (!v) return { id: ctx.usuarioId };
        const u = usuarios.find((x) => x.email.toLowerCase() === v.toLowerCase() || x.nome.toLowerCase() === v.toLowerCase());
        return u ? { id: u.id } : { erro: `responsável "${v}" não está na equipe` };
      };
      const fazer = tipo === 'processos' ? this.processo.bind(this)
        : tipo === 'andamentos' ? this.andamento.bind(this)
          : tipo === 'prazos' ? this.prazo.bind(this)
            : this.lancamento.bind(this);
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const vistos = new Set<string>();
      const criados: CriadosLote = { processos: [], andamentos: [], prazos: [], lancamentos: [], documentos: [], clientes: [] };
      const saida: Linha[] = [];

      for (const [i, l] of linhas.entries()) {
        await c.query('savepoint linha');
        try {
          const r = await fazer(c, l, { confirmar, coexistencia, responsavel, hoje, usuario: ctx.usuarioId, vistos, criados });
          if (confirmar) await c.query('release savepoint linha'); else await c.query('rollback to savepoint linha');
          saida.push({ linha: i + 2, ok: true, duplicado: r.duplicado, resumo: r.resumo });
        } catch (e) {
          await c.query('rollback to savepoint linha');
          saida.push({ linha: i + 2, ok: false, resumo: l.numero ?? l.descricao ?? '', erro: (e as Error).message });
        }
      }

      let idLote: string | null = null;
      if (confirmar) {
        const importadas = saida.filter((r) => r.ok && !r.duplicado).length;
        const duplicadas = saida.filter((r) => r.duplicado).length;
        const rejeitadas = saida.filter((r) => !r.ok).slice(0, 200).map((r) => ({ linha: r.linha, resumo: r.resumo, erro: r.erro ?? '' }));
        const ins = (await c.query<{ id: string }>(
          `insert into app.importacoes (tipo, sistema_origem, coexistencia, arquivo, resumo, criados, rejeitadas)
           values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)
           returning id`,
          [
            tipo,
            sistemaOrigem,
            coexistencia,
            nome.slice(0, 200),
            JSON.stringify({ total: saida.length, importadas, duplicadas, rejeitadas: saida.filter((r) => !r.ok).length }),
            JSON.stringify(criados),
            JSON.stringify(rejeitadas),
          ],
        )).rows[0]!;
        idLote = ins.id;
      }
      return { res: saida, importacaoId: idLote };
    });

    const duplicadas = res.filter((r) => r.duplicado).length;
    const validas = res.filter((r) => r.ok && !r.duplicado).length;
    return {
      tipo,
      sistemaOrigem,
      ensaio: !confirmar,
      importacaoId,
      colunas: colunas.map((x) => ({ titulo: x.titulo, campo: x.campo, rotulo: x.campo ? ROTULOS_IMPORTACAO[x.campo] : null })),
      total: res.length,
      validas,
      duplicadas,
      rejeitadas: res.filter((r) => !r.ok).length,
      importadas: confirmar ? validas : 0,
      linhas: res.slice(0, 500),
    };
  }

  // --- 470 e 475: Conferência, assinatura e desfazer lote de importação ------------------------

  @Get('lotes')
  async listarLotes(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select i.id, i.tipo, i.sistema_origem, i.coexistencia, i.arquivo, i.resumo, i.criado_em,
                u.nome criado_por, i.assinada_em, ua.nome assinada_por, i.assinatura_obs,
                i.desfeita_em, ud.nome desfeita_por
           from app.importacoes i
           join app.usuarios u on u.id = i.criado_por
           left join app.usuarios ua on ua.id = i.assinada_por
           left join app.usuarios ud on ud.id = i.desfeita_por
          order by i.criado_em desc
          limit 50`,
      )).rows);
  }

  @Get('lotes/:id/relatorio')
  async relatorioLote(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query(
        `select i.id, i.tipo, i.sistema_origem, i.coexistencia, i.arquivo, i.resumo, i.rejeitadas,
                i.criado_em, u.nome criado_por, i.assinada_em, ua.nome assinada_por, i.assinatura_obs,
                i.desfeita_em, ud.nome desfeita_por
           from app.importacoes i
           join app.usuarios u on u.id = i.criado_por
           left join app.usuarios ua on ua.id = i.assinada_por
           left join app.usuarios ud on ud.id = i.desfeita_por
          where i.id = $1`,
        [id],
      )).rows[0];
      if (!r) throw new NotFoundException('Lote de importação não encontrado.');
      // O relatório traz `rejeitadas`, e nelas vai o conteúdo da linha que não entrou — num lote de
      // financeiro, isso é valor e descrição de honorário. Importar financeiro já exige a permissão
      // (ver acima); ler o que foi importado tem de exigir a mesma, senão o relatório do lote vira
      // a porta de entrada para o que as telas de financeiro escondem.
      if (r.tipo === 'financeiro') {
        await exigirPermissao(c, 'financeiro', 'Este lote é de financeiro: para ver o relatório dele você precisa da permissão de financeiro.');
      }
      return r;
    });
  }

  @Post('lotes/:id/assinar')
  @HttpCode(200)
  async assinarLote(
    @Contexto() ctx: ContextoRequisicao,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const observacao = texto(b.observacao, 'a observação', { max: 500, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const r = await c.query<{ id: string; assinada_em: string }>(
        `update app.importacoes
            set assinada_em = now(), assinada_por = app.usuario_atual(), assinatura_obs = $2
          where id = $1 and desfeita_em is null
          returning id, assinada_em`,
        [id, observacao],
      );
      if (!r.rows[0]) throw new NotFoundException('Importação não encontrada ou já desfeita.');
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'importacao_assinada', JSON.stringify({ importacaoId: id }),
      ]);
      return r.rows[0];
    });
  }

  /** Desfaz uma importação inteira (backlog 475), removendo os registros criados no lote. */
  @Post('lotes/:id/desfazer')
  @HttpCode(200)
  async desfazerLote(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      const lote = (await c.query<{ id: string; tipo: string; criados: Partial<CriadosLote>; desfeita_em: string | null }>(
        'select id, tipo, criados, desfeita_em from app.importacoes where id = $1 for update',
        [id],
      )).rows[0];
      if (!lote) throw new NotFoundException('Lote de importação não encontrado.');
      if (lote.desfeita_em) throw new BadRequestException('Esta importação já foi desfeita.');

      const cr = lote.criados ?? {};
      // Desfazer apaga lançamentos: pede a mesma permissão que importar e ler o relatório do lote.
      if (lote.tipo === 'financeiro' || (Array.isArray(cr.lancamentos) && cr.lancamentos.length > 0)) {
        await exigirPermissao(c, 'financeiro', 'Este lote tem lançamentos financeiros: para desfazê-lo você precisa da permissão de financeiro.');
      }
      const removidos: Record<string, number> = {};
      const removerIds = async (chave: keyof CriadosLote, sql: string) => {
        const ids = Array.isArray(cr[chave]) ? cr[chave]! : [];
        let n = 0;
        for (const itemId of ids) {
          await c.query('savepoint desfazer_item');
          try {
            const res = await c.query(sql, [itemId]);
            n += res.rowCount ?? 0;
            await c.query('release savepoint desfazer_item');
          } catch {
            await c.query('rollback to savepoint desfazer_item');
          }
        }
        if (n > 0) removidos[chave] = n;
      };

      // Ordem segura em relação às FKs.
      await removerIds('documentos', 'update app.documentos set excluido_em = now(), excluido_por = app.usuario_atual() where id = $1 and excluido_em is null');
      await removerIds('andamentos', 'delete from app.andamentos where id = $1');
      await removerIds('prazos', `update app.prazos set status = 'cancelado', observacoes = coalesce(observacoes, '') || ' [Importação desfeita]' where id = $1 and status = 'aberto'`);
      await removerIds('lancamentos', 'update app.lancamentos set excluido_em = now(), excluido_por = app.usuario_atual() where id = $1 and excluido_em is null');
      // Processo que ganhou trabalho depois da importação não vai para a lixeira.
      //
      // Desfazer a planilha tira o que a planilha trouxe. Mas se alguém já lançou um prazo, juntou
      // um documento, marcou audiência, apontou hora ou abriu tarefa nesse processo, ele deixou de
      // ser "linha de planilha" e passou a ser caso do escritório. Mandá-lo para a lixeira esconde
      // esse trabalho de quem o fez, sem avisar — e um prazo que desaparece da lista é o pior tipo
      // de dano que este sistema pode causar. Então o desfazer mantém esses processos e diz quais.
      //
      // O que a própria importação criou não conta: só trabalho que veio depois, de gente.
      const mantidos: { numero: string; porque: string }[] = [];
      const idsProcessos = Array.isArray(cr.processos) ? cr.processos : [];
      const emUso = new Set<string>();
      // Array vazio em `= any(...)` não casa com nada, mas `any('{}')` precisa de um array válido:
      // uma lista com null serve, porque `id = null` nunca é verdadeiro.
      const ouNulo = (lista: string[] | undefined) => (Array.isArray(lista) && lista.length ? lista : [null]);
      for (const procId of idsProcessos) {
        const uso = (await c.query<{ o_que: string }>(
          // Cada ramo entre parênteses: `limit` antes de `union` não é aceito sem eles.
          `(select 'prazo' o_que from app.prazos where processo_id = $1 and not (id = any($2::uuid[])) limit 1)
           union all (select 'documento' from app.documentos where processo_id = $1 and excluido_em is null and not (id = any($3::uuid[])) limit 1)
           union all (select 'lançamento' from app.lancamentos where processo_id = $1 and excluido_em is null and not (id = any($4::uuid[])) limit 1)
           union all (select 'compromisso na agenda' from app.eventos where processo_id = $1 limit 1)
           union all (select 'apontamento de horas' from app.apontamentos where processo_id = $1 limit 1)
           union all (select 'tarefa' from app.tarefas where processo_id = $1 limit 1)`,
          [procId, ouNulo(cr.prazos), ouNulo(cr.documentos), ouNulo(cr.lancamentos)],
        )).rows;
        if (!uso.length) continue;
        emUso.add(procId);
        const numero = (await c.query<{ n: string }>(
          'select app.cnj_formatar(numero_cnj) n from app.processos where id = $1', [procId])).rows[0]?.n ?? procId;
        mantidos.push({ numero, porque: `tem ${[...new Set(uso.map((u) => u.o_que))].join(', ')} que não veio da importação` });
      }
      cr.processos = idsProcessos.filter((procId) => !emUso.has(procId));

      await removerIds('processos', 'update app.processos set excluido_em = now(), excluido_por = app.usuario_atual() where id = $1 and excluido_em is null');
      // Por último o cliente, e só se ele ficou sem nada ligado.
      //
      // Qualquer registro que tenha chegado depois da importação — atendimento, contrato de
      // honorários, lançamento, pesquisa, processo vivo — significa que o escritório passou a usar
      // esse cliente, e aí ele fica. É o mesmo cuidado do processo: desfazer uma planilha não apaga
      // trabalho real.
      //
      // A lista de onde procurar vem do próprio banco, e não escrita aqui: são dezenas de tabelas
      // com pessoa_id, e uma lista à mão desatualiza na primeira tabela nova — justamente o tipo de
      // esquecimento que apaga o cliente de alguém. Linha já na lixeira não conta, porque ela não é
      // trabalho em uso.
      const ondeProcurarCliente = (await c.query<{ tabela: string; tem_lixeira: boolean }>(
        `select c.table_name tabela,
                exists (select 1 from information_schema.columns x
                         where x.table_schema = 'app' and x.table_name = c.table_name and x.column_name = 'excluido_em') tem_lixeira
           from information_schema.columns c
          where c.table_schema = 'app' and c.column_name = 'pessoa_id'
          order by c.table_name`,
      )).rows;
      const condicoes = ondeProcurarCliente.map(({ tabela, tem_lixeira }) => (tabela === 'processo_partes'
        // A parte do processo importado é justamente o que acabou de ir para a lixeira: aqui só
        // conta parte de processo que continua vivo.
        ? `not exists (select 1 from app.processo_partes pp join app.processos pr on pr.id = pp.processo_id
                        where pp.pessoa_id = p.id and pr.excluido_em is null)`
        : `not exists (select 1 from app.${tabela} t where t.pessoa_id = p.id${tem_lixeira ? ' and t.excluido_em is null' : ''})`));
      await removerIds('clientes', `update app.pessoas p set excluido_em = now(), excluido_por = app.usuario_atual()
         where p.id = $1 and p.excluido_em is null${condicoes.length ? ` and ${condicoes.join(' and ')}` : ''}`);

      await c.query(
        'update app.importacoes set desfeita_em = now(), desfeita_por = app.usuario_atual() where id = $1',
        [id],
      );
      await c.query('select audit.evento($1, $2, $3, $4::jsonb)', [
        ctx.escritorioId, ctx.usuarioId, 'importacao_desfeita',
        JSON.stringify({ importacaoId: id, tipo: lote.tipo, removidos, mantidos: mantidos.length }),
      ]);
      // `mantidos` vai para a tela: desfazer em silêncio o que foi mantido deixaria a pessoa
      // achando que o processo sumiu, quando ele está lá — com o trabalho dela dentro.
      return { id, desfeita: true, removidos, mantidos };
    });
  }

  // --- Importadores linha a linha --------------------------------------------------------------

  private async processo(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<{ resumo: string; duplicado?: boolean }> {
    const numero = numeroCnj(l.numero ?? '');
    if (!numero) throw new Error('número CNJ inválido (confira os dígitos)');
    if (o.vistos.has(numero)) throw new Error('número repetido na planilha');
    o.vistos.add(numero);
    if ((await c.query('select 1 from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rowCount) {
      if (o.coexistencia) return { resumo: `${l.numero} · já existe (ignorado na coexistência)`, duplicado: true };
      throw new Error('já está cadastrado');
    }
    const resp = o.responsavel(l.responsavel);
    if ('erro' in resp) throw new Error(resp.erro);
    if (!l.cliente) throw new Error('falta o cliente');
    const valor = l.valor ? valorImportado(l.valor) : null;
    const dados = lerProcesso({ numeroCnj: numero, cliente: l.cliente.slice(0, 200), parteContraria: l.contraria?.slice(0, 200) || undefined, area: areaImportada(l.area ?? '') ?? undefined,
      valorCausa: valor?.valor, classe: l.classe?.slice(0, 200) || undefined, responsavelId: resp.id }, o.usuario);
    const { id, clienteCriadoId } = await inserirProcesso(c, dados, 'csv');
    await c.query('update app.processos set status = $2, orgao_julgador = coalesce($3, orgao_julgador) where id = $1',
      [id, statusImportado(l.status ?? ''), l.vara?.slice(0, 200) || null]);
    if (l.observacoes) {
      await c.query('insert into app.comentarios (processo_id, autor_id, corpo) values ($1, app.usuario_atual(), $2)', [id, `Importado: ${l.observacoes.slice(0, 2000)}`]);
    }
    if (o.confirmar) {
      o.criados.processos.push(id);
      // O cliente entra na lista só quando foi esta importação que o cadastrou: um cliente que já
      // estava na carteira não pode desaparecer porque alguém desfez uma planilha.
      if (clienteCriadoId) o.criados.clientes.push(clienteCriadoId);
    }
    return { resumo: `${l.numero} · ${l.cliente}` };
  }

  private async andamento(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<{ resumo: string; duplicado?: boolean }> {
    const numero = numeroCnj(l.numero ?? '');
    if (!numero) throw new Error('número CNJ inválido');
    const proc = (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rows[0];
    if (!proc) throw new Error('processo não cadastrado (importe os processos antes)');
    const dataIso = dataImportada(l.data ?? '');
    if (!dataIso) throw new Error('data do andamento inválida');
    const descricao = (l.descricao ?? '').trim().slice(0, 1000);
    if (descricao.length < 2) throw new Error('falta a descrição do andamento');
    if ((await c.query(
      'select 1 from app.andamentos where processo_id = $1 and (data_hora at time zone \'UTC\')::date = $2::date and lower(descricao) = lower($3)',
      [proc.id, dataIso, descricao],
    )).rowCount) {
      if (o.coexistencia) return { resumo: `${dataIso} · andamento já registrado (ignorado)`, duplicado: true };
      throw new Error('andamento já cadastrado');
    }
    const ins = (await c.query<{ id: string }>(
      `insert into app.andamentos (processo_id, data_hora, descricao, complemento)
       values ($1, ($2 || 'T12:00:00Z')::timestamptz, $3, 'Importado de outro sistema')
       returning id`,
      [proc.id, dataIso, descricao],
    )).rows[0]!;
    if (o.confirmar) o.criados.andamentos.push(ins.id);
    return { resumo: `${dataIso.split('-').reverse().join('/')} · ${descricao.slice(0, 80)}` };
  }

  private async prazo(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<{ resumo: string; duplicado?: boolean }> {
    const numero = numeroCnj(l.numero ?? '');
    if (!numero) throw new Error('número CNJ inválido');
    const proc = (await c.query<{ id: string; responsavel_id: string }>('select id, responsavel_id from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rows[0];
    if (!proc) throw new Error('processo não cadastrado (importe os processos antes)');
    const venc = dataImportada(l.vencimento ?? '');
    if (!venc) throw new Error('vencimento inválido');
    if (venc < o.hoje) throw new Error('já vencido: confira se foi cumprido');
    const resp = l.responsavel ? o.responsavel(l.responsavel) : { id: proc.responsavel_id };
    if ('erro' in resp) throw new Error(resp.erro);
    const descricao = (l.descricao ?? '').slice(0, 300);
    if (descricao.length < 2) throw new Error('falta a descrição');
    if ((await c.query('select 1 from app.prazos where processo_id = $1 and data_vencimento = $2 and lower(descricao) = lower($3) and status = \'aberto\'', [proc.id, venc, descricao])).rowCount) {
      if (o.coexistencia) return { resumo: `${descricao} · já existe (ignorado na coexistência)`, duplicado: true };
      throw new Error('já existe este prazo');
    }
    const ins = (await c.query<{ id: string }>(
      `insert into app.prazos (processo_id, descricao, quantidade, unidade, data_inicio_contagem, vencimento_calculado, data_vencimento,
                              memoria_calculo, versao_motor, responsavel_id, criado_por)
       values ($1, $2, 1, 'dias_corridos', $3, $3, $3, $4, 'importacao', $5, app.usuario_atual())
       returning id`,
      [proc.id, descricao, venc, JSON.stringify({ regra: 'importado de outro sistema: vencimento informado na planilha', observacoes: l.observacoes ?? null }), resp.id],
    )).rows[0]!;
    if (o.confirmar) o.criados.prazos.push(ins.id);
    return { resumo: `${descricao} · ${venc.split('-').reverse().join('/')}` };
  }

  private async lancamento(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<{ resumo: string; duplicado?: boolean }> {
    const v = valorImportado(l.valor ?? '');
    if (!v) throw new Error('valor inválido');
    const venc = dataImportada(l.vencimento ?? '');
    if (!venc) throw new Error('vencimento inválido');
    const pago = l.pagoEm ? dataImportada(l.pagoEm) : null;
    if (l.pagoEm && !pago) throw new Error('data de pagamento inválida');
    const natureza = naturezaImportada(l.tipo ?? '', v.negativo);
    const descricao = (l.descricao ?? '').slice(0, 300);
    if (descricao.length < 2) throw new Error('falta a descrição');
    const pessoa = l.cliente ? (await c.query<{ id: string }>('select id from app.pessoas where app.nome_chave(nome) = app.nome_chave($1) and excluido_em is null order by eh_cliente desc limit 1', [l.cliente])).rows[0]?.id ?? null : null;
    const numero = l.numero ? numeroCnj(l.numero) : null;
    const processo = numero ? (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rows[0]?.id ?? null : null;
    const ins = (await c.query<{ id: string }>(
      `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, pessoa_id, processo_id, observacoes, criado_por)
       values ($1, $2, $3, $4, $5, $6, case when $6::date is null then null else $4::numeric end, case when $6::date is null then null else 'outro' end, $7, $8, 'Importado de outro sistema', app.usuario_atual())
       returning id`,
      [natureza, categoriaImportada(l.categoria ?? descricao, natureza), descricao, v.valor, venc, pago, pessoa, processo],
    )).rows[0]!;
    if (o.confirmar) o.criados.lancamentos.push(ins.id);
    return { resumo: `${natureza === 'receita' ? '+' : '−'} ${descricao} · R$ ${v.valor.toFixed(2).replace('.', ',')}${pessoa ? '' : l.cliente ? ` (cliente "${l.cliente}" não achado: sem cliente)` : ''}` };
  }

  /** ZIP com uma pasta por processo (o nome da pasta tem o número CNJ): cada arquivo entra nos documentos do processo. */
  private async documentos(ctx: ContextoRequisicao, nome: string, dados: Buffer, confirmar: boolean, sistemaOrigem: string, coexistencia: boolean) {
    if (!/\.zip$/i.test(nome)) throw new BadRequestException('Envie um arquivo .zip com uma pasta por processo.');
    let zip: Map<string, Buffer>;
    try {
      zip = lerZip(dados);
    } catch (erro) {
      // Pacote grande demais tem explicação própria: "não consegui abrir" mandaria a pessoa procurar
      // um arquivo corrompido que não existe, quando o que ela precisa é separar em pacotes menores.
      if (erro instanceof ErroZipGrande) throw new BadRequestException(erro.message);
      throw new BadRequestException('Não consegui abrir o .zip.');
    }
    const arquivos = [...zip.entries()].filter(([caminho, b]) => !caminho.endsWith('/') && b.length > 0 && !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)/.test(caminho));
    if (arquivos.length > 2000) throw new BadRequestException('No máximo 2000 arquivos por vez.');
    const { res, importacaoId } = await this.banco.comEscritorio(ctx, async (c) => {
      const saida: Linha[] = [];
      const criados: CriadosLote = { processos: [], andamentos: [], prazos: [], lancamentos: [], documentos: [], clientes: [] };
      for (const [i, [caminho, conteudo]] of arquivos.entries()) {
        const partes = caminho.split('/');
        const nomeArq = partes.pop()!.slice(0, 200);
        const numero = partes.map((p) => numeroCnj(p.match(/\d[\d.-]{18,}\d/)?.[0] ?? '')).find(Boolean) ?? null;
        if (!numero) { saida.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'a pasta não tem um número CNJ válido' }); continue; }
        const proc = (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1 and excluido_em is null', [numero])).rows[0];
        if (!proc) { saida.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'processo não cadastrado' }); continue; }
        if (conteudo.length > 50 * 1024 * 1024) { saida.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'arquivo maior que 50 MB' }); continue; }
        const sha = createHash('sha256').update(conteudo).digest('hex');
        if ((await c.query('select 1 from app.documentos where processo_id = $1 and sha256 = $2 and excluido_em is null', [proc.id, sha])).rowCount) {
          if (coexistencia) { saida.push({ linha: i + 1, ok: true, duplicado: true, resumo: `${caminho} (já existe)` }); continue; }
          saida.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'já está nos documentos do processo' }); continue;
        }
        if (confirmar) {
          const chave = novaChaveArquivo(ctx.escritorioId, nomeArq);
          gravarArquivo(chave, conteudo);
          const ins = (await c.query<{ id: string }>(
            `insert into app.documentos (processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
             values ($1, 'outro', $2, $3, $4, $5, $6, $7, app.usuario_atual())
             returning id`,
            [proc.id, `Importado de ${nome.slice(0, 100)}`, nomeArq, chave, MIME[nomeArq.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', conteudo.length, sha],
          )).rows[0]!;
          criados.documentos.push(ins.id);
        }
        saida.push({ linha: i + 1, ok: true, resumo: caminho });
      }
      let idLote: string | null = null;
      if (confirmar) {
        const importadas = saida.filter((r) => r.ok && !r.duplicado).length;
        const duplicadas = saida.filter((r) => r.duplicado).length;
        const rejeitadas = saida.filter((r) => !r.ok).slice(0, 200).map((r) => ({ linha: r.linha, resumo: r.resumo, erro: r.erro ?? '' }));
        idLote = (await c.query<{ id: string }>(
          `insert into app.importacoes (tipo, sistema_origem, coexistencia, arquivo, resumo, criados, rejeitadas)
           values ('documentos', $1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb)
           returning id`,
          [
            sistemaOrigem,
            coexistencia,
            nome.slice(0, 200),
            JSON.stringify({ total: saida.length, importadas, duplicadas, rejeitadas: saida.filter((r) => !r.ok).length }),
            JSON.stringify(criados),
            JSON.stringify(rejeitadas),
          ],
        )).rows[0]!.id;
      }
      return { res: saida, importacaoId: idLote };
    });
    const duplicadas = res.filter((r) => r.duplicado).length;
    const validas = res.filter((r) => r.ok && !r.duplicado).length;
    return {
      tipo: 'documentos' as TipoImportacao | 'documentos',
      sistemaOrigem,
      ensaio: !confirmar,
      importacaoId,
      colunas: [],
      total: res.length,
      validas,
      duplicadas,
      rejeitadas: res.filter((r) => !r.ok).length,
      importadas: confirmar ? validas : 0,
      linhas: res.slice(0, 500),
    };
  }
}

interface Opcoes {
  confirmar: boolean; coexistencia: boolean; hoje: string; usuario: string; vistos: Set<string>;
  criados: CriadosLote;
  responsavel: (v: string | undefined) => { id: string } | { erro: string };
}
