'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, ErroApi } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Segurança e privacidade, terceira rodada (backlog 271 a 280) ----------------------------------

export async function salvarLimitesComportamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.limitesComportamento(Object.fromEntries(['documentos', 'processos', 'janelaMinutos', 'madrugadaInicio', 'madrugadaFim'].map((k) => [k, txt(fd, k)])));
    refresh();
    return { ok: 'Limites salvos.' };
  });
}

export async function quebrarVidro(_: Estado, fd: FormData): Promise<Estado> {
  let destino = '';
  const r = await tentar(async () => {
    const q = await api.quebrarVidro(txt(fd, 'numero') ?? '', txt(fd, 'justificativa') ?? '');
    destino = `/processos/${q.processoId}`;
  });
  if (destino) redirect(destino);
  return r;
}

export async function guardarNoCofre(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const a = fd.get('arquivo');
    const arquivo = a instanceof File && a.size > 0 ? { arquivoNome: a.name, mime: a.type || 'application/x-pkcs12', arquivoBase64: Buffer.from(await a.arrayBuffer()).toString('base64') } : {};
    await api.guardarNoCofre({
      tipo: txt(fd, 'tipo'), nome: txt(fd, 'nome'), usuarioLogin: txt(fd, 'usuarioLogin'), endereco: txt(fd, 'endereco'), senha: String(fd.get('senha') ?? ''),
      validade: txt(fd, 'validade'), observacao: txt(fd, 'observacao'), autorizados: fd.getAll('autorizados').filter((v): v is string => typeof v === 'string' && v !== ''), ...arquivo,
    });
    refresh();
    return { ok: 'Guardado no cofre.' };
  });
}

export async function apagarDoCofre(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.apagarDoCofre(txt(fd, 'id')!);
    refresh();
    return { ok: 'Apagado do cofre.' };
  });
}

/** Chamada direto pela tela: mostra a senha só para quem pediu, com o motivo registrado. */
export async function verSenhaDoCofre(id: string, motivo: string): Promise<{ senha: string } | { erro: string }> {
  try {
    const r = await api.usarCofre(id, 'ver_senha', motivo);
    return { senha: r.senha ?? '' };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function salvarRetencao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirRetencao(txt(fd, 'tipo')!, { anos: txt(fd, 'anos') ?? null, contarDe: txt(fd, 'contarDe') });
    refresh();
    return { ok: 'Regra de retenção salva.' };
  });
}

export async function descartarDocumentos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.descartarDocumentos(fd.getAll('documentos').filter((v): v is string => typeof v === 'string'), txt(fd, 'confirmacao') ?? '');
    refresh();
    return { ok: `${r.descartados} documento(s) descartado(s), com registro.${r.pendencias.length ? ` Pendências: ${r.pendencias.join('; ')}` : ''}` };
  });
}

/** Chamada direto pela tela: os códigos aparecem uma vez só. */
export async function gerarCodigosRecuperacao(): Promise<{ codigos: string[] } | { erro: string }> {
  try {
    return await api.gerarCodigosRecuperacao();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function salvarPoliticaPapel(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirPoliticaPapel(txt(fd, 'papel')!, {
      senhaMinima: txt(fd, 'senhaMinima'), senhaValidadeDias: txt(fd, 'senhaValidadeDias'), exigir2fa: txt(fd, 'exigir2fa') ?? '', inatividadeMinutos: txt(fd, 'inatividadeMinutos'),
    });
    refresh();
    return { ok: 'Política do papel salva.' };
  });
}

export async function salvarEncarregado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.definirEncarregado({ nome: txt(fd, 'nome'), email: txt(fd, 'email') });
    refresh();
    return { ok: 'Encarregado salvo.' };
  });
}

export async function registrarIncidente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const conhecido = txt(fd, 'conhecidoEm');
    const r = await api.registrarIncidente({
      titulo: txt(fd, 'titulo'), descricao: txt(fd, 'descricao'), conhecidoEm: conhecido ? `${conhecido}:00-03:00` : undefined, ocorridoEm: txt(fd, 'ocorridoEm'),
      dadosAfetados: txt(fd, 'dadosAfetados'), titularesEstimados: txt(fd, 'titularesEstimados'), risco: txt(fd, 'risco'), medidas: txt(fd, 'medidas'),
    });
    refresh();
    return { ok: `Registrado. Comunicar até ${r.prazo.split('-').reverse().join('/')} se o risco for relevante.` };
  });
}

export async function atualizarIncidente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.atualizarIncidente(txt(fd, 'id')!, {
      medidas: txt(fd, 'medidas'), anpdComunicada: fd.get('anpdComunicada') === 'on', titularesComunicados: fd.get('titularesComunicados') === 'on', encerrar: fd.get('encerrar') === 'on',
    });
    refresh();
    return { ok: 'Incidente atualizado.' };
  });
}
