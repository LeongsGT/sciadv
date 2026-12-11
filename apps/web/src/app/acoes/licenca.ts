'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Ações de licença, telemetria, indicação, pedidos e comunidade (backlog 489 a 499).

export async function ativarLicencaOfflineAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.ativarLicencaOffline(txt(fd, 'chave') ?? '');
    refresh();
    return { ok: `Licença ativada: plano ${r.plano} (${r.assentosContratados} assentos).` };
  });
}

export async function salvarTelemetriaAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const ativa = fd.get('ativa') === 'sim';
    await api.salvarTelemetria(ativa);
    refresh();
    return { ok: ativa ? 'Telemetria opcional ligada.' : 'Telemetria desligada.' };
  });
}

export async function gerarCodigoIndicacaoAcao(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.gerarCodigoIndicacao();
    refresh();
    return { ok: `Código do escritório: ${r.codigo}` };
  });
}

export async function aplicarIndicacaoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.aplicarIndicacao(txt(fd, 'codigo') ?? '');
    refresh();
    return { ok: `Indicação registrada (${r.indicadoPor}).` };
  });
}

export async function criarPedidoRecursoAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarPedidoRecurso(txt(fd, 'titulo') ?? '', txt(fd, 'descricao') ?? '');
    refresh();
    return { ok: 'Pedido de recurso registrado.' };
  });
}

export async function publicarAcervoComunidadeAcao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.publicarAcervoComunidade({
      tipo: txt(fd, 'tipo') ?? 'modelo',
      area: txt(fd, 'area') ?? 'geral',
      titulo: txt(fd, 'titulo') ?? '',
      conteudo: txt(fd, 'conteudo') ?? '',
      autorExibicao: txt(fd, 'autorExibicao') ?? undefined,
    });
    refresh();
    return { ok: 'Item compartilhado com a comunidade (sem dados de clientes).' };
  });
}
