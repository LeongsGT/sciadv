// Chamadas da API: Agenda, tarefas e salas.
import { chamar, consulta } from './nucleo';
import type { Agenda, AgendaExternaLigada, Disponibilidade, Sala, TarefaDetalhe, TarefaQuadro } from './tipos';

export const apiAgenda = {
  tarefas: (escopo: 'minhas' | 'todas') => chamar<TarefaQuadro[]>('GET', `/tarefas?escopo=${escopo}`),
  tarefa: (id: string) => chamar<TarefaDetalhe>('GET', `/tarefas/${id}`),
  comentarTarefa: (id: string, corpo: string) => chamar<{ id: string; mencoes: number }>('POST', `/tarefas/${id}/comentarios`, { corpo }),
  criarTarefa: (corpo: object) => chamar<{ id: string }>('POST', '/tarefas', corpo),
  editarTarefa: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/tarefas/${id}`, corpo),
  agendasExternas: () => chamar<AgendaExternaLigada[]>('GET', '/agendas-externas'),
  ligarAgendaExterna: (corpo: object) => chamar<{ id: string; eventos: number }>('POST', '/agendas-externas', corpo),
  sincronizarAgendaExterna: (id: string) => chamar<{ eventos: number }>('POST', `/agendas-externas/${id}/sincronizar`, {}),
  desligarAgendaExterna: (id: string) => chamar<{ id: string }>('DELETE', `/agendas-externas/${id}`),
  agenda: (de?: string, escopo?: 'minha' | 'todos', ate?: string) =>
    chamar<Agenda>('GET', `/agenda?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}), ...(escopo ? { escopo } : {}) })}`),
  editarEvento: (id: string, corpo: object) => chamar<{ id: string; alterados: number }>('PATCH', `/agenda/${id}`, corpo),
  salas: () => chamar<Sala[]>('GET', '/salas'),
  criarSala: (corpo: object) => chamar<{ id: string }>('POST', '/salas', corpo),
  editarSala: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/salas/${id}`, corpo),
  disponibilidade: (f: { de: string; dias?: string; duracao?: string; participantes?: string; salaId?: string }) =>
    chamar<Disponibilidade>('GET', `/agenda/disponibilidade?${consulta(f)}`),
  assinatura: () => chamar<{ ativa: boolean }>('GET', '/agenda/assinatura'),
  gerarAssinatura: () => chamar<{ token: string }>('POST', '/agenda/assinatura', {}),
  apagarAssinatura: () => chamar<{ ok: true }>('DELETE', '/agenda/assinatura'),
  criarEvento: (corpo: object) => chamar<{ id: string; ocorrencias: number }>('POST', '/agenda', corpo),
  cancelarEvento: (id: string, escopo?: string) => chamar<{ id: string; cancelados: number }>('POST', `/agenda/${id}/cancelar`, { escopo }),
};
