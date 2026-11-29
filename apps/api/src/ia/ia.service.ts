import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { decifrar } from '../cifra.js';
import { CLASSES, type Classe, classificarPorRegras } from '../intimacoes/classificar.js';

// Assistente de IA do escritório (backlog 42 e 51), com a chave da API da Anthropic do próprio
// escritório (cifrada no banco). Só vão para a API textos públicos do processo: andamentos e
// intimações do Diário. Notas internas, clientes e documentos não saem do escritório.
const MODELO = 'claude-opus-5-5';

export class ErroIa extends Error {}

@Injectable()
export class IaService {
  private readonly log = new Logger('IA');
  private classificando = false;

  constructor(private readonly banco: BancoService) {}

  private async cliente(escritorioId: string): Promise<Anthropic | null> {
    const cfg = await this.banco.comoSistema(async (c) => (await c.query<{ chave_cifrada: string }>(
      'select chave_cifrada from app.config_ia where escritorio_id = $1 and ativo', [escritorioId])).rows[0]);
    if (!cfg) return null;
    let chave: string;
    try {
      chave = decifrar(cfg.chave_cifrada, 'anthropic');
    } catch {
      throw new ErroIa('Não foi possível ler a chave guardada. Cadastre a chave de novo em Configurações → Assistente de IA.');
    }
    return new Anthropic({ apiKey: chave, timeout: 90_000, maxRetries: 2 });
  }

  /** Uma pergunta, uma resposta em texto. Erros viram mensagens em português para a tela. */
  async perguntar(escritorioId: string, system: string, conteudo: string, effort: 'low' | 'medium', maxTokens: number): Promise<string> {
    const client = await this.cliente(escritorioId);
    if (!client) throw new ErroIa('O assistente de IA não está ligado. Um sócio pode ligar em Configurações → Assistente de IA.');
    try {
      const r = await client.beta.messages.create({
        model: MODELO,
        max_tokens: maxTokens,
        // Se o modelo recusar por política, a própria API tenta de novo num modelo alternativo.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort },
        system,
        messages: [{ role: 'user', content: conteudo }],
      });
      if (r.stop_reason === 'refusal') throw new ErroIa('O assistente não respondeu a este pedido.');
      const texto = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
      if (!texto) throw new ErroIa('O assistente respondeu vazio. Tente de novo.');
      return texto;
    } catch (erro) {
      if (erro instanceof ErroIa) throw erro;
      if (erro instanceof Anthropic.AuthenticationError || erro instanceof Anthropic.PermissionDeniedError) {
        throw new ErroIa('A chave da API da Anthropic foi recusada. Confira a chave em Configurações → Assistente de IA.');
      }
      if (erro instanceof Anthropic.RateLimitError) throw new ErroIa('Limite de uso da API atingido. Tente de novo em alguns minutos.');
      if (erro instanceof Anthropic.APIConnectionError) throw new ErroIa('Sem conexão com a API da Anthropic. Confira a internet.');
      if (erro instanceof Anthropic.APIError) throw new ErroIa(`A API da Anthropic respondeu com erro (${erro.status ?? 'sem código'}).`);
      throw erro;
    }
  }

  /** Teste da chave: uma pergunta mínima. */
  async testar(escritorioId: string): Promise<string> {
    return this.perguntar(escritorioId, 'Responda apenas com a palavra OK.', 'Teste de conexão.', 'low', 64);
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
      conteudo, 'medium', 2000);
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
    return [
      `Processo ${p.numero}${p.classe ? ` · ${p.classe}` : ''}${p.assunto ? ` · ${p.assunto}` : ''}${p.vara ? ` · ${p.vara}` : ''} · situação: ${p.status} · rito: ${p.rito}`,
      '', '<andamentos mais recentes primeiro>',
      ...andamentos.map((a) => `${a.quando} — ${a.descricao}${a.complemento ? ` (${a.complemento})` : ''}`),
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
            `${i.tipo_comunicacao ?? ''}\n${i.teor}`, 'low', 256);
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
}
