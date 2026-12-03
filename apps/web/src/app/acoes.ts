'use server';

import { refresh } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, apiPublica, COOKIE_PASSE, COOKIE_SESSAO, entrarNaApi, ErroApi, registrarErroNaApi, type CalculoPrazo } from '@/lib/api';

// Ações dos formulários. Cada uma devolve { erro } para mostrar na tela ou redireciona.
// A autorização é sempre conferida pela API (sessão) e pelo banco (RLS e travas).

export type Estado = { erro?: string; ok?: string; precisaCodigo?: boolean } | null;

const txt = (fd: FormData, campo: string) => {
  const v = fd.get(campo);
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

async function tentar(fn: () => Promise<Estado | void>): Promise<Estado> {
  try {
    return (await fn()) ?? null;
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro; // inclui o redirect do Next
  }
}

// --- Sessão ------------------------------------------------------------------

export async function entrar(_: Estado, fd: FormData): Promise<Estado> {
  const email = txt(fd, 'email');
  const senha = typeof fd.get('senha') === 'string' ? (fd.get('senha') as string) : '';
  if (!email || !senha) return { erro: 'Informe e-mail e senha.' };
  let r: { token?: string; precisaCodigo?: boolean };
  try {
    r = await entrarNaApi(email, senha, txt(fd, 'codigo'));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível entrar.', precisaCodigo: !!txt(fd, 'codigo') };
  }
  if (r.precisaCodigo) return { precisaCodigo: true };
  await guardarSessao(r.token!);
  redirect('/');
}

/** Pelo túnel (https), o cookie da sessão só viaja cifrado. */
const pedidoHttps = async () => (await headers()).get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';

const guardarSessao = async (token: string) =>
  (await cookies()).set(COOKIE_SESSAO, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60, secure: await pedidoHttps() });

/** Login com Google ou Microsoft (backlog 21): vai para a tela do provedor. */
export async function entrarComProvedor(fd: FormData) {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
  const host = h.get('x-forwarded-host') ?? h.get('host');
  let url: string;
  try {
    ({ url } = await apiPublica.loginExternoInicio({
      escritorioId: txt(fd, 'escritorioId'), provedor: txt(fd, 'provedor'), redirectUri: `${proto}://${host}/entrar/externo/retorno`,
    }));
  } catch (erro) {
    redirect(`/entrar?erroExterno=${encodeURIComponent(erro instanceof ErroApi ? erro.message : 'Não foi possível começar o login.')}`);
  }
  redirect(url);
}

/** Código de verificação em duas etapas depois do Google/Microsoft. */
export async function confirmarCodigoExterno(_: Estado, fd: FormData): Promise<Estado> {
  const passe = (await cookies()).get(COOKIE_PASSE)?.value;
  if (!passe) return { erro: 'O login demorou demais. Volte e entre de novo com o Google ou a Microsoft.' };
  let token: string;
  try {
    ({ token } = await apiPublica.loginExternoCodigo({ passe, codigo: txt(fd, 'codigo') }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível entrar.' };
  }
  (await cookies()).delete(COOKIE_PASSE);
  await guardarSessao(token);
  redirect('/');
}

export async function sair() {
  (await cookies()).delete(COOKIE_SESSAO);
  redirect('/entrar');
}

/** Bloqueio por inatividade (backlog 18): encerra a sessão deste computador. */
export async function sairPorInatividade() {
  (await cookies()).delete(COOKIE_SESSAO);
  redirect('/entrar?inativo=1');
}

// --- Processos -----------------------------------------------------------------

export async function criarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  let id = '';
  const r = await tentar(async () => {
    ({ id } = await api.criarProcesso({
      numeroCnj: txt(fd, 'numeroCnj'), classe: txt(fd, 'classe'), assunto: txt(fd, 'assunto'),
      area: txt(fd, 'area'), fase: txt(fd, 'fase'), valorCausa: txt(fd, 'valorCausa'),
      responsavelId: txt(fd, 'responsavelId'), clienteId: txt(fd, 'clienteId'), cliente: txt(fd, 'cliente'), poloCliente: txt(fd, 'poloCliente'),
      parteContraria: txt(fd, 'parteContraria'), comarca: txt(fd, 'comarca'), tipoCaso: txt(fd, 'tipoCaso'), rito: txt(fd, 'rito'),
    }));
  });
  if (r?.erro) return r;
  redirect(`/processos/${id}`);
}

export async function editarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarProcesso(txt(fd, 'id')!, {
      classe: txt(fd, 'classe') ?? null, assunto: txt(fd, 'assunto') ?? null, area: txt(fd, 'area') ?? null,
      fase: txt(fd, 'fase') ?? null, valorCausa: txt(fd, 'valorCausa') ?? null, comarca: txt(fd, 'comarca') ?? null,
      ...(fd.has('orgaoJulgador') ? { orgaoJulgador: txt(fd, 'orgaoJulgador') ?? null } : {}),
      ...(fd.has('juiz') ? { juiz: txt(fd, 'juiz') ?? null } : {}),
      ...(fd.has('rito') ? { rito: txt(fd, 'rito') } : {}),
      responsavelId: txt(fd, 'responsavelId'), status: txt(fd, 'status'),
      ...(fd.has('etiquetas') ? { etiquetas: txt(fd, 'etiquetas') ?? '' } : {}),
      ...(fd.has('risco') ? { risco: txt(fd, 'risco') ?? null } : {}),
      ...(fd.has('valorProvisionado') ? { valorProvisionado: txt(fd, 'valorProvisionado') ?? null } : {}),
    });
    refresh();
    return { ok: 'Dados do processo salvos.' };
  });
}

// --- Prazos --------------------------------------------------------------------

function corpoPrazo(fd: FormData) {
  return {
    processoId: txt(fd, 'processoId'), intimacaoId: txt(fd, 'intimacaoId'), tipoPrazoId: txt(fd, 'tipoPrazoId'),
    descricao: txt(fd, 'descricao'), quantidade: txt(fd, 'quantidade'), unidade: txt(fd, 'unidade'),
    emDobro: fd.get('emDobro') === 'on', motivoDobro: txt(fd, 'motivoDobro'),
    dataDisponibilizacao: fd.get('unidade') === 'horas' || fd.get('referencia') === 'publicacao' ? undefined : txt(fd, 'data'),
    dataPublicacao: fd.get('unidade') !== 'horas' && fd.get('referencia') === 'publicacao' ? txt(fd, 'data') : undefined,
    dataHoraIntimacao: fd.get('unidade') === 'horas' ? `${txt(fd, 'data') ?? ''}T${txt(fd, 'hora') ?? ''}` : undefined,
    responsavelId: txt(fd, 'responsavelId'), criarEsteira: fd.get('criarEsteira') === 'on',
    dataVencimentoAjustada: txt(fd, 'dataVencimentoAjustada'), justificativaAjuste: txt(fd, 'justificativaAjuste'),
    tribunalId: txt(fd, 'tribunalId'), comarca: txt(fd, 'comarca'), rito: txt(fd, 'rito'),
  };
}

export async function simularPrazo(fd: FormData): Promise<{ calculo?: CalculoPrazo; erro?: string }> {
  try {
    return { calculo: await api.calcularPrazo(corpoPrazo(fd)) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function criarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  let vencimento = '';
  const r = await tentar(async () => {
    ({ vencimento } = await api.criarPrazo(corpoPrazo(fd)));
  });
  if (r?.erro) return r;
  if (txt(fd, 'intimacaoId')) redirect('/intimacoes');
  refresh();
  return { ok: `Prazo criado. Vencimento fatal: ${vencimento.split('-').reverse().join('/')}.` };
}

export async function baixarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('modo') === 'sem_comprovante') {
      await api.baixarPrazo(id, { modo: 'sem_comprovante', justificativa: txt(fd, 'justificativa') });
    } else {
      const arquivo = fd.get('comprovante');
      if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Anexe o comprovante de protocolo.' };
      await api.baixarPrazo(id, {
        modo: 'comprovante', arquivoNome: arquivo.name, mime: arquivo.type,
        arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
      });
    }
    refresh();
    return { ok: 'Prazo baixado como cumprido.' };
  });
}

export async function cancelarPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarPrazo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Prazo cancelado.' };
  });
}

// --- Tarefas -------------------------------------------------------------------

export async function criarTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarTarefa({
      titulo: txt(fd, 'titulo'), descricao: txt(fd, 'descricao'), processoId: txt(fd, 'processoId'),
      responsavelId: txt(fd, 'responsavelId'), revisorId: txt(fd, 'revisorId'),
      dataInterna: txt(fd, 'dataInterna'), prioridade: txt(fd, 'prioridade'),
      recorrencia: txt(fd, 'recorrencia'), recorrenciaAte: txt(fd, 'recorrenciaAte'),
    });
    refresh();
    return { ok: 'Tarefa criada.' };
  });
}

export async function editarTarefa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, string | null> = {};
    for (const campo of ['status', 'responsavelId', 'revisorId', 'prioridade'] as const) {
      if (fd.has(campo)) corpo[campo] = txt(fd, campo) ?? null;
    }
    await api.editarTarefa(txt(fd, 'id')!, corpo);
    refresh();
    return null;
  });
}

// --- Intimações ----------------------------------------------------------------

export async function triarIntimacao(_: Estado, fd: FormData): Promise<Estado> {
  const acao = txt(fd, 'acao');
  const r = await tentar(async () => {
    await api.triarIntimacao(txt(fd, 'id')!, { acao, processoId: txt(fd, 'processoId') });
  });
  if (r?.erro) return r;
  if (acao === 'vinculada') {
    refresh();
    return { ok: 'Intimação vinculada ao processo.' };
  }
  redirect('/intimacoes');
}

// --- Agenda --------------------------------------------------------------------

const corpoEvento = (fd: FormData) => ({
  tipo: txt(fd, 'tipo'), titulo: txt(fd, 'titulo'), data: txt(fd, 'data'),
  horaInicio: txt(fd, 'horaInicio'), horaFim: txt(fd, 'horaFim'), modalidade: txt(fd, 'modalidade'),
  linkSala: txt(fd, 'linkSala'), endereco: txt(fd, 'endereco'), observacoes: txt(fd, 'observacoes'),
  processoId: txt(fd, 'processoId'), salaId: txt(fd, 'salaId'),
  recorrencia: txt(fd, 'recorrencia'), repetirAte: txt(fd, 'repetirAte'), escopo: txt(fd, 'escopo'),
  participantes: fd.getAll('participantes').filter((v): v is string => typeof v === 'string' && v !== ''),
});

/** Cria ou, com "id" no formulário, edita o compromisso. */
export async function criarEvento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id');
    if (id) {
      const r = await api.editarEvento(id, corpoEvento(fd));
      refresh();
      return { ok: r.alterados > 1 ? `${r.alterados} compromissos da série atualizados.` : 'Compromisso atualizado.' };
    }
    const r = await api.criarEvento(corpoEvento(fd));
    refresh();
    return { ok: r.ocorrencias > 1 ? `${r.ocorrencias} compromissos agendados (série).` : 'Compromisso agendado.' };
  });
}

export async function cancelarEvento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.cancelarEvento(txt(fd, 'id')!, txt(fd, 'escopo'));
    refresh();
    return { ok: r.cancelados > 1 ? `${r.cancelados} compromissos cancelados.` : 'Compromisso cancelado.' };
  });
}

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
      cidade: txt(fd, 'cidade') ?? '', uf: txt(fd, 'uf') ?? '',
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

// --- OABs e captura do DJEN ----------------------------------------------------

export async function criarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarOab({ numero: txt(fd, 'numero'), uf: txt(fd, 'uf'), nomeAdvogado: txt(fd, 'nomeAdvogado'), usuarioId: txt(fd, 'usuarioId') });
    refresh();
    return { ok: 'OAB cadastrada. Use "Buscar agora" para trazer as publicações dos últimos 7 dias.' };
  });
}

export async function editarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarOab(txt(fd, 'id')!, { monitorar: fd.get('monitorar') === 'true' });
    refresh();
    return null;
  });
}

export async function atualizarAndamentos(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.atualizarAndamentos(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

export async function capturarOab(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.capturarOab(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

// --- Clientes ------------------------------------------------------------------

const CAMPOS_CLIENTE = ['nome', 'tipo', 'documento', 'email', 'telefone', 'whatsapp', 'rg', 'nascimento', 'nacionalidade',
  'estadoCivil', 'profissao', 'representante', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'observacoes'];

/** Campos do formulário; na edição, vazio vira null (para apagar o que havia). */
const corpoCliente = (fd: FormData, edicao: boolean) =>
  Object.fromEntries(CAMPOS_CLIENTE.filter((c) => fd.has(c)).map((c) => [c, txt(fd, c) ?? (edicao ? null : undefined)]));

export async function criarCliente(_: Estado, fd: FormData): Promise<Estado> {
  let id = '';
  const r = await tentar(async () => {
    ({ id } = await api.criarCliente(corpoCliente(fd, false)));
  });
  if (r?.erro) return r;
  redirect(`/clientes/${id}`);
}

export async function editarCliente(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const corpo: Record<string, unknown> = corpoCliente(fd, true);
    if (fd.has('ativo')) corpo.ativo = fd.get('ativo') === 'true';
    await api.editarCliente(txt(fd, 'id')!, corpo);
    refresh();
    return { ok: 'Cadastro salvo.' };
  });
}

export async function registrarAtendimento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.registrarAtendimento(txt(fd, 'id')!, {
      canal: txt(fd, 'canal'), resumo: txt(fd, 'resumo'), processoId: txt(fd, 'processoId'), dataHora: txt(fd, 'dataHora'),
    });
    refresh();
    return { ok: 'Atendimento registrado.' };
  });
}

/** Endereço pelo CEP; sem resultado, devolve null e a pessoa digita. */
export async function buscarCep(cep: string) {
  const n = cep.replace(/\D/g, '');
  if (n.length !== 8) return null;
  try {
    const r = await api.cep(n);
    return r.encontrado ? r : null;
  } catch {
    return null;
  }
}

// --- Documentos ----------------------------------------------------------------

export async function enviarDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivos = fd.getAll('arquivo').filter((a): a is File => a instanceof File && a.size > 0);
    if (!arquivos.length) return { erro: 'Escolha o arquivo.' };
    for (const arquivo of arquivos) {
      await api.enviarDocumento({
        processoId: txt(fd, 'processoId'), pessoaId: txt(fd, 'pessoaId'), tipo: txt(fd, 'tipo'), descricao: txt(fd, 'descricao'),
        arquivoNome: arquivo.name, mime: arquivo.type, arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64'),
      });
    }
    refresh();
    return { ok: arquivos.length > 1 ? `${arquivos.length} documentos enviados.` : 'Documento enviado.' };
  });
}

export async function excluirDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirDocumento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Documento excluído.' };
  });
}

// --- Backups -------------------------------------------------------------------

export async function pedirBackup(): Promise<Estado> {
  return tentar(async () => {
    await api.pedirBackup();
    refresh();
    return { ok: 'Backup pedido: fica pronto em até um minuto. Atualize a página para ver.' };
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

// --- Primeiro acesso e convites -------------------------------------------------

async function abrirSessao(token: string) {
  (await cookies()).set(COOKIE_SESSAO, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
}

export async function criarEscritorio(_: Estado, fd: FormData): Promise<Estado> {
  const senha = (fd.get('senha') as string) ?? '';
  if (senha !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a senha.' };
  let token: string;
  try {
    ({ token } = await apiPublica.criarEscritorio({
      escritorio: txt(fd, 'escritorio'), cnpj: txt(fd, 'cnpj'), nome: txt(fd, 'nome'), email: txt(fd, 'email'), senha,
      desativarDemonstracao: fd.get('desativarDemonstracao') === 'on',
    }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível criar o escritório.' };
  }
  await abrirSessao(token);
  redirect('/?bemvindo=1');
}

export async function aceitarConvite(_: Estado, fd: FormData): Promise<Estado> {
  const senha = (fd.get('senha') as string) ?? '';
  if (senha !== fd.get('confirmacao')) return { erro: 'A confirmação não bate com a senha.' };
  let token: string;
  try {
    ({ token } = await apiPublica.aceitarConvite({ email: txt(fd, 'email'), codigo: txt(fd, 'codigo'), senha }));
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível usar o convite.' };
  }
  await abrirSessao(token);
  redirect('/');
}

export async function convidarDeNovo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const { convite } = await api.convidar(txt(fd, 'id')!);
    refresh();
    return { ok: `Novo código: ${convite.codigo} (vale até ${new Date(convite.expiraEm).toLocaleDateString('pt-BR')}). O anterior deixou de valer.` };
  });
}

// --- Financeiro ----------------------------------------------------------------

export async function criarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarLancamento({
      natureza: txt(fd, 'natureza'), categoria: txt(fd, 'categoria'), descricao: txt(fd, 'descricao'), valor: txt(fd, 'valor'),
      vencimento: txt(fd, 'vencimento'), parcelas: txt(fd, 'parcelas'), pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'),
      reembolsavel: fd.get('reembolsavel') === 'on', jaPago: fd.get('jaPago') === 'on', formaPagamento: txt(fd, 'formaPagamento'),
      observacoes: txt(fd, 'observacoes'), contratoId: txt(fd, 'contratoId'),
    });
    refresh();
    const n = r.ids.length;
    return { ok: n > 1 ? `${n} parcelas lançadas.` : fd.get('reembolsavel') === 'on' ? 'Despesa lançada e cobrança ao cliente criada.' : 'Lançado.' };
  });
}

export async function baixarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.baixarLancamento(txt(fd, 'id')!, { pagoEm: txt(fd, 'pagoEm'), valorPago: txt(fd, 'valorPago'), formaPagamento: txt(fd, 'formaPagamento') });
    refresh();
    return { ok: 'Baixa registrada.' };
  });
}

export async function estornarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.estornarLancamento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Baixa estornada.' };
  });
}

export async function cancelarLancamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarLancamento(txt(fd, 'id')!);
    refresh();
    return { ok: 'Lançamento cancelado.' };
  });
}

export async function criarContrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarContrato({
      pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId'), tipo: txt(fd, 'tipo'), descricao: txt(fd, 'descricao'),
      valor: txt(fd, 'valor'), percentualExito: txt(fd, 'percentualExito'), assinadoEm: txt(fd, 'assinadoEm'),
      parcelas: txt(fd, 'parcelas'), primeiroVencimento: txt(fd, 'primeiroVencimento'), observacoes: txt(fd, 'observacoes'),
    });
    refresh();
    return { ok: txt(fd, 'parcelas') ? 'Contrato cadastrado e parcelas lançadas em Contas a receber.' : 'Contrato cadastrado.' };
  });
}

export async function mudarContrato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.mudarContrato(txt(fd, 'id')!, txt(fd, 'status')!);
    refresh();
    return { ok: 'Contrato atualizado.' };
  });
}

// --- Divisão de honorários, cobrança e nota fiscal (backlog 87–89) ---------------------

export async function salvarRateio(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    let participantes: object[];
    try {
      participantes = JSON.parse(txt(fd, 'participantes') ?? '[]') as object[];
    } catch {
      return { erro: 'Divisão inválida.' };
    }
    const r = await api.salvarRateio(txt(fd, 'id')!, participantes);
    refresh();
    return { ok: participantes.length ? `Divisão salva. Ficam com o escritório ${r.escritorio.toLocaleString('pt-BR')}% de cada recebimento.` : 'Divisão removida: tudo fica com o escritório.' };
  });
}

export async function pagarRepasse(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.pagarRepasse(txt(fd, 'id')!, { pagoEm: txt(fd, 'pagoEm'), formaPagamento: txt(fd, 'formaPagamento') });
    refresh();
    return { ok: 'Repasse pago e lançado no caixa.' };
  });
}

export async function desfazerRepasse(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desfazerRepasse(txt(fd, 'id')!);
    refresh();
    return { ok: 'Pagamento do repasse desfeito.' };
  });
}

export async function salvarConfigCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigCobranca({
      asaasChave: txt(fd, 'asaasChave'), ambiente: txt(fd, 'ambiente'), removerAsaas: fd.get('removerAsaas') === 'on',
      pixChave: txt(fd, 'pixChave'), pixNome: txt(fd, 'pixNome'), pixCidade: txt(fd, 'pixCidade'),
      nfseServicoCodigo: txt(fd, 'nfseServicoCodigo'), nfseServicoNome: txt(fd, 'nfseServicoNome'), nfseIss: txt(fd, 'nfseIss'),
      nfseObservacoes: txt(fd, 'nfseObservacoes'),
    });
    refresh();
    return { ok: 'Configuração de cobrança salva.' };
  });
}

export async function testarCobranca(): Promise<Estado> {
  return tentar(async () => ({ ok: (await api.testarCobranca()).mensagem }));
}

export async function emitirCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.emitirCobranca(txt(fd, 'id')!, txt(fd, 'forma')!);
    refresh();
    return { ok: 'Cobrança emitida no Asaas. Abra "Ver cobrança" para enviar ao cliente.' };
  });
}

export async function cancelarCobranca(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.cancelarCobranca(txt(fd, 'id')!);
    refresh();
    return { ok: 'Cobrança cancelada.' };
  });
}

export async function atualizarCobrancas(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.atualizarCobrancas();
    refresh();
    const partes = [r.pagas ? `${r.pagas} pagamento(s) recebido(s) e baixado(s)` : null, r.notas ? `${r.notas} nota(s) emitida(s)` : null].filter(Boolean);
    return { ok: partes.length ? `${partes.join(' e ')}.` : 'Nenhuma novidade no Asaas.' };
  });
}

export async function emitirNota(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.emitirNota(txt(fd, 'id')!, txt(fd, 'descricao'));
    refresh();
    return { ok: r.status === 'emitida' ? 'Nota fiscal emitida.' : 'Nota enviada à prefeitura. O número aparece aqui quando ela for autorizada.' };
  });
}

export async function registrarNotaManual(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.notaManual(txt(fd, 'id')!, { numero: txt(fd, 'numero'), emitidaEm: txt(fd, 'emitidaEm'), link: txt(fd, 'link') });
    refresh();
    return { ok: 'Nota registrada.' };
  });
}

export async function cancelarNota(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.cancelarNota(txt(fd, 'id')!);
    refresh();
    return { ok: r.status === 'cancelada' ? 'Nota cancelada.' : 'Cancelamento pedido à prefeitura.' };
  });
}

export async function salvarLoginExterno(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigLoginExterno({
      googleClientId: txt(fd, 'googleClientId'), googleSegredo: txt(fd, 'googleSegredo'),
      microsoftClientId: txt(fd, 'microsoftClientId'), microsoftSegredo: txt(fd, 'microsoftSegredo'), microsoftTenant: txt(fd, 'microsoftTenant'),
    });
    refresh();
    return { ok: 'Login com Google e Microsoft salvo. Os botões aparecem na tela de entrada.' };
  });
}

// --- Portal do cliente e celular (backlog 94 e 15) --------------------------------------------

/** Gera o link do portal; devolve o token só esta vez (a tela monta o endereço). */
export async function gerarLinkPortal(pessoaId: string, validadeDias: number): Promise<{ token?: string; expiraEm?: string; erro?: string }> {
  try {
    const r = await api.gerarLinkPortal(pessoaId, validadeDias);
    refresh();
    return { token: r.token, expiraEm: r.expiraEm };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function revogarLinkPortal(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.revogarLinkPortal(txt(fd, 'id')!);
    refresh();
    return { ok: 'Link desligado: o cliente não entra mais por ele.' };
  });
}

export async function compartilharDocumento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const sim = fd.get('compartilhar') === 'sim';
    await api.compartilharDocumento(txt(fd, 'id')!, sim);
    refresh();
    return { ok: sim ? 'O cliente vê este documento no portal.' : 'Documento tirado do portal.' };
  });
}

export async function chavePush(): Promise<string | null> {
  return api.chavePush().then((r) => r.chave).catch(() => null);
}

export async function inscreverPush(inscricao: object, aparelho: string): Promise<Estado> {
  return tentar(async () => {
    await api.inscreverPush({ inscricao, aparelho });
    refresh();
    return { ok: 'Notificações ligadas neste aparelho.' };
  });
}

export async function desligarPush(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desinscreverPush({ id: txt(fd, 'id'), endpoint: txt(fd, 'endpoint') });
    refresh();
    return { ok: 'Notificações desligadas.' };
  });
}

export async function testarPush(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.testarPush();
    return { ok: `Notificação de teste enviada para ${r.enviados} aparelho(s).${r.removidos ? ` ${r.removidos} aparelho(s) desligado(s) foram tirados.` : ''}` };
  });
}

// --- Inteiro teor e assinatura eletrônica (backlog 50 e 79) --------------------------------

export async function inteiroTeor(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    const arquivo = fd.get('arquivo');
    const r = arquivo instanceof File && arquivo.size > 0
      ? await api.enviarInteiroTeor(id, Buffer.from(await arquivo.arrayBuffer()).toString('base64'))
      : await api.buscarInteiroTeor(id);
    refresh();
    return r.status === 'obtido' ? { ok: r.mensagem } : { erro: r.mensagem };
  });
}

export async function enviarParaAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    let signatarios: object[];
    try {
      signatarios = JSON.parse(txt(fd, 'signatarios') ?? '[]') as object[];
    } catch {
      return { erro: 'Signatários inválidos.' };
    }
    await api.enviarAssinatura(txt(fd, 'id')!, signatarios);
    refresh();
    return { ok: 'Enviado para assinatura. Quem tem e-mail recebe o link; para os outros, copie o link e mande pelo WhatsApp.' };
  });
}

export async function registrarAssinaturaManual(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: 'Anexe o contrato assinado em PDF.' };
    await api.assinaturaManual(txt(fd, 'id')!, { assinadoEm: txt(fd, 'assinadoEm'), arquivoBase64: Buffer.from(await arquivo.arrayBuffer()).toString('base64') });
    refresh();
    return { ok: 'Contrato assinado guardado nos documentos.' };
  });
}

export async function acompanharAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('cancelar') === 'sim') {
      await api.cancelarAssinatura(id);
      refresh();
      return { ok: 'Envio cancelado. Os links deixaram de valer.' };
    }
    const a = await api.atualizarAssinatura(id);
    refresh();
    return { ok: a.status === 'assinado' ? 'Todos assinaram: o contrato assinado está nos documentos.' : `Ainda aguardando: ${a.signatarios.filter((s) => s.status !== 'assinou').map((s) => s.nome).join(', ')}.` };
  });
}

export async function salvarConfigAssinatura(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarConfigAssinatura({ token: txt(fd, 'token'), ambiente: txt(fd, 'ambiente'), remover: fd.get('remover') === 'on' });
    refresh();
    return { ok: 'Assinatura eletrônica salva.' };
  });
}

export async function testarAssinatura(): Promise<Estado> {
  return tentar(async () => ({ ok: (await api.testarAssinatura()).mensagem }));
}

// --- Integrações: agenda do Google/Outlook e diários fora do DJEN (backlog 71 e 45) --------

export async function ligarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.ligarAgendaExterna({ provedor: txt(fd, 'provedor'), url: txt(fd, 'url'), nome: txt(fd, 'nome') });
    refresh();
    return { ok: `Agenda ligada: ${r.eventos} compromisso(s) trazido(s). Ela é lida de novo a cada 30 minutos.` };
  });
}

export async function sincronizarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.sincronizarAgendaExterna(txt(fd, 'id')!);
    refresh();
    return { ok: `Atualizada: ${r.eventos} compromisso(s).` };
  });
}

export async function desligarAgendaExterna(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligarAgendaExterna(txt(fd, 'id')!);
    refresh();
    return { ok: 'Agenda desligada. Os compromissos dela saíram do SciAdv.' };
  });
}

export async function criarDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarDiario({ nome: txt(fd, 'nome'), tribunalSigla: txt(fd, 'tribunalSigla'), urlModelo: txt(fd, 'urlModelo') });
    refresh();
    return { ok: r.exemplo ? `Diário cadastrado. Endereço da edição de hoje: ${r.exemplo}` : 'Diário cadastrado. Envie o PDF de cada edição.' };
  });
}

export async function mudarDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const id = txt(fd, 'id')!;
    if (fd.get('apagar') === 'sim') {
      await api.apagarDiario(id);
      refresh();
      return { ok: 'Diário removido. As intimações que ele trouxe continuam na Central.' };
    }
    await api.editarDiario(id, { ativo: fd.get('ativo') === 'sim' });
    refresh();
    return { ok: fd.get('ativo') === 'sim' ? 'Leitura automática ligada.' : 'Leitura automática pausada.' };
  });
}

export async function lerDiario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const arquivo = fd.get('arquivo');
    const r = arquivo instanceof File && arquivo.size > 0
      ? await api.enviarDiario(txt(fd, 'id')!, txt(fd, 'data') ?? '', Buffer.from(await arquivo.arrayBuffer()).toString('base64'))
      : await api.lerDiario(txt(fd, 'id')!, txt(fd, 'data'));
    refresh();
    return r.status === 'erro' ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

// --- Prazos: conferência, reabertura, recálculo; calendário; esteiras ---------------

const listaAfetados = (a: { descricao: string; numero_cnj: string; data_vencimento: string }[]) =>
  a.length ? ` Atenção: ${a.length} prazo(s) em aberto passam por essas datas e devem ser recalculados (botão "Recalcular" em Prazos): ${a.slice(0, 5).map((x) => `${x.descricao} (${x.numero_cnj})`).join('; ')}${a.length > 5 ? '…' : ''}.` : '';

export async function conferirPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.conferirPrazo(txt(fd, 'id')!);
    refresh();
    return { ok: 'Conferido.' };
  });
}

export async function reabrirPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reabrirPrazo(txt(fd, 'id')!, txt(fd, 'justificativa') ?? '');
    refresh();
    return { ok: 'Prazo reaberto.' };
  });
}

export async function recalcularPrazo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.recalcularPrazo(txt(fd, 'id')!);
    refresh();
    const br = (d: string) => d.split('-').reverse().join('/');
    return { ok: r.mudou ? `Vencimento calculado passou de ${br(r.antes)} para ${br(r.depois)}. Confira de novo.` : 'Sem mudança: o vencimento continua o mesmo.' };
  });
}

const escopoCalendario = (fd: FormData) => ({
  abrangencia: txt(fd, 'abrangencia'), uf: txt(fd, 'uf'), tribunalId: txt(fd, 'tribunalId'), comarca: txt(fd, 'comarca'),
  efeito: txt(fd, 'efeito'), fonte: txt(fd, 'fonte'),
});

export async function criarEventoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.criarEventoCalendario({ ...escopoCalendario(fd), descricao: txt(fd, 'descricao'), dataInicio: txt(fd, 'dataInicio'), dataFim: txt(fd, 'dataFim') });
    refresh();
    return { ok: `Data cadastrada.${listaAfetados(r.afetados)}` };
  });
}

export async function importarCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.importarCalendario({ ...escopoCalendario(fd), texto: (fd.get('texto') as string) ?? '' });
    refresh();
    return { ok: `${r.importados} data(s) importada(s).${listaAfetados(r.afetados)}` };
  });
}

export async function excluirEventoCalendario(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirEventoCalendario(txt(fd, 'id')!);
    refresh();
    return { ok: 'Data excluída. Prazos já calculados não mudam sozinhos: recalcule os que passam por ela.' };
  });
}

export async function salvarEsteira(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const titulos = fd.getAll('titulo').map(String);
    const dias = fd.getAll('dias').map(String);
    const papeis = fd.getAll('papel').map(String);
    const etapas = titulos.map((t, i) => ({ titulo: t.trim(), dias: Number(dias[i]), papel: papeis[i] || null })).filter((e) => e.titulo);
    await api.salvarEsteira(txt(fd, 'id')!, etapas);
    refresh();
    return { ok: 'Esteira salva. Vale para os próximos prazos.' };
  });
}

// --- Tarefas: detalhe, checklist, comentários, quadro ----------------------------

export async function carregarTarefa(id: string) {
  try {
    return await api.tarefa(id);
  } catch (erro) {
    if (erro instanceof ErroApi) return null;
    throw erro;
  }
}

/** Edição livre da tarefa (quadro e painel de detalhe): devolve erro em texto ou null. */
export async function atualizarTarefa(id: string, corpo: Record<string, unknown>): Promise<string | null> {
  try {
    await api.editarTarefa(id, corpo);
    refresh();
    return null;
  } catch (erro) {
    if (erro instanceof ErroApi) return erro.message;
    throw erro;
  }
}

export async function comentarTarefa(id: string, corpo: string): Promise<string | null> {
  try {
    await api.comentarTarefa(id, corpo);
    return null;
  } catch (erro) {
    if (erro instanceof ErroApi) return erro.message;
    throw erro;
  }
}

// --- Intimações: nomes monitorados, lote, audiência ------------------------------

export async function criarNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarNomeMonitorado({ tipo: txt(fd, 'tipo'), nome: txt(fd, 'nome') });
    refresh();
    return { ok: 'Nome cadastrado. Use "Buscar agora" para trazer as publicações dos últimos 7 dias.' };
  });
}

export async function editarNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarNomeMonitorado(txt(fd, 'id')!, fd.get('monitorar') === 'true');
    refresh();
    return null;
  });
}

export async function excluirNomeMonitorado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirNomeMonitorado(txt(fd, 'id')!);
    refresh();
    return { ok: 'Nome removido.' };
  });
}

export async function capturarNome(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.capturarNome(txt(fd, 'id')!);
    refresh();
    return r.mensagem.startsWith('Falha') ? { erro: r.mensagem } : { ok: r.mensagem };
  });
}

/** Triagem em lote: devolve a mensagem para a barra de seleção. */
export async function triarLote(ids: string[], acao: 'ciencia' | 'nao_e_do_escritorio'): Promise<Estado> {
  return tentar(async () => {
    const r = await api.triarLote(ids, acao);
    refresh();
    return { ok: `${r.triadas} intimação(ões) arquivada(s).` };
  });
}

export async function agendarAudiencia(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.agendarAudiencia(txt(fd, 'id')!, {
      titulo: txt(fd, 'titulo'), data: txt(fd, 'data'), horaInicio: txt(fd, 'horaInicio'), modalidade: txt(fd, 'modalidade'), linkSala: txt(fd, 'linkSala'),
    });
    refresh();
    return { ok: 'Audiência na agenda; a intimação foi dada por triada.' };
  });
}

// --- Processos: importação, notas, partes, relações, sigilo, encerramento ----------

export async function consultarCarteira(oabId: string) {
  try {
    return { carteira: await api.carteiraOab(oabId) };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function importarProcessos(linhas: object[], simular: boolean, origem: 'oab' | 'csv') {
  try {
    const r = await api.importarProcessos(linhas, simular, origem);
    if (!simular) refresh();
    return { resultado: r };
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}

export async function notaProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.notaProcesso(txt(fd, 'id')!, txt(fd, 'corpo') ?? '');
    refresh();
    return { ok: r.mencoes ? `Nota registrada; ${r.mencoes} pessoa(s) avisada(s).` : 'Nota registrada.' };
  });
}

export async function novaParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.novaParte(txt(fd, 'id')!, { nome: txt(fd, 'nome'), polo: txt(fd, 'polo'), pessoaId: txt(fd, 'pessoaId'), contatoId: txt(fd, 'contatoId'), ehCliente: fd.get('ehCliente') === 'on' });
    refresh();
    return { ok: 'Parte incluída.' };
  });
}

export async function removerParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.removerParte(txt(fd, 'id')!, txt(fd, 'parteId')!);
    refresh();
    return { ok: 'Parte removida.' };
  });
}

/** Seletor de polo da parte: o id vem como "processo|parte". */
export async function editarPoloParte(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const [processoId, parteId] = (txt(fd, 'id') ?? '').split('|');
    await api.editarParte(processoId!, parteId!, { polo: txt(fd, 'polo') });
    refresh();
    return null;
  });
}

export async function relacionarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.relacionar(txt(fd, 'id')!, { numeroCnj: txt(fd, 'numeroCnj'), tipo: txt(fd, 'tipo') });
    refresh();
    return { ok: 'Processos relacionados.' };
  });
}

export async function desrelacionarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desrelacionar(txt(fd, 'id')!, txt(fd, 'outroId')!);
    refresh();
    return { ok: 'Relação removida.' };
  });
}

export async function definirSigilo(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const acessos = fd.getAll('acessos').map(String);
    await api.sigilo(txt(fd, 'id')!, fd.get('sigiloso') === 'on', acessos);
    refresh();
    return { ok: fd.get('sigiloso') === 'on' ? 'Sigilo ligado: só as pessoas marcadas enxergam este processo.' : 'Sigilo desligado.' };
  });
}

export async function encerrarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarProcesso(txt(fd, 'id')!, {
      resultado: txt(fd, 'resultado'), motivo: txt(fd, 'motivo'), encerradoEm: txt(fd, 'encerradoEm'), mesmoComPrazos: fd.get('mesmoComPrazos') === 'on',
    });
    refresh();
    return { ok: 'Processo encerrado.' };
  });
}

export async function reativarProcesso(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.reativarProcesso(txt(fd, 'id')!);
    refresh();
    return { ok: 'Processo reativado.' };
  });
}

export async function salvarFiltro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarFiltro(txt(fd, 'nome') ?? '', txt(fd, 'consulta') ?? '');
    refresh();
    return { ok: 'Filtro salvo.' };
  });
}

export async function excluirFiltro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirFiltro(txt(fd, 'id')!);
    refresh();
    return null;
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
      emailDiario: fd.get('emailDiario') === 'on', emailHora: txt(fd, 'emailHora'),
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

// --- Segurança e acesso (backlog 16, 17, 18, 20, 22) ------------------------------

export async function preparar2fa(): Promise<{ segredo: string; url: string } | { erro: string }> {
  try {
    return await api.preparar2fa();
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar o código.' };
  }
}

export async function confirmar2fa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.confirmar2fa(txt(fd, 'codigo') ?? '');
    refresh();
    return { ok: 'Verificação em duas etapas ligada. A partir de agora o login pede o código do aplicativo.' };
  });
}

export async function desligar2fa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligar2fa(txt(fd, 'codigo') ?? '');
    refresh();
    return { ok: 'Verificação em duas etapas desligada.' };
  });
}

export async function desligar2faDe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligar2faDe(txt(fd, 'id')!);
    refresh();
    return { ok: 'Desligada. No próximo login, a pessoa entra só com a senha e pode ligar de novo.' };
  });
}

export async function encerrarSessoes(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.encerrarSessoes();
    await guardarSessao(r.token);
    return { ok: 'Pronto: as sessões nos outros computadores foram encerradas. Este continua conectado.' };
  });
}

export async function encerrarSessoesDe(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.encerrarSessoesDe(txt(fd, 'id')!);
    return { ok: 'Sessões encerradas. A pessoa precisa entrar de novo.' };
  });
}

export async function salvarPolitica(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPolitica({
      senhaMinima: txt(fd, 'senhaMinima'), senhaVariada: fd.get('senhaVariada') === 'on',
      senhaValidadeDias: txt(fd, 'senhaValidadeDias') ?? '', exigir2fa: fd.get('exigir2fa') === 'on',
      inatividadeMinutos: txt(fd, 'inatividadeMinutos') ?? '', acessoExterno: txt(fd, 'acessoExterno'),
    });
    refresh();
    return { ok: 'Política salva.' };
  });
}

export async function salvarPermissoes(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarPermissoes(fd.getAll('permitida').filter((x): x is string => typeof x === 'string'));
    refresh();
    return { ok: 'Permissões salvas. Valem a partir da próxima ação de cada pessoa.' };
  });
}

// --- Agenda: salas, assinatura iCal e timesheet (backlog 65, 71, 73, 74, 85) ---------

export async function criarSala(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarSala({ nome: txt(fd, 'nome'), capacidade: txt(fd, 'capacidade') ?? '' });
    refresh();
    return { ok: 'Sala cadastrada.' };
  });
}

export async function editarSala(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.editarSala(txt(fd, 'id')!, { ativa: fd.get('ativa') === 'true' });
    refresh();
    return null;
  });
}

export async function gerarAssinaturaAgenda(): Promise<Estado & { token?: string }> {
  try {
    const r = await api.gerarAssinatura();
    return { ok: 'Link gerado.', token: r.token };
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar o link.' };
  }
}

export async function desligarAssinaturaAgenda(): Promise<Estado> {
  return tentar(async () => {
    await api.apagarAssinatura();
    refresh();
    return { ok: 'Link desligado. Quem tinha o endereço não recebe mais a agenda.' };
  });
}

export async function iniciarCronometro(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.iniciarCronometro({ tarefaId: txt(fd, 'tarefaId'), processoId: txt(fd, 'processoId'), descricao: txt(fd, 'descricao') });
    refresh();
    return { ok: r.parado ? `Cronômetro ligado. O anterior foi parado com ${r.parado.minutos} min.` : 'Cronômetro ligado.' };
  });
}

export async function pararCronometro(): Promise<Estado> {
  return tentar(async () => {
    const r = await api.pararCronometro();
    refresh();
    return { ok: `Parado: ${r.minutos} min lançados.` };
  });
}

export async function lancarHoras(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.lancarHoras({
      data: txt(fd, 'data'), tempo: txt(fd, 'tempo'), processoId: txt(fd, 'processoId'), descricao: txt(fd, 'descricao'),
      faturavel: fd.get('faturavel') === 'on',
    });
    refresh();
    return { ok: 'Horas lançadas.' };
  });
}

export async function excluirApontamento(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.excluirApontamento(txt(fd, 'id')!);
    refresh();
    return null;
  });
}

// --- Modelos de documentos (backlog 76, 77) ---------------------------------------

const corpoModelo = (fd: FormData) => ({
  nome: txt(fd, 'nome'), categoria: txt(fd, 'categoria'), descricao: txt(fd, 'descricao'), conteudo: (fd.get('conteudo') as string) ?? '',
});

export async function salvarModelo(_: Estado, fd: FormData): Promise<Estado> {
  const id = txt(fd, 'id');
  let novo = '';
  const r = await tentar(async () => {
    if (id) await api.editarModelo(id, corpoModelo(fd));
    else novo = (await api.criarModelo(corpoModelo(fd))).id;
    refresh();
    return { ok: 'Modelo salvo.' };
  });
  if (novo) redirect(`/modelos/${novo}`);
  return r;
}

export async function duplicarModelo(_: Estado, fd: FormData): Promise<Estado> {
  let novo = '';
  const r = await tentar(async () => { novo = (await api.duplicarModelo(txt(fd, 'id')!)).id; });
  if (novo) redirect(`/modelos/${novo}`);
  return r;
}

export async function excluirModelo(_: Estado, fd: FormData): Promise<Estado> {
  const r = await tentar(async () => { await api.excluirModelo(txt(fd, 'id')!); });
  if (r?.erro) return r;
  redirect('/modelos');
}

export async function previaModelo(modeloId: string, origem: { pessoaId?: string; processoId?: string; contratoId?: string }) {
  try {
    return await api.gerarModelo(modeloId, origem);
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível gerar.' };
  }
}

export async function guardarDocumentoGerado(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const r = await api.salvarModelo(txt(fd, 'modeloId')!, { pessoaId: txt(fd, 'pessoaId'), processoId: txt(fd, 'processoId') });
    refresh();
    return { ok: r.faltando.length ? 'Documento guardado em Word, com campos para completar à mão.' : 'Documento guardado em Word nos documentos.' };
  });
}

// --- Contatos, importação e captação (backlog 25, 29, 31) -----------------------------

const corpoContato = (fd: FormData) => ({
  nome: txt(fd, 'nome'), documento: txt(fd, 'documento') ?? '', oab: txt(fd, 'oab') ?? '', email: txt(fd, 'email') ?? '',
  telefone: txt(fd, 'telefone') ?? '', observacoes: txt(fd, 'observacoes') ?? '',
  categorias: fd.getAll('categorias').filter((v): v is string => typeof v === 'string' && v !== ''),
});

export async function salvarContato(_: Estado, fd: FormData): Promise<Estado> {
  const id = txt(fd, 'id');
  let novo = '';
  const r = await tentar(async () => {
    if (id) await api.editarContato(id, corpoContato(fd));
    else novo = (await api.criarContato(corpoContato(fd))).id;
    refresh();
    return { ok: 'Contato salvo.' };
  });
  if (novo) redirect(`/contatos/${novo}`);
  return r;
}

export async function ligarContato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.ligarContato(txt(fd, 'processoId')!, {
      papel: txt(fd, 'papel'), pessoaId: txt(fd, 'pessoaId'), nome: txt(fd, 'nome'), oab: txt(fd, 'oab') ?? '',
      telefone: txt(fd, 'telefone') ?? '', observacao: txt(fd, 'observacao'),
    });
    refresh();
    return { ok: 'Incluído.' };
  });
}

export async function desligarContato(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.desligarContato(txt(fd, 'processoId')!, txt(fd, 'pessoaId')!, txt(fd, 'papel')!);
    refresh();
    return null;
  });
}

export async function importarClientes(arquivoNome: string, arquivoBase64: string, confirmar: boolean) {
  try {
    const r = await api.importarClientes({ arquivoNome, arquivoBase64, confirmar });
    if (confirmar) refresh();
    return r;
  } catch (erro) {
    return { erro: erro instanceof ErroApi ? erro.message : 'Não foi possível ler a planilha.' };
  }
}

export async function novaOportunidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.criarOportunidade({
      titulo: txt(fd, 'titulo'), nome: txt(fd, 'nome'), telefone: txt(fd, 'telefone'), email: txt(fd, 'email'),
      origem: txt(fd, 'origem'), area: txt(fd, 'area'), valorEstimado: txt(fd, 'valorEstimado'), proximoContato: txt(fd, 'proximoContato'),
      observacoes: txt(fd, 'observacoes'), pessoaId: txt(fd, 'pessoaId'),
    });
    refresh();
    return { ok: 'Oportunidade registrada.' };
  });
}

export async function moverOportunidade(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    const etapa = txt(fd, 'etapa');
    await api.editarOportunidade(txt(fd, 'id')!, {
      ...(etapa ? { etapa } : {}),
      ...(fd.has('motivoPerda') ? { motivoPerda: txt(fd, 'motivoPerda') } : {}),
      ...(fd.has('proximoContato') ? { proximoContato: txt(fd, 'proximoContato') ?? '' } : {}),
    });
    refresh();
    return { ok: etapa === 'fechado' ? 'Fechado: a pessoa agora é cliente.' : 'Atualizado.' };
  });
}

// --- Assistente de IA (backlog 42 e 51) -----------------------------------------------

export async function salvarIa(_: Estado, fd: FormData): Promise<Estado> {
  return tentar(async () => {
    await api.salvarIa({ chave: txt(fd, 'chave') ?? '', ativo: fd.get('ativo') === 'on', classificarComIa: fd.get('classificarComIa') === 'on' });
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

// --- Registro de erros (backlog 9) -----------------------------------------------------

/** Erro de tela: vai para o registro da API (pasta de registros do app). Nunca lança. */
export async function registrarErro(dados: { mensagem: string; url: string; digest?: string; pilha?: string }) {
  try {
    await registrarErroNaApi(dados);
  } catch {
    // sem API não há onde registrar; a tela de erro continua aparecendo
  }
}

// --- Tour de primeiro uso (backlog 100) ------------------------------------------------

export async function concluirTour() {
  try { await api.marcarTour(false); } catch { /* sem API: volta a aparecer na próxima vez */ }
}

export async function refazerTour() {
  try { await api.marcarTour(true); } catch { /* idem */ }
  refresh();
}
