import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { emSequencia } from '../sequencia.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { data, texto, umDe, uuid } from '../validacao.js';
import { conflitos } from './contatos.controller.js';

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO'] as const;
const CANAIS = ['presencial', 'telefone', 'whatsapp', 'email', 'videochamada', 'outro'] as const;

/** Dígitos verificadores do CPF (11) e do CNPJ (14). Rejeita sequências repetidas (111.111.111-11). */
export function documentoValido(n: string): boolean {
  if (!/^(\d{11}|\d{14})$/.test(n) || /^(\d)\1+$/.test(n)) return false;
  const dv = (base: string, pesos: number[]) => {
    const r = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  if (n.length === 11) {
    const p1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
    const d1 = dv(n.slice(0, 9), p1);
    return d1 === Number(n[9]) && dv(n.slice(0, 10), [11, ...p1]) === Number(n[10]);
  }
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = dv(n.slice(0, 12), p1);
  return d1 === Number(n[12]) && dv(n.slice(0, 13), [6, ...p1]) === Number(n[13]);
}

const digitos = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');

/** Campos do cadastro presentes no corpo, já validados, como [coluna, valor]. */
export function camposCliente(b: Record<string, unknown>, criacao: boolean): [string, unknown][] {
  const c: [string, unknown][] = [];
  const tem = (k: string) => criacao || k in b;
  if (tem('nome')) c.push(['nome', texto(b.nome, 'o nome', { max: 200 })]);
  let tipo: string | null = null;
  if (tem('documento')) {
    const doc = digitos(b.documento) || null;
    if (doc && !documentoValido(doc)) throw new BadRequestException('CPF ou CNPJ inválido: os dígitos verificadores não conferem.');
    c.push(['documento', doc]);
    if (doc) tipo = doc.length === 14 ? 'juridica' : 'fisica';
  }
  if (tem('tipo') || tipo) {
    tipo = umDe(b.tipo, 'o tipo de pessoa', ['fisica', 'juridica'] as const, { obrigatorio: false }) ?? tipo ?? 'fisica';
    c.push(['tipo', tipo]);
  }
  const email = tem('email') ? texto(b.email, 'o e-mail', { obrigatorio: false, max: 200 }) : undefined;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-mail inválido.');
  if (email !== undefined) c.push(['email', email?.toLowerCase() ?? null]);
  for (const [k, col, rot] of [['telefone', 'telefone', 'o telefone'], ['whatsapp', 'whatsapp', 'o WhatsApp']] as const) {
    if (!tem(k)) continue;
    const d = digitos(b[k]);
    if (d && (d.length < 10 || d.length > 13)) throw new BadRequestException(`${rot[2]!.toUpperCase()}${rot.slice(3)} precisa ter DDD e número.`);
    c.push([col, d || null]);
  }
  // Backlog 388: os códigos que o cliente corporativo exige na fatura (LEDES). São dele, não nossos.
  for (const [k, col, rot] of [['codigoCliente', 'codigo_cliente', 'o código do cliente'],
                               ['codigoMatter', 'codigo_matter', 'o código da pasta']] as const) {
    if (tem(k)) c.push([col, texto(b[k], rot, { obrigatorio: false, max: 40 })]);
  }
  if (tem('cep')) {
    const cep = digitos(b.cep);
    if (cep && cep.length !== 8) throw new BadRequestException('O CEP precisa ter 8 dígitos.');
    c.push(['cep', cep || null]);
  }
  if (tem('uf')) c.push(['uf', umDe(typeof b.uf === 'string' ? b.uf.toUpperCase() : b.uf, 'a UF', UFS, { obrigatorio: false })]);
  if (tem('nascimento')) c.push(['nascimento', data(b.nascimento, 'a data de nascimento', { obrigatorio: false })]);
  for (const k of ['rg', 'nacionalidade', 'estado_civil', 'profissao', 'representante', 'logradouro', 'numero',
    'complemento', 'bairro', 'cidade'] as const) {
    const chave = k === 'estado_civil' ? 'estadoCivil' : k;
    if (tem(chave)) c.push([k, texto(b[chave], k.replace('_', ' '), { obrigatorio: false, max: 200 })]);
  }
  if (tem('observacoes')) c.push(['observacoes', texto(b.observacoes, 'as observações', { obrigatorio: false, max: 5000 })]);
  if (!criacao && 'ativo' in b) c.push(['ativo', b.ativo === true || b.ativo === 'true']);
  return c;
}

const duplicado = (e: unknown) => (e as { code?: string }).code === '23505'
  ? new BadRequestException('Já existe um cadastro com este CPF/CNPJ no escritório.')
  : e;

@Controller()
@UseGuards(ContextoGuard)
export class ClientesController {
  constructor(private readonly banco: BancoService) {}

  /** Clientes do escritório, com quantidade de processos ativos e prazos em aberto. */
  @Get('clientes')
  async listar(@Contexto() ctx: ContextoRequisicao, @Query('busca') busca?: string, @Query('inativos') inativos?: string) {
    const termo = busca?.trim() || null;
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select pe.id, pe.tipo, pe.nome, pe.documento, pe.email, pe.telefone, pe.whatsapp, pe.cidade, pe.uf, pe.ativo,
              count(distinct pr.id) filter (where pr.status = 'ativo')::int processos_ativos,
              count(distinct pz.id) filter (where pz.status = 'aberto')::int prazos_abertos
         from app.pessoas pe
         left join app.processo_partes pp on pp.pessoa_id = pe.id and pp.eh_cliente
         left join app.processos pr on pr.id = pp.processo_id
         left join app.prazos pz on pz.processo_id = pr.id
        where pe.eh_cliente and pe.excluido_em is null and (pe.ativo or $2)
          and ($1::text is null or pe.nome ilike '%' || $1 || '%'
               or (regexp_replace($1, '\\D', '', 'g') <> '' and pe.documento like regexp_replace($1, '\\D', '', 'g') || '%')
               or pe.email ilike '%' || $1 || '%')
        group by pe.id
        order by lower(pe.nome)
        limit 300`, [termo, inativos === 'sim'])).rows);
  }

  @Post('clientes')
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const campos = camposCliente(b, true);
    return this.banco.comEscritorio(ctx, async (c) => {
      const cols = [...campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
      const vals = [...campos.map(([, v]) => v), true, ctx.usuarioId];
      try {
        const { rows } = await c.query<{ id: string }>(
          `insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, vals);
        const id = rows[0]!.id;
        // Conflito de interesses (backlog 189): o novo cliente já é parte contrária em processo do escritório.
        const nome = campos.find(([k]) => k === 'nome')?.[1] as string | null;
        const doc = campos.find(([k]) => k === 'documento')?.[1] as string | null;
        const conflito = (await conflitos(c, nome, doc)).contrarias;
        if (conflito.length) {
          await c.query(
            `insert into app.alertas (destinatario_id, nivel, tipo, titulo, corpo, processo_id, chave_dedup)
             select u.id, 'alto', 'conflito_interesses', $1, $2, $3, $4 from app.usuarios u
              where u.ativo and (u.papel in ('socio_admin', 'coordenador') or u.id = app.usuario_atual())
             on conflict do nothing`,
            [`Conflito de interesses: ${nome}`, `${nome} acabou de ser cadastrado como cliente, mas é parte contrária em ${conflito.map((x) => x.numero_cnj).join(', ')}.`,
              conflito[0]!.processo_id, `conflito:${id}`]);
        }
        return { id, conflito };
      } catch (e) {
        throw duplicado(e);
      }
    });
  }

  /** Ficha do cliente: cadastro, processos, prazos em aberto, documentos e atendimentos. */
  @Get('clientes/:id')
  async ficha(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const p = await c.query(
        `select pe.*, u.nome criado_por_nome from app.pessoas pe left join app.usuarios u on u.id = pe.criado_por
          where pe.id = $1 and pe.eh_cliente and pe.excluido_em is null`, [id]);
      if (!p.rows[0]) throw new NotFoundException('Cliente não encontrado.');
      const [processos, prazos, documentos, atendimentos] = await emSequencia([
        () => c.query(
          `select pr.id, app.cnj_formatar(pr.numero_cnj) numero_cnj, pr.classe, pr.status, pr.area, pp.polo, t.sigla tribunal,
                  u.nome responsavel,
                  (select string_agg(o.nome, ', ') from app.processo_partes o where o.processo_id = pr.id and not o.eh_cliente) parte_contraria
             from app.processo_partes pp
             join app.processos pr on pr.id = pp.processo_id
             left join ref.tribunais t on t.id = pr.tribunal_id
             left join app.usuarios u on u.id = pr.responsavel_id
            where pp.pessoa_id = $1 and pp.eh_cliente
            order by (pr.status = 'ativo') desc, pr.criado_em desc`, [id]),
        () => c.query(
          `select pz.id, pz.descricao, pz.data_vencimento, pz.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome responsavel
             from app.prazos pz
             join app.processos pr on pr.id = pz.processo_id
             join app.usuarios u on u.id = pz.responsavel_id
            where pz.status = 'aberto'
              and exists (select 1 from app.processo_partes pp where pp.processo_id = pr.id and pp.pessoa_id = $1 and pp.eh_cliente)
            order by pz.data_vencimento`, [id]),
        () => c.query(
          `select d.id, d.compartilhar_cliente, d.tipo, d.nome_arquivo, d.descricao, d.mime_type, d.tamanho_bytes, d.criado_em, d.processo_id,
                  app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome enviado_por,
                  (select json_build_object('id', a.id, 'status', a.status, 'provedor', a.provedor, 'signatarios', a.signatarios, 'documento_assinado_id', a.documento_assinado_id)
                     from app.assinaturas a where a.documento_id = d.id and a.status <> 'cancelado' order by a.criado_em desc limit 1) assinatura
             from app.documentos d
             join app.usuarios u on u.id = d.enviado_por
             left join app.processos pr on pr.id = d.processo_id
            where d.excluido_em is null
              and (d.pessoa_id = $1
                   or exists (select 1 from app.processo_partes pp where pp.processo_id = d.processo_id and pp.pessoa_id = $1 and pp.eh_cliente))
            order by d.criado_em desc`, [id]),
        () => c.query(
          `select a.id, a.canal, a.data_hora, a.resumo, a.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj, u.nome atendido_por
             from app.atendimentos a
             join app.usuarios u on u.id = a.atendido_por
             left join app.processos pr on pr.id = a.processo_id
            where a.pessoa_id = $1
            order by a.data_hora desc limit 100`, [id]),
      ]);
      const conflito = await conflitos(c, p.rows[0].nome, p.rows[0].documento);
      return { ...p.rows[0], processos: processos.rows, prazos: prazos.rows, documentos: documentos.rows, atendimentos: atendimentos.rows,
        conflito: conflito.contrarias };
    });
  }

  @Patch('clientes/:id')
  async editar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const campos = camposCliente(b, false);
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    return this.banco.comEscritorio(ctx, async (c) => {
      try {
        const r = await c.query(
          `update app.pessoas set ${campos.map(([k], i) => `${k} = $${i + 2}`).join(', ')} where id = $1 and eh_cliente returning id`,
          [id, ...campos.map(([, v]) => v)]);
        if (!r.rows[0]) throw new NotFoundException('Cliente não encontrado.');
        // O nome do cliente também aparece nas partes dos processos.
        if (campos.some(([k]) => k === 'nome')) {
          await c.query('update app.processo_partes set nome = $2 where pessoa_id = $1', [id, campos.find(([k]) => k === 'nome')![1]]);
        }
        return { id };
      } catch (e) {
        throw duplicado(e);
      }
    });
  }

  /** Registro de atendimento (ligação, reunião, WhatsApp...). */
  @Post('clientes/:id/atendimentos')
  async atender(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const canal = umDe(b.canal, 'o canal', CANAIS)!;
    const resumo = texto(b.resumo, 'o resumo do atendimento', { max: 5000 })!;
    if (resumo.length < 3) throw new BadRequestException('Descreva o atendimento.');
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const quando = typeof b.dataHora === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(b.dataHora) ? b.dataHora : null;
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into app.atendimentos (pessoa_id, processo_id, canal, data_hora, resumo, atendido_por)
         select $1, $2, $3, coalesce($4::timestamp at time zone e.fuso_horario, now()), $5, app.usuario_atual()
           from app.escritorios e, app.pessoas pe
          where e.id = app.tenant_atual() and pe.id = $1 and pe.eh_cliente
         returning id`, [id, processoId, canal, quando, resumo]);
      if (!r.rows[0]) throw new NotFoundException('Cliente não encontrado.');
      return { id: r.rows[0].id };
    });
  }

  /** Endereço pelo CEP (ViaCEP). Sem internet, devolve vazio e o usuário digita. */
  @Get('cep/:cep')
  async cep(@Param('cep') cep: string) {
    const n = digitos(cep);
    if (n.length !== 8) throw new BadRequestException('O CEP precisa ter 8 dígitos.');
    try {
      const r = await fetch(`https://viacep.com.br/ws/${n}/json/`, { signal: AbortSignal.timeout(6000) });
      const j = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
      if (!r.ok || j.erro) return { encontrado: false };
      return { encontrado: true, logradouro: j.logradouro ?? '', bairro: j.bairro ?? '', cidade: j.localidade ?? '', uf: j.uf ?? '' };
    } catch {
      return { encontrado: false };
    }
  }
}
