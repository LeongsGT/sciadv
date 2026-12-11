import { ExigirRecurso, RecursoGuard } from '../infra/recurso.guard.js';
import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { inteiro, texto } from '../validacao.js';
import { amigavel } from './ia.controller.js';
import { IaService } from './ia.service.js';
import { IaDocumentosService } from './ia-documentos.service.js';

/**
 * Ajudas de texto da IA que não precisam de tela própria (backlog 330, 331, 332, 334, 335 e 337):
 * a pessoa manda um texto, a IA devolve outro, e quem decide o que fazer com ele é sempre a pessoa.
 */
@Controller('ia')
@UseGuards(ContextoGuard, RecursoGuard)
@ExigirRecurso('ia')
export class IaTextosController {
  constructor(private readonly ia: IaService, private readonly documentos: IaDocumentosService) {}

  /** 330: o mesmo recado, sem juridiquês, para o advogado revisar antes de mandar ao cliente. */
  @Post('linguagem-simples')
  @HttpCode(200)
  async simples(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const t = texto(b.texto, 'o texto', { max: 8000 })!;
    return amigavel(async () => ({
      texto: await this.ia.perguntar(ctx.escritorioId,
        'Reescreva o texto para uma pessoa sem formação jurídica entender, em português do Brasil. Regras: mantenha todos os fatos, '
        + 'datas, valores e nomes exatamente como estão; troque termo técnico por explicação curta; frases curtas; nada de "Vossa Senhoria"; '
        + 'não prometa resultado nem dê conselho novo; não acrescente nada que não esteja no texto. Devolva só o texto reescrito.',
        t, 'low', 1200, { recurso: 'linguagem_simples', usuarioId: ctx.usuarioId }),
    }));
  }

  /** 335: a transcrição (da audiência ou do atendimento) vira resumo e lista do que fazer. */
  @Post('resumir-transcricao')
  @HttpCode(200)
  async transcricao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const t = texto(b.texto, 'a transcrição', { max: 60_000 })!;
    return amigavel(async () => ({
      texto: await this.ia.perguntar(ctx.escritorioId,
        'Você resume, para um advogado brasileiro, a transcrição de uma audiência ou de um atendimento. Em português, sem markdown pesado: '
        + 'comece com até 6 linhas sobre o que aconteceu e o que ficou decidido; depois, uma lista iniciada por "- " com o que precisa ser '
        + 'feito, com prazo quando o texto citar um. Use só o que está na transcrição; se algo estiver incompreensível, diga isso.',
        t, 'medium', 1500, { timeout: 180_000, recurso: 'resumo_transcricao', usuarioId: ctx.usuarioId }),
    }));
  }

  /** 337: a planilha do adversário contra a nossa conta: onde os números divergem e por quê. */
  @Post('conferir-calculo')
  @HttpCode(200)
  async calculo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const deles = texto(b.deles, 'o cálculo da outra parte', { max: 30_000 })!;
    const nosso = texto(b.nosso, 'o nosso cálculo', { obrigatorio: false, max: 30_000 });
    return amigavel(async () => ({
      texto: await this.ia.perguntar(ctx.escritorioId,
        'Você confere cálculos judiciais brasileiros para um advogado. Compare as duas contas (ou leia a única enviada) e aponte, em tópicos '
        + 'iniciados por "- ": as parcelas que aparecem numa e não na outra, os valores que divergem (com a diferença em reais), o índice e o '
        + 'período de correção quando citados, e os juros. Não refaça o cálculo nem invente índice: aponte onde conferir. '
        + 'Termine com uma linha dizendo qual é a maior divergência. Sem markdown pesado.',
        [nosso ? `<nosso_calculo>\n${nosso}\n</nosso_calculo>` : '(o escritório não enviou cálculo próprio)',
          `<calculo_da_outra_parte>\n${deles}\n</calculo_da_outra_parte>`].join('\n\n'),
        'high', 2500, { timeout: 240_000, recurso: 'conferir_calculo', usuarioId: ctx.usuarioId }),
    }));
  }

  /** 334: o que o adversário vai usar contra a tese da peça, para o advogado se antecipar. */
  @Post('contraponto')
  @HttpCode(200)
  async contraponto(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const t = texto(b.texto, 'o texto da tese ou da peça', { max: 40_000 })!;
    return amigavel(async () => ({
      texto: await this.ia.perguntar(ctx.escritorioId,
        'Você é o advogado da outra parte. Leia a tese enviada e liste, em tópicos iniciados por "- ", os argumentos que enfraquecem essa '
        + 'tese: pontos frágeis do raciocínio, fatos que faltam provar, entendimento majoritário em sentido contrário e requisitos legais '
        + 'que podem não estar atendidos. Não invente número de julgado, súmula nem citação literal: quando lembrar de um entendimento, '
        + 'escreva [CONFERIR: o que buscar]. Termine com a linha "O ponto mais frágil é: ...". Sem markdown pesado.',
        t, 'high', 2000, { timeout: 240_000, recurso: 'contraponto', usuarioId: ctx.usuarioId }),
    }));
  }

  /** 332: pergunta sobre um documento, com os trechos de onde a resposta saiu. */
  @Post('documentos/:id/perguntar')
  @HttpCode(200)
  async perguntarDocumento(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const pergunta = texto(b.pergunta, 'a pergunta', { max: 500 })!;
    return amigavel(() => this.documentos.perguntarDocumento(ctx, id, pergunta));
  }

  /** 331: o que mudou entre duas versões do documento. */
  @Post('documentos/:id/comparar')
  @HttpCode(200)
  async comparar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const a = inteiro(b.versaoA, 'a versão anterior', { min: 1, max: 999 });
    const z = inteiro(b.versaoB, 'a versão nova', { min: 1, max: 999 });
    return amigavel(() => this.documentos.compararVersoes(ctx, id, a, z));
  }
}
