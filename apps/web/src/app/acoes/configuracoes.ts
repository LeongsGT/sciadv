'use server';

import { refresh } from 'next/cache';
import { api, ErroApi } from '@/lib/api';
import { guardarSessao, tentar, txt, type Estado } from './_apoio';

// --- Configurações -------------------------------------------------------------

export async function trocarMinhaSenha(_: Estado, fd: FormData): Promise<Estado> {
  const nova = (fd.get('nova') as string) ?? '';
  if (nova !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a nova senha.' };
  return tentar(async () => {
    const r = await api.trocarMinhaSenha((fd.get('atual') as string) ?? '', nova);
    await guardarSessao(r.token);
    refresh();
    return { ok: 'Senha trocada. As sessões abertas em outros computadores foram encerradas.' };
  });
}

export async function criarUsuario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarUsuario({ nome: txt(fd, 'nome'), email: txt(fd, 'email'), papel: txt(fd, 'papel'), senha: txt(fd, 'senha') });
    refresh();
    return r.convite
      ? { ok: `Pessoa cadastrada. Código de convite: ${r.convite.codigo} (vale até ${new Date(r.convite.expiraEm).toLocaleDateString('pt-BR')}). Envie para ela: na tela de entrada, "Recebi um convite".` }
      : { ok: 'Pessoa cadastrada. Passe o e-mail e a senha inicial para ela.' };
  });
}

export async function editarUsuario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = {};
    if (fd.has('papel')) corpo.papel = txt(fd, 'papel');
    if (fd.has('ativo')) corpo.ativo = fd.get('ativo') === 'true';
    await api.editarUsuario(txt(fd, 'id')!, corpo);
    refresh();
    return null;
  });
}

/** Somente leitura e fim do acesso (auditoria externa, estagiário temporário; backlog 140). */
export async function definirAcessoRestrito(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarUsuario(txt(fd, 'id')!, {
      somenteLeitura: fd.get('somenteLeitura') === 'on', acessoAte: txt(fd, 'acessoAte') ?? '',
      // Carteira (backlog 193 e 194).
      areas: fd.getAll('areas').map(String).join(','), soAtribuidos: fd.get('soAtribuidos') === 'on', externo: fd.get('externo') === 'on',
    });
    refresh();
    return { ok: 'Acesso atualizado.' };
  });
}

export async function redefinirSenha(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.redefinirSenha(txt(fd, 'id')!, (fd.get('senha') as string) ?? '');
    return { ok: 'Nova senha definida.' };
  });
}

export async function editarEscritorio(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarEscritorio({
      nome: txt(fd, 'nome'), minuta: txt(fd, 'minuta'), revisao: txt(fd, 'revisao'),
      protocolo: txt(fd, 'protocolo'), horaProtocolo: txt(fd, 'horaProtocolo'), escalonarMinutos: txt(fd, 'escalonarMinutos'),
      cidade: txt(fd, 'cidade') ?? '', uf: txt(fd, 'uf') ?? '', endereco: txt(fd, 'endereco') ?? '',
    });
    refresh();
    return { ok: 'Configurações salvas. Valem para os próximos prazos criados.' };
  });
}

// --- Alertas -------------------------------------------------------------------

export async function cienteAlerta(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cienteAlerta(txt(fd, 'id')!);
    refresh();
    return null;
  });
}

export async function marcarLidos(): Promise<Estado> {
  return tentar(async () => {
    const { marcados } = await api.marcarLidos();
    refresh();
    return { ok: marcados ? `${marcados} marcado(s) como lido(s).` : 'Nada novo.' };
  });
}

// --- Barra de comando ----------------------------------------------------------

export interface ResultadoBusca { tipo: 'cliente' | 'processo' | 'tarefa'; titulo: string; detalhe: string; href: string }

export async function buscarGlobal(termo: string): Promise<ResultadoBusca[]> {
  const t = termo.trim();
  if (t.length < 2) return [];
  try {
    const [clientes, processos, tarefas] = await Promise.all([api.clientes(t), api.processos(t), api.tarefas('todas')]);
    const minusculo = t.toLowerCase();
    return [
      ...clientes.slice(0, 5).map((c) => ({
        tipo: 'cliente' as const, titulo: c.nome,
        detalhe: [c.processos_ativos ? `${c.processos_ativos} processo(s)` : null, c.cidade].filter(Boolean).join(' · '), href: `/clientes/${c.id}`,
      })),
      ...processos.slice(0, 6).map((p) => ({
        tipo: 'processo' as const, titulo: p.numero_cnj,
        detalhe: [p.clientes, p.classe, p.tribunal].filter(Boolean).join(' · '), href: `/processos/${p.id}`,
      })),
      ...tarefas.filter((x) => x.titulo.toLowerCase().includes(minusculo)).slice(0, 5).map((x) => ({
        tipo: 'tarefa' as const, titulo: x.titulo,
        detalhe: [x.responsavel, x.numero_cnj].filter(Boolean).join(' · '),
        href: x.processo_id ? `/processos/${x.processo_id}` : '/tarefas',
      })),
    ];
  } catch (erro) {
    if (erro instanceof ErroApi) return [];
    throw erro;
  }
}

// --- Backups -------------------------------------------------------------------

export async function pedirBackup(): Promise<Estado> {
  return tentar(async () => {
    await api.pedirBackup();
    refresh();
    return { ok: 'Backup pedido: fica pronto em até um minuto. Atualize a página para ver.' };
  });
}

export async function agendarBackup(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.agendaBackup(Number(txt(fd, 'horas') ?? 24));
    refresh();
    return { ok: r.horas === 24 ? 'Backup automático uma vez por dia.' : `Backup automático a cada ${r.horas} hora(s).` };
  });
}

export async function restaurarBackup(_: Estado, fd: FormData): Promise<Estado> {
  if (fd.get('confirmacao') !== 'RESTAURAR') return { erro: 'Digite RESTAURAR para confirmar.' };
  return tentar(async () => {
    await api.restaurarBackup(txt(fd, 'nome')!);
    refresh();
    return { ok: 'Restauração agendada. Feche o SciAdv (pelo ícone perto do relógio, em "Sair") e abra de novo para concluir.' };
  });
}

export async function cancelarRestauracao(): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarRestauracao();
    refresh();
    return { ok: 'Restauração cancelada.' };
  });
}

// --- Notificações e e-mail -------------------------------------------------------

/** Avisador do layout: alertas novos desde a última consulta (respeita as preferências). */
export async function buscarNotificacoes(desde?: string) {
  try {
    return await api.notificacoesNovas(desde);
  } catch {
    return null;
  }
}

export async function salvarPreferencias(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPreferencias({
      notificarWindows: fd.get('notificarWindows') === 'on', som: fd.get('som') === 'on', nivelMinimo: txt(fd, 'nivelMinimo'),
      silencioInicio: txt(fd, 'silencioInicio') ?? null, silencioFim: txt(fd, 'silencioFim') ?? null,
      emailDiario: fd.get('emailDiario') === 'on', emailHora: txt(fd, 'emailHora'), emailSemanal: fd.get('emailSemanal') === 'on',
    });
    refresh();
    return { ok: 'Preferências salvas.' };
  });
}

export async function salvarConfigEmail(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigEmail({
      host: txt(fd, 'host'), porta: txt(fd, 'porta'), seguro: fd.get('seguro') === 'on', usuario: txt(fd, 'usuario'),
      senha: (fd.get('senha') as string) || undefined, remetente: txt(fd, 'remetente'), ativo: fd.get('ativo') === 'on',
    });
    refresh();
    return { ok: 'Configuração salva. Use "Enviar e-mail de teste" para conferir.' };
  });
}

export async function testarEmail(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarEmail(fd.get('resumo') === 'sim');
    refresh();
    return { ok: r.mensagem };
  });
}

// --- Assistente de IA (backlog 42 e 51) -----------------------------------------------

export async function salvarIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarIa({
      chave: txt(fd, 'chave') ?? '', ativo: fd.get('ativo') === 'on', classificarComIa: fd.get('classificarComIa') === 'on',
      enviarDocumentos: fd.get('enviarDocumentos') === 'on', copiloto: fd.get('copiloto') === 'on',
      resumoAutomatico: fd.get('resumoAutomatico') === 'on', tetoMesReais: txt(fd, 'tetoMesReais') ?? '',
      baseUrl: txt(fd, 'baseUrl') ?? '', modeloLocal: txt(fd, 'modeloLocal') ?? '',
    });
    refresh();
    return { ok: 'Assistente salvo.' };
  });
}

export async function testarIa(): Promise<Estado> {
  return tentar(async () => ({ ok: (await api.testarIa()).mensagem }));
}

export async function removerIa(): Promise<Estado> {
  return tentar(async () => {
    await api.removerIa();
    refresh();
    return { ok: 'Chave removida. O assistente está desligado.' };
  });
}

export async function resumirProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.resumirProcesso(txt(fd, 'id')!);
    refresh();
    return { ok: 'Resumo atualizado.' };
  });
}
