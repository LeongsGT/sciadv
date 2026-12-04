import { BadRequestException, Body, Controller, Delete, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { AndamentosService } from '../andamentos/andamentos.service.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { alertar, quemSouEu } from '../alertas/alertar.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { numeroCnj, RESULTADOS } from './processos.controller.js';

/**
 * Ficha do processo, o que se faz nela (backlog 218, separado de processos.controller.ts): andamentos
 * lançados à mão, notas, partes, processos relacionados, sigilo, encerramento e reativação.
 */
@Controller('processos')
@UseGuards(ContextoGuard)
export class ProcessoDetalhesController {
  constructor(private readonly banco: BancoService, private readonly andamentos: AndamentosService) {}

  /** "Atualizar andamentos": consulta o DataJud agora. O RLS confirma que o usuário enxerga o processo. */
  @Post(':id/andamentos')
  @HttpCode(200)
  async atualizarAndamentos(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    const visivel = await this.banco.comEscritorio(ctx, async (c) => (await c.query('select 1 from app.processos where id = $1', [id])).rowCount);
    if (!visivel) throw new NotFoundException('Processo não encontrado.');
    return this.andamentos.atualizar(id);
  }

  /** Nota interna no processo, com @menção a colegas (backlog 35). */
  @Post(':id/notas')
  async nota(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const corpo = texto(b.corpo, 'a nota', { max: 5000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = (await c.query<{ numero: string; responsavel_id: string | null }>(
        'select app.cnj_formatar(numero_cnj) numero, responsavel_id from app.processos where id = $1', [id])).rows[0];
      if (!p) throw new NotFoundException('Processo não encontrado.');
      const pessoas = (await c.query<{ id: string; nome: string }>('select id, nome from app.usuarios where ativo')).rows;
      const minusc = corpo.toLowerCase();
      const mencoes = pessoas.filter((u) => minusc.includes(`@${u.nome.toLowerCase()}`) || minusc.includes(`@${u.nome.split(' ')[0]!.toLowerCase()}`)).map((u) => u.id);
      const r = await c.query<{ id: string }>(
        'insert into app.comentarios (processo_id, autor_id, corpo, mencoes) values ($1, app.usuario_atual(), $2, $3) returning id', [id, corpo, mencoes]);
      const eu = await quemSouEu(c);
      for (const d of mencoes) {
        await alertar(c, {
          destinatarioId: d, nivel: 'alto', tipo: 'mencao', titulo: `${eu} citou você no processo ${p.numero}`,
          corpo: corpo.length > 280 ? `${corpo.slice(0, 277)}…` : corpo, chave: `nota:${r.rows[0]!.id}:${d}`, processoId: id,
        });
      }
      return { id: r.rows[0]!.id, mencoes: mencoes.length };
    });
  }

  /** Nova parte (autor, réu, terceiro). Cliente cadastrado pode ser ligado pela pessoaId. */
  @Post(':id/partes')
  async novaParte(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const polo = umDe(b.polo, 'o polo', ['ativo', 'passivo', 'terceiro'] as const)!;
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    const contatoId = uuid(b.contatoId, 'o contato', { obrigatorio: false });
    const ehCliente = b.ehCliente === true || b.ehCliente === 'true' || b.ehCliente === 'on' || !!pessoaId;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      let nome = texto(b.nome, 'o nome da parte', { obrigatorio: !pessoaId && !contatoId, max: 200 });
      let documento: string | null = typeof b.documento === 'string' && /^(\d{11}|\d{14})$/.test(b.documento.replace(/\D/g, '')) ? b.documento.replace(/\D/g, '') : null;
      if (pessoaId) {
        const pe = (await c.query<{ nome: string }>('select nome from app.pessoas where id = $1 and eh_cliente', [pessoaId])).rows[0];
        if (!pe) throw new NotFoundException('Cliente não encontrado.');
        nome = pe.nome;
      } else if (contatoId && !ehCliente) {
        // Parte contrária vinda dos contatos: fica ligada ao cadastro (backlog 25).
        const pe = (await c.query<{ nome: string; documento: string | null }>('select nome, documento from app.pessoas where id = $1', [contatoId])).rows[0];
        if (!pe) throw new NotFoundException('Contato não encontrado.');
        nome = pe.nome;
        documento = pe.documento;
        if (polo !== 'terceiro') await c.query(`update app.pessoas set categorias = array(select distinct unnest(categorias || array['parte_contraria'])) where id = $1 and not eh_cliente`, [contatoId]);
      }
      const r = await c.query<{ id: string }>(
        'insert into app.processo_partes (processo_id, pessoa_id, nome, polo, eh_cliente, documento) values ($1, $2, $3, $4, $5, $6) returning id',
        [id, pessoaId ?? (ehCliente ? null : contatoId), nome, polo, ehCliente, documento]);
      return { id: r.rows[0]!.id };
    });
  }

  @Patch(':id/partes/:parteId')
  async editarParte(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string,
                    @Param('parteId', ParseUUIDPipe) parteId: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('nome' in b) campos.push(['nome', texto(b.nome, 'o nome', { max: 200 })]);
    if ('polo' in b) campos.push(['polo', umDe(b.polo, 'o polo', ['ativo', 'passivo', 'terceiro'] as const)]);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.processo_partes set ${campos.map(([k], i) => `${k} = $${i + 3}`).join(', ')} where id = $1 and processo_id = $2 returning id`,
        [parteId, id, ...campos.map(([, v]) => v)]);
      if (!r.rows[0]) throw new NotFoundException('Parte não encontrada.');
      return { id: parteId };
    });
  }

  /** Remove a parte; o processo precisa continuar com ao menos um cliente. */
  @Delete(':id/partes/:parteId')
  async removerParte(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('parteId', ParseUUIDPipe) parteId: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'excluir', 'Você não tem permissão para excluir.');
      const parte = (await c.query<{ eh_cliente: boolean }>('select eh_cliente from app.processo_partes where id = $1 and processo_id = $2', [parteId, id])).rows[0];
      if (!parte) throw new NotFoundException('Parte não encontrada.');
      if (parte.eh_cliente) {
        const clientes = (await c.query<{ n: number }>('select count(*)::int n from app.processo_partes where processo_id = $1 and eh_cliente', [id])).rows[0]!.n;
        if (clientes <= 1) throw new BadRequestException('O processo precisa de ao menos um cliente. Cadastre outro antes de remover este.');
      }
      await c.query('delete from app.processo_partes where id = $1', [parteId]);
      return { id: parteId };
    });
  }

  /** Liga outro processo da carteira (recurso, incidente, cumprimento de sentença, apenso). */
  @Post(':id/relacionados')
  async relacionar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o tipo de relação', ['incidente', 'recurso', 'cumprimento_sentenca', 'apenso', 'outro'] as const)!;
    const numero = numeroCnj(b.numeroCnj);
    return this.banco.comEscritorio(ctx, async (c) => {
      const outro = (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1', [numero])).rows[0];
      if (!outro) throw new NotFoundException('Esse processo não está na carteira. Cadastre-o antes de relacionar.');
      if (outro.id === id) throw new BadRequestException('Um processo não se relaciona com ele mesmo.');
      await c.query(
        `insert into app.processo_relacoes (processo_id, relacionado_id, tipo) values ($1, $2, $3)
         on conflict (processo_id, relacionado_id) do update set tipo = excluded.tipo`, [id, outro.id, tipo]);
      return { id: outro.id };
    });
  }

  @Delete(':id/relacionados/:outroId')
  async desrelacionar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Param('outroId', ParseUUIDPipe) outroId: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'excluir', 'Você não tem permissão para excluir.');
      await c.query('delete from app.processo_relacoes where (processo_id = $1 and relacionado_id = $2) or (processo_id = $2 and relacionado_id = $1)', [id, outroId]);
      return { id };
    });
  }

  /**
   * Sigilo interno (backlog 39): só as pessoas da lista (e quem liga o sigilo) enxergam o processo.
   * Só gestão. Os acessos entram antes de ligar o sigilo, senão a própria atualização some da vista.
   */
  @Post(':id/sigilo')
  @HttpCode(200)
  async sigilo(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const sigiloso = b.sigiloso === true || b.sigiloso === 'true';
    const acessos = [...new Set((Array.isArray(b.acessos) ? b.acessos : []).map((x) => uuid(x, 'a pessoa')!).concat(ctx.usuarioId))];
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'sigilo', 'Você não tem permissão para definir o sigilo.');
      if (!(await c.query('select 1 from app.processos where id = $1', [id])).rowCount) throw new NotFoundException('Processo não encontrado.');
      await c.query('delete from app.processo_acessos where processo_id = $1 and not (usuario_id = any($2::uuid[]))', [id, acessos]);
      for (const u of acessos) {
        await c.query(
          `insert into app.processo_acessos (processo_id, usuario_id, concedido_por) values ($1, $2, app.usuario_atual())
           on conflict (processo_id, usuario_id) do nothing`, [id, u]);
      }
      await c.query('update app.processos set sigiloso_interno = $2 where id = $1', [id, sigiloso]);
      return { id, sigiloso, acessos: acessos.length };
    });
  }

  /** Encerra (arquiva) o processo com o resultado (backlog 40). */
  @Post(':id/encerrar')
  @HttpCode(200)
  async encerrar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const resultado = umDe(b.resultado, 'o resultado', RESULTADOS)!;
    const encerradoEm = data(b.encerradoEm, 'a data de encerramento', { obrigatorio: false });
    const motivo = texto(b.motivo, 'as observações', { obrigatorio: false, max: 2000 });
    return this.banco.comEscritorio(ctx, async (c) => {
      const abertos = (await c.query<{ n: number }>(
        `select count(*)::int n from app.prazos where processo_id = $1 and status = 'aberto'`, [id])).rows[0]?.n ?? 0;
      if (abertos > 0 && b.mesmoComPrazos !== true && b.mesmoComPrazos !== 'on') {
        throw new BadRequestException(`Há ${abertos} prazo(s) em aberto neste processo. Dê baixa ou cancele antes, ou confirme o encerramento mesmo assim.`);
      }
      const r = await c.query(
        `update app.processos set status = 'arquivado', resultado = $2, motivo_encerramento = $3, monitorado = false,
                encerrado_em = coalesce($4::date, (now() at time zone (select fuso_horario from app.escritorios where id = app.tenant_atual()))::date)
          where id = $1 returning id`, [id, resultado, motivo, encerradoEm]);
      if (!r.rows[0]) throw new NotFoundException('Processo não encontrado.');
      return { id };
    });
  }

  @Post(':id/reativar')
  @HttpCode(200)
  async reativar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query(
        `update app.processos set status = 'ativo', resultado = null, encerrado_em = null, motivo_encerramento = null, monitorado = true
          where id = $1 returning id`, [id]);
      if (!r.rows[0]) throw new NotFoundException('Processo não encontrado.');
      return { id };
    });
  }
}
