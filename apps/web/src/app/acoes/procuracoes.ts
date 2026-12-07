'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Procurações, poderes e validade de documento (backlog 421 e 432).
//

/** Uma linha por outorgado: "nome | OAB | UF". Só o nome é obrigatório. */
function lerOutorgados(fd: FormData): { nome: string; oab?: string; uf?: string }[] {
  return (txt(fd, 'outorgados') ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [nome, oab, uf] = l.split('|').map((x) => x.trim());
      return { nome: nome ?? '', oab: oab || undefined, uf: uf || undefined };
    });
}

/** Os poderes marcados nas caixas de seleção. */
const lerPoderes = (fd: FormData) => fd.getAll('poderes').filter((p): p is string => typeof p === 'string' && p !== '');

export async function criarProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const outorgados = lerOutorgados(fd);
    if (!outorgados.length) return { erro: 'Diga para quem vão os poderes: um outorgado por linha.' };
    const poderes = lerPoderes(fd);
    if (!poderes.length) return { erro: 'Marque os poderes da procuração.' };
    const r = await api.criarProcuracao({
      pessoaId: txt(fd, 'pessoaId'), outorganteNome: txt(fd, 'outorganteNome'),
      outorgados, poderes, poderesTexto: txt(fd, 'poderesTexto'),
      abrangencia: txt(fd, 'abrangencia') ?? 'geral',
      assinadaEm: txt(fd, 'assinadaEm'), validaAte: txt(fd, 'validaAte'),
      documentoId: txt(fd, 'documentoId'), estado: txt(fd, 'estado') ?? 'vigente',
      observacao: txt(fd, 'observacao'),
    });
    refresh();
    return {
      ok: r.abrangencia === 'geral'
        ? 'Procuração cadastrada com abrangência geral: ela cobre todos os processos deste cliente.'
        : 'Procuração cadastrada. Vincule os processos em que ela foi juntada, senão nenhum fica coberto.',
    };
  });
}

export async function alterarProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    const estado = txt(fd, 'estado');
    if (estado) corpo.estado = estado;
    // Validade em branco limpa a data (procuração sem prazo), por isso vai mesmo vazia.
    if (fd.has('validaAte')) corpo.validaAte = txt(fd, 'validaAte') ?? null;
    if (txt(fd, 'observacao') !== undefined) corpo.observacao = txt(fd, 'observacao');
    if (!Object.keys(corpo).length) return { erro: 'Nada para alterar.' };
    const r = await api.alterarProcuracao(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: `Procuração atualizada: estado ${r.estado}${r.valida_ate ? `, válida até ${r.valida_ate.split('-').reverse().join('/')}` : ', sem prazo de validade'}.` };
  });
}

export async function revogarProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.revogarProcuracao(txt(fd, 'id')!, {
      motivo: txt(fd, 'motivo'), revogadaEm: txt(fd, 'revogadaEm'),
    });
    refresh();
    return { ok: r.aviso ? `Procuração revogada. ${r.aviso}` : 'Procuração revogada, com o motivo registrado na trilha de auditoria.' };
  });
}

export async function substabelecerProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const outorgados = lerOutorgados(fd);
    if (!outorgados.length) return { erro: 'Diga para quem vão os poderes: um outorgado por linha.' };
    const reserva = txt(fd, 'comReserva');
    if (reserva !== 'sim' && reserva !== 'nao') return { erro: 'Diga se o substabelecimento é com ou sem reserva de poderes.' };
    const poderes = lerPoderes(fd);
    const r = await api.substabelecer(txt(fd, 'id')!, {
      comReserva: reserva === 'sim', outorgados,
      // Sem nenhum poder marcado, passa os mesmos poderes da origem (é o que a API faz).
      ...(poderes.length ? { poderes } : {}),
      poderesTexto: txt(fd, 'poderesTexto'), abrangencia: txt(fd, 'abrangencia'),
      assinadaEm: txt(fd, 'assinadaEm'), validaAte: txt(fd, 'validaAte'),
      observacao: txt(fd, 'observacao'),
    });
    refresh();
    return {
      ok: r.aviso
        ? `Substabelecimento cadastrado. ${r.aviso}`
        : 'Substabelecimento cadastrado com reserva de poderes: quem substabeleceu continua no caso.',
    };
  });
}

export async function vincularProcessoAProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.vincularProcessoProcuracao(txt(fd, 'id')!, {
      processoId: txt(fd, 'processoId'), juntadaEm: txt(fd, 'juntadaEm'), documentoId: txt(fd, 'documentoId'),
    });
    refresh();
    return { ok: 'Processo vinculado: ele passa a contar como coberto por esta procuração.' };
  });
}

export async function desvincularProcessoDaProcuracao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desvincularProcessoProcuracao(txt(fd, 'id')!, txt(fd, 'processoId')!);
    refresh();
    return { ok: 'Vínculo desfeito. A procuração em si continua cadastrada.' };
  });
}

export async function salvarValidadeDoDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.validadeDoDocumento(txt(fd, 'documentoId')!, txt(fd, 'validoAte') ?? null);
    refresh();
    return {
      ok: r.validoAte
        ? `Validade gravada para ${r.validoAte.split('-').reverse().join('/')}. O aviso de vencimento passa a valer para esta data.`
        : 'Validade apagada: este documento deixa de ser vigiado.',
    };
  });
}

export async function avisarVencimentosAgora(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.avisarVencimentos();
    refresh();
    return {
      ok: r.alertas
        ? `${r.alertas} aviso(s) criado(s) na caixa de quem precisa providenciar.`
        : 'Nenhum aviso novo: o que vence nos próximos 30 dias já tinha sido avisado.',
    };
  });
}
