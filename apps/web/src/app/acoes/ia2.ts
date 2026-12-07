'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Copiloto, custo da IA e regras do escritório (backlog 321 a 340).

export async function perguntarCopiloto(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.perguntarCopiloto(txt(fd, 'pergunta') ?? '');
    refresh();
    return { ok: r.resposta };
  });
}

export async function marcarCopiloto(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.marcarCopiloto(txt(fd, 'id')!, txt(fd, 'util') === 'sim');
    refresh();
    return { ok: 'Obrigado: isso ajuda a medir o acerto da IA.' };
  });
}

// --- Regras do escritório -----------------------------------------------------------------------

/** As condições e as ações chegam do formulário como listas paralelas de campos. */
function montarRegra(fd: FormData) {
  const campos = fd.getAll('condCampo').map(String);
  const operadores = fd.getAll('condOperador').map(String);
  const valores = fd.getAll('condValor').map(String);
  const condicoes = campos
    .map((campo, i) => ({ campo, operador: operadores[i] ?? 'igual', valor: valores[i] ?? '' }))
    .filter((c) => c.campo && c.valor.trim());
  const acoes: Record<string, unknown>[] = [];
  const tarefa = txt(fd, 'acaoTarefaTitulo');
  if (tarefa) {
    acoes.push({
      tipo: 'criar_tarefa', titulo: tarefa, descricao: txt(fd, 'acaoTarefaDescricao'),
      ...(txt(fd, 'acaoTarefaDias') ? { dias: Number(txt(fd, 'acaoTarefaDias')) } : {}),
    });
  }
  const aviso = txt(fd, 'acaoAvisoTitulo');
  if (aviso) acoes.push({ tipo: 'avisar', quem: txt(fd, 'acaoAvisoQuem') ?? 'responsavel', titulo: aviso, corpo: txt(fd, 'acaoAvisoCorpo') });
  const etiqueta = txt(fd, 'acaoEtiqueta');
  if (etiqueta) acoes.push({ tipo: 'etiquetar', etiqueta });
  return { nome: txt(fd, 'nome'), gatilho: txt(fd, 'gatilho'), condicoes, acoes };
}

export async function criarRegra(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarRegra(montarRegra(fd));
    refresh();
    return { ok: `Regra criada: ${r.frase} Teste antes de ligar.` };
  });
}

export async function testarRegra(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarRegra(txt(fd, 'id')!, Number(txt(fd, 'dias') ?? 30));
    refresh();
    return {
      ok: r.achados
        ? `Nos últimos dias, ${r.achados} caso(s) teriam entrado nesta regra. Exemplo: ${r.exemplos[0]?.resumo ?? ''}`.slice(0, 400)
        : 'Nenhum caso dos últimos dias teria entrado nesta regra. Ela pode estar restrita demais (ou ainda não aconteceu).',
    };
  });
}

export async function ligarRegra(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const ativa = txt(fd, 'ativa') === 'sim';
    await api.mexerRegra(txt(fd, 'id')!, { ativa });
    refresh();
    return { ok: ativa ? 'Regra ligada: ela passa a valer para o que acontecer de agora em diante.' : 'Regra desligada.' };
  });
}

export async function apagarRegra(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarRegra(txt(fd, 'id')!);
    refresh();
    return { ok: 'Regra apagada.' };
  });
}

// --- Custo, modelo e preço ------------------------------------------------------------------------

export async function salvarPrecoIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPrecoIa({ modelo: txt(fd, 'modelo') ?? '', entrada: txt(fd, 'entrada') ?? '0', saida: txt(fd, 'saida') ?? '0' });
    refresh();
    return { ok: 'Preço guardado. A partir de agora o custo aparece em reais.' };
  });
}

export async function apagarPrecoIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarPrecoIa(txt(fd, 'modelo') ?? '');
    refresh();
    return { ok: 'Preço removido.' };
  });
}

export async function salvarModeloIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarModeloIa({ recurso: txt(fd, 'recurso') ?? '', modelo: txt(fd, 'modelo'), esforco: txt(fd, 'esforco') });
    refresh();
    return { ok: txt(fd, 'modelo') ? 'Modelo escolhido.' : 'Voltou ao modelo padrão.' };
  });
}

// --- Ajudas de texto -------------------------------------------------------------------------------

export async function textoDaIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const qual = txt(fd, 'qual');
    const texto = txt(fd, 'texto') ?? '';
    const r = qual === 'contraponto' ? await api.contraponto(texto)
      : qual === 'transcricao' ? await api.resumirTranscricao(texto)
        : qual === 'calculo' ? await api.conferirCalculo({ deles: texto, nosso: txt(fd, 'nosso') })
          : await api.linguagemSimples(texto);
    return { ok: r.texto };
  });
}
