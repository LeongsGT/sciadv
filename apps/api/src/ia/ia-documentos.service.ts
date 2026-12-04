import { Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { extrairTexto } from '../documentos/texto.js';
import { lerArquivo } from '../arquivos.js';
import { preencher, valoresDosCampos } from '../modelos/preencher.js';
import { ErroIa, IaService } from './ia.service.js';
import { citacoes, lerRevisao, limparRascunho, palavrasDaPergunta, type PontoRevisado } from './respostas.js';

// IA sobre os documentos do escritório (backlog 161, 162, 166 e 167). Diferente do resumo do
// processo, aqui vai o conteúdo de documentos (que pode ter dados pessoais): só funciona com
// "Enviar documentos para a IA" ligado pelo sócio, e cada envio fica na auditoria.
// Uma conexão por vez: lê, fecha, pergunta à IA e só então grava.

const LIMITE_DOCUMENTO = 150_000; // caracteres de um documento mandados para resumo ou revisão
const LIMITE_ACERVO = 90_000; // soma dos trechos na pergunta ao acervo

@Injectable()
export class IaDocumentosService {
  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  /** A linha de config_ia só é visível para a gestão: confere pelo sistema, antes de abrir a conexão da pessoa. */
  private async exigirEnvio(ctx: ContextoRequisicao) {
    const ok = await this.banco.comoSistema(async (c) => (await c.query<{ ok: boolean }>(
      'select coalesce((select enviar_documentos and ativo from app.config_ia where escritorio_id = $1), false) ok', [ctx.escritorioId])).rows[0]?.ok);
    if (!ok) throw new ErroIa('Mandar documentos para a IA está desligado. Um sócio pode ligar em Configurações → Assistente de IA.');
  }

  private async auditar(c: pg.PoolClient, documentoId: string | null, finalidade: string, extra: Record<string, unknown> = {}) {
    await c.query('select audit.evento(app.tenant_atual(), app.usuario_atual(), $1, $2)',
      ['documento_ia', { documento_id: documentoId, finalidade, ...extra }]);
  }

  /** Texto do documento: o extraído para a busca ou, se ainda não houver, extraído agora. */
  private async textoDoDocumento(c: pg.PoolClient, id: string) {
    const d = (await c.query<{ nome_arquivo: string; texto: string | null; storage_key: string; mime_type: string; tipo: string }>(
      'select nome_arquivo, texto, storage_key, mime_type, tipo::text tipo from app.documentos where id = $1 and excluido_em is null', [id])).rows[0];
    if (!d) throw new ErroIa('Documento não encontrado.');
    let texto = d.texto;
    if (!texto) {
      const r = await extrairTexto(await lerArquivo(d.storage_key).catch(() => Buffer.alloc(0)), d.mime_type, d.nome_arquivo);
      texto = r.texto;
    }
    if (!texto || texto.replace(/\s/g, '').length < 50) {
      throw new ErroIa('Este documento não tem texto legível (digitalizado sem OCR ainda, imagem ou formato não suportado).');
    }
    return { ...d, texto };
  }

  /** 162: resumo de documento longo. */
  async resumir(ctx: ContextoRequisicao, id: string): Promise<{ resumo: string; em: string }> {
    await this.exigirEnvio(ctx);
    const d = await this.banco.comEscritorio(ctx, async (c) => {
      const doc = await this.textoDoDocumento(c, id);
      await this.auditar(c, id, 'resumo');
      return doc;
    });
    const cortado = d.texto.length > LIMITE_DOCUMENTO;
    const resumo = await this.ia.perguntar(ctx.escritorioId,
      'Você ajuda advogados brasileiros a ler documentos longos (decisões, laudos, contratos). Escreva em português um resumo fiel, '
      + 'sem markdown pesado: comece com uma linha dizendo o que é o documento; depois, em tópicos curtos iniciados por "- ", os pontos '
      + 'principais (partes, pedidos ou obrigações, valores, datas, prazos, conclusão ou dispositivo). Cite a página ou o trecho quando '
      + 'ajudar a localizar. Não invente nada que não esteja no texto; o que estiver ilegível ou ambíguo, diga que não está claro.',
      `<documento nome="${d.nome_arquivo.replace(/"/g, "'")}">\n${d.texto.slice(0, LIMITE_DOCUMENTO)}\n</documento>`
      + (cortado ? '\n(O documento foi cortado por ser muito longo; avise no fim do resumo que só o começo foi lido.)' : ''),
      'medium', 3000, { timeout: 180_000 });
    const em = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ em: string }>(
      'update app.documentos set resumo_ia = $2, resumo_ia_em = now() where id = $1 returning resumo_ia_em::text em', [id, resumo.slice(0, 20000)])).rows[0]!.em);
    return { resumo, em };
  }

  /** 167: revisão de contrato pela lista de pontos de atenção do escritório. */
  async revisarContrato(ctx: ContextoRequisicao, id: string): Promise<{ pontos: PontoRevisado[]; resumo: string | null; em: string }> {
    await this.exigirEnvio(ctx);
    const { d, pontos } = await this.banco.comEscritorio(ctx, async (c) => {
      const doc = await this.textoDoDocumento(c, id);
      const lista = (await c.query<{ pontos: string[] }>('select pontos_revisao_contrato pontos from app.escritorios where id = app.tenant_atual()')).rows[0]!.pontos;
      if (!lista.length) throw new ErroIa('A lista de pontos de atenção está vazia. Um sócio pode preencher em Configurações → Assistente de IA.');
      await this.auditar(c, id, 'revisao_contrato');
      return { d: doc, pontos: lista };
    });
    const resposta = await this.ia.perguntar(ctx.escritorioId,
      'Você revisa contratos para um escritório de advocacia brasileiro. Para CADA ponto da lista do escritório, diga se o contrato está '
      + 'adequado ("ok"), se merece atenção ("atencao": existe mas tem problema, ambiguidade, valor fora do usual ou risco ao cliente) ou se '
      + 'falta ("ausente"). Responda SÓ com um JSON, sem texto antes ou depois: {"pontos": [{"ponto": "<o texto do ponto, igual à lista>", '
      + '"situacao": "ok" | "atencao" | "ausente", "trecho": "<trecho literal do contrato, curto, ou null>", "comentario": "<por quê, em uma ou duas frases>"}], '
      + '"resumo": "<duas ou três frases com o que mais preocupa>"}. Não invente cláusulas que não estejam no texto. Isto é apoio à revisão: '
      + 'o advogado decide.\n\nLista de pontos do escritório:\n' + pontos.map((p, i) => `${i + 1}. ${p}`).join('\n'),
      `<contrato nome="${d.nome_arquivo.replace(/"/g, "'")}">\n${d.texto.slice(0, LIMITE_DOCUMENTO)}\n</contrato>`,
      'medium', 6000, { timeout: 180_000 });
    let lido: ReturnType<typeof lerRevisao>;
    try {
      lido = lerRevisao(resposta, pontos);
    } catch (erro) {
      throw new ErroIa((erro as Error).message);
    }
    const em = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ em: string }>(
      'update app.documentos set revisao_ia = $2, revisao_ia_em = now() where id = $1 returning revisao_ia_em::text em',
      [id, JSON.stringify(lido)])).rows[0]!.em);
    return { ...lido, em };
  }

  /** 166: pergunta em linguagem natural sobre os documentos (os candidatos vêm da busca de texto). */
  async perguntarAcervo(ctx: ContextoRequisicao, pergunta: string, filtro: { processoId?: string | null; pessoaId?: string | null }) {
    const palavras = palavrasDaPergunta(pergunta);
    if (!palavras.length) throw new ErroIa('Escreva a pergunta com as palavras que aparecem nos documentos (ex.: "multa", "foro", "reajuste").');
    await this.exigirEnvio(ctx);
    const docs = await this.banco.comEscritorio(ctx, async (c) => {
      const consulta = palavras.map((p) => `${p}:*`).join(' | ');
      const rows = (await c.query<{ id: string; nome_arquivo: string; texto: string; numero_cnj: string | null; pessoa: string | null; criado_em: string }>(
        `select d.id, d.nome_arquivo, d.texto, app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome pessoa, d.criado_em::date::text criado_em
           from app.documentos d left join app.processos pr on pr.id = d.processo_id left join app.pessoas pe on pe.id = d.pessoa_id
          where d.excluido_em is null and d.texto is not null and d.busca @@ to_tsquery('simple', $1)
            and ($2::uuid is null or d.processo_id = $2) and ($3::uuid is null or d.pessoa_id = $3)
          order by ts_rank(d.busca, to_tsquery('simple', $1)) desc, d.criado_em desc limit 12`,
        [consulta, filtro.processoId ?? null, filtro.pessoaId ?? null])).rows;
      if (rows.length) await this.auditar(c, null, 'pergunta_acervo', { documentos: rows.map((r) => r.id) });
      return rows;
    });
    if (!docs.length) return { resposta: 'Nenhum documento tem as palavras da pergunta. Tente outros termos.', documentos: [], citados: [] };
    const porDoc = Math.max(4000, Math.floor(LIMITE_ACERVO / docs.length));
    const blocos = docs.map((d, i) => `<documento n="${i + 1}" nome="${d.nome_arquivo.replace(/"/g, "'")}"${d.numero_cnj ? ` processo="${d.numero_cnj}"` : ''}${d.pessoa ? ` cliente="${d.pessoa.replace(/"/g, "'")}"` : ''} data="${d.criado_em}">\n${d.texto.slice(0, porDoc)}\n</documento>`);
    const resposta = await this.ia.perguntar(ctx.escritorioId,
      'Você responde perguntas de advogados sobre os documentos do escritório. Use SÓ os documentos enviados. Responda em português, direto, '
      + 'citando cada documento usado pelo número entre colchetes, como [1] ou [2][3]. Se a resposta pedir uma lista (ex.: quais contratos), '
      + 'faça uma linha por documento com o trecho que justifica. Se nenhum documento responde, diga isso claramente; não invente. '
      + 'Os documentos podem estar cortados: avise quando isso puder mudar a resposta.',
      `${blocos.join('\n\n')}\n\nPergunta: ${pergunta}`, 'medium', 3000, { timeout: 180_000 });
    const lista = docs.map((d, i) => ({ n: i + 1, id: d.id, nome: d.nome_arquivo, numero_cnj: d.numero_cnj, pessoa: d.pessoa }));
    return { resposta, documentos: lista, citados: citacoes(resposta, docs.length) };
  }

  /** 161: rascunho de peça a partir da intimação (e do modelo do escritório, se escolhido). */
  async rascunho(ctx: ContextoRequisicao, intimacaoId: string, o: { modeloId?: string | null; instrucoes?: string | null }) {
    await this.exigirEnvio(ctx);
    const dados = await this.banco.comEscritorio(ctx, async (c) => {
      const i = (await c.query<{ processo_id: string | null; teor: string; inteiro_teor: string | null; tipo: string | null; quando: string }>(
        `select processo_id, teor, inteiro_teor, tipo_comunicacao tipo, to_char(data_disponibilizacao, 'DD/MM/YYYY') quando
           from app.intimacoes where id = $1`, [intimacaoId])).rows[0];
      if (!i) throw new ErroIa('Intimação não encontrada.');
      if (!i.processo_id) throw new ErroIa('Vincule a intimação a um processo antes de pedir o rascunho.');
      let modelo: { nome: string; texto: string } | null = null;
      if (o.modeloId) {
        const m = (await c.query<{ nome: string; conteudo: string }>('select nome, conteudo from app.modelos where id = $1 and ativo', [o.modeloId])).rows[0];
        if (!m) throw new ErroIa('Modelo não encontrado.');
        modelo = { nome: m.nome, texto: preencher(m.conteudo, await valoresDosCampos(c, { processoId: i.processo_id })).texto };
      }
      const p = (await c.query<{ numero: string; classe: string | null; assunto: string | null; vara: string | null; rito: string }>(
        'select app.cnj_formatar(numero_cnj) numero, classe, assunto, orgao_julgador vara, rito::text rito from app.processos where id = $1', [i.processo_id])).rows[0]!;
      const andamentos = (await c.query<{ quando: string; descricao: string }>(
        `select to_char(data_hora, 'DD/MM/YYYY') quando, descricao from app.andamentos where processo_id = $1 order by data_hora desc limit 15`, [i.processo_id])).rows;
      const valores = await valoresDosCampos(c, { processoId: i.processo_id });
      await this.auditar(c, null, 'rascunho_peca', { intimacao_id: intimacaoId, processo_id: i.processo_id, modelo: modelo?.nome ?? null });
      return { i, modelo, p, andamentos, cliente: valores.get('cliente.qualificacao') ?? valores.get('cliente.nome') ?? null, advogado: `${valores.get('advogado.nome') ?? ''}${valores.get('advogado.oab') ? `, ${valores.get('advogado.oab')}` : ''}` };
    });
    const resposta = await this.ia.perguntar(ctx.escritorioId,
      'Você redige RASCUNHOS de peças processuais para um escritório de advocacia brasileiro. O advogado sempre revisa antes de usar. '
      + 'Escreva a peça que responde à intimação, em português formal e objetivo, com endereçamento, qualificação resumida, fatos, '
      + 'fundamentos e pedidos. Use SÓ os fatos do processo e da intimação; onde faltar informação (datas, valores, documentos, provas), '
      + 'escreva [COMPLETAR: o que falta] em vez de inventar. Não invente jurisprudência, números de julgados nem citações literais de lei '
      + 'que você não tenha certeza; prefira indicar [CONFERIR: dispositivo]. Formato do texto: linha começando com "# " é título '
      + 'centralizado; **assim** é negrito; termine com local e data e uma linha de sublinhados para a assinatura do advogado. '
      + 'Se houver modelo do escritório, siga a estrutura e o estilo dele. Responda só com a peça, sem comentários antes ou depois.',
      [
        `Processo ${dados.p.numero}${dados.p.classe ? ` · ${dados.p.classe}` : ''}${dados.p.assunto ? ` · ${dados.p.assunto}` : ''}${dados.p.vara ? ` · ${dados.p.vara}` : ''} · rito ${dados.p.rito}`,
        dados.cliente ? `Cliente representado: ${dados.cliente}` : '',
        dados.advogado ? `Advogado: ${dados.advogado}` : '',
        '', `<intimacao data="${dados.i.quando}" tipo="${dados.i.tipo ?? ''}">`, dados.i.teor.slice(0, 12000), '</intimacao>',
        ...(dados.i.inteiro_teor ? ['<inteiro_teor>', dados.i.inteiro_teor.slice(0, 40000), '</inteiro_teor>'] : []),
        '<andamentos recentes>', ...dados.andamentos.map((a) => `${a.quando} — ${a.descricao}`), '</andamentos>',
        ...(dados.modelo ? [`<modelo_do_escritorio nome="${dados.modelo.nome.replace(/"/g, "'")}">`, dados.modelo.texto.slice(0, 40000), '</modelo_do_escritorio>'] : []),
        ...(o.instrucoes ? ['<instrucoes_do_advogado>', o.instrucoes, '</instrucoes_do_advogado>'] : []),
      ].filter((l) => l !== '').join('\n'),
      'high', 16000, { timeout: 300_000 });
    return { texto: limparRascunho(resposta), processoId: dados.i.processo_id!, modelo: dados.modelo?.nome ?? null };
  }
}
