// Interface e uso diário (backlog 451, 453, 454 e 456):
// - Tela inicial personalizável por pessoa (451)
// - Edição em massa de processos com simulação prévia e reversão para desfazer (454 e 453)
// - Anotações pessoais na leitura em tela cheia de documento ou peça (456)

import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe, uuid } from '../validacao.js';
import { calcularNovasEtiquetasOuRecusar, ErroEtiquetas, MAXIMO_ETIQUETAS, normalizarEtiquetasMassa, normalizarTelaInicial } from './interface-uso.js';

const ALVOS_LEITURA = ['documento', 'peca'] as const;
const TIPOS_HISTORICO = ['processo', 'cliente', 'documento', 'peca', 'prazo', 'tela'] as const;
const ACOES_HISTORICO = ['abriu', 'editou'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinhaProcessoMassa {
  id: string;
  numero_cnj: string;
  responsavel_id: string | null;
  fase: string | null;
  tags: string[] | null;
}

@Controller()
@UseGuards(ContextoGuard)
export class InterfaceUsoController {
  constructor(private readonly banco: BancoService) {}

  // --- 451: Tela inicial personalizável --------------------------------------------------------

  @Get('preferencias/tela-inicial')
  async lerTelaInicial(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ tela_inicial: unknown }>(
        'select tela_inicial from app.preferencias_usuario where usuario_id = app.usuario_atual()',
      )).rows[0];
      return {
        blocos: normalizarTelaInicial(r?.tela_inicial ?? null),
        padrao: !r?.tela_inicial,
      };
    });
  }

  @Put('preferencias/tela-inicial')
  async salvarTelaInicial(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const blocos = normalizarTelaInicial(b.blocos);
    if (!blocos.some((bl) => bl.visivel)) {
      throw new BadRequestException('Mantenha pelo menos um bloco visível na tela inicial.');
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.preferencias_usuario (usuario_id, tela_inicial, atualizado_em)
         values (app.usuario_atual(), $1::jsonb, now())
         on conflict (usuario_id) do update
           set tela_inicial = $1::jsonb, atualizado_em = now()`,
        [JSON.stringify(blocos)],
      );
      return { blocos, padrao: false };
    });
  }

  // --- 454 e 453: Edição em massa de processos com conferência prévia e desfazer ---------------

  @Post('processos/em-massa')
  @HttpCode(200)
  async editarProcessosEmMassa(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.ids) || b.ids.length === 0) {
      throw new BadRequestException('Selecione pelo menos um processo para editar em massa.');
    }
    if (b.ids.length > 200) {
      throw new BadRequestException('Edite no máximo 200 processos por vez.');
    }
    const ids = [...new Set(b.ids.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))];
    if (ids.length === 0) {
      throw new BadRequestException('Nenhum processo válido foi selecionado.');
    }

    const mudarResponsavel = 'responsavelId' in b && b.responsavelId !== undefined && b.responsavelId !== '';
    const responsavelId = mudarResponsavel
      ? (b.responsavelId === null ? null : uuid(b.responsavelId, 'o responsável'))
      : undefined;
    const mudarFase = 'fase' in b && b.fase !== undefined && b.fase !== '';
    const fase = mudarFase ? texto(b.fase, 'a fase', { max: 80, obrigatorio: false }) : undefined;
    const adicionarEtiquetas = normalizarEtiquetasMassa(b.adicionarEtiquetas);
    const removerEtiquetas = normalizarEtiquetasMassa(b.removerEtiquetas);
    const simular = b.simular === true || b.simular === 'true';

    if (!mudarResponsavel && !mudarFase && adicionarEtiquetas.length === 0 && removerEtiquetas.length === 0) {
      throw new BadRequestException('Escolha ao menos uma alteração: responsável, fase ou etiquetas.');
    }

    return this.banco.comEscritorio(ctx, async (c) => {
      if (responsavelId) {
        const existe = await c.query('select 1 from app.usuarios where id = $1 and ativo', [responsavelId]);
        if (!existe.rowCount) {
          throw new BadRequestException('Responsável não encontrado ou inativo neste escritório.');
        }
      }

      const linhas = (await c.query<LinhaProcessoMassa>(
        `select id, app.cnj_formatar(numero_cnj) numero_cnj, responsavel_id, fase, tags
           from app.processos
          where id = any($1::uuid[]) and excluido_em is null
          order by criado_em desc`,
        [ids],
      )).rows;

      if (linhas.length === 0) {
        throw new NotFoundException('Nenhum dos processos selecionados foi encontrado.');
      }

      const plano = linhas.map((p) => {
        // A recusa nomeia o processo: numa edição de cinquenta processos, "passou do limite" sem
        // dizer qual não ajuda ninguém a resolver. Vale também na simulação, que é onde a pessoa
        // confere antes de aplicar.
        let novasTags: string[];
        try {
          novasTags = (adicionarEtiquetas.length > 0 || removerEtiquetas.length > 0)
            ? calcularNovasEtiquetasOuRecusar(p.numero_cnj, p.tags ?? [], adicionarEtiquetas, removerEtiquetas)
            : (p.tags ?? []);
        } catch (erro) {
          if (erro instanceof ErroEtiquetas) throw new BadRequestException(erro.message);
          throw erro;
        }
        return {
          id: p.id,
          numero_cnj: p.numero_cnj,
          antes: {
            responsavel_id: p.responsavel_id,
            fase: p.fase,
            tags: p.tags ?? [],
          },
          depois: {
            responsavel_id: mudarResponsavel ? (responsavelId ?? null) : p.responsavel_id,
            fase: mudarFase ? (fase ?? null) : p.fase,
            tags: novasTags,
          },
        };
      });

      if (simular) {
        return {
          simulado: true,
          total: plano.length,
          itens: plano,
        };
      }

      for (const item of plano) {
        await c.query(
          `update app.processos
              set responsavel_id = $2,
                  fase = $3,
                  tags = $4::text[],
                  atualizado_em = now()
            where id = $1 and excluido_em is null`,
          [item.id, item.depois.responsavel_id, item.depois.fase, item.depois.tags],
        );
      }

      await c.query(
        'select audit.evento($1, $2, $3, $4::jsonb)',
        [
          ctx.escritorioId,
          ctx.usuarioId,
          'edicao_em_massa',
          JSON.stringify({
            quantidade: plano.length,
            mudouResponsavel: mudarResponsavel,
            mudouFase: mudarFase,
            adicionarEtiquetas,
            removerEtiquetas,
          }),
        ],
      );

      return {
        simulado: false,
        atualizados: plano.length,
        // Cada item leva também o "depois": o desfazer só volta o processo que ainda está como esta
        // edição deixou, para não apagar em silêncio o que outra pessoa mudou nesse meio-tempo.
        desfazer: plano.map((item) => ({
          id: item.id,
          responsavel_id: item.antes.responsavel_id,
          fase: item.antes.fase,
          tags: item.antes.tags,
          depois: item.depois,
        })),
      };
    });
  }

  @Post('processos/em-massa/desfazer')
  @HttpCode(200)
  async desfazerProcessosEmMassa(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.itens) || b.itens.length === 0 || b.itens.length > 200) {
      throw new BadRequestException('Não há dados válidos para desfazer a edição em massa.');
    }
    const itens = b.itens;
    return this.banco.comEscritorio(ctx, async (c) => {
      let restaurados = 0;
      let mudadosDepois = 0;
      for (const bruto of itens) {
        if (!bruto || typeof bruto !== 'object') continue;
        const item = bruto as { id?: unknown; responsavel_id?: unknown; fase?: unknown; tags?: unknown; depois?: unknown };
        if (typeof item.id !== 'string' || !UUID_RE.test(item.id)) continue;
        // Sem o "depois" não há como saber se alguém mexeu no processo desde a edição: não volta.
        const depois = item.depois && typeof item.depois === 'object'
          ? item.depois as { responsavel_id?: unknown; fase?: unknown; tags?: unknown }
          : null;
        if (!depois) { mudadosDepois++; continue; }
        const resp = typeof item.responsavel_id === 'string' && UUID_RE.test(item.responsavel_id)
          ? item.responsavel_id
          : null;
        const fase = typeof item.fase === 'string' ? item.fase.slice(0, 80) : null;
        // O limite vale aqui também. Esta rota recebe as etiquetas prontas, do instantâneo que a
        // tela guardou antes de aplicar — mas um pedido montado à mão pode mandar o que quiser, e
        // sem o limite o processo terminaria com um estado que a tela do processo recusa salvar.
        const tags = normalizarEtiquetasMassa(item.tags);
        if (tags.length > MAXIMO_ETIQUETAS) {
          throw new BadRequestException(`Um dos processos voltaria com ${tags.length} etiquetas, e o limite é ${MAXIMO_ETIQUETAS}.`);
        }
        // A mesma regra da edição: o responsável precisa ser alguém ativo do escritório.
        if (resp && !(await c.query('select 1 from app.usuarios where id = $1 and ativo', [resp])).rowCount) {
          throw new BadRequestException('O responsável anterior de um dos processos não está mais ativo. Escolha outro responsável pela edição em massa.');
        }
        const dResp = typeof depois.responsavel_id === 'string' && UUID_RE.test(depois.responsavel_id) ? depois.responsavel_id : null;
        const dFase = typeof depois.fase === 'string' ? depois.fase : null;
        const dTags = Array.isArray(depois.tags) ? depois.tags.filter((t): t is string => typeof t === 'string') : [];
        const r = await c.query(
          `update app.processos
              set responsavel_id = $2,
                  fase = $3,
                  tags = $4::text[],
                  atualizado_em = now()
            where id = $1 and excluido_em is null
              and responsavel_id is not distinct from $5
              and fase is not distinct from $6
              and coalesce(tags, '{}') = $7::text[]`,
          [item.id, resp, fase, tags, dResp, dFase, dTags],
        );
        if (r.rowCount) restaurados++;
        else mudadosDepois++;
      }
      await c.query(
        'select audit.evento($1, $2, $3, $4::jsonb)',
        [ctx.escritorioId, ctx.usuarioId, 'edicao_em_massa', JSON.stringify({ acao: 'desfazer', restaurados, mudadosDepois })],
      );
      return { restaurados, mudadosDepois };
    });
  }

  // --- 456: Anotações pessoais na leitura em tela cheia ----------------------------------------

  private async validarAlvoLeitura(c: import('pg').PoolClient, tipo: 'documento' | 'peca', id: string) {
    const tabela = tipo === 'documento' ? 'app.documentos' : 'app.pecas';
    const filtro = tipo === 'documento' ? 'and excluido_em is null' : '';
    const r = await c.query(`select 1 from ${tabela} where id = $1 ${filtro}`, [id]);
    if (!r.rowCount) {
      throw new NotFoundException(tipo === 'documento' ? 'Documento não encontrado.' : 'Peça não encontrada.');
    }
  }

  @Get('leitura/:tipo/:id/anotacoes')
  async listarAnotacoes(
    @Contexto() ctx: ContextoRequisicao,
    @Param('tipo') tipoBruto: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tipo = umDe(tipoBruto, 'o tipo do item', ALVOS_LEITURA)!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.validarAlvoLeitura(c, tipo, id);
      return (await c.query(
        `select id, trecho, nota, criado_em, atualizado_em
           from app.anotacoes_leitura
          where alvo_tipo = $1 and alvo_id = $2
          order by criado_em desc`,
        [tipo, id],
      )).rows;
    });
  }

  @Post('leitura/:tipo/:id/anotacoes')
  async criarAnotacao(
    @Contexto() ctx: ContextoRequisicao,
    @Param('tipo') tipoBruto: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const tipo = umDe(tipoBruto, 'o tipo do item', ALVOS_LEITURA)!;
    const trecho = texto(b.trecho, 'o trecho', { max: 500, obrigatorio: false });
    const nota = texto(b.nota, 'a anotação', { max: 4000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await this.validarAlvoLeitura(c, tipo, id);
      const r = (await c.query<{ id: string; trecho: string | null; nota: string; criado_em: string }>(
        `insert into app.anotacoes_leitura (alvo_tipo, alvo_id, trecho, nota)
         values ($1, $2, $3, $4)
         returning id, trecho, nota, criado_em`,
        [tipo, id, trecho, nota],
      )).rows[0]!;
      return r;
    });
  }

  @Delete('leitura/anotacoes/:id')
  async excluirAnotacao(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('delete from app.anotacoes_leitura where id = $1 returning id', [id]);
      if (!r.rows[0]) throw new NotFoundException('Anotação não encontrada.');
      return { id };
    });
  }

  // --- 458: Histórico pessoal dos últimos itens abertos/editados -------------------------------

  @Get('preferencias/historico')
  async listarHistorico(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) =>
      (await c.query(
        `select id, tipo, alvo_id, titulo, caminho, acao, visto_em
           from app.historico_pessoal
          where visto_em >= now() - interval '14 days'
          order by visto_em desc
          limit 30`,
      )).rows);
  }

  @Post('preferencias/historico')
  @HttpCode(200)
  async registrarHistorico(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo ?? 'tela', 'o tipo do item', TIPOS_HISTORICO)!;
    const acao = umDe(b.acao ?? 'abriu', 'a ação', ACOES_HISTORICO)!;
    const titulo = texto(b.titulo, 'o título', { max: 200 })!;
    const caminho = texto(b.caminho, 'o caminho', { max: 300 })!;
    if (!caminho.startsWith('/')) {
      throw new BadRequestException('Caminho inválido para o histórico.');
    }
    const alvoId = uuid(b.alvoId, 'o item', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<{ id: string; visto_em: string }>(
        `insert into app.historico_pessoal (tipo, alvo_id, titulo, caminho, acao, visto_em)
         values ($1, $2, $3, $4, $5, now())
         on conflict (usuario_id, caminho) do update
           set tipo = excluded.tipo,
               alvo_id = coalesce(excluded.alvo_id, app.historico_pessoal.alvo_id),
               titulo = excluded.titulo,
               acao = case when excluded.acao = 'editou' then 'editou' else app.historico_pessoal.acao end,
               visto_em = now()
         returning id, visto_em`,
        [tipo, alvoId, titulo, caminho, acao],
      )).rows[0]!;
      return r;
    });
  }

  @Delete('preferencias/historico')
  async limparHistorico(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query('delete from app.historico_pessoal');
      return { ok: true as const };
    });
  }

  // --- 463: Aviso de alteração simultânea no mesmo processo ------------------------------------

  @Post('processos/:id/presenca')
  @HttpCode(200)
  async registrarPresenca(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const proc = (await c.query<{ atualizado_em: string }>(
        'select atualizado_em from app.processos where id = $1 and excluido_em is null',
        [id],
      )).rows[0];
      if (!proc) throw new NotFoundException('Processo não encontrado.');

      const usuario = (await c.query<{ nome: string }>(
        'select nome from app.usuarios where id = app.usuario_atual()',
      )).rows[0];
      const nome = usuario?.nome ?? 'Colega';

      await c.query(
        `insert into app.presenca_processo (processo_id, usuario_id, usuario_nome, visto_em)
         values ($1, app.usuario_atual(), $2, now())
         on conflict (processo_id, usuario_id) do update
           set usuario_nome = excluded.usuario_nome, visto_em = now()`,
        [id, nome],
      );

      const outros = (await c.query<{ usuario_id: string; usuario_nome: string; visto_em: string }>(
        `select usuario_id, usuario_nome, visto_em
           from app.presenca_processo
          where processo_id = $1
            and usuario_id <> app.usuario_atual()
            and visto_em >= now() - interval '90 seconds'
          order by visto_em desc`,
        [id],
      )).rows;

      return {
        atualizado_em: proc.atualizado_em,
        outros,
      };
    });
  }
}
