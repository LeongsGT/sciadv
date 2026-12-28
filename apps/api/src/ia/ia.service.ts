import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { recursoDoPlanoAtivo } from '../infra/licenca.js';
import { decifrar } from '../cifra.js';
import { CLASSES, type Classe, classificarPorRegras } from '../intimacoes/classificar.js';
import { avisoTriagem, triarAndamentos } from './triagem.js';
import { conferirTeto, custoCentavos, temFallback, ehRecurso, escolherModelo, type Recurso } from './custo.js';

// Assistente de IA do escritório (backlog 42 e 51), com a chave da API da Anthropic do próprio
// escritório (cifrada no banco). Só vão para a API textos públicos do processo: andamentos e
// intimações do Diário. Notas internas, clientes e documentos não saem do escritório.
//
// Backlog 322, 323 e 324: cada chamada diz para que serve (`recurso`), e daí saem o modelo, o
// esforço, o registro do custo e o corte quando o escritório estoura o teto do mês. Com a IA local
// ligada, a mesma chamada vai para o servidor do próprio escritório.

export class ErroIa extends Error {}

/** O que a chamada é, para escolher o modelo, medir o custo e aparecer na tela do gasto. */
export interface Pedido {
  recurso: Recurso;
  usuarioId?: string | null;
  timeout?: number;
}

@Injectable()
export class IaService {
  private readonly log = new Logger('IA');
  private classificando = false;

  constructor(private readonly banco: BancoService) {}

  /** Configuração da IA do escritório, incluindo o servidor de casa e os preços cadastrados. */
  private async ajustes(escritorioId: string) {
    return this.banco.comoSistema(async (c) => {
      const cfg = (await c.query<{ chave_cifrada: string; base_url: string | null; modelo_local: string | null; teto_mes_centavos: number | null }>(
        'select chave_cifrada, base_url, modelo_local, teto_mes_centavos from app.config_ia where escritorio_id = $1 and ativo',
        [escritorioId])).rows[0];
      if (!cfg) return null;
      const modelos = (await c.query<{ recurso: string; modelo: string; esforco: string }>(
        'select recurso, modelo, esforco from app.ia_modelos where escritorio_id = $1', [escritorioId])).rows;
      const precos = (await c.query<{ modelo: string; entrada_centavos_mi: string; saida_centavos_mi: string }>(
        'select modelo, entrada_centavos_mi, saida_centavos_mi from app.ia_precos where escritorio_id = $1', [escritorioId])).rows;
      const gasto = Number((await c.query<{ g: string }>('select app.ia_gasto_mes($1) g', [escritorioId])).rows[0]?.g ?? 0);
      return { cfg, modelos, precos, gasto };
    });
  }

  private cliente(cfg: { chave_cifrada: string; base_url: string | null }, local: boolean): Anthropic {
    let chave: string;
    try {
      chave = decifrar(cfg.chave_cifrada, 'anthropic');
    } catch {
      throw new ErroIa('Não foi possível ler a chave guardada. Cadastre a chave de novo em Configurações → Assistente de IA.');
    }
    // 323: com o servidor de casa, a chave vale para ele (muitos pedem uma qualquer) e nada sai do escritório.
    return new Anthropic({ apiKey: chave, timeout: 90_000, maxRetries: 2, ...(local && cfg.base_url ? { baseURL: cfg.base_url } : {}) });
  }

  /** Uma pergunta, uma resposta em texto. Erros viram mensagens em português para a tela. */
  async perguntar(escritorioId: string, system: string, conteudo: string, effort: 'low' | 'medium' | 'high', maxTokens: number,
                  opcoes: { timeout?: number } & Partial<Pedido> = {}): Promise<string> {
    const a = await this.ajustes(escritorioId);
    if (!a) throw new ErroIa('O assistente de IA não está ligado. Um sócio pode ligar em Configurações → Assistente de IA.');
    // O plano vale aqui, e não só nas rotas marcadas com @ExigirRecurso('ia'): a revisão da peça, a
    // sugestão da intimação e as rotinas também chegam a este ponto, e todas gastam com a IA.
    if (!(await this.banco.comoSistema((c) => recursoDoPlanoAtivo(c, escritorioId, 'ia')))) {
      throw new ErroIa('Inteligência artificial não está disponível no plano contratado deste escritório. Veja em Licença e plano o que o plano inclui.');
    }
    const recurso: Recurso = opcoes.recurso && ehRecurso(opcoes.recurso) ? opcoes.recurso : 'acervo';
    const escolha = escolherModelo(recurso, a.modelos, a.cfg);
    // 322: teto do escritório, conferido antes de gastar.
    const teto = conferirTeto({ teto_mes_centavos: a.cfg.teto_mes_centavos, gasto_centavos: a.gasto });
    if (!teto.pode) throw new ErroIa(teto.aviso!);
    // Limite do plano (backlog 228, versão hospedada).
    const limite = await this.banco.comoSistema(async (c) => (await c.query<{ max: number; usado: number }>(
      `select l.max_ia_mes max, coalesce(u.chamadas, 0) usado from app.limites_escritorio l
         left join app.ia_uso u on u.escritorio_id = l.escritorio_id and u.mes = date_trunc('month', now())::date
        where l.escritorio_id = $1 and l.max_ia_mes is not null`, [escritorioId])).rows[0]);
    if (limite && limite.usado >= limite.max) throw new ErroIa(`Limite de ${limite.max} pedidos ao assistente de IA neste mês atingido. Volta no mês que vem, ou fale com o suporte para ampliar.`);
    const client = this.cliente(a.cfg, escolha.local);
    const comecou = Date.now();
    try {
      const r = await client.beta.messages.create({
        model: escolha.modelo,
        max_tokens: maxTokens,
        // Se o modelo recusar por política, a própria API tenta de novo num modelo alternativo. Só
        // Opus, Sonnet e Fable têm essa troca no servidor; Haiku e o servidor de casa não.
        ...(temFallback(escolha.modelo, escolha.local) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        output_config: { effort: escolha.esforco ?? effort },
        system,
        messages: [{ role: 'user', content: conteudo }],
      }, opcoes.timeout ? { timeout: opcoes.timeout } : undefined);
      // Uso do mês (limite do plano e acompanhamento do custo).
      await this.banco.comoSistema((c) => c.query(
        `insert into app.ia_uso (escritorio_id, mes, chamadas, tokens_entrada, tokens_saida) values ($1, date_trunc('month', now())::date, 1, $2, $3)
         on conflict (escritorio_id, mes) do update set chamadas = app.ia_uso.chamadas + 1,
           tokens_entrada = app.ia_uso.tokens_entrada + excluded.tokens_entrada, tokens_saida = app.ia_uso.tokens_saida + excluded.tokens_saida`,
        [escritorioId, r.usage?.input_tokens ?? 0, r.usage?.output_tokens ?? 0])).catch(() => undefined);
      const texto = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
      const falha = r.stop_reason === 'refusal' ? 'O assistente não respondeu a este pedido.'
        : !texto ? 'O assistente respondeu vazio. Tente de novo.' : undefined;
      // Uma linha por chamada, com os tokens cobrados; recusa e resposta vazia ficam como falha.
      await this.registrar(escritorioId, {
        // Com fallback no servidor, quem respondeu pode ser outro modelo: o custo vai para ele.
        recurso, usuarioId: opcoes.usuarioId ?? null, modelo: r.model || escolha.modelo, local: escolha.local,
        entrada: r.usage?.input_tokens ?? 0, saida: r.usage?.output_tokens ?? 0, ms: Date.now() - comecou, precos: a.precos,
        ...(falha ? { erro: falha } : {}),
      });
      if (falha) throw new ErroIa(falha);
      return texto;
    } catch (erro) {
      // ErroIa daqui de dentro (recusa, resposta vazia) já foi registrado acima com os tokens.
      if (!(erro instanceof ErroIa)) await this.registrar(escritorioId, {
        recurso, usuarioId: opcoes.usuarioId ?? null, modelo: escolha.modelo, local: escolha.local,
        entrada: 0, saida: 0, ms: Date.now() - comecou, precos: a.precos, erro: (erro as Error).message,
      });
      if (erro instanceof ErroIa) throw erro;
      const onde = escolha.local ? 'do servidor de IA do escritório' : 'da Anthropic';
      if (erro instanceof Anthropic.AuthenticationError || erro instanceof Anthropic.PermissionDeniedError) {
        throw new ErroIa(`A chave da API ${onde} foi recusada. Confira a chave em Configurações → Assistente de IA.`);
      }
      if (erro instanceof Anthropic.RateLimitError) throw new ErroIa('Limite de uso da API atingido. Tente de novo em alguns minutos.');
      if (erro instanceof Anthropic.APIConnectionError) throw new ErroIa(`Sem conexão com a API ${onde}. ${escolha.local ? 'Confira se o servidor de IA está no ar.' : 'Confira a internet.'}`);
      if (erro instanceof Anthropic.APIError) throw new ErroIa(`A API ${onde} respondeu com erro (${erro.status ?? 'sem código'}).`);
      throw erro;
    }
  }

  /** Registro de cada chamada (backlog 322): quem pediu, para quê, qual modelo e quanto custou. */
  private async registrar(escritorioId: string, d: {
    recurso: string; usuarioId: string | null; modelo: string; local: boolean; entrada: number; saida: number; ms: number;
    precos: { modelo: string; entrada_centavos_mi: string; saida_centavos_mi: string }[]; erro?: string;
  }) {
    const custo = custoCentavos(d.modelo, { entrada: d.entrada, saida: d.saida }, d.precos);
    await this.banco.comoSistema((c) => c.query(
      `insert into app.ia_chamadas (escritorio_id, usuario_id, recurso, modelo, local, tokens_entrada, tokens_saida, custo_centavos, ms, ok, erro)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [escritorioId, d.usuarioId, d.recurso, d.modelo, d.local, d.entrada, d.saida, custo ?? 0, d.ms, !d.erro, d.erro?.slice(0, 500) ?? null],
    )).catch(() => undefined);
  }

  /** Teste da chave: uma pergunta mínima. */
  async testar(escritorioId: string): Promise<string> {
    return this.perguntar(escritorioId, 'Responda apenas com a palavra OK.', 'Teste de conexão.', 'low', 64, { recurso: 'teste' });
  }

  /**
   * Resumo dos andamentos e intimações do processo, para o advogado (backlog 42). Uma conexão por vez
   * (banco embutido): lê o processo, fecha, pergunta ao assistente e só então grava o resumo.
   */
  async resumir(ctx: ContextoRequisicao, processoId: string): Promise<{ resumo: string; em: string }> {
    const conteudo = await this.banco.comEscritorio(ctx, (c) => this.conteudoDoProcesso(c, processoId));
    const resumo = await this.perguntar(ctx.escritorioId,
      'Você ajuda advogados brasileiros a se situarem num processo. Com base apenas nos andamentos e intimações enviados, '
      + 'escreva em português, em até 10 linhas curtas: (1) em que pé o processo está, (2) os últimos acontecimentos relevantes '
      + '(decisões, sentença, audiências, prazos abertos por intimação) com as datas, e (3) o que parece ser o próximo passo. '
      + 'Não invente fatos, prazos ou valores que não estejam no texto; se algo não estiver claro, diga que não está claro. '
      + 'Sem cabeçalhos nem markdown; use frases diretas.',
      conteudo, 'medium', 2000, { recurso: 'resumo_processo', usuarioId: ctx.usuarioId });
    const em = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ em: string }>(
      'update app.processos set resumo_ia = $2, resumo_ia_em = now() where id = $1 returning resumo_ia_em::text em', [processoId, resumo])).rows[0]!.em);
    return { resumo, em };
  }

  private async conteudoDoProcesso(c: pg.PoolClient, processoId: string): Promise<string> {
    const p = (await c.query<{ numero: string; classe: string | null; assunto: string | null; vara: string | null; status: string; rito: string }>(
      `select app.cnj_formatar(numero_cnj) numero, classe, assunto, orgao_julgador vara, status::text status, rito from app.processos where id = $1`,
      [processoId])).rows[0];
    if (!p) throw new ErroIa('Processo não encontrado.');
    const andamentos = (await c.query<{ quando: string; descricao: string; complemento: string | null }>(
      `select to_char(data_hora, 'DD/MM/YYYY') quando, descricao, complemento from app.andamentos
        where processo_id = $1 order by data_hora desc limit 80`, [processoId])).rows;
    const intimacoes = (await c.query<{ quando: string; tipo: string | null; teor: string }>(
      `select to_char(data_disponibilizacao, 'DD/MM/YYYY') quando, tipo_comunicacao tipo, left(teor, 4000) teor from app.intimacoes
        where processo_id = $1 order by data_disponibilizacao desc limit 8`, [processoId])).rows;
    if (!andamentos.length && !intimacoes.length) throw new ErroIa('Ainda não há andamentos nem intimações para resumir neste processo.');
    // Camada 1, sem custo: juntadas, conclusões, remessas e certidões não vão para a IA.
    const triagem = triarAndamentos(andamentos);
    return [
      `Processo ${p.numero}${p.classe ? ` · ${p.classe}` : ''}${p.assunto ? ` · ${p.assunto}` : ''}${p.vara ? ` · ${p.vara}` : ''} · situação: ${p.status} · rito: ${p.rito}`,
      '', '<andamentos mais recentes primeiro>',
      ...triagem.mantidos.map((a) => `${a.quando} — ${a.descricao}${a.complemento ? ` (${a.complemento})` : ''}`),
      ...avisoTriagem(triagem),
      '</andamentos>', '', '<intimacoes mais recentes primeiro>',
      ...intimacoes.map((i) => `${i.quando} — ${i.tipo ?? 'intimação'}:\n${i.teor}`),
      '</intimacoes>',
    ].join('\n');
  }

  /**
   * Chamado pelo vigia: classifica as intimações novas pelas regras e, nos escritórios que ligaram
   * a classificação por IA, manda ao assistente as que as regras deixaram como "outro".
   */
  async classificarPendentes(): Promise<number> {
    if (this.classificando) return 0;
    this.classificando = true;
    try {
      const novas = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; teor: string; tipo_comunicacao: string | null }>(
        `select id, teor, tipo_comunicacao from app.intimacoes where classificacao is null order by criado_em desc limit 200`)).rows);
      for (const i of novas) {
        const classe = classificarPorRegras(i.teor, i.tipo_comunicacao);
        await this.banco.comoSistema((c) => c.query(
          `update app.intimacoes set classificacao = $2, classificacao_origem = 'regras' where id = $1`, [i.id, classe]));
      }
      // Até 5 por volta do vigia, para o custo e o tempo ficarem previsíveis.
      const paraIa = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string; teor: string; tipo_comunicacao: string | null }>(
        `select i.id, i.escritorio_id, left(i.teor, 6000) teor, i.tipo_comunicacao from app.intimacoes i
           join app.config_ia ci on ci.escritorio_id = i.escritorio_id and ci.ativo and ci.classificar_com_ia
          where i.classificacao = 'outro' and i.classificacao_origem = 'regras' and i.status in ('pendente', 'verificar')
          order by i.criado_em desc limit 5`)).rows);
      for (const i of paraIa) {
        try {
          const resposta = await this.perguntar(i.escritorio_id,
            `Classifique a intimação judicial brasileira em exatamente uma destas categorias e responda só com a palavra: ${CLASSES.join(', ')}. `
            + 'sentenca = sentença; acordao = acórdão; decisao = decisão interlocutória ou liminar; despacho = despacho de mero expediente; '
            + 'audiencia = designação de audiência; pauta = inclusão em pauta ou sessão de julgamento; citacao = citação; '
            + 'manifestacao = intimação para a parte se manifestar ou praticar ato em prazo; outro = nenhuma das anteriores.',
            `${i.tipo_comunicacao ?? ''}\n${i.teor}`, 'low', 256, { recurso: 'classificacao' });
          const palavra = resposta.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z]+/)?.[0] ?? '';
          const classe: Classe = (CLASSES as readonly string[]).includes(palavra) ? (palavra as Classe) : 'outro';
          await this.banco.comoSistema((c) => c.query(
            `update app.intimacoes set classificacao = $2, classificacao_origem = 'ia' where id = $1`, [i.id, classe]));
        } catch (erro) {
          this.log.warn(`Classificação por IA falhou: ${(erro as Error).message}`);
          break; // chave inválida ou sem internet: tenta na próxima volta
        }
      }
      return novas.length;
    } finally {
      this.classificando = false;
    }
  }

  // --- Sugestão de prazo e tarefa pela IA (backlog 141 e 147) -----------------------------------

  /** Pergunta ao assistente e devolve a sugestão já validada (ou lança ErroIa). */
  private async sugestaoDe(escritorioId: string, i: { teor: string; inteiro_teor: string | null; tipo_comunicacao: string | null; numero: string | null; classe: string | null },
                           tipos: { codigo: string; nome: string; quantidade: number; unidade: string }[]): Promise<SugestaoIa> {
    const resposta = await this.perguntar(escritorioId,
      'Você ajuda advogados brasileiros a triar intimações. Leia o teor (e, se houver, o inteiro teor da decisão) e responda SÓ com um JSON, '
      + 'sem texto antes ou depois, no formato: {"tipo": "<código da lista ou nenhum>", "dias": <número de dias citado no texto ou null>, '
      + '"unidade": "dias_uteis" ou "dias_corridos", "motivo": "<uma frase curta: por que este prazo>", "trecho": "<trecho literal do texto que fundamenta>", '
      + '"tarefa": {"titulo": "<o que fazer, até 80 caracteres>", "descricao": "<passos práticos, até 300 caracteres>"} ou null, '
      + '"audiencia": {"data": "AAAA-MM-DD", "hora": "HH:MM" ou null} ou null}. '
      + 'Use "nenhum" se a intimação não abre prazo para a parte (mero expediente, ciência). Não invente datas nem dias que não estejam no texto. '
      + 'Se for sentença ou acórdão, sugira o recurso cabível conforme o rito (trabalhista: recurso ordinário; juizado: recurso inominado; '
      + 'comum: apelação) e lembre os embargos de declaração na descrição da tarefa.\n\nTipos de prazo disponíveis (código: nome, dias padrão):\n'
      + tipos.map((t) => `${t.codigo}: ${t.nome}, ${t.quantidade} ${t.unidade === 'dias_corridos' ? 'dias corridos' : 'dias úteis'}`).join('\n'),
      [`Processo: ${i.numero ?? 'sem número'}${i.classe ? ` · ${i.classe}` : ''}`, `Tipo de comunicação: ${i.tipo_comunicacao ?? '—'}`,
        '<teor>', i.teor.slice(0, 8000), '</teor>',
        ...(i.inteiro_teor ? ['<inteiro_teor>', i.inteiro_teor.slice(0, 20000), '</inteiro_teor>'] : [])].join('\n'),
      'medium', 1500, { recurso: 'sugestao_prazo' });
    const json = /\{[\s\S]*\}/.exec(resposta)?.[0];
    let bruto: Record<string, unknown>;
    try {
      bruto = JSON.parse(json ?? '') as Record<string, unknown>;
    } catch {
      throw new ErroIa('O assistente não devolveu a sugestão no formato esperado.');
    }
    const tipo = tipos.find((t) => t.codigo === bruto.tipo) ?? null;
    const dias = Number.isInteger(bruto.dias) && (bruto.dias as number) > 0 && (bruto.dias as number) <= 365 ? (bruto.dias as number) : null;
    const tarefa = bruto.tarefa && typeof bruto.tarefa === 'object' ? bruto.tarefa as Record<string, unknown> : null;
    const aud = bruto.audiencia && typeof bruto.audiencia === 'object' ? bruto.audiencia as Record<string, unknown> : null;
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    return {
      tipoCodigo: tipo?.codigo ?? null,
      dias, unidade: bruto.unidade === 'dias_corridos' ? 'dias_corridos' : 'dias_uteis',
      motivo: str(bruto.motivo, 300), trecho: str(bruto.trecho, 400),
      tarefa: tarefa && str(tarefa.titulo, 120) ? { titulo: str(tarefa.titulo, 120)!, descricao: str(tarefa.descricao, 600) } : null,
      audiencia: aud && typeof aud.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(aud.data)
        ? { data: aud.data, hora: typeof aud.hora === 'string' && /^\d{2}:\d{2}$/.test(aud.hora) ? aud.hora : null } : null,
      usouInteiroTeor: Boolean(i.inteiro_teor),
    };
  }

  private async tiposDePrazo(c: pg.PoolClient, escritorioId: string) {
    return (await c.query<{ codigo: string; nome: string; quantidade: number; unidade: string }>(
      `select distinct on (codigo) codigo, nome, quantidade, unidade::text unidade from app.tipos_prazo
        where escritorio_id is null or escritorio_id = $1 order by codigo, escritorio_id nulls last`, [escritorioId])).rows;
  }

  private async dadosIntimacao(c: pg.PoolClient, id: string) {
    return (await c.query<{ escritorio_id: string; teor: string; inteiro_teor: string | null; tipo_comunicacao: string | null; numero: string | null; classe: string | null }>(
      `select i.escritorio_id, i.teor, i.inteiro_teor, i.tipo_comunicacao, coalesce(app.cnj_formatar(pr.numero_cnj), app.cnj_formatar(i.numero_cnj)) numero, pr.classe
         from app.intimacoes i left join app.processos pr on pr.id = i.processo_id where i.id = $1`, [id])).rows[0];
  }

  /** Na tela da intimação ("Sugerir com a IA"): lê, fecha a conexão, pergunta e grava. */
  async sugerirAgora(ctx: ContextoRequisicao, id: string): Promise<SugestaoIa> {
    const { i, tipos } = await this.banco.comEscritorio(ctx, async (c) => {
      const d = await this.dadosIntimacao(c, id);
      if (!d) throw new ErroIa('Intimação não encontrada.');
      return { i: d, tipos: await this.tiposDePrazo(c, ctx.escritorioId) };
    });
    const sug = await this.sugestaoDe(ctx.escritorioId, i, tipos);
    await this.banco.comEscritorio(ctx, (c) => c.query('update app.intimacoes set sugestao_ia = $2, sugestao_ia_em = now() where id = $1', [id, JSON.stringify(sug)]));
    return sug;
  }

  /**
   * Chamado pelo vigia: nos escritórios com a IA ligada e a sugestão de prazos ativa, prepara a
   * sugestão das intimações novas (3 por volta), para a pessoa já abrir a intimação com tudo preenchido.
   */
  async sugerirPendentes(): Promise<number> {
    const fila = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; escritorio_id: string }>(
      `select i.id, i.escritorio_id from app.intimacoes i
         join app.config_ia ci on ci.escritorio_id = i.escritorio_id and ci.ativo and ci.sugerir_prazos
        where i.sugestao_ia_em is null and i.status in ('pendente', 'verificar') and i.criado_em > now() - interval '30 days'
        order by i.criado_em desc limit 3`)).rows);
    let n = 0;
    for (const f of fila) {
      const { i, tipos } = await this.banco.comoSistema(async (c) => ({ i: (await this.dadosIntimacao(c, f.id))!, tipos: await this.tiposDePrazo(c, f.escritorio_id) }));
      let valor: unknown;
      try {
        valor = await this.sugestaoDe(f.escritorio_id, i, tipos);
        n++;
      } catch (erro) {
        valor = { erro: (erro as Error).message };
        if (!(erro instanceof ErroIa) || /chave|conexão|Limite/.test((erro as Error).message)) {
          this.log.warn(`Sugestão por IA: ${(erro as Error).message}`);
          break; // sem chave, sem internet ou limite: tenta na próxima volta
        }
      }
      await this.banco.comoSistema((c) => c.query('update app.intimacoes set sugestao_ia = $2, sugestao_ia_em = now() where id = $1', [f.id, JSON.stringify(valor)]));
    }
    return n;
  }
}

export interface SugestaoIa {
  tipoCodigo: string | null;
  dias: number | null;
  unidade: 'dias_uteis' | 'dias_corridos';
  motivo: string | null;
  trecho: string | null;
  tarefa: { titulo: string; descricao: string | null } | null;
  audiencia: { data: string; hora: string | null } | null;
  usouInteiroTeor: boolean;
}
