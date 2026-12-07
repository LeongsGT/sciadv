import { NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import { valorPorExtenso } from '../financeiro/extenso.js';
import { type Bloco, resolverBlocos } from './blocos.js';

/** Campos que os modelos aceitam, com a explicação que aparece no editor (backlog 76). */
export const CAMPOS: { grupo: string; campos: [string, string][] }[] = [
  { grupo: 'Cliente', campos: [
    ['cliente.nome', 'Nome completo ou razão social'],
    ['cliente.qualificacao', 'Qualificação completa (nacionalidade, estado civil, profissão, RG, CPF/CNPJ e endereço)'],
    ['cliente.cpf_cnpj', 'CPF ou CNPJ formatado'],
    ['cliente.rg', 'RG'], ['cliente.nacionalidade', 'Nacionalidade'], ['cliente.estado_civil', 'Estado civil'],
    ['cliente.profissao', 'Profissão'], ['cliente.representante', 'Representante legal (pessoa jurídica)'],
    ['cliente.endereco', 'Endereço completo'], ['cliente.email', 'E-mail'], ['cliente.telefone', 'Telefone'],
  ] },
  { grupo: 'Processo', campos: [
    ['processo.numero', 'Número CNJ'], ['processo.vara', 'Vara / órgão julgador'], ['processo.comarca', 'Comarca'],
    ['processo.tribunal', 'Tribunal (sigla)'], ['processo.classe', 'Classe'], ['processo.assunto', 'Assunto'],
    ['processo.juiz', 'Juiz'], ['processo.parte_contraria', 'Parte contrária'], ['processo.valor_causa', 'Valor da causa (R$)'],
    ['processo.descricao', 'Frase: "Processo nº ..., em trâmite perante ..., em face de ..."'],
    ['processo.finalidade', 'Finalidade da procuração (o processo, ou "defesa dos direitos" se não houver)'],
  ] },
  { grupo: 'Contrato de honorários', campos: [
    ['contrato.descricao', 'Objeto do contrato'], ['contrato.valor', 'Valor (R$)'], ['contrato.valor_extenso', 'Valor por extenso'],
    ['contrato.percentual_exito', 'Percentual de êxito'], ['contrato.honorarios_texto', 'Frase completa dos honorários'],
  ] },
  { grupo: 'Escritório e advogado', campos: [
    ['escritorio.nome', 'Nome do escritório'], ['escritorio.cnpj', 'CNPJ'], ['escritorio.cnpj_texto', '", inscrito no CNPJ sob o nº ..." (ou nada)'],
    ['escritorio.endereco', 'Endereço do escritório'], ['escritorio.cidade', 'Cidade/UF do escritório'],
    ['advogado.nome', 'Seu nome'], ['advogado.oab', 'Sua OAB (ex.: OAB/MG nº 123.456)'],
  ] },
  { grupo: 'Data', campos: [['data.hoje', 'Hoje por extenso (29 de novembro de 2026)'], ['local_data', 'Cidade/UF e data, para o fecho']] },
];
const CONHECIDOS = new Set(CAMPOS.flatMap((g) => g.campos.map(([c]) => c)));

/**
 * Condições para trechos que só entram em certos casos (backlog 164):
 * {{#se cliente.pessoa_juridica}}...{{#senao}}...{{/se}}. Qualquer campo serve como condição (vale
 * quando está preenchido) e "!" inverte: {{#se !processo.numero}}.
 */
export const CONDICOES: [string, string][] = [
  ['cliente.pessoa_juridica', 'O cliente é pessoa jurídica'],
  ['cliente.pessoa_fisica', 'O cliente é pessoa física'],
  ['processo', 'O documento é de um processo'],
  ['contrato', 'Há contrato de honorários'],
  ['contrato.percentual_exito', 'O contrato tem honorários de êxito'],
  ['advogado.oab', 'Você tem OAB cadastrada'],
];
const CONDICOES_EXTRAS = new Set(CONDICOES.map(([c]) => c));
const ROTULO = new Map(CAMPOS.flatMap((g) => g.campos));

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataExtenso = (iso: string) => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
const dinheiro = (v: string | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const documento = (d: string | null) => !d ? null : d.length === 11
  ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
const oab = (numero: string, uf: string) => `OAB/${uf} nº ${numero.replace(/^(\d+)/, (n) => Number(n).toLocaleString('pt-BR'))}`;
const cep = (c: string | null) => (c ? `${c.slice(0, 5)}-${c.slice(5)}` : null);

export interface Origem { pessoaId?: string | null; processoId?: string | null; contratoId?: string | null }

/** Monta o valor de cada campo a partir do banco (com RLS: só o que a pessoa pode ver). */
export async function valoresDosCampos(c: pg.PoolClient, o: Origem): Promise<Map<string, string | null>> {
  const v = new Map<string, string | null>();
  const esc = (await c.query<{ nome: string; cnpj: string | null; endereco: string | null; cidade: string | null; uf: string | null; hoje: string }>(
    `select nome, cnpj, endereco, cidade, uf::text uf, (now() at time zone fuso_horario)::date::text hoje from app.escritorios where id = app.tenant_atual()`)).rows[0]!;
  const eu = (await c.query<{ nome: string }>('select nome from app.usuarios where id = app.usuario_atual()')).rows[0]!;
  const oabs = (await c.query<{ numero: string; uf: string }>(
    `select numero, uf::text uf from app.oabs where usuario_id = app.usuario_atual() order by criado_em`)).rows;
  const cidade = esc.cidade ? `${esc.cidade}${esc.uf ? `/${esc.uf}` : ''}` : null;
  v.set('escritorio.nome', esc.nome);
  v.set('escritorio.cnpj', documento(esc.cnpj));
  v.set('escritorio.cnpj_texto', esc.cnpj ? `, inscrito no CNPJ sob o nº ${documento(esc.cnpj)}` : '');
  v.set('escritorio.endereco', esc.endereco);
  v.set('escritorio.cidade', cidade);
  v.set('advogado.nome', eu.nome);
  v.set('advogado.oab', oabs.length ? oabs.map((x) => oab(x.numero, x.uf)).join(' e ') : null);
  v.set('data.hoje', dataExtenso(esc.hoje));
  v.set('local_data', `${cidade ? `${cidade}, ` : ''}${dataExtenso(esc.hoje)}.`);

  let processo: Record<string, string | null> | undefined;
  if (o.processoId) {
    processo = (await c.query(
      `select app.cnj_formatar(pr.numero_cnj) numero, pr.orgao_julgador vara, pr.comarca, t.sigla tribunal, pr.classe, pr.assunto, pr.juiz,
              pr.valor_causa::text valor_causa,
              (select string_agg(pp.nome, ', ') from app.processo_partes pp where pp.processo_id = pr.id and not pp.eh_cliente and pp.polo <> 'terceiro') parte_contraria,
              (select pp.pessoa_id::text from app.processo_partes pp where pp.processo_id = pr.id and pp.eh_cliente and pp.pessoa_id is not null order by pp.nome limit 1) cliente_id
         from app.processos pr left join ref.tribunais t on t.id = pr.tribunal_id where pr.id = $1`, [o.processoId])).rows[0];
    if (!processo) throw new NotFoundException('Processo não encontrado.');
  }
  for (const k of ['numero', 'vara', 'comarca', 'tribunal', 'classe', 'assunto', 'juiz', 'parte_contraria']) v.set(`processo.${k}`, processo?.[k] ?? null);
  v.set('processo.valor_causa', processo?.valor_causa ? dinheiro(processo.valor_causa) : null);
  const descricao = processo
    ? `Processo nº ${processo.numero}${processo.vara ? `, em trâmite perante ${processo.vara}` : ''}${processo.parte_contraria ? `, em face de ${processo.parte_contraria}` : ''}.`
    : '';
  v.set('processo.descricao', descricao);
  v.set('processo', processo ? 'sim' : null);
  v.set('processo.finalidade', descricao || 'representar o(a) outorgante em juízo ou fora dele, na defesa de seus direitos e interesses.');

  const pessoaId = o.pessoaId ?? processo?.cliente_id ?? null;
  if (pessoaId) {
    const p = (await c.query<Record<string, string | null>>(
      `select tipo::text tipo, nome, documento, rg, nacionalidade, estado_civil, profissao, representante, email, telefone,
              logradouro, numero, complemento, bairro, cidade, uf::text uf, cep
         from app.pessoas where id = $1`, [pessoaId])).rows[0];
    if (!p) throw new NotFoundException('Cliente não encontrado.');
    const endereco = p.logradouro
      ? [`${p.logradouro}${p.numero ? `, nº ${p.numero}` : ''}${p.complemento ? `, ${p.complemento}` : ''}`, p.bairro,
        p.cidade ? `${p.cidade}${p.uf ? `/${p.uf}` : ''}` : null, p.cep ? `CEP ${cep(p.cep)}` : null].filter(Boolean).join(', ')
      : null;
    for (const k of ['nome', 'rg', 'nacionalidade', 'estado_civil', 'profissao', 'representante', 'email', 'telefone']) v.set(`cliente.${k}`, p[k] ?? null);
    v.set('cliente.cpf_cnpj', documento(p.documento));
    v.set('cliente.endereco', endereco);
    v.set('cliente.pessoa_juridica', p.tipo === 'juridica' ? 'sim' : null);
    v.set('cliente.pessoa_fisica', p.tipo === 'juridica' ? null : 'sim');
    const doc = documento(p.documento);
    v.set('cliente.qualificacao', p.tipo === 'juridica'
      ? [`**${p.nome}**, pessoa jurídica de direito privado`, doc ? `inscrita no CNPJ sob o nº ${doc}` : null,
        endereco ? `com sede na ${endereco}` : null, p.representante ? `neste ato representada por ${p.representante}` : null].filter(Boolean).join(', ')
      : [`**${p.nome}**`, p.nacionalidade, p.estado_civil, p.profissao, p.rg ? `portador(a) do RG nº ${p.rg}` : null,
        doc ? `inscrito(a) no CPF sob o nº ${doc}` : null, endereco ? `residente e domiciliado(a) na ${endereco}` : null].filter(Boolean).join(', '));
  }

  const contrato = (o.contratoId || pessoaId) ? (await c.query<{ tipo: string; descricao: string; valor: string | null; percentual_exito: string | null }>(
    `select tipo::text tipo, descricao, valor::text valor, percentual_exito::text percentual_exito from app.contratos_honorarios
      where ${o.contratoId ? 'id = $1' : "pessoa_id = $1 and status = 'ativo'"} order by criado_em desc limit 1`,
    [o.contratoId ?? pessoaId])).rows[0] : undefined;
  if (o.contratoId && !contrato) throw new NotFoundException('Contrato não encontrado.');
  v.set('contrato', contrato ? 'sim' : null);
  if (contrato) {
    const valor = contrato.valor ? Number(contrato.valor) : null;
    const pct = contrato.percentual_exito ? Number(contrato.percentual_exito) : null;
    v.set('contrato.descricao', contrato.descricao);
    v.set('contrato.valor', valor ? dinheiro(valor) : null);
    v.set('contrato.valor_extenso', valor ? valorPorExtenso(valor) : null);
    v.set('contrato.percentual_exito', pct ? `${pct.toLocaleString('pt-BR')}%` : null);
    const fixo = valor ? `${dinheiro(valor)} (${valorPorExtenso(valor)})` : null;
    const partes = [
      fixo && contrato.tipo === 'mensal' ? `o valor mensal de ${fixo}` : null,
      fixo && contrato.tipo === 'por_ato' ? `o valor de ${fixo} por ato praticado` : null,
      fixo && !['mensal', 'por_ato'].includes(contrato.tipo) ? `o valor de ${fixo}` : null,
      pct ? `${pct.toLocaleString('pt-BR')}% (${pct.toLocaleString('pt-BR')} por cento) sobre o proveito econômico obtido, a título de honorários de êxito` : null,
    ].filter(Boolean);
    v.set('contrato.honorarios_texto', partes.length ? `${partes.join(', acrescido de ')}.` : null);
  }
  return v;
}

/** Resolve os blocos {{#se}}: de dentro para fora, para aceitar um dentro do outro. */
export function resolverCondicoes(modelo: string, valores: Map<string, string | null>): { texto: string; desconhecidos: string[]; erros: string[] } {
  const desconhecidos = new Set<string>();
  const erros: string[] = [];
  const bloco = /\{\{\s*#se\s+(!?)\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}((?:(?!\{\{\s*#se\s)[\s\S])*?)\{\{\s*\/se\s*\}\}/;
  let texto = modelo;
  for (let voltas = 0; voltas < 500; voltas++) {
    const m = bloco.exec(texto);
    if (!m) break;
    const [inteiro, nao, campo, corpo] = m as unknown as [string, string, string, string];
    if (!CONHECIDOS.has(campo) && !CONDICOES_EXTRAS.has(campo)) desconhecidos.add(campo);
    const valor = valores.get(campo);
    const verdade = (valor !== null && valor !== undefined && valor !== '') !== (nao === '!');
    const [entao, senao = ''] = corpo.split(/\{\{\s*#senao\s*\}\}/);
    // Um bloco que ocupa a linha inteira não deixa linha em branco para trás.
    const escolhido = (verdade ? entao : senao)!.replace(/^\n/, '');
    texto = texto.slice(0, m.index) + escolhido + texto.slice(m.index + inteiro.length);
  }
  if (/\{\{\s*#se\s/.test(texto)) erros.push('Há um {{#se ...}} sem o {{/se}} que o fecha.');
  if (/\{\{\s*\/se\s*\}\}/.test(texto)) erros.push('Há um {{/se}} sobrando, sem o {{#se ...}} correspondente.');
  if (/\{\{\s*#senao\s*\}\}/.test(texto)) erros.push('Há um {{#senao}} fora de um bloco {{#se}}.');
  texto = texto.replace(/\{\{\s*[#/](?:se|senao)[^}]*\}\}/g, '');
  return { texto, desconhecidos: [...desconhecidos], erros };
}

/** Carrega os blocos reutilizáveis do escritório atual (com RLS). */
export async function carregarBlocos(c: pg.PoolClient): Promise<Bloco[]> {
  return (await c.query<Bloco>('select nome, conteudo from app.modelo_blocos order by nome')).rows;
}

/** Substitui os {{bloco.nome}}, as condições {{#se}} e os {{campos}}; o que faltar entra em "faltando". */
export function preencher(modelo: string, valores: Map<string, string | null>, blocos: Bloco[] = []): { texto: string; faltando: string[]; desconhecidos: string[]; erros: string[] } {
  const resBlocos = resolverBlocos(modelo, blocos);
  const faltando = new Set<string>(resBlocos.faltando.map((b) => `bloco.${b}`));
  const cond = resolverCondicoes(resBlocos.texto, valores);
  const desconhecidos = new Set<string>(cond.desconhecidos);
  const texto = cond.texto.replace(/\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}/g, (_, campo: string) => {
    if (!CONHECIDOS.has(campo)) { desconhecidos.add(campo); return `[campo desconhecido: ${campo}]`; }
    const valor = valores.get(campo);
    if (valor === null || valor === undefined) { faltando.add(campo); return `[preencher: ${ROTULO.get(campo)?.toLowerCase() ?? campo}]`; }
    return valor;
  });
  return { texto, faltando: [...faltando], desconhecidos: [...desconhecidos], erros: [...resBlocos.erros, ...cond.erros] };
}
