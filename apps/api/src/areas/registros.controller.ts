import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { type Campo, REGISTROS, type Registro, registroDe } from './registros.js';

/**
 * Os registros das áreas (backlog 373 a 383): tributário, certidões, precatórios, depósitos,
 * condenações, contratos do cliente, recuperação judicial, perícias, testemunhas e as tabelas de
 * custas, honorários e piso da previdência.
 *
 * Um controlador só, dirigido pelo catálogo em registros.ts: a RLS do banco é que decide quem lê e
 * quem escreve, e a auditoria já está nos gatilhos. Aqui só valida o que entra.
 */
@Controller('areas/registros')
@UseGuards(ContextoGuard)
export class RegistrosController {
  constructor(private readonly banco: BancoService) {}

  @Get()
  catalogo() {
    return REGISTROS.map((r) => ({
      chave: r.chave, titulo: r.titulo, paraQue: r.paraQue, campos: r.campos,
      financeiro: !!r.financeiro, vencimento: r.vencimento ?? null, pai: r.pai ?? null,
    }));
  }

  /** O que está vencendo nos registros que têm data de vencimento (certidão, contrato, laudo). */
  @Get('vencendo')
  async vencendo(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const prazo = Math.min(365, Math.max(1, Number(dias) || 30));
    const comVencimento = REGISTROS.filter((r) => r.vencimento);
    return this.banco.comEscritorio(ctx, async (c) => {
      const saida: { registro: string; titulo: string; aviso: string; itens: Record<string, unknown>[] }[] = [];
      for (const r of comVencimento) {
        const v = r.vencimento!;
        const quitado = v.quitado ? `and ${v.quitado} is null` : '';
        const { rows } = await c.query(
          `select * from app.${r.tabela}
            where ${v.campo} is not null and ${v.campo} <= current_date + $1::int ${quitado}
            order by ${v.campo} limit 100`, [prazo]);
        if (rows.length) saida.push({ registro: r.chave, titulo: r.titulo, aviso: v.aviso, itens: rows });
      }
      return { dias: prazo, grupos: saida };
    });
  }

  @Get(':chave')
  async listar(
    @Contexto() ctx: ContextoRequisicao,
    @Param('chave') chave: string,
    @Query('pessoaId') pessoaId?: string,
    @Query('processoId') processoId?: string,
    @Query('busca') busca?: string,
    @Query('paiId') paiId?: string,
  ) {
    const r = this.achar(chave);
    const onde: string[] = [];
    const valores: unknown[] = [];
    const filtro = (campo: string, valor: string | undefined) => {
      if (!valor || !r.campos.some((c) => c.nome === campo)) return;
      if (!/^[0-9a-f-]{36}$/i.test(valor)) throw new BadRequestException('Filtro inválido.');
      valores.push(valor);
      onde.push(`${campo} = $${valores.length}`);
    };
    filtro('pessoa_id', pessoaId);
    filtro('processo_id', processoId);
    if (r.pai) filtro(r.pai.campo, paiId);
    const textos = r.campos.filter((c) => c.tipo === 'texto' && c.max && c.max <= 300).map((c) => c.nome);
    if (busca && textos.length) {
      valores.push(`%${busca.slice(0, 80)}%`);
      onde.push(`(${textos.map((t) => `coalesce(${t}, '') ilike $${valores.length}`).join(' or ')})`);
    }
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select * from app.${r.tabela} ${onde.length ? `where ${onde.join(' and ')}` : ''} order by ${r.ordem} limit 500`, valores)).rows);
  }

  @Post(':chave')
  async criar(@Contexto() ctx: ContextoRequisicao, @Param('chave') chave: string, @Body() b: Record<string, unknown>) {
    const r = this.achar(chave);
    const valores = this.ler(r, b, true);
    const campos = [...valores.keys()];
    if (!campos.length) throw new BadRequestException('Nada para gravar.');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `insert into app.${r.tabela} (${campos.join(', ')}) values (${campos.map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
      [...valores.values()])).rows[0]);
  }

  @Patch(':chave/:id')
  async alterar(@Contexto() ctx: ContextoRequisicao, @Param('chave') chave: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const r = this.achar(chave);
    this.conferirId(id);
    const valores = this.ler(r, b, false);
    const campos = [...valores.keys()];
    if (!campos.length) throw new BadRequestException('Nada para alterar.');
    const linha = await this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `update app.${r.tabela} set ${campos.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1 returning *`,
      [id, ...valores.values()])).rows[0]);
    if (!linha) throw new NotFoundException(`${r.titulo}: registro não encontrado.`);
    return linha;
  }

  @Delete(':chave/:id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('chave') chave: string, @Param('id') id: string) {
    const r = this.achar(chave);
    this.conferirId(id);
    const n = await this.banco.comEscritorio(ctx, async (c) => (await c.query(`delete from app.${r.tabela} where id = $1`, [id])).rowCount);
    if (!n) throw new NotFoundException(`${r.titulo}: registro não encontrado.`);
    return { ok: true };
  }

  private achar(chave: string): Registro {
    const r = registroDe(chave);
    if (!r) throw new NotFoundException('Registro desconhecido.');
    return r;
  }

  private conferirId(id: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Identificador inválido.');
  }

  /** Lê o corpo pelo catálogo: o que não está no catálogo não entra no SQL. */
  private ler(r: Registro, b: Record<string, unknown>, criando: boolean): Map<string, unknown> {
    const saida = new Map<string, unknown>();
    for (const campo of r.campos) {
      const bruto = b[campo.nome];
      if (bruto === undefined) {
        if (criando && campo.obrigatorio) throw new BadRequestException(`Informe ${campo.rotulo}.`);
        continue;
      }
      const v = this.valor(campo, bruto);
      if (v === null && campo.obrigatorio) throw new BadRequestException(`Informe ${campo.rotulo}.`);
      // No cadastro, campo vazio é "não informei": fica de fora do insert para o valor padrão da
      // coluna valer (há coluna not null com padrão, como as remunerações do vínculo). Na alteração,
      // vazio é "apague o que estava lá", e aí o nulo vai mesmo.
      if (v === null && criando) continue;
      saida.set(campo.nome, v);
    }
    return saida;
  }

  private valor(campo: Campo, bruto: unknown): unknown {
    if (bruto === null || bruto === '') return null;
    switch (campo.tipo) {
      case 'texto':
      case 'texto_longo': {
        const s = String(bruto).trim();
        if (!s) return null;
        if (s.length > (campo.max ?? 2000)) throw new BadRequestException(`${campo.rotulo}: no máximo ${campo.max ?? 2000} caracteres.`);
        return s;
      }
      case 'numero':
      case 'dinheiro': {
        const n = Number(String(bruto).replace(/\./g, '').replace(',', '.'));
        if (!Number.isFinite(n) || n < (campo.min ?? 0) || n > (campo.max ?? 999_999_999)) throw new BadRequestException(`${campo.rotulo}: valor inválido.`);
        return n;
      }
      case 'inteiro': {
        const n = Number(bruto);
        if (!Number.isInteger(n) || n < (campo.min ?? 0) || n > (campo.max ?? 1_000_000)) throw new BadRequestException(`${campo.rotulo}: valor inválido.`);
        return n;
      }
      case 'data': {
        const s = String(bruto);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException(`${campo.rotulo}: informe a data (AAAA-MM-DD).`);
        return s;
      }
      case 'booleano':
        return bruto === true || bruto === 'true' || bruto === 'on';
      case 'uuid': {
        const s = String(bruto);
        this.conferirId(s);
        return s;
      }
      case 'enum': {
        const s = String(bruto);
        if (!campo.opcoes?.includes(s)) throw new BadRequestException(`${campo.rotulo}: opção inválida.`);
        return s;
      }
      case 'lista': {
        // Uma por linha na tela, array de texto no banco.
        const itens = String(bruto).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 100);
        if (itens.some((x) => x.length > 200)) throw new BadRequestException(`${campo.rotulo}: cada item tem no máximo 200 caracteres.`);
        return itens;
      }
      case 'jsonb':
        return JSON.stringify(bruto);
    }
  }
}
