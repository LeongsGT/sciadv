'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// Timbre e marca do escritório (backlog 423) e padrões de carimbo de páginas (431).
// Só a gestão grava: quando a API recusa por falta de permissão, a mensagem dela aparece no
// formulário, porque `tentar` transforma o erro da API em { erro } para a tela.

export async function salvarTimbre(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    // As três chaves vão como sim ou não de propósito: a API trata "não informado" como ligado, e
    // desmarcar uma caixa tem de desligar, não cair no padrão.
    await api.salvarTimbre({
      cabecalho: txt(fd, 'cabecalho') ?? null,
      rodape: txt(fd, 'rodape') ?? null,
      cor: txt(fd, 'cor') ?? null,
      nasImpressoes: fd.get('nasImpressoes') === 'sim',
      nosRelatorios: fd.get('nosRelatorios') === 'sim',
      nasPecas: fd.get('nasPecas') === 'sim',
      noPortal: fd.get('noPortal') === 'sim',
      nosEmails: fd.get('nosEmails') === 'sim',
    });
    refresh();
    return { ok: 'Timbre guardado. Impressões, relatórios, portal e e-mails passam a sair com a marca.' };
  });
}

export async function enviarLogoDoTimbre(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('logo');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Escolha a imagem do logo (PNG, JPEG ou SVG).' };
    const r = await api.salvarLogoDoTimbre({
      arquivoNome: arquivo.name,
      mime: arquivo.type,
      arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
    });
    refresh();
    const medida = r.largura && r.altura ? ` A imagem tem ${r.largura} por ${r.altura} pontos.` : '';
    return { ok: r.aviso ? `Logo guardado.${medida} ${r.aviso}` : `Logo guardado.${medida}` };
  });
}

export async function salvarCarimbo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    // "1, 2" ou "1 2": as páginas que não recebem número (capa, procuração já numerada pelo portal).
    const pularPaginas = (txt(fd, 'pularPaginas') ?? '')
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map(Number);
    if (pularPaginas.some((n) => !Number.isInteger(n) || n < 1)) {
      return { erro: 'Em "páginas a pular", escreva só números de página separados por vírgula.' };
    }
    await api.salvarCarimbo({
      id: txt(fd, 'id'),
      nome: txt(fd, 'nome'),
      sistema: txt(fd, 'sistema'),
      formato: txt(fd, 'formato'),
      canto: txt(fd, 'canto'),
      margem: Number(txt(fd, 'margem') ?? 16),
      tamanhoFonte: Number(txt(fd, 'tamanhoFonte') ?? 8),
      primeiroNumero: Number(txt(fd, 'primeiroNumero') ?? 1),
      pularPaginas,
      prefixo: txt(fd, 'prefixo'),
      padrao: fd.get('padrao') === 'sim',
    });
    refresh();
    return {
      ok: fd.get('padrao') === 'sim'
        ? 'Padrão guardado e marcado como o preferido: é ele que o carimbo usa quando ninguém escolhe outro.'
        : 'Padrão de carimbo guardado.',
    };
  });
}
