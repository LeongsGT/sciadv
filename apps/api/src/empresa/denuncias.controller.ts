import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe, uuid } from '../validacao.js';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const CATEGORIAS = ['assedio', 'fraude', 'corrupcao', 'discriminacao', 'seguranca', 'ambiental', 'outro'] as const;
const ESTADOS = ['recebida', 'em_apuracao', 'procedente', 'improcedente', 'arquivada'] as const;

/**
 * Compliance: canal de denúncia e apuração (backlog 398), para o escritório que presta esse serviço
 * ao cliente — e para o jurídico interno que precisa do canal da própria empresa.
 *
 * Três decisões que estão no banco e não só aqui:
 * - o endereço do canal é guardado como hash, igual ao portal: quem perde o link pede outro, e nem
 *   o banco de dados sabe qual era;
 * - a denúncia só é lida pelo sócio administrador e por quem está apurando (RLS), porque é o dado
 *   mais sensível do sistema;
 * - quem denuncia recebe um protocolo aleatório e acompanha por ele, sem se identificar.
 */
@Controller('denuncias')
@UseGuards(ContextoGuard)
export class DenunciasController {
  constructor(private readonly banco: BancoService) {}

  @Get('canais')
  async canais(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select ca.id, ca.nome, ca.aceita_anonima, ca.ativo, ca.criado_em, p.nome cliente,
              (select count(*)::int from app.denuncias d where d.canal_id = ca.id) denuncias,
              (select count(*)::int from app.denuncias d where d.canal_id = ca.id and d.estado in ('recebida', 'em_apuracao')) abertas
         from app.canais_denuncia ca left join app.pessoas p on p.id = ca.pessoa_id
        order by ca.criado_em desc limit 100`)).rows);
  }

  /** Cria o canal e devolve o endereço uma única vez: depois dela, só o hash fica guardado. */
  @Post('canais')
  async criarCanal(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do canal', { max: 160 })!;
    const token = randomBytes(32).toString('base64url');
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador abre um canal de denúncia.');
      const r = (await c.query<{ id: string }>(
        `insert into app.canais_denuncia (pessoa_id, nome, token_hash, aceita_anonima, texto_abertura)
         values ($1, $2, $3, $4, $5) returning id`,
        [uuid(b.pessoaId, 'o cliente', { obrigatorio: false }), nome, hash(token),
          b.aceitaAnonima !== false && b.aceitaAnonima !== 'false',
          texto(b.textoAbertura, 'o texto de abertura', { max: 4000, obrigatorio: false })])).rows[0]!;
      return {
        id: r.id, token,
        recado: 'Guarde o endereço agora: ele não aparece de novo. Se perder, gere um canal novo — o anterior pode ser desligado.',
      };
    });
  }

  @Patch('canais/:id')
  async mexerCanal(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const ativo = b.ativo === true || b.ativo === 'true';
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query('update app.canais_denuncia set ativo = $2 where id = $1 returning id, ativo', [id, ativo]);
      if (!r.rowCount) throw new NotFoundException('Canal não encontrado.');
      return r.rows[0];
    });
  }

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select d.id, d.protocolo, d.anonima, d.categoria, d.estado, d.recebida_em, d.concluida_em,
              ca.nome canal, u.nome apurador,
              (select count(*)::int from app.denuncia_passos x where x.denuncia_id = d.id) passos
         from app.denuncias d join app.canais_denuncia ca on ca.id = d.canal_id
         left join app.usuarios u on u.id = d.apurador_id
        order by (d.estado in ('recebida', 'em_apuracao')) desc, d.recebida_em desc limit 200`)).rows);
  }

  @Get(':id')
  async ver(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const d = (await c.query(
        `select d.*, ca.nome canal, u.nome apurador from app.denuncias d
           join app.canais_denuncia ca on ca.id = d.canal_id
           left join app.usuarios u on u.id = d.apurador_id where d.id = $1`, [id])).rows[0];
      if (!d) throw new NotFoundException('Denúncia não encontrada (ou você não está apurando esta).');
      const passos = (await c.query(
        `select pa.id, pa.o_que, pa.quando, u.nome por from app.denuncia_passos pa
           join app.usuarios u on u.id = pa.por where pa.denuncia_id = $1 order by pa.quando`, [id])).rows;
      return { denuncia: d, passos };
    });
  }

  /** Põe alguém a apurar, anda o estado, e escreve o retorno que o denunciante vê. */
  @Patch(':id')
  async mexer(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const campos: [string, unknown][] = [];
    if ('estado' in b) campos.push(['estado', umDe(b.estado, 'o estado', ESTADOS)]);
    if ('apuradorId' in b) campos.push(['apurador_id', uuid(b.apuradorId, 'o apurador', { obrigatorio: false })]);
    if ('categoria' in b) campos.push(['categoria', umDe(b.categoria, 'a categoria', CATEGORIAS)]);
    if ('conclusao' in b) campos.push(['conclusao', texto(b.conclusao, 'a conclusão', { max: 10_000, obrigatorio: false })]);
    if ('retorno' in b) campos.push(['retorno', texto(b.retorno, 'o retorno ao denunciante', { max: 2000, obrigatorio: false })]);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    const estado = campos.find(([k]) => k === 'estado')?.[1] as string | undefined;
    const fechando = estado === 'procedente' || estado === 'improcedente' || estado === 'arquivada';

    return this.banco.comEscritorio(ctx, async (c) => {
      const sets = campos.map(([k], i) => `${k} = $${i + 2}`);
      // A trava do banco exige que o fecho e a data andem juntos.
      if (estado) sets.push(fechando ? 'concluida_em = coalesce(concluida_em, now())' : 'concluida_em = null');
      const r = (await c.query(
        `update app.denuncias set ${sets.join(', ')} where id = $1 returning id, estado, protocolo`,
        [id, ...campos.map(([, v]) => v)])).rows[0];
      if (!r) throw new NotFoundException('Denúncia não encontrada (ou você não está apurando esta).');
      return r;
    });
  }

  /** Cada passo da apuração fica registrado: é o que sustenta a conclusão depois. */
  @Post(':id/passos')
  async passo(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const oQue = texto(b.oQue, 'o que foi feito', { max: 2000 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.denuncias where id = $1', [id])).rowCount) {
        throw new NotFoundException('Denúncia não encontrada (ou você não está apurando esta).');
      }
      await c.query('insert into app.denuncia_passos (denuncia_id, o_que) values ($1, $2)', [id, oQue]);
      await c.query(`update app.denuncias set estado = 'em_apuracao' where id = $1 and estado = 'recebida'`, [id]);
      return { ok: true };
    });
  }

  /** O relatório de compliance do período, para entregar ao cliente ou ao comitê. */
  @Get('relatorio/:canalId')
  async relatorio(@Contexto() ctx: ContextoRequisicao, @Param('canalId') canalId: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const porCategoria = (await c.query(
        `select categoria, count(*)::int total,
                count(*) filter (where estado = 'procedente')::int procedentes,
                count(*) filter (where estado = 'improcedente')::int improcedentes,
                count(*) filter (where estado in ('recebida', 'em_apuracao'))::int em_aberto
           from app.denuncias where canal_id = $1 group by categoria order by total desc`, [canalId])).rows;
      const tempo = (await c.query<{ dias: string | null }>(
        `select round(avg(extract(epoch from (concluida_em - recebida_em)) / 86400), 1)::text dias
           from app.denuncias where canal_id = $1 and concluida_em is not null`, [canalId])).rows[0]!;
      return {
        porCategoria,
        diasMediosParaConcluir: tempo.dias === null ? null : Number(tempo.dias),
        // O relatório não traz relato nem nome: é agregado de propósito.
        aviso: 'O relatório é agregado de propósito: não traz relato nem identificação. Quem apura vê o caso; o comitê vê o número.',
      };
    });
  }
}
