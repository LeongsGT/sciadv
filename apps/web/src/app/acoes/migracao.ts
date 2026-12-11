'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Ações de migração e implantação (backlog 470, 473, 474 e 475).

export async function assinarLoteImportacaoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id') ?? '';
    const observacao = txt(fd, 'observacao');
    await api.assinarLoteImportacao(id, observacao);
    refresh();
    return { ok: 'Conferência da importação assinada e registrada.' };
  });
}

export async function desfazerLoteImportacaoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id') ?? '';
    const r = await api.desfazerLoteImportacao(id);
    refresh();
    const total = Object.values(r.removidos).reduce((s, n) => s + n, 0);
    return { ok: `Importação desfeita (${total} registro(s) revertido(s)).` };
  });
}

export async function marcarDiaAcompanhamentoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const dia = Number(txt(fd, 'dia') ?? '0');
    const situacao = txt(fd, 'situacao') ?? 'ok';
    const observacao = txt(fd, 'observacao');
    await api.marcarDiaAcompanhamento(dia, situacao, observacao);
    refresh();
    return { ok: `Dia ${dia} atualizado.` };
  });
}

export async function responderProvaTreinamentoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const papel = txt(fd, 'papel') ?? 'advogado';
    const total = Number(txt(fd, 'total') ?? '3');
    const respostas: number[] = [];
    for (let i = 0; i < total; i++) {
      const v = txt(fd, `r_${i}`);
      if (v === null) return { erro: 'Responda todas as perguntas antes de enviar.' };
      respostas.push(Number(v));
    }
    const r = await api.responderProvaTreinamento(papel, respostas);
    refresh();
    return {
      ok: r.aprovado
        ? `Aprovado com ${r.acertos} de ${r.total} acertos! Conclusão registrada.`
        : `${r.acertos} de ${r.total} acertos. Revise o material do seu papel e tente novamente.`,
    };
  });
}
