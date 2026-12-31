// Testes de ponta a ponta da API (rotina): Calendário, tarefas, intimações, importação de processos, notificações, segurança e relatórios.
// Sobem banco e API reais (ver ambiente.ts e apoio.ts); rodam em `pnpm test` e no CI.
import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { codigoNoPasso, passoAtual } from '../src/seguranca/totp.js';

prepararAmbiente('rotina');

describe('calendário do escritório e prazos', () => {
  let processoId = '';
  let prazoId = '';
  let vencimentoOriginal = '';

  it('feriado da comarca entra no cálculo só daquela comarca, aponta os prazos afetados e o recálculo move o vencimento', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9301), cliente: 'Cliente Calendário', comarca: 'Uberaba' }, helena);
    processoId = p.corpo.id;
    const base = { processoId, descricao: 'Manifestação E2E', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: '2027-04-26', responsavelId: DEMO.luisa };
    const criado = await amb.req('POST', '/prazos', base, helena);
    expect(criado.status).toBe(201);
    prazoId = criado.corpo.id;
    vencimentoOriginal = criado.corpo.vencimento;

    expect((await amb.req('POST', '/calendario/eventos', { descricao: 'x', dataInicio: vencimentoOriginal, abrangencia: 'todos' }, luisa)).status).toBe(403);
    const tjmg = ((await amb.req('GET', '/tribunais', undefined, helena)).corpo as { id: number; sigla: string }[]).find((t) => t.sigla === 'TJMG')!.id;
    const ev = await amb.req('POST', '/calendario/eventos', {
      descricao: 'Feriado municipal E2E', dataInicio: vencimentoOriginal.split('-').reverse().join('/'), abrangencia: 'comarca',
      tribunalId: tjmg, comarca: 'UBERABA', fonte: 'Lei municipal de teste',
    }, helena);
    expect(ev.status).toBe(201);
    // O feriado novo recalcula sozinho os prazos atingidos (backlog 144).
    const auto = ev.corpo.recalculados.find((a: { id: string }) => a.id === prazoId);
    expect(auto).toMatchObject({ antes: vencimentoOriginal, mudou: true });
    expect(auto.depois > vencimentoOriginal).toBe(true);

    // Outra comarca do mesmo tribunal não é afetada.
    const outra = await amb.req('POST', '/processos', { numeroCnj: cnj(9302), cliente: 'Cliente BH', comarca: 'Belo Horizonte' }, helena);
    const simBh = await amb.req('POST', '/prazos/calcular', { ...base, processoId: outra.corpo.id }, helena);
    expect(simBh.corpo.vencimento).toBe(vencimentoOriginal);

    const r = await amb.req('POST', `/prazos/${prazoId}/recalcular`, {}, helena);
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ antes: auto.depois, mudou: false });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'prazo_recalculado')).toBe(true);

    const cal = (await amb.req('GET', '/calendario/eventos?ano=2027', undefined, luisa)).corpo;
    expect(cal.escritorio.some((e: { descricao: string }) => e.descricao === 'Feriado municipal E2E')).toBe(true);
    expect(cal.referencia.length).toBeGreaterThan(5);
  });

  it('importa lista colada; linha inválida recusa tudo', async () => {
    const ok = await amb.req('POST', '/calendario/importar', {
      abrangencia: 'uf', uf: 'MG', efeito: 'suspensao_prazos', texto: '14/06/2027 Portaria de teste A\n2027-06-21 a 2027-06-22; Portaria de teste B',
    }, helena);
    expect(ok.status).toBe(201);
    expect(ok.corpo.importados).toBe(2);
    const ruim = await amb.req('POST', '/calendario/importar', { abrangencia: 'todos', texto: '01/07/2027 Boa\n31/02/2027 Data que não existe' }, helena);
    expect(ruim.status).toBe(400);
    expect(ruim.corpo.message).toMatch(/Linha 2/);
  });

  it('conferência por outra pessoa; lista sem conferência; reabrir só gestão e com justificativa', async () => {
    expect((await amb.req('POST', `/prazos/${prazoId}/conferir`, {}, helena)).status).toBe(400); // quem criou
    const sem = (await amb.req('GET', '/prazos?filtro=sem_conferencia', undefined, rafael)).corpo as { id: string }[];
    expect(sem.some((x) => x.id === prazoId)).toBe(true);
    expect((await amb.req('POST', `/prazos/${prazoId}/conferir`, {}, rafael)).status).toBe(200);
    const lista = (await amb.req('GET', `/prazos?responsavelId=${DEMO.luisa}`, undefined, rafael)).corpo as { id: string; conferido_por: string }[];
    expect(lista.find((x) => x.id === prazoId)?.conferido_por).toBe('Rafael Costa');

    await amb.req('POST', `/prazos/${prazoId}/baixa`, { modo: 'sem_comprovante', justificativa: 'protocolado no balcão, recibo depois' }, helena);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'baixado no processo errado' }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'curta' }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'baixado no processo errado' }, helena)).status).toBe(200);
    const aberto = ((await amb.req('GET', '/prazos', undefined, helena)).corpo as { id: string; justificativa_reabertura: string }[]).find((x) => x.id === prazoId);
    expect(aberto?.justificativa_reabertura).toBe('baixado no processo errado');
  });
});

describe('tarefas: checklist, comentários, recorrência e esteira editável', () => {
  it('checklist e menção em comentário avisam as pessoas certas', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa com checklist E2E', responsavelId: DEMO.pedro,
      checklist: [{ texto: 'Juntar procuração' }, { texto: 'Conferir custas' }] }, rafael);
    expect(t.status).toBe(201);
    const id = t.corpo.id;
    expect((await amb.req('PATCH', `/tarefas/${id}`, { checklist: [{ texto: 'Juntar procuração', feito: true }, { texto: 'Conferir custas' }] }, rafael)).status).toBe(200);
    expect((await amb.req('PATCH', `/tarefas/${id}`, { checklist: [{ texto: '' }] }, rafael)).status).toBe(400);
    const quadro = ((await amb.req('GET', '/tarefas?escopo=todas', undefined, rafael)).corpo as { id: string; checklist_feitos: number; checklist_total: number }[]).find((x) => x.id === id);
    expect(quadro).toMatchObject({ checklist_feitos: 1, checklist_total: 2 });

    const c = await amb.req('POST', `/tarefas/${id}/comentarios`, { corpo: 'Pode revisar, @Luísa? A procuração está na pasta.' }, rafael);
    expect(c.corpo.mencoes).toBe(1);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'mencao' && a.titulo.includes('Tarefa com checklist E2E'))).toBe(true);
    const det = (await amb.req('GET', `/tarefas/${id}`, undefined, rafael)).corpo;
    expect(det.comentarios).toHaveLength(1);
    expect(det.comentarios[0]).toMatchObject({ autor: 'Rafael Costa', meu: true });
  });

  it('recorrente semanal: concluir cria a próxima com checklist desmarcado, até a data final', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Relatório semanal E2E', responsavelId: DEMO.rafael, dataInterna: '2027-03-01',
      recorrencia: 'semanal', recorrenciaAte: '2027-03-10', checklist: [{ texto: 'Enviar ao cliente', feito: true }] }, rafael);
    expect((await amb.req('POST', '/tarefas', { titulo: 'x', recorrencia: 'semanal' }, rafael)).status).toBe(400);
    await amb.req('PATCH', `/tarefas/${t.corpo.id}`, { status: 'concluida' }, rafael);
    const todas = () => amb.req('GET', '/tarefas?escopo=todas', undefined, rafael).then((r) => (r.corpo as { id: string; titulo: string; status: string; data_interna: string }[])
      .filter((x) => x.titulo === 'Relatório semanal E2E'));
    const segunda = (await todas()).find((x) => x.status === 'a_fazer')!;
    expect(segunda.data_interna.slice(0, 10)).toBe('2027-03-08');
    expect((await amb.req('GET', `/tarefas/${segunda.id}`, undefined, rafael)).corpo.checklist).toEqual([{ texto: 'Enviar ao cliente', feito: false }]);
    await amb.req('PATCH', `/tarefas/${segunda.id}`, { status: 'concluida' }, rafael);
    expect((await todas()).filter((x) => x.status === 'a_fazer')).toHaveLength(0); // 15/03 passaria da data final
  });

  it('esteira editável: só gestão, etapas em ordem e prazos novos usam o modelo novo', async () => {
    const modelos = (await amb.req('GET', '/esteiras/modelos', undefined, luisa)).corpo as { id: string; codigo: string; etapas: unknown[] }[];
    const contestacao = modelos.find((m) => m.codigo === 'contestacao')!;
    const etapas = [{ titulo: 'Entrevista com o cliente', dias: 8, papel: 'associado' }, { titulo: 'Minuta', dias: 5 },
      { titulo: 'Revisão do sócio', dias: 3, papel: 'socio_admin' }, { titulo: 'Conferir anexos', dias: 2 }, { titulo: 'Protocolar', dias: 1, papel: 'estagiario' }];
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas: [{ titulo: 'Antes', dias: 1 }, { titulo: 'Depois', dias: 3 }] }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas }, helena)).status).toBe(200);
    const depois = ((await amb.req('GET', '/esteiras/modelos', undefined, helena)).corpo as { id: string; etapas: { titulo: string }[] }[]).find((m) => m.id === contestacao.id)!;
    expect(depois.etapas.map((e) => e.titulo)).toEqual(etapas.map((e) => e.titulo));
  });
});

describe('intimações: nome monitorado, sugestões, lote, audiência e saúde da captura', () => {
  let nomeId = '';
  const numCarteira = cnj(9401);
  const numFora = cnj(9402);

  it('captura por nome: da carteira entra pendente; fora dela, verificar (homônimo)', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: numCarteira, cliente: 'Cliente Nome E2E' }, helena);
    expect(p.status).toBe(201);
    expect((await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena Andrade' }, luisa)).status).toBe(403);
    const n = await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena Andrade' }, helena);
    expect(n.status).toBe(201);
    nomeId = n.corpo.id;
    amb.djenItens = [
      { id: 990001, numero_processo: numCarteira, texto: 'Intime-se a parte autora para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.', data_disponibilizacao: '2026-11-26' },
      { id: 990002, numero_processo: numFora, texto: 'Designo audiência de conciliação para o dia 15/12/2026, às 14h30, por videoconferência.', data_disponibilizacao: '2026-11-26' },
    ];
    const r = await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    expect(r.corpo).toMatchObject({ recebidas: 2, novas: 2 });
    expect(amb.djenUltimaUrl).toContain('nomeAdvogado=Helena+Andrade');
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { numero_cnj: string; status: string; nome_monitorado: string }[];
    const daCarteira = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numCarteira)!;
    const fora = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numFora)!;
    expect(daCarteira).toMatchObject({ status: 'pendente', nome_monitorado: 'Helena Andrade' });
    expect(fora.status).toBe('verificar');
  });

  it('o detalhe traz a sugestão de prazo e de audiência; agendar cria o compromisso e dá por triada', async () => {
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; numero_cnj: string }[];
    const idReplica = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numCarteira)!.id;
    const det = (await amb.req('GET', `/intimacoes/${idReplica}`, undefined, helena)).corpo;
    expect(det.sugestao.prazo).toMatchObject({ tipoCodigo: 'replica', tipoNome: 'Réplica', quantidade: 15, diasDoTexto: true });

    const idAud = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numFora)!.id;
    const detAud = (await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo;
    expect(detAud.sugestao.audiencia).toMatchObject({ data: '2026-12-15', hora: '14:30', virtual: true });
    expect((await amb.req('POST', `/intimacoes/${idAud}/audiencia`, { titulo: 'Audiência', data: '2026-12-15', horaInicio: '14:30' }, helena)).status).toBe(400);

    const procFora = await amb.req('POST', '/processos', { numeroCnj: numFora, cliente: 'Cliente Audiência E2E', responsavelId: DEMO.luisa }, helena);
    expect((await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo.status).toBe('pendente'); // cadastro vinculou
    const ag = await amb.req('POST', `/intimacoes/${idAud}/audiencia`, { titulo: 'Audiência de conciliação', data: '2026-12-15', horaInicio: '14:30', modalidade: 'virtual' }, helena);
    expect(ag.status).toBe(201);
    expect((await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo).toMatchObject({ status: 'triada', acao: 'audiencia_agendada' });
    const ficha = (await amb.req('GET', `/processos/${procFora.corpo.id}`, undefined, helena)).corpo;
    expect(ficha.eventos[0]).toMatchObject({ titulo: 'Audiência de conciliação', tipo: 'audiencia' });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'audiencia_agendada')).toBe(true);
  });

  it('triagem em lote e estatísticas; 3 falhas seguidas avisam a gestão', async () => {
    amb.djenItens = [
      { id: 990011, numero_processo: cnj(9411), texto: 'Ciência às partes.', data_disponibilizacao: '2026-11-27' },
      { id: 990012, numero_processo: cnj(9412), texto: 'Ciência às partes.', data_disponibilizacao: '2026-11-27' },
    ];
    await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; numero_cnj: string }[];
    const ids = caixa.filter((i) => [cnj(9411), cnj(9412)].includes(i.numero_cnj?.replace(/\D/g, ''))).map((i) => i.id);
    expect(ids).toHaveLength(2);
    const lote = await amb.req('POST', '/intimacoes/triar-lote', { ids, acao: 'nao_e_do_escritorio' }, helena);
    expect(lote.corpo.triadas).toBe(2);

    amb.djenFalhar = true;
    for (let i = 0; i < 3; i++) await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    amb.djenFalhar = false;
    expect((await alertasDe(rafael)).some((a) => a.tipo === 'captura_falhando')).toBe(true);
    const est = (await amb.req('GET', '/intimacoes/estatisticas', undefined, helena)).corpo;
    expect(est.dias).toHaveLength(14);
    expect(est.fontes.find((f: { rotulo: string }) => f.rotulo === 'Helena Andrade')).toMatchObject({ falhas_seguidas: 3 });
    await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    expect((await amb.req('GET', '/nomes-monitorados', undefined, helena)).corpo[0].falhas_seguidas).toBe(0);
  });
});

describe('processos: importação, carteira da OAB, notas, partes, relações, sigilo, encerramento', () => {
  it('importação de planilha: simula, aponta erros por linha e importa as válidas', async () => {
    const linhas = [
      { numeroCnj: cnj(9501), cliente: 'Importado Um', parteContraria: 'Banco X', poloCliente: 'passivo', responsavel: 'luisa@demo.sciadv.test', etiquetas: 'bancário, revisional' },
      { numeroCnj: '123', cliente: 'Número ruim' },
      { numeroCnj: cnj(9502), cliente: 'Importado Dois', responsavel: 'Ninguém Desconhecido' },
      { numeroCnj: cnj(9501), cliente: 'Repetido' },
      { numeroCnj: cnj(9503), cliente: 'Importado Três', area: 'trabalhista', comarca: 'Uberaba' },
    ];
    const sim = (await amb.req('POST', '/processos/importar', { linhas, simular: true }, helena)).corpo;
    expect(sim).toMatchObject({ simulado: true, importados: 0, erros: 3 });
    const r = (await amb.req('POST', '/processos/importar', { linhas }, helena)).corpo;
    expect(r).toMatchObject({ importados: 2, erros: 3 });
    expect(r.resultados.find((x: { linha: number }) => x.linha === 3).erro).toMatch(/Ninguém Desconhecido/);
    expect(r.resultados.find((x: { linha: number }) => x.linha === 4).erro).toMatch(/repetido/);
    const lista = (await amb.req('GET', '/processos?etiqueta=bancário', undefined, helena)).corpo as { numero_cnj: string; responsavel: string; tags: string[] }[];
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ responsavel: 'Luísa Martins', tags: ['bancário', 'revisional'] });
    expect((await amb.req('POST', '/processos/importar', { linhas: [linhas[0]] }, helena)).corpo.resultados[0].erro).toMatch(/já está cadastrado/);
  });

  it('carteira pela OAB agrupa por processo e marca o que já está cadastrado', async () => {
    const oab = ((await amb.req('GET', '/oabs', undefined, helena)).corpo as { id: string }[])[0]!;
    amb.djenItens = [
      { id: 990101, numero_processo: cnj(9601), texto: 'a', data_disponibilizacao: '2026-10-01' },
      { id: 990102, numero_processo: cnj(9601), texto: 'b', data_disponibilizacao: '2026-11-01' },
      { id: 990103, numero_processo: cnj(9501), texto: 'c', data_disponibilizacao: '2026-11-05' },
    ];
    const r = (await amb.req('GET', `/oabs/${oab.id}/carteira`, undefined, helena)).corpo;
    expect(amb.djenUltimaUrl).toContain('numeroOab=');
    const novo = r.processos.find((p: { numeroCnj: string }) => p.numeroCnj === cnj(9601));
    expect(novo).toMatchObject({ publicacoes: 2, ultima: '2026-11-01', jaCadastrado: false });
    expect(r.processos.find((p: { numeroCnj: string }) => p.numeroCnj === cnj(9501)).jaCadastrado).toBe(true);
  });

  it('notas com menção, partes, relacionados, filtros salvos', async () => {
    const lista = (await amb.req('GET', '/processos?busca=Importado Um', undefined, helena)).corpo as { id: string }[];
    const id = lista[0]!.id;
    const nota = await amb.req('POST', `/processos/${id}/notas`, { corpo: '@Rafael o cliente quer acordo, ver proposta.' }, helena);
    expect(nota.corpo.mencoes).toBe(1);
    expect((await alertasDe(rafael)).some((a) => a.tipo === 'mencao' && a.titulo.includes('citou você no processo'))).toBe(true);

    const parte = await amb.req('POST', `/processos/${id}/partes`, { nome: 'Testemunha Fulana', polo: 'terceiro' }, helena);
    expect(parte.status).toBe(201);
    let ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    const cliente = ficha.partes.find((x: { eh_cliente: boolean }) => x.eh_cliente);
    expect((await amb.req('DELETE', `/processos/${id}/partes/${cliente.id}`, undefined, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/processos/${id}/partes/${parte.corpo.id}`, { polo: 'ativo' }, helena)).status).toBe(200);
    expect((await amb.req('DELETE', `/processos/${id}/partes/${parte.corpo.id}`, undefined, helena)).status).toBe(200);

    expect((await amb.req('POST', `/processos/${id}/relacionados`, { numeroCnj: cnj(9999), tipo: 'recurso' }, helena)).status).toBe(404);
    expect((await amb.req('POST', `/processos/${id}/relacionados`, { numeroCnj: cnj(9503), tipo: 'apenso' }, helena)).status).toBe(201);
    ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    expect(ficha.notas[0].autor).toBe('Helena Andrade');
    expect(ficha.relacionados[0]).toMatchObject({ tipo: 'apenso', numero_cnj: expect.any(String) });
    const outro = (await amb.req('GET', `/processos/${ficha.relacionados[0].id}`, undefined, helena)).corpo;
    expect(outro.relacionados[0].id).toBe(id);

    const f = await amb.req('POST', '/filtros', { nome: 'Bancários', consulta: 'etiqueta=banc%C3%A1rio&status=ativo' }, helena);
    expect(f.status).toBe(201);
    expect((await amb.req('POST', '/filtros', { nome: 'Ruim', consulta: '<script>' }, helena)).status).toBe(400);
    expect((await amb.req('GET', '/filtros', undefined, helena)).corpo.map((x: { nome: string }) => x.nome)).toEqual(['Bancários']);
    expect((await amb.req('GET', '/filtros', undefined, luisa)).corpo).toEqual([]);
  });

  it('sigilo: só quem está na lista enxerga; encerramento exige baixar prazos e grava o resultado', async () => {
    const id = ((await amb.req('GET', '/processos?busca=Importado Dois', undefined, helena)).corpo as { id: string }[])[0]?.id
      ?? ((await amb.req('GET', '/processos?busca=Importado Três', undefined, helena)).corpo as { id: string }[])[0]!.id;
    expect((await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: true, acessos: [] }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: true, acessos: [DEMO.rafael] }, helena)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${id}`, undefined, luisa)).status).toBe(404);
    expect((await amb.req('GET', `/processos/${id}`, undefined, rafael)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo.acessos.map((a: { nome: string }) => a.nome).sort()).toEqual(['Helena Andrade', 'Rafael Costa']);
    await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: false, acessos: [] }, helena);
    expect((await amb.req('GET', `/processos/${id}`, undefined, luisa)).status).toBe(200);

    await amb.req('POST', '/prazos', { processoId: id, descricao: 'Prazo antes de encerrar', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-01' }, helena);
    expect((await amb.req('POST', `/processos/${id}/encerrar`, { resultado: 'acordo' }, helena)).status).toBe(400);
    const enc = await amb.req('POST', `/processos/${id}/encerrar`, { resultado: 'acordo', motivo: 'Acordo homologado', mesmoComPrazos: true, encerradoEm: '2027-02-10' }, helena);
    expect(enc.status).toBe(200);
    const ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    expect(ficha).toMatchObject({ status: 'arquivado', resultado: 'acordo', encerrado_em: '2027-02-10' });
    expect((await amb.req('PATCH', `/processos/${id}`, { risco: 'remoto', valorProvisionado: '1.500,00' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/processos?status=arquivado&risco=remoto', undefined, helena)).corpo.some((p: { id: string }) => p.id === id)).toBe(true);
    expect((await amb.req('POST', `/processos/${id}/reativar`, {}, helena)).status).toBe(200);
  });
});

describe('notificações e e-mail', () => {
  /** Data e hora de Brasília daqui a `ms` milissegundos, no formato que a agenda recebe. */
  const emBrasilia = (ms: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(Date.now() + ms)).map((x) => [x.type, x.value]));
    return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
  };
  /** Corpo legível de uma mensagem (desfaz o quoted-printable do nodemailer). */
  const legivel = (bruto: string) => Buffer.from(bruto.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  const esperar = async (cond: () => boolean | Promise<boolean>, segundos = 20) => {
    for (let i = 0; i < segundos * 2; i++) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };

  it('preferências: padrão, validação do silêncio e gravação por pessoa', async () => {
    const p = (await amb.req('GET', '/notificacoes/preferencias', undefined, rafael)).corpo;
    expect(p).toMatchObject({ notificar_windows: true, som: true, nivel_minimo: 'alto', email_diario: false, email_hora: '07:00', emailConfigurado: false });
    expect((await amb.req('PUT', '/notificacoes/preferencias', { silencioInicio: '22:00' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/notificacoes/preferencias', { emailHora: '25:00' }, rafael)).status).toBe(400);
    const r = await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: false, nivelMinimo: 'medio', silencioInicio: '22:00', silencioFim: '07:00' }, rafael);
    expect(r.corpo).toMatchObject({ som: false, nivel_minimo: 'medio', silencio_inicio: '22:00', silencio_fim: '07:00' });
    expect((await amb.req('GET', '/notificacoes/preferencias', undefined, luisa)).corpo.nivel_minimo).toBe('alto');
  });

  it('avisos novos respeitam o nível mínimo, o silêncio e o desligamento', async () => {
    const desde = new Date(Date.now() - 1000).toISOString();
    await amb.req('POST', '/tarefas', { titulo: 'Aviso médio E2E', responsavelId: DEMO.rafael }, helena);
    const novas = async () => (await amb.req('GET', `/notificacoes/novas?desde=${encodeURIComponent(desde)}`, undefined, rafael)).corpo as
      { som: boolean; alertas: { titulo: string; nivel: string; link: string }[] };
    const aviso = (n: Awaited<ReturnType<typeof novas>>) => n.alertas.find((a) => a.titulo.includes('Aviso médio E2E'));

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: true, nivelMinimo: 'medio' }, rafael);
    const n1 = await novas();
    expect(aviso(n1)).toMatchObject({ nivel: 'medio', link: '/tarefas' });
    expect(n1.som).toBe(true);

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'alto' }, rafael);
    expect(aviso(await novas())).toBeUndefined();

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'informativo', silencioInicio: '00:00', silencioFim: '23:59' }, rafael);
    expect(aviso(await novas())).toBeUndefined();

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: false, nivelMinimo: 'informativo' }, rafael);
    expect((await novas()).alertas).toHaveLength(0);
    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: true, nivelMinimo: 'alto' }, rafael);
  });

  it('compromisso gera lembrete na véspera e duas horas antes para os participantes', async () => {
    const daqui1h = emBrasilia(60 * 60_000);
    const amanha = emBrasilia(20 * 60 * 60_000);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Lembrete curto E2E', data: daqui1h.data, horaInicio: daqui1h.hora, participantes: [DEMO.rafael] }, helena)).status).toBe(201);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Lembrete véspera E2E', data: amanha.data, horaInicio: amanha.hora, participantes: [DEMO.rafael] }, helena)).status).toBe(201);
    let alertas: Awaited<ReturnType<typeof alertasDe>> = [];
    expect(await esperar(async () => {
      alertas = await alertasDe(rafael);
      return alertas.some((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E') && alertas.some((a) => a.titulo === 'Amanhã: Lembrete véspera E2E');
    })).toBe(true);
    expect(alertas.find((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E')).toMatchObject({ tipo: 'lembrete_2h', nivel: 'alto' });
    expect(alertas.find((a) => a.titulo === 'Amanhã: Lembrete véspera E2E')).toMatchObject({ tipo: 'lembrete_1d', nivel: 'medio' });
    // Não repete a cada volta do vigia.
    await new Promise((r) => setTimeout(r, 3500));
    expect((await alertasDe(rafael)).filter((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E')).toHaveLength(1);
  }, 40_000);

  it('e-mail do escritório: só a gestão configura, a senha não volta, teste e resumo diário chegam uma vez', async () => {
    const cfg = { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <prazos@demo.sciadv.test>', ativo: true };
    expect((await amb.req('PUT', '/notificacoes/email', cfg, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/notificacoes/email', undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/notificacoes/email', { ...cfg, remetente: 'sem arroba' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/notificacoes/email', { ...cfg, usuario: 'conta', senha: 'segredo-smtp' }, helena)).status).toBe(200);
    const lido = (await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo;
    expect(lido).toMatchObject({ host: '127.0.0.1', tem_senha: true, usuario: 'conta' });
    expect(JSON.stringify(lido)).not.toContain('segredo-smtp');
    expect(lido.senha_cifrada).toBeUndefined();
    // Sem usuário, a senha guardada é apagada (o SMTP falso não autentica).
    expect((await amb.req('PUT', '/notificacoes/email', cfg, helena)).status).toBe(200);
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.tem_senha).toBe(false);
    expect((await amb.req('GET', '/notificacoes/preferencias', undefined, luisa)).corpo.emailConfigurado).toBe(true);

    amb.emails.length = 0;
    expect((await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, luisa)).status).toBe(403);
    const t = await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, helena);
    expect(t.corpo.mensagem).toMatch(/Enviado para helena@/);
    expect(amb.emails.at(-1)?.para).toEqual(['<helena@demo.sciadv.test>']);
    expect(amb.emails.at(-1)?.dados).toContain('SciAdv: teste de e-mail');
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.ultimo_teste_resultado).toMatch(/Enviado/);

    // Um prazo vencido do Rafael aparece no resumo diário dele.
    await amb.req('POST', '/prazos', {
      processoId: DEMO.procCumprimento, descricao: 'Prazo esquecido E2E', quantidade: 5, unidade: 'dias_uteis',
      dataPublicacao: '2026-11-02', responsavelId: DEMO.rafael,
    }, helena);
    const previa = await amb.req('POST', '/notificacoes/email/teste', { resumo: true }, rafael);
    expect(previa.status).toBe(200);
    const corpo = legivel(amb.emails.at(-1)!.dados);
    expect(corpo).toContain('Bom dia, Rafael');
    expect(corpo).toContain('Prazo esquecido E2E');

    amb.emails.length = 0;
    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'alto', emailDiario: true, emailHora: '00:00' }, rafael);
    expect(await esperar(() => amb.emails.some((e) => e.para.includes('<rafael@demo.sciadv.test>')))).toBe(true);
    // O e-mail chega ao servidor de teste um instante antes de o SciAdv gravar "enviado em".
    expect(await esperar(async () => !!(await amb.req('GET', '/notificacoes/preferencias', undefined, rafael)).corpo.email_enviado_em)).toBe(true);
    await new Promise((r) => setTimeout(r, 3500));
    expect(amb.emails.filter((e) => e.para.includes('<rafael@demo.sciadv.test>'))).toHaveLength(1);

    // Servidor fora do ar: a mensagem de erro chega à tela e fica registrada no último teste.
    await amb.req('PUT', '/notificacoes/email', { ...cfg, porta: 1 }, helena);
    const falha = await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, helena);
    expect(falha.status).toBe(400);
    expect(falha.corpo.message).toMatch(/^Falhou/);
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.ultimo_teste_resultado).toMatch(/^Falhou/);
    await amb.req('PUT', '/notificacoes/email', { ...cfg, ativo: false }, helena);
  }, 60_000);
});

describe('segurança e acesso', () => {
  const criarPessoa = async (email: string, papel = 'associado', senha = 'senha-e2e-123') => {
    const r = await amb.req('POST', '/usuarios', { nome: `Pessoa ${email}`, email, papel, senha }, helena);
    expect(r.status).toBe(201);
    return { id: r.corpo.id as string, token: await amb.entrar(email, senha) };
  };
  const login = (email: string, senha: string, codigo?: string) => amb.req('POST', '/auth/entrar', { email, senha, codigo });

  it('dois fatores: QR, confirmação, código no login, sem reuso, e o sócio desliga', async () => {
    const email = 'dois.fatores.e2e@demo.sciadv.test';
    const p = await criarPessoa(email);
    const prep = await amb.req('POST', '/seguranca/2fa/preparar', {}, p.token);
    expect(prep.corpo.url).toMatch(/^otpauth:\/\/totp\/.*secret=[A-Z2-7]{32}&issuer=SciAdv/);
    const segredo = prep.corpo.segredo as string;
    expect((await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: '000000' === codigoNoPasso(segredo, passoAtual()) ? '111111' : '000000' }, p.token)).status).toBe(400);
    // O período de 30 s do código fica fixo: se o relógio virar no meio do teste, os códigos continuam os mesmos.
    const passo = passoAtual();
    expect((await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: codigoNoPasso(segredo, passo) }, p.token)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, p.token)).corpo.totpAtivo).toBe(true);

    expect((await login(email, 'senha-e2e-123')).corpo).toMatchObject({ precisaCodigo: true, codigo: true, passkey: null });
    expect((await login(email, 'errada', codigoNoPasso(segredo, passo + 1))).status).toBe(401);
    expect((await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passo))).status).toBe(401); // já usado na confirmação
    const ok = await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passo + 1));
    expect(ok.corpo.token).toBeTruthy();
    expect((await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passo + 1))).status).toBe(401); // reuso

    expect((await amb.req('POST', `/usuarios/${p.id}/2fa/desligar`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/usuarios/${p.id}/2fa/desligar`, {}, helena)).status).toBe(200);
    expect((await login(email, 'senha-e2e-123')).corpo.token).toBeTruthy();

    const acessos = (await amb.req('GET', `/auditoria?tipo=acesso&pessoa=${p.id}`, undefined, helena)).corpo.registros as { detalhe: { acao: string } }[];
    const acoes = acessos.map((a) => a.detalhe.acao);
    expect(acoes).toEqual(expect.arrayContaining(['login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado']));
    const desligado = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string }; usuario: string; rotulo: string }[];
    expect(desligado.find((a) => a.detalhe.acao === '2fa_desligado')).toMatchObject({ usuario: 'Helena Andrade', rotulo: `Pessoa ${email}` });
  });

  it('encerrar sessões derruba os outros dispositivos e a troca de senha também', async () => {
    const email = 'sessoes.e2e@demo.sciadv.test';
    const p = await criarPessoa(email);
    const outro = await amb.entrar(email, 'senha-e2e-123');
    const r = await amb.req('POST', '/seguranca/sessoes/encerrar', {}, p.token);
    expect(r.corpo.token).toBeTruthy();
    const eu = (t: string) => amb.req('GET', '/auth/eu', undefined, t);
    expect((await eu(outro)).status).toBe(401);
    expect((await eu(outro)).corpo.message).toMatch(/encerrada/);
    expect((await eu(p.token)).status).toBe(401);
    expect((await eu(r.corpo.token)).status).toBe(200);

    const troca = await amb.req('POST', '/auth/senha', { atual: 'senha-e2e-123', nova: 'senha-nova-456' }, r.corpo.token);
    expect(troca.corpo.token).toBeTruthy();
    expect((await eu(r.corpo.token)).status).toBe(401);
    expect((await eu(troca.corpo.token)).status).toBe(200);

    expect((await amb.req('POST', `/usuarios/${p.id}/sessoes/encerrar`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/usuarios/${p.id}/sessoes/encerrar`, {}, helena)).status).toBe(200);
    expect((await eu(troca.corpo.token)).status).toBe(401);
  });

  it('política de senha e de 2FA do escritório', async () => {
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 12 }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 4 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 12, senhaVariada: true, senhaValidadeDias: 90, exigir2fa: true, inatividadeMinutos: 15 }, helena)).status).toBe(200);
    const nova = (senha: string) => amb.req('POST', '/usuarios', { nome: 'Política E2E', email: `politica.${senha.length}.${senha[0]}@demo.sciadv.test`, papel: 'estagiario', senha }, helena);
    expect((await nova('curta12')).corpo.message).toMatch(/12 caracteres/);
    expect((await nova('somenteletrasaqui')).corpo.message).toMatch(/letras e números/);
    expect((await nova('letras1e2numeros')).status).toBe(201);
    const eu = (await amb.req('GET', '/auth/eu', undefined, luisa)).corpo;
    expect(eu).toMatchObject({ precisa2fa: true, senhaVencida: false, inatividadeMinutos: 15 });
    expect((await amb.req('GET', '/seguranca/politica', undefined, luisa)).corpo).toMatchObject({ senha_minima: 12, exigir_2fa: true });
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 8 }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo).toMatchObject({ precisa2fa: false, inatividadeMinutos: null });
  });

  it('perfis de permissão: o sócio libera e restringe por papel, e a auditoria registra', async () => {
    const estagiario = (await criarPessoa('estagio.permissoes.e2e@demo.sciadv.test', 'estagiario')).token;
    const padrao = (await amb.req('GET', '/seguranca/permissoes', undefined, luisa)).corpo as { papel: string; permissao: string; permitido: boolean }[];
    expect(padrao.find((x) => x.papel === 'associado' && x.permissao === 'financeiro')?.permitido).toBe(false);
    expect(padrao.find((x) => x.papel === 'coordenador' && x.permissao === 'financeiro')?.permitido).toBe(true);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/auditoria', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.permissoes).toEqual(expect.arrayContaining(['financeiro', 'auditoria']));

    const marcadas = padrao.filter((x) => x.permitido).map((x) => `${x.papel}:${x.permissao}`);
    const liberar = [...marcadas, 'associado:financeiro'].filter((x) => x !== 'associado:dar_baixa');
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: liberar }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: ['socio_admin:financeiro'] }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: liberar }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.permissoes).toContain('financeiro');
    const prazo = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, descricao: 'Prazo permissão E2E', quantidade: 15, unidade: 'dias_uteis', dataPublicacao: '2026-11-20', responsavelId: DEMO.luisa,
    }, helena);
    const baixa = await amb.req('POST', `/prazos/${prazo.corpo.id}/baixa`, { modo: 'comprovante', arquivoNome: 'p.pdf', arquivoBase64: Buffer.from('%PDF-1.4 e2e').toString('base64') }, luisa);
    expect(baixa.status).toBe(403);
    expect((await amb.req('DELETE', `/processos/${DEMO.procHorizonte}/relacionados/${DEMO.procCumprimento}`, undefined, estagiario)).status).toBe(403);

    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: marcadas }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(403);
    const trilha = (await amb.req('GET', '/auditoria?tipo=app.permissoes_papel', undefined, rafael)).corpo;
    expect(trilha.registros.length).toBeGreaterThanOrEqual(2);
    expect(trilha.registros[0]).toMatchObject({ usuario: 'Helena Andrade', tabela: 'app.permissoes_papel' });
    const pag = (await amb.req('GET', '/auditoria?pagina=1', undefined, helena)).corpo;
    expect(pag.registros).toHaveLength(50);
    expect(pag.temMais).toBe(true);
  });
});

describe('relatórios e painel', () => {
  it('painel da gestão: produtividade por pessoa, carteira por área e risco, só com permissão', async () => {
    expect((await amb.req('GET', '/relatorios/painel', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/relatorios/painel?de=2026-12-01&ate=2026-11-01', undefined, helena)).status).toBe(400);
    const p = (await amb.req('GET', '/relatorios/painel?de=2026-01-01', undefined, rafael)).corpo;
    expect(p.de).toBe('2026-01-01');
    const lu = p.pessoas.find((x: { nome: string }) => x.nome === 'Luísa Martins');
    expect(lu).toMatchObject({ papel: 'associado' });
    expect(typeof lu.cumpridos).toBe('number');
    expect(lu.no_prazo).toBeLessThanOrEqual(lu.cumpridos);
    expect(p.areas.reduce((s: number, a: { ativos: number }) => s + a.ativos, 0)).toBeGreaterThan(0);
    expect(Array.isArray(p.risco)).toBe(true);
  });

  it('êxito por área, vara e juiz lê o resultado pelo lado do cliente', async () => {
    const criar = async (n: number, polo: string, resultado: string) => {
      const r = await amb.req('POST', '/processos', { numeroCnj: cnj(7300 + n), cliente: `Cliente Êxito ${n}`, poloCliente: polo, area: 'tributario' }, helena);
      expect(r.status).toBe(201);
      expect((await amb.req('PATCH', `/processos/${r.corpo.id}`, { orgaoJulgador: '9ª Vara Federal E2E', juiz: 'Juíza Exemplo E2E' }, helena)).status).toBe(200);
      expect((await amb.req('POST', `/processos/${r.corpo.id}/encerrar`, { resultado, encerradoEm: '2026-11-20' }, helena)).status).toBe(200);
      return r.corpo.id as string;
    };
    await criar(1, 'ativo', 'procedente');
    await criar(2, 'passivo', 'improcedente');
    await criar(3, 'ativo', 'improcedente');
    await criar(4, 'ativo', 'acordo');
    expect((await amb.req('GET', '/relatorios/exito', undefined, luisa)).status).toBe(403);
    const e = (await amb.req('GET', '/relatorios/exito?de=2026-11-01', undefined, helena)).corpo;
    expect(e.vara.find((v: { nome: string }) => v.nome === '9ª Vara Federal E2E')).toMatchObject({ favoravel: 2, desfavoravel: 1, acordo: 1, total: 4, taxa: 67 });
    expect(e.juiz.find((v: { nome: string }) => v.nome === 'Juíza Exemplo E2E')?.favoravel).toBe(2);
    expect(e.area.find((v: { nome: string }) => v.nome === 'tributario')?.total).toBeGreaterThanOrEqual(4);
    expect((await amb.req('GET', '/relatorios/exito?ate=2026-11-01', undefined, helena)).corpo.vara.some((v: { nome: string }) => v.nome === '9ª Vara Federal E2E')).toBe(false);
  });

  it('processos por cliente: lista, filtro, sigilo respeitado e planilha do Excel', async () => {
    const r = await amb.req('POST', '/processos', { numeroCnj: cnj(7310), cliente: 'Cliente Relatório E2E', parteContraria: 'Empresa Contrária E2E', area: 'civel' }, helena);
    const ficha = (await amb.req('GET', `/processos/${r.corpo.id}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean }) => x.eh_cliente).pessoa_id as string;
    const rel = (await amb.req('GET', `/relatorios/processos?clienteId=${pessoaId}`, undefined, luisa)).corpo;
    expect(rel.cliente.nome).toBe('Cliente Relatório E2E');
    expect(rel.linhas).toHaveLength(1);
    expect(rel.linhas[0]).toMatchObject({ cliente: 'Cliente Relatório E2E', parte_contraria: 'Empresa Contrária E2E', area: 'civel', status: 'ativo' });
    const todos = (await amb.req('GET', '/relatorios/processos?status=em_andamento', undefined, helena)).corpo.linhas as { status: string; cliente: string }[];
    expect(todos.every((l) => l.status !== 'arquivado')).toBe(true);
    expect(todos.length).toBeGreaterThan(1);

    // Sigilo: o processo some do relatório de quem não está na lista.
    await amb.req('POST', `/processos/${r.corpo.id}/sigilo`, { sigiloso: true, acessos: [] }, helena);
    expect((await amb.req('GET', `/relatorios/processos?clienteId=${pessoaId}`, undefined, luisa)).corpo.linhas).toHaveLength(0);
    await amb.req('POST', `/processos/${r.corpo.id}/sigilo`, { sigiloso: false, acessos: [] }, helena);

    const x = await fetch(`${amb.api}/relatorios/processos.xlsx?clienteId=${pessoaId}`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(x.status).toBe(200);
    expect(x.headers.get('content-type')).toMatch(/spreadsheetml/);
    expect(x.headers.get('content-disposition')).toMatch(/processos-cliente-relatorio-e2e-\d{4}-\d{2}-\d{2}\.xlsx/);
    const bin = Buffer.from(await x.arrayBuffer());
    expect(bin.subarray(0, 2).toString()).toBe('PK');
    expect(bin.readUInt32LE(bin.length - 22)).toBe(0x06054b50);
    expect(bin.toString('utf8')).toContain('Empresa Contrária E2E');
    expect(bin.toString('utf8')).toContain('[Content_Types].xml');
  });
});
