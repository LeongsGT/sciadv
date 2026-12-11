import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { inteiro, texto, umDe } from '../validacao.js';
import { amigavel } from './ia.controller.js';
import { CopilotoService } from './copiloto.service.js';
import { CONSULTAS } from './copiloto.js';
import { RegrasService } from './regras.service.js';
import { type Acao, CAMPOS, type Condicao, conferirRegra, GATILHOS, type Gatilho, regraEmPalavras, ROTULO_GATILHO } from './regras.js';

/**
 * Copiloto do escritório (321, 325) e as regras "quando acontecer isso, faça aquilo" (326, 327).
 */
@Controller()
@UseGuards(ContextoGuard, RecursoGuard)
export class CopilotoController {
  constructor(private readonly banco: BancoService, private readonly copiloto: CopilotoService, private readonly regras: RegrasService) {}

  // --- 321: perguntar ------------------------------------------------------------------------

  @ExigirRecurso('ia')
  @Post('copiloto/perguntar')
  @HttpCode(200)
  async perguntar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pergunta = texto(b.pergunta, 'a pergunta', { max: 1000 })!;
    return amigavel(() => this.copiloto.perguntar(ctx, pergunta));
  }

  /** O que o copiloto sabe responder, para a tela mostrar antes de a pessoa perguntar. */
  @ExigirRecurso('ia')
  @Get('copiloto/consultas')
  async consultas(@Contexto() ctx: ContextoRequisicao) {
    const pode = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ pode: boolean }>(
      `select app.pode('financeiro') pode`)).rows[0]?.pode ?? false);
    // "O copiloto está ligado?" interessa a todo mundo, mas a configuração da IA só a gestão lê.
    const ligado = await this.banco.comoSistema(async (c) => (await c.query<{ copiloto: boolean }>(
      'select copiloto from app.config_ia where escritorio_id = $1 and ativo', [ctx.escritorioId])).rows[0]?.copiloto ?? false);
    return { ligado, itens: CONSULTAS.filter((x) => pode || !x.financeiro).map((x) => ({ nome: x.nome, descricao: x.descricao })) };
  }

  @ExigirRecurso('ia')
  @Get('copiloto/historico')
  async historico(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select id, pergunta, consulta, resposta, fontes, linhas, util, em from app.copiloto_perguntas
          order by em desc limit 30`)).rows,
    }));
  }

  /** Polegar da pessoa: alimenta a medida de acerto do copiloto (339). */
  @ExigirRecurso('ia')
  @Patch('copiloto/:id')
  async util(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const util = b.util === true;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.copiloto_perguntas set util = $2 where id = $1 returning id', [id, util]);
      if (!r.rowCount) throw new NotFoundException('Pergunta não encontrada.');
      await c.query(
        `insert into app.ia_conferencias (escritorio_id, recurso, alvo_tipo, alvo_id, resultado, usuario_id)
         values ($1, 'copiloto', 'copiloto_pergunta', $2, $3, app.usuario_atual())
         on conflict (escritorio_id, recurso, alvo_id) where alvo_id is not null
         do update set resultado = excluded.resultado, em = now()`,
        [ctx.escritorioId, id, util ? 'seguida' : 'corrigida']);
      return { id, util };
    });
  }

  // --- 326 e 327: regras do escritório ---------------------------------------------------------

  @Get('regras')
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query<{ id: string; nome: string; gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[]; ativa: boolean; testada_em: string | null; testada_achados: number | null; execucoes: number; ultima: string | null }>(
        `select r.id, r.nome, r.gatilho, r.condicoes, r.acoes, r.ativa, r.testada_em, r.testada_achados,
                (select count(*)::int from app.regras_execucoes e where e.regra_id = r.id) execucoes,
                (select max(e.em)::text from app.regras_execucoes e where e.regra_id = r.id) ultima
           from app.regras r order by r.criado_em`)).rows;
      return {
        itens: itens.map((r) => ({ ...r, frase: regraEmPalavras(r.gatilho, r.condicoes, r.acoes) })),
        gatilhos: GATILHOS.map((g) => ({ gatilho: g, rotulo: ROTULO_GATILHO[g], campos: CAMPOS[g] })),
      };
    });
  }

  @Get('regras/execucoes')
  async execucoes(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = inteiro(dias ?? 30, 'os dias', { min: 1, max: 365 });
    return this.banco.comEscritorio(ctx, async (c) => ({
      itens: (await c.query(
        `select e.id, r.nome regra, e.alvo_tipo, e.alvo_id, e.feito, e.erro, e.em
           from app.regras_execucoes e join app.regras r on r.id = e.regra_id
          where e.em > now() - make_interval(days => $1) order by e.em desc limit 200`, [janela])).rows,
    }));
  }

  private leitura(b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome da regra', { max: 120 })!;
    const gatilho = umDe(b.gatilho, 'o gatilho', GATILHOS)!;
    const condicoes = (Array.isArray(b.condicoes) ? b.condicoes : []) as Condicao[];
    const acoes = (Array.isArray(b.acoes) ? b.acoes : []) as Acao[];
    const erros = conferirRegra({ gatilho, condicoes, acoes });
    if (erros.length) throw new BadRequestException(erros.join(' '));
    return { nome, gatilho, condicoes, acoes };
  }

  /** Teste contra o passado, sem fazer nada: quantos fatos teriam casado e alguns exemplos. */
  @Post('regras/testar')
  @HttpCode(200)
  async testar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const r = this.leitura({ ...b, nome: b.nome ?? 'Regra em teste' });
    const dias = inteiro(b.dias ?? 30, 'os dias', { min: 1, max: 365 });
    return this.regras.testar(ctx, r, dias);
  }

  @Post('regras')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const r = this.leitura(b);
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const nova = await c.query<{ id: string }>(
        `insert into app.regras (escritorio_id, nome, gatilho, condicoes, acoes) values ($1, $2, $3, $4, $5) returning id`,
        [ctx.escritorioId, r.nome, r.gatilho, JSON.stringify(r.condicoes), JSON.stringify(r.acoes)]);
      return { id: nova.rows[0]!.id, frase: regraEmPalavras(r.gatilho, r.condicoes, r.acoes) };
    });
  }

  /** Liga, desliga ou troca a regra. Para ligar, ela precisa ter sido testada. */
  @Patch('regras/:id')
  async mexer(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const atual = (await c.query<{ gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[]; testada_em: string | null }>(
        'select gatilho, condicoes, acoes, testada_em from app.regras where id = $1', [id])).rows[0];
      if (!atual) throw new NotFoundException('Regra não encontrada.');
      if ('ativa' in b) {
        if (b.ativa === true && !atual.testada_em) throw new BadRequestException('Teste a regra contra os últimos dias antes de ligá-la.');
        await c.query('update app.regras set ativa = $2 where id = $1', [id, b.ativa === true]);
      }
      if ('acoes' in b || 'condicoes' in b || 'nome' in b || 'gatilho' in b) {
        const r = this.leitura({ nome: b.nome ?? 'Regra', gatilho: b.gatilho ?? atual.gatilho, condicoes: b.condicoes ?? atual.condicoes, acoes: b.acoes ?? atual.acoes });
        // Mudou a regra: o teste anterior não vale mais.
        await c.query('update app.regras set nome = $2, gatilho = $3, condicoes = $4, acoes = $5, testada_em = null, ativa = false where id = $1',
          [id, r.nome, r.gatilho, JSON.stringify(r.condicoes), JSON.stringify(r.acoes)]);
      }
      if (b.testadaAchados !== undefined) {
        await c.query('update app.regras set testada_em = now(), testada_achados = $2 where id = $1',
          [id, inteiro(b.testadaAchados, 'os achados', { min: 0, max: 100_000 })]);
      }
      return { id };
    });
  }

  @Delete('regras/:id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const r = await c.query('delete from app.regras where id = $1 returning id', [id]);
      if (!r.rowCount) throw new NotFoundException('Regra não encontrada.');
      return { id };
    });
  }

  /** Atalho da tela: testa e, se a pessoa quiser, já liga. */
  @Post('regras/:id/ligar')
  @HttpCode(200)
  async ligar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[] }>(
      'select gatilho, condicoes, acoes from app.regras where id = $1', [id])).rows[0]);
    if (!r) throw new NotFoundException('Regra não encontrada.');
    const teste = await this.regras.testar(ctx, r, 30);
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      await c.query('update app.regras set testada_em = now(), testada_achados = $2, ativa = true where id = $1', [id, teste.achados]);
      return { id, ativa: true, ...teste };
    });
  }

  /** O que a regra teria feito no passado, mas sem fazer: usado pelo botão "Testar". */
  @Get('regras/:id/teste')
  async testeDaRegra(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Query('dias') dias?: string) {
    const r = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ gatilho: Gatilho; condicoes: Condicao[]; acoes: Acao[] }>(
      'select gatilho, condicoes, acoes from app.regras where id = $1', [id])).rows[0]);
    if (!r) throw new NotFoundException('Regra não encontrada.');
    const teste = await this.regras.testar(ctx, r, inteiro(dias ?? 30, 'os dias', { min: 1, max: 365 }));
    await this.banco.comEscritorio(ctx, (c) => c.query(
      'update app.regras set testada_em = now(), testada_achados = $2 where id = $1', [id, teste.achados]));
    return teste;
  }
}
