'use server';

import { refresh } from 'next/cache';
import { api } from '@/lib/api';
import { tentar, txt, type Estado } from './_apoio';

// --- Servidor e dados (backlog 121 a 130) ------------------------------------------------------

export async function verificarServidor(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.verificarServidor();
    refresh();
    return { ok: r.avisos.length ? `Verificado: ${r.avisos.length} aviso(s) enviado(s) aos sócios.` : 'Verificado: disco, backup e cópia externa em ordem.' };
  });
}

export async function testarRestauracao(): Promise<Estado> {
  return tentar(async () => {
    await api.testarRestauracao();
    refresh();
    return { ok: 'Teste pedido: o resultado aparece aqui em alguns minutos. Atualize a página para ver.' };
  });
}

/** Campos do destino (pasta ou S3) vindos do formulário. Segredos em branco = manter os guardados. */
function destino(fd: FormData) {
  const tipo = txt(fd, 'tipo');
  return tipo === 'pasta'
    ? { tipo, pasta: txt(fd, 'pasta') }
    : { tipo, endpoint: txt(fd, 'endpoint'), regiao: txt(fd, 'regiao'), bucket: txt(fd, 'bucket'), prefixo: txt(fd, 'prefixo') ?? '', chaveAcesso: txt(fd, 'chaveAcesso'), segredo: txt(fd, 'segredo') };
}

export async function configurarCopiaExterna(_: Estado, fd: FormData): Promise<Estado> {
  const senha = txt(fd, 'senha');
  if (senha && senha !== txt(fd, 'senhaConfirmacao')) return { erro: 'A confirmação não bate com a senha da cópia.' };
  return tentar(async () => {
    await api.configurarCopiaExterna({ ...destino(fd), senha, manter: txt(fd, 'manter'), ativo: fd.get('ativo') === 'on' });
    refresh();
    return { ok: fd.get('ativo') === 'on' ? 'Cópia externa configurada. A primeira cópia sai em alguns minutos.' : 'Destino conferido. O envio automático está desligado.' };
  });
}

export async function desligarCopiaExterna(): Promise<Estado> {
  return tentar(async () => {
    await api.desligarCopiaExterna();
    refresh();
    return { ok: 'Envio automático desligado. As cópias que já estão no destino continuam lá.' };
  });
}

export async function copiarAgora(): Promise<Estado> {
  return tentar(async () => {
    const s = await api.copiarAgora();
    refresh();
    return s?.ok ? { ok: 'Cópia externa em dia.' } : { erro: s?.erro ?? 'A cópia não foi feita.' };
  });
}

export async function trazerCopia(_: Estado, fd: FormData): Promise<Estado> {
  if (txt(fd, 'confirmacao')?.toUpperCase() !== 'RESTAURAR') return { erro: 'Digite RESTAURAR para confirmar.' };
  return tentar(async () => {
    await api.trazerCopia(txt(fd, 'nome')!, 'RESTAURAR');
    refresh();
    return { ok: 'Trazendo a cópia. Acompanhe aqui; quando terminar, feche e abra o SciAdv.' };
  });
}

export async function configurarAnexosNuvem(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.configurarAnexosNuvem({ ...destino(fd), tipo: 's3', manterLocalDias: fd.get('liberar') === 'on' ? txt(fd, 'manterLocalDias') ?? '30' : '', ativo: true });
    refresh();
    return { ok: 'Armazenamento conferido e ligado. Os anexos começam a ir para o S3 em alguns minutos.' };
  });
}

export async function desligarAnexosNuvem(): Promise<Estado> {
  return tentar(async () => {
    await api.desligarAnexosNuvem();
    refresh();
    return { ok: 'Desligado: os anexos que só estavam no S3 voltam para a pasta do servidor aos poucos.' };
  });
}

export async function removerAnexosNuvem(): Promise<Estado> {
  return tentar(async () => {
    await api.removerAnexosNuvem();
    refresh();
    return { ok: 'Configuração do S3 removida.' };
  });
}

export async function anexosAgora(): Promise<Estado> {
  return tentar(async () => {
    const s = await api.anexosAgora();
    refresh();
    return s?.ok ? { ok: `Feito: ${s.enviados} anexo(s) enviado(s).` } : { erro: s?.erro ?? 'Não foi possível agora.' };
  });
}

export async function configurarCompactacao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.configurarCompactacao(txt(fd, 'anos') ?? 'nunca');
    refresh();
    return { ok: r.anos ? `Processos encerrados há mais de ${r.anos} anos serão compactados.` : 'Compactação desligada.' };
  });
}

export async function compactarAgora(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.compactarAgora();
    refresh();
    return { ok: r.processos ? `${r.andamentos} andamento(s) de ${r.processos} processo(s) compactado(s).` : 'Nada para compactar agora.' };
  });
}

// --- Operação (backlog 221 a 230) -------------------------------------------------------------

export async function marcarManutencao(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const quando = txt(fd, 'em');
    await api.marcarManutencao({ em: quando ? new Date(quando).toISOString() : undefined, mensagem: txt(fd, 'mensagem'), bloquear: fd.get('bloquear') === 'on' });
    refresh();
    return { ok: fd.get('bloquear') === 'on' ? 'Aviso publicado e gravações bloqueadas.' : 'Aviso publicado para a equipe.' };
  });
}

export async function encerrarManutencao(): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarManutencao();
    refresh();
    return { ok: 'Manutenção encerrada.' };
  });
}

export async function verificarIntegridade(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.verificarIntegridade();
    refresh();
    return r.ok ? { ok: `Tudo certo: ${r.tabelas} tabelas lidas por inteiro.` } : { erro: `Problemas: ${r.erros.slice(0, 3).join('; ')}` };
  });
}

export async function enviarResumoSaude(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.enviarResumoSaude();
    return { ok: r ? `Resumo enviado (${r.enviados} e-mail(s)).${r.problemas.length ? ` Pede atenção: ${r.problemas.join('; ')}.` : ' Tudo em ordem.'}` : 'Na versão hospedada, o resumo fica com o provedor.' };
  });
}
