import { Injectable, Logger } from '@nestjs/common';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { ErroIa, IaService } from './ia.service.js';
import { catalogoEmTexto, consultaPorNome, fontesDas, lerEscolha, linhasEmTexto, valoresDa } from './copiloto.js';

/**
 * Copiloto do escritório (backlog 321 e 325): a pessoa pergunta em português e a resposta sai dos
 * dados do próprio escritório, com as fontes para conferir.
 *
 * Como funciona, em duas voltas: a IA escolhe UMA consulta pronta do catálogo (ela nunca escreve
 * SQL); o SciAdv roda essa consulta com o login de quem perguntou, então a RLS do banco decide o
 * que aparece; a IA escreve a resposta só com as linhas que voltaram. Sem linhas, a resposta diz
 * que não há nada — nunca inventa.
 */
@Injectable()
export class CopilotoService {
  private readonly log = new Logger('Copiloto');

  constructor(private readonly banco: BancoService, private readonly ia: IaService) {}

  async perguntar(ctx: ContextoRequisicao, pergunta: string): Promise<{
    id: string; resposta: string; consulta: string | null; fontes: { tipo: string; id: string; rotulo: string }[]; linhas: number;
  }> {
    const comecou = Date.now();
    // A configuração da IA só a gestão lê (RLS); se o copiloto está ligado, porém, é do interesse
    // de todo mundo, então a pergunta vai pelo papel do sistema.
    const ligado = await this.banco.comoSistema(async (c) => (await c.query<{ copiloto: boolean }>(
      'select copiloto from app.config_ia where escritorio_id = $1 and ativo', [ctx.escritorioId])).rows[0]?.copiloto ?? false);
    if (!ligado) throw new ErroIa('O copiloto não está ligado. Um sócio pode ligar em Configurações → Assistente de IA.');
    const verFinanceiro = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{ pode: boolean }>(
      `select app.pode('financeiro') pode`)).rows[0]?.pode ?? false);

    // 1ª volta: escolher a consulta. Modelo rápido e barato, porque a tarefa é escolher um nome.
    const escolhido = await this.ia.perguntar(ctx.escritorioId,
      ['Você é o copiloto de um escritório de advocacia brasileiro. Escolha UMA consulta da lista para responder à pergunta e devolva',
        'só um JSON, sem texto em volta: {"consulta": "<nome>", "argumentos": {...}}.',
        'Se nenhuma consulta responder à pergunta, devolva {"consulta": null}.',
        'Nunca invente nomes de consulta nem argumentos que não estejam na lista.',
        '\nConsultas:', catalogoEmTexto(verFinanceiro)].join(' '),
      pergunta, 'low', 300, { recurso: 'copiloto_escolha', usuarioId: ctx.usuarioId });
    const escolha = lerEscolha(escolhido, verFinanceiro);
    if (!escolha) {
      const resposta = 'Esta pergunta eu não consigo responder com os dados do escritório. Eu respondo sobre prazos, tarefas, processos, '
        + 'intimações, agenda, carteira da equipe e atendimento' + (verFinanceiro ? ', além de contas a receber e resultado do mês.' : '.');
      const id = await this.guardar(ctx, { pergunta, consulta: null, argumentos: null, resposta, fontes: [], linhas: 0, ms: Date.now() - comecou });
      return { id, resposta, consulta: null, fontes: [], linhas: 0 };
    }

    // 2ª volta: rodar a consulta com o login de quem perguntou. A RLS faz o resto.
    const c = consultaPorNome(escolha.consulta)!;
    let linhas: Record<string, unknown>[];
    try {
      linhas = await this.banco.comEscritorio(ctx, async (cli) => (await cli.query(c.sql, valoresDa(c, escolha.argumentos))).rows as Record<string, unknown>[]);
    } catch (erro) {
      this.log.warn(`Consulta ${c.nome} falhou: ${(erro as Error).message}`);
      throw new ErroIa('Não consegui consultar os dados agora. Tente de novo em alguns instantes.');
    }

    const resposta = await this.ia.perguntar(ctx.escritorioId,
      ['Você é o copiloto de um escritório de advocacia brasileiro. Responda à pergunta usando SOMENTE a tabela de dados enviada,',
        'que já veio do sistema do escritório. Escreva em português, curto e direto, sem markdown pesado.',
        'Dê números quando a tabela tiver números e cite nomes e datas como estão nela.',
        'Se a tabela estiver vazia, diga que não há nada no período ou na situação perguntada.',
        'Nunca acrescente processos, prazos, valores ou pessoas que não estejam na tabela, e não dê conselho jurídico:',
        'quem decide é o advogado.'].join(' '),
      `Pergunta: ${pergunta}\n\nDados (consulta "${c.nome}", ${linhas.length} linha(s)):\n${linhasEmTexto(linhas)}`,
      'medium', 900, { recurso: 'copiloto', usuarioId: ctx.usuarioId });

    const fontes = fontesDas(c, linhas);
    const id = await this.guardar(ctx, {
      pergunta, consulta: c.nome, argumentos: escolha.argumentos, resposta, fontes, linhas: linhas.length, ms: Date.now() - comecou,
    });
    return { id, resposta, consulta: c.nome, fontes, linhas: linhas.length };
  }

  private async guardar(ctx: ContextoRequisicao, d: {
    pergunta: string; consulta: string | null; argumentos: Record<string, unknown> | null; resposta: string;
    fontes: unknown[]; linhas: number; ms: number;
  }): Promise<string> {
    return this.banco.comEscritorio(ctx, async (c) => (await c.query<{ id: string }>(
      `insert into app.copiloto_perguntas (escritorio_id, usuario_id, pergunta, consulta, argumentos, resposta, fontes, linhas, ms)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [ctx.escritorioId, ctx.usuarioId, d.pergunta, d.consulta, d.argumentos ? JSON.stringify(d.argumentos) : null,
        d.resposta, JSON.stringify(d.fontes), d.linhas, d.ms])).rows[0]!.id);
  }
}
