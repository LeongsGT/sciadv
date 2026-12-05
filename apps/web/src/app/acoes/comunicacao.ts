'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Caixa de intimações, plantão e WhatsApp (backlog 146, 148 e 149) -----------------------------

export async function configurarCaixaIntimacoes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.configurarCaixaIntimacoes({
      host: txt(fd, 'host'), porta: txt(fd, 'porta'), tls: fd.get('tls') === 'on', usuario: txt(fd, 'usuario'),
      senha: (fd.get('senha') as string) || undefined, pasta: txt(fd, 'pasta'), remetentes: txt(fd, 'remetentes') ?? '',
      processosPorEmail: fd.get('processosPorEmail') === 'on',
    });
    const r = await api.lerCaixaIntimacoes();
    refresh();
    return { ok: `Caixa conferida: ${r.importadas} intimação(ões) nova(s). Ela é lida a cada 10 minutos.` };
  });
}

export async function lerCaixaIntimacoes(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.lerCaixaIntimacoes();
    refresh();
    return { ok: `${r.importadas} intimação(ões) nova(s).` };
  });
}

export async function removerCaixaIntimacoes(): Promise<Estado> {
  return tentar(async () => {
    await api.removerCaixaIntimacoes();
    refresh();
    return { ok: 'Caixa desligada.' };
  });
}

export async function criarPlantao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const local = (v?: string) => (v ? new Date(v).toISOString() : undefined);
    await api.criarPlantao({ usuarioId: txt(fd, 'usuarioId'), inicio: local(txt(fd, 'inicio')), fim: local(txt(fd, 'fim')) });
    refresh();
    return { ok: 'Plantão marcado.' };
  });
}

export async function removerPlantao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.removerPlantao(txt(fd, 'id')!);
    refresh();
    return { ok: 'Plantão removido.' };
  });
}

export async function definirExpediente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.definirExpediente({ inicio: txt(fd, 'inicio'), fim: txt(fd, 'fim') });
    refresh();
    return { ok: `Expediente das ${r.inicio} às ${r.fim}, de segunda a sexta.` };
  });
}

export async function configurarWhatsapp(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.configurarWhatsapp({ telefoneId: txt(fd, 'telefoneId'), modelo: txt(fd, 'modelo'), idioma: txt(fd, 'idioma'), token: txt(fd, 'token') });
    refresh();
    return { ok: 'WhatsApp configurado. Use "Enviar teste" para conferir.' };
  });
}

export async function testarWhatsapp(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarWhatsapp();
    return { ok: `Mensagem de teste enviada para +${r.para}.` };
  });
}

export async function desligarWhatsapp(): Promise<Estado> {
  return tentar(async () => {
    await api.desligarWhatsapp();
    refresh();
    return { ok: 'WhatsApp desligado.' };
  });
}

export async function salvarMeuWhatsapp(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.meuWhatsapp(txt(fd, 'whatsapp') ?? '');
    refresh();
    return { ok: r.whatsapp ? 'WhatsApp salvo: os alertas críticos chegam também por lá, se o escritório ligou.' : 'WhatsApp removido.' };
  });
}
