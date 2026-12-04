import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { gravarArquivo, novaChaveArquivo } from '../arquivos.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { lerTabela } from '../clientes/importacao.js';
import { lerZip } from '../documentos/texto.js';
import { inserirProcesso, lerProcesso } from '../processos/processos.controller.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { umDe } from '../validacao.js';
import {
  areaImportada, categoriaImportada, dataImportada, mapearColunas, naturezaImportada, numeroCnj, ROTULOS_IMPORTACAO, statusImportado,
  type TipoImportacao, valorImportado,
} from './importar-outros.js';

const MAX_LINHAS = 3000;
const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822',
};

type Linha = { linha: number; ok: boolean; erro?: string; resumo: string };

/**
 * Importação de outros sistemas (backlog 200): processos, prazos e financeiro de planilhas
 * (Astrea, ADVBOX, Projuris ou feitas à mão) e documentos num .zip com uma pasta por processo.
 * Primeiro a prévia (confirmar=false), depois a gravação das linhas válidas. Cada linha é
 * independente: uma com erro não impede as outras.
 */
@Controller('importar')
@UseGuards(ContextoGuard)
export class ImportarOutrosController {
  constructor(private readonly banco: BancoService) {}

  @Post('outros')
  @HttpCode(200)
  async importar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const tipo = umDe(b.tipo, 'o que importar', ['processos', 'prazos', 'financeiro', 'documentos'] as const)!;
    const nome = typeof b.arquivoNome === 'string' ? b.arquivoNome : '';
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Anexe o arquivo.');
    if (dados.length > 50 * 1024 * 1024) throw new BadRequestException('O arquivo pode ter no máximo 50 MB.');
    const confirmar = b.confirmar === true || b.confirmar === 'true';
    if (tipo === 'documentos') return this.documentos(ctx, nome, dados, confirmar);

    let tabela: string[][];
    try {
      tabela = lerTabela(dados, nome);
    } catch (e) {
      throw new BadRequestException((e as Error).message.startsWith('zip') ? 'Não consegui abrir a planilha. Salve de novo em .xlsx ou .csv.' : (e as Error).message);
    }
    if (tabela.length < 2) throw new BadRequestException('A planilha precisa ter a linha de títulos e ao menos uma linha.');
    if (tabela.length - 1 > MAX_LINHAS) throw new BadRequestException(`No máximo ${MAX_LINHAS} linhas por vez.`);
    const { colunas, faltando } = mapearColunas(tabela[0]!, tipo);
    if (faltando.length) throw new BadRequestException(`Não achei a coluna de: ${faltando.map((f) => ROTULOS_IMPORTACAO[f]).join(', ')}. Renomeie o título da coluna e tente de novo.`);
    const linhas = tabela.slice(1).map((l) => Object.fromEntries(colunas.filter((c) => c.campo).map((c) => [c.campo!, (l[c.indice] ?? '').trim()])) as Record<string, string>);

    const resultado = await this.banco.comEscritorio(ctx, async (c) => {
      if (tipo === 'financeiro') await exigirPermissao(c, 'financeiro', 'Você não tem permissão para o financeiro.');
      const usuarios = (await c.query<{ id: string; nome: string; email: string }>('select id, nome, email from app.usuarios where ativo')).rows;
      const responsavel = (v: string | undefined) => {
        if (!v) return { id: ctx.usuarioId };
        const u = usuarios.find((x) => x.email.toLowerCase() === v.toLowerCase() || x.nome.toLowerCase() === v.toLowerCase());
        return u ? { id: u.id } : { erro: `responsável "${v}" não está na equipe` };
      };
      const fazer = tipo === 'processos' ? this.processo.bind(this) : tipo === 'prazos' ? this.prazo.bind(this) : this.lancamento.bind(this);
      const hoje = (await c.query<{ d: string }>('select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
      const vistos = new Set<string>();
      const res: Linha[] = [];
      for (const [i, l] of linhas.entries()) {
        await c.query('savepoint linha');
        try {
          const r = await fazer(c, l, { confirmar, responsavel, hoje, usuario: ctx.usuarioId, vistos });
          if (confirmar) await c.query('release savepoint linha'); else await c.query('rollback to savepoint linha');
          res.push({ linha: i + 2, ok: true, resumo: r });
        } catch (e) {
          await c.query('rollback to savepoint linha');
          res.push({ linha: i + 2, ok: false, resumo: l.numero ?? l.descricao ?? '', erro: (e as Error).message });
        }
      }
      if (confirmar) {
        await c.query('insert into app.importacoes (tipo, arquivo, resumo) values ($1, $2, $3)',
          [tipo, nome.slice(0, 200), JSON.stringify({ total: res.length, importadas: res.filter((r) => r.ok).length })]);
      }
      return res;
    });
    return {
      tipo, colunas: colunas.map((x) => ({ titulo: x.titulo, campo: x.campo, rotulo: x.campo ? ROTULOS_IMPORTACAO[x.campo] : null })),
      total: resultado.length, validas: resultado.filter((r) => r.ok).length, importadas: confirmar ? resultado.filter((r) => r.ok).length : 0,
      linhas: resultado.slice(0, 500),
    };
  }

  private async processo(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<string> {
    const numero = numeroCnj(l.numero ?? '');
    if (!numero) throw new Error('número CNJ inválido (confira os dígitos)');
    if (o.vistos.has(numero)) throw new Error('número repetido na planilha');
    o.vistos.add(numero);
    if ((await c.query('select 1 from app.processos where numero_cnj = $1', [numero])).rowCount) throw new Error('já está cadastrado');
    const resp = o.responsavel(l.responsavel);
    if ('erro' in resp) throw new Error(resp.erro);
    if (!l.cliente) throw new Error('falta o cliente');
    const valor = l.valor ? valorImportado(l.valor) : null;
    const dados = lerProcesso({ numeroCnj: numero, cliente: l.cliente.slice(0, 200), parteContraria: l.contraria?.slice(0, 200) || undefined, area: areaImportada(l.area ?? '') ?? undefined,
      valorCausa: valor?.valor, classe: l.classe?.slice(0, 200) || undefined, responsavelId: resp.id }, o.usuario);
    const { id } = await inserirProcesso(c, dados, 'csv');
    await c.query('update app.processos set status = $2, orgao_julgador = coalesce($3, orgao_julgador) where id = $1',
      [id, statusImportado(l.status ?? ''), l.vara?.slice(0, 200) || null]);
    if (l.observacoes) {
      await c.query('insert into app.comentarios (processo_id, autor_id, corpo) values ($1, app.usuario_atual(), $2)', [id, `Importado: ${l.observacoes.slice(0, 2000)}`]);
    }
    return `${l.numero} · ${l.cliente}`;
  }

  private async prazo(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<string> {
    const numero = numeroCnj(l.numero ?? '');
    if (!numero) throw new Error('número CNJ inválido');
    const proc = (await c.query<{ id: string; responsavel_id: string }>('select id, responsavel_id from app.processos where numero_cnj = $1', [numero])).rows[0];
    if (!proc) throw new Error('processo não cadastrado (importe os processos antes)');
    const venc = dataImportada(l.vencimento ?? '');
    if (!venc) throw new Error('vencimento inválido');
    if (venc < o.hoje) throw new Error('já vencido: confira se foi cumprido');
    const resp = l.responsavel ? o.responsavel(l.responsavel) : { id: proc.responsavel_id };
    if ('erro' in resp) throw new Error(resp.erro);
    const descricao = (l.descricao ?? '').slice(0, 300);
    if (descricao.length < 2) throw new Error('falta a descrição');
    if ((await c.query('select 1 from app.prazos where processo_id = $1 and data_vencimento = $2 and lower(descricao) = lower($3) and status = \'aberto\'', [proc.id, venc, descricao])).rowCount) {
      throw new Error('já existe este prazo');
    }
    await c.query(
      `insert into app.prazos (processo_id, descricao, quantidade, unidade, data_inicio_contagem, vencimento_calculado, data_vencimento,
                               memoria_calculo, versao_motor, responsavel_id, criado_por)
       values ($1, $2, 1, 'dias_corridos', $3, $3, $3, $4, 'importacao', $5, app.usuario_atual())`,
      [proc.id, descricao, venc, JSON.stringify({ regra: 'importado de outro sistema: vencimento informado na planilha', observacoes: l.observacoes ?? null }), resp.id]);
    return `${descricao} · ${venc.split('-').reverse().join('/')}`;
  }

  private async lancamento(c: pg.PoolClient, l: Record<string, string>, o: Opcoes): Promise<string> {
    const v = valorImportado(l.valor ?? '');
    if (!v) throw new Error('valor inválido');
    const venc = dataImportada(l.vencimento ?? '');
    if (!venc) throw new Error('vencimento inválido');
    const pago = l.pagoEm ? dataImportada(l.pagoEm) : null;
    if (l.pagoEm && !pago) throw new Error('data de pagamento inválida');
    const natureza = naturezaImportada(l.tipo ?? '', v.negativo);
    const descricao = (l.descricao ?? '').slice(0, 300);
    if (descricao.length < 2) throw new Error('falta a descrição');
    const pessoa = l.cliente ? (await c.query<{ id: string }>('select id from app.pessoas where app.nome_chave(nome) = app.nome_chave($1) order by eh_cliente desc limit 1', [l.cliente])).rows[0]?.id ?? null : null;
    const numero = l.numero ? numeroCnj(l.numero) : null;
    const processo = numero ? (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1', [numero])).rows[0]?.id ?? null : null;
    await c.query(
      `insert into app.lancamentos (natureza, categoria, descricao, valor, vencimento, pago_em, valor_pago, forma_pagamento, pessoa_id, processo_id, observacoes, criado_por)
       values ($1, $2, $3, $4, $5, $6, case when $6::date is null then null else $4::numeric end, case when $6::date is null then null else 'outro' end, $7, $8, 'Importado de outro sistema', app.usuario_atual())`,
      [natureza, categoriaImportada(l.categoria ?? descricao, natureza), descricao, v.valor, venc, pago, pessoa, processo]);
    return `${natureza === 'receita' ? '+' : '−'} ${descricao} · R$ ${v.valor.toFixed(2).replace('.', ',')}${pessoa ? '' : l.cliente ? ` (cliente "${l.cliente}" não achado: sem cliente)` : ''}`;
  }

  /** ZIP com uma pasta por processo (o nome da pasta tem o número CNJ): cada arquivo entra nos documentos do processo. */
  private async documentos(ctx: ContextoRequisicao, nome: string, dados: Buffer, confirmar: boolean) {
    if (!/\.zip$/i.test(nome)) throw new BadRequestException('Envie um arquivo .zip com uma pasta por processo.');
    let zip: Map<string, Buffer>;
    try {
      zip = lerZip(dados);
    } catch {
      throw new BadRequestException('Não consegui abrir o .zip.');
    }
    const arquivos = [...zip.entries()].filter(([caminho, b]) => !caminho.endsWith('/') && b.length > 0 && !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)/.test(caminho));
    if (arquivos.length > 2000) throw new BadRequestException('No máximo 2000 arquivos por vez.');
    const resultado = await this.banco.comEscritorio(ctx, async (c) => {
      const res: Linha[] = [];
      for (const [i, [caminho, conteudo]] of arquivos.entries()) {
        const partes = caminho.split('/');
        const nomeArq = partes.pop()!.slice(0, 200);
        const numero = partes.map((p) => numeroCnj(p.match(/\d[\d.-]{18,}\d/)?.[0] ?? '')).find(Boolean) ?? null;
        if (!numero) { res.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'a pasta não tem um número CNJ válido' }); continue; }
        const proc = (await c.query<{ id: string }>('select id from app.processos where numero_cnj = $1', [numero])).rows[0];
        if (!proc) { res.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'processo não cadastrado' }); continue; }
        if (conteudo.length > 50 * 1024 * 1024) { res.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'arquivo maior que 50 MB' }); continue; }
        const sha = createHash('sha256').update(conteudo).digest('hex');
        if ((await c.query('select 1 from app.documentos where processo_id = $1 and sha256 = $2 and excluido_em is null', [proc.id, sha])).rowCount) {
          res.push({ linha: i + 1, ok: false, resumo: caminho, erro: 'já está nos documentos do processo' }); continue;
        }
        if (confirmar) {
          const chave = novaChaveArquivo(ctx.escritorioId, nomeArq);
          gravarArquivo(chave, conteudo);
          await c.query(
            `insert into app.documentos (processo_id, tipo, descricao, nome_arquivo, storage_key, mime_type, tamanho_bytes, sha256, enviado_por)
             values ($1, 'outro', $2, $3, $4, $5, $6, $7, app.usuario_atual())`,
            [proc.id, `Importado de ${nome.slice(0, 100)}`, nomeArq, chave, MIME[nomeArq.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', conteudo.length, sha]);
        }
        res.push({ linha: i + 1, ok: true, resumo: caminho });
      }
      if (confirmar) await c.query('insert into app.importacoes (tipo, arquivo, resumo) values ($1, $2, $3)',
        ['documentos', nome.slice(0, 200), JSON.stringify({ total: res.length, importadas: res.filter((r) => r.ok).length })]);
      return res;
    });
    return { tipo: 'documentos' as TipoImportacao | 'documentos', colunas: [], total: resultado.length, validas: resultado.filter((r) => r.ok).length,
      importadas: confirmar ? resultado.filter((r) => r.ok).length : 0, linhas: resultado.slice(0, 500) };
  }
}

interface Opcoes {
  confirmar: boolean; hoje: string; usuario: string; vistos: Set<string>;
  responsavel: (v: string | undefined) => { id: string } | { erro: string };
}
