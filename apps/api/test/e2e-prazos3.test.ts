// Testes de ponta a ponta da API (prazos e intimações, terceira rodada): calendário, prescrição,
// conferência dupla, taxa de acerto, ciência no portal, pauta e lembretes (backlog 231 a 240).
import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

prepararAmbiente('prazos3');

const hoje = () => new Date().toISOString().slice(0, 10);
const somar = (d: string, dias: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + dias); return x.toISOString().slice(0, 10); };
const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 300)); v = await fn(); }
  return v;
};

describe('calendário (231 e 240)', () => {
  it('o ano seguinte é gerado sozinho e a gestão marca a revisão', async () => {
    const r = (await amb.req('GET', '/calendario/revisao?ano=2028', undefined, helena)).corpo;
    expect(r).toMatchObject({ ano: 2028, nacionais: 10, recesso: true, revisao: null });
    expect((await amb.req('POST', '/calendario/revisao', { ano: 2028, observacao: 'x' }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/calendario/revisao', { ano: 2028, observacao: 'Feriados do TJMG conferidos.' }, helena)).status).toBe(201);
    expect((await amb.req('GET', '/calendario/revisao?ano=2028', undefined, luisa)).corpo.revisao).toMatchObject({ por: 'Helena Andrade', observacao: 'Feriados do TJMG conferidos.' });
  });

  it('feriados da Justiça Federal no catálogo', async () => {
    const cat = (await amb.req('GET', '/calendario/catalogo?uf=MG&ano=2027', undefined, helena)).corpo;
    const jf = cat.itens.filter((i: { abrangencia: string }) => i.abrangencia === 'forense');
    expect(jf.map((i: { descricao: string }) => i.descricao)).toEqual(expect.arrayContaining(['Justiça Federal: 11 de agosto', 'Justiça Federal: Dia da Justiça (8 de dezembro)']));
    expect(jf.find((i: { dia: number }) => i.dia === 11).datas[0]).toMatchObject({ ano: 2027, data: '2027-08-11' });
  });

  it('exporta o calendário e importa em outra instalação sem repetir', async () => {
    expect((await amb.req('POST', '/calendario/eventos', { descricao: 'Aniversário da comarca E2E', efeito: 'dia_nao_util', dataInicio: '2027-07-16', abrangencia: 'comarca', comarca: 'Uberaba', fonte: 'Lei municipal de teste' }, helena)).status).toBe(201);
    const arq = (await amb.req('GET', '/calendario/escritorio/exportar?ano=2027', undefined, helena)).corpo;
    expect(arq).toMatchObject({ formato: 'sciadv-calendario', versao: 1 });
    expect(arq.eventos).toEqual(expect.arrayContaining([expect.objectContaining({ descricao: 'Aniversário da comarca E2E', inicio: '2027-07-16', comarca: 'Uberaba' })]));
    expect((await amb.req('POST', '/calendario/escritorio/importar', { arquivo: arq }, helena)).corpo).toMatchObject({ novos: 0, ignorados: [] });
    const outro = { ...arq, eventos: [...arq.eventos, { descricao: 'Feriado trazido E2E', efeito: 'dia_nao_util', inicio: '2027-08-20', fim: '2027-08-20', abrangencia: 'todos' }, { descricao: 'Ruim', inicio: '2027-02-30' }] };
    const r = (await amb.req('POST', '/calendario/escritorio/importar', { arquivo: outro }, helena)).corpo;
    expect(r.novos).toBe(1);
    expect(r.ignorados).toEqual([expect.stringMatching(/datas inválidas/)]);
    expect((await amb.req('POST', '/calendario/escritorio/importar', { arquivo: { formato: 'outro' } }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/calendario/escritorio/importar', { arquivo: arq }, luisa)).status).toBe(403);
  });
});

describe('prescrição e decadência (233)', () => {
  it('calcula, recalcula com interrupção, avisa perto do fim e resolve', async () => {
    const r = (await amb.req('POST', '/prescricoes', { processoId: DEMO.procMarcos, natureza: 'prescricao', descricao: 'Cobrança de aluguéis atrasados',
      fundamento: 'CC, art. 206, § 3º, I', marcoInicial: '2024-03-10', anos: 3 }, helena)).corpo;
    expect(r).toMatchObject({ inicio: '2024-03-10', termo: '2027-03-10', vencimento: '2027-03-10' });
    const e = (await amb.req('PATCH', `/prescricoes/${r.id}`, { interrupcao: '2025-05-20' }, helena)).corpo;
    expect(e).toMatchObject({ inicio: '2025-05-20', vencimento: '2028-05-22', prorrogadoDe: '2028-05-20' }); // 20/05/2028 é sábado
    const lista = (await amb.req('GET', `/prescricoes?processoId=${DEMO.procMarcos}`, undefined, luisa)).corpo;
    expect(lista[0]).toMatchObject({ descricao: 'Cobrança de aluguéis atrasados', vencimento: '2028-05-22', responsavel: 'Helena Andrade' });

    // Uma que vence em 100 dias: o vigia avisa o responsável.
    const perto = somar(hoje(), 100);
    const marco = `${Number(perto.slice(0, 4)) - 2}${perto.slice(4)}`;
    const p2 = (await amb.req('POST', '/prescricoes', { pessoaId: undefined, processoId: DEMO.procMarcos, descricao: 'Reparação civil E2E', marcoInicial: marco, anos: 2, responsavelId: DEMO.rafael }, helena)).corpo;
    const alerta = await esperarAte(() => alertasDe(rafael), (l) => l.some((a) => a.tipo === 'prescricao'));
    expect(alerta.find((a) => a.tipo === 'prescricao')?.titulo).toMatch(/^Prescrição em 1\d\d dia\(s\): Reparação civil E2E$/);
    expect((await amb.req('POST', `/prescricoes/${p2.id}/resolver`, { resolucao: 'Ação ajuizada.' }, rafael)).status).toBe(200);
    expect((await amb.req('GET', `/prescricoes?processoId=${DEMO.procMarcos}`, undefined, helena)).corpo.map((x: { id: string }) => x.id)).not.toContain(p2.id);
  });

  it('decadência ignora a interrupção e avisa; pede o prazo', async () => {
    const r = (await amb.req('POST', '/prescricoes/calcular', { natureza: 'decadencia', marcoInicial: '2026-03-02', dias: 120, interrupcao: '2026-04-01' }, helena)).corpo;
    expect(r).toMatchObject({ vencimento: '2026-06-30', avisos: [expect.stringMatching(/não se interrompe/)] });
    expect((await amb.req('POST', '/prescricoes', { processoId: DEMO.procMarcos, descricao: 'Sem prazo', marcoInicial: '2026-03-02' }, helena)).status).toBe(400);
  });
});

describe('conferência dupla e taxa de acerto (234 e 235)', () => {
  const pedro = () => amb.entrar('pedro@demo.sciadv.test');

  it('prazo escolhido exige dois advogados; estagiário não confere', async () => {
    const prazo = (await amb.req('POST', '/prazos', { processoId: DEMO.procHorizonte, descricao: 'Recurso fatal E2E', quantidade: 15, unidade: 'dias_uteis', dataPublicacao: hoje() }, luisa)).corpo;
    expect((await amb.req('POST', `/prazos/${prazo.id}/conferencia-dupla`, {}, rafael)).corpo).toMatchObject({ conferenciasExigidas: 2 });
    expect((await amb.req('POST', `/prazos/${prazo.id}/conferir`, {}, await pedro())).corpo.message).toMatch(/estagiário não confere/);
    expect((await amb.req('POST', `/prazos/${prazo.id}/conferir`, {}, rafael)).corpo).toMatchObject({ conferencias: 1, faltam: 1 });
    expect((await amb.req('POST', `/prazos/${prazo.id}/conferir`, {}, helena)).corpo).toMatchObject({ conferencias: 2, faltam: 0 });
    expect((await amb.req('POST', `/prazos/${prazo.id}/conferencia-dupla`, { dupla: false }, helena)).status).toBe(400);
  });

  it('prazos criados pela intimação guardam a sugestão; a estatística mostra o acerto', async () => {
    const tipos = (await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[];
    const replica = tipos.find((t) => t.codigo === 'replica')!;
    const nova = async (n: number) => (await amb.req('POST', '/intimacoes/portal', {
      processoId: DEMO.procAnaClara, envio: somar(hoje(), -1), sistema: 'PJe',
      teor: `Intime-se a parte autora para, no prazo de 15 (quinze) dias, apresentar réplica à contestação. (${n})`,
    }, helena)).corpo.id as string;
    const [i1, i2] = [await nova(1), await nova(2)];
    for (const [id, qtd] of [[i1, 15], [i2, 10]] as const) {
      expect((await amb.req('POST', '/prazos', { processoId: DEMO.procAnaClara, intimacaoId: id, tipoPrazoId: replica.id, descricao: 'Réplica', quantidade: qtd, unidade: 'dias_uteis', dataPublicacao: hoje() }, helena)).status).toBe(201);
    }
    const r = (await amb.req('GET', '/intimacoes/acerto/estatisticas', undefined, helena)).corpo;
    expect(r.regras).toMatchObject({ prazos: 2, seguidas: 1, acerto: 50 });
    // A estatística agrupa por origem e por classificação da intimação, e a classificação é posta
    // por uma rotina: as duas intimações podem cair em grupos diferentes. O que se afirma aqui é o
    // acerto das regras, então a conta é a soma dos grupos delas.
    const regras = (r.porTipo as { origem: string; seguidas: number; corrigidas: number; quantidade_trocada: number; tipo_trocado: number }[])
      .filter((x) => x.origem === 'regras');
    const soma = (campo: 'seguidas' | 'corrigidas' | 'quantidade_trocada' | 'tipo_trocado') => regras.reduce((t, x) => t + x[campo], 0);
    expect({ seguidas: soma('seguidas'), corrigidas: soma('corrigidas'), quantidade_trocada: soma('quantidade_trocada'), tipo_trocado: soma('tipo_trocado') })
      .toEqual({ seguidas: 1, corrigidas: 1, quantidade_trocada: 1, tipo_trocado: 0 });
  });
});

describe('ciência no portal (237)', () => {
  it('cadastra a intimação do portal; ciência automática em 10 dias, ou na consulta', async () => {
    const r = (await amb.req('POST', '/intimacoes/portal', { processoId: DEMO.procMarcos, envio: '2026-03-06', sistema: 'eproc', teor: 'Intimação de teste do portal: manifeste-se.' }, luisa)).corpo;
    expect(r).toMatchObject({ ciencia: '2026-03-16', motivo: 'tacita', limiteConsulta: '2026-03-16' });
    expect((await amb.req('POST', '/intimacoes/portal', { processoId: DEMO.procMarcos, envio: '2026-03-06', sistema: 'eproc', teor: 'Intimação de teste do portal: manifeste-se.' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/intimacoes/${r.id}/consulta`, { data: '2026-03-07' }, luisa)).corpo).toMatchObject({ ciencia: '2026-03-09', motivo: 'consulta' });
    expect((await amb.req('POST', `/intimacoes/${r.id}/consulta`, { data: '2026-03-01' }, luisa)).status).toBe(400);
    const caixa = (await amb.req('GET', '/intimacoes', undefined, luisa)).corpo as { id: string; tipo_comunicacao: string }[];
    expect(caixa.find((x) => x.id === r.id)?.tipo_comunicacao).toBe('Intimação no portal (eproc)');
  });

  it('dois dias antes da ciência automática, o responsável é avisado', async () => {
    await amb.req('POST', '/intimacoes/portal', { processoId: DEMO.procMarcos, envio: somar(hoje(), -9), sistema: 'PJe', teor: 'Intimação perto da ciência automática E2E.' }, helena);
    const a = await esperarAte(() => alertasDe(helena), (l) => l.some((x) => x.tipo === 'ciencia_portal'));
    expect(a.find((x) => x.tipo === 'ciencia_portal')?.titulo).toMatch(/^Ciência automática em \d{2}\/\d{2}/);
  });
});

describe('pauta e lembretes (238 e 239)', () => {
  it('pauta da semana com os prazos e compromissos da pessoa', async () => {
    const prazo = (await amb.req('POST', '/prazos', { processoId: DEMO.procMarcos, descricao: 'Prazo da pauta E2E', quantidade: 5, unidade: 'dias_uteis', dataPublicacao: hoje(), responsavelId: DEMO.rafael }, helena)).corpo;
    const p = (await amb.req('GET', `/agenda/pauta?inicio=${prazo.vencimento}&pessoaId=${DEMO.rafael}`, undefined, helena)).corpo;
    expect(p.pessoa.nome).toBe('Rafael Costa');
    expect(p.dias).toHaveLength(7);
    expect(new Date(`${p.inicio}T12:00:00Z`).getUTCDay()).toBe(1); // começa na segunda
    expect(p.dias.flatMap((d: { prazos: { descricao: string }[] }) => d.prazos).map((x: { descricao: string }) => x.descricao)).toContain('Prazo da pauta E2E');
  });

  it('lembrete por e-mail ao cliente e à testemunha antes da audiência, uma vez só', async () => {
    expect((await amb.req('PUT', '/agenda/lembrete-cliente', { dias: 5 }, luisa)).status).toBe(400);
    expect((await amb.req('PUT', '/agenda/lembrete-cliente', { dias: 5 }, helena)).corpo).toEqual({ dias: 5 });
    const cliente = (await amb.req('POST', '/clientes', { nome: 'Cliente Lembrete E2E', email: 'cliente.lembrete@teste.test' }, helena)).corpo.id;
    const testemunha = (await amb.req('POST', '/contatos', { nome: 'Testemunha Lembrete E2E', email: 'testemunha.lembrete@teste.test', categorias: ['testemunha'] }, helena)).corpo.id;
    const proc = (await amb.req('POST', '/processos', { numeroCnj: cnj(7239), clienteId: cliente }, helena)).corpo.id;
    expect((await amb.req('POST', `/processos/${proc}/contatos`, { pessoaId: testemunha, papel: 'testemunha' }, helena)).status).toBe(201);
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <prazos@demo.sciadv.test>', ativo: true }, helena);
    amb.emails.length = 0;
    expect((await amb.req('POST', '/agenda', { tipo: 'audiencia', titulo: 'Audiência de instrução E2E', data: somar(hoje(), 2), horaInicio: '14:00',
      participantes: [DEMO.helena], processoId: proc }, helena)).status).toBe(201);
    await esperarAte(async () => amb.emails.length, (n) => n >= 2);
    const para = amb.emails.flatMap((e) => e.para);
    expect(para).toEqual(expect.arrayContaining(['<cliente.lembrete@teste.test>', '<testemunha.lembrete@teste.test>']));
    expect(amb.emails.find((e) => e.para.includes('<testemunha.lembrete@teste.test>'))?.dados).toMatch(/testemunha/);
    await new Promise((r) => setTimeout(r, 3500));
    expect(amb.emails.filter((e) => e.para.includes('<cliente.lembrete@teste.test>'))).toHaveLength(1);
    const l = (await amb.req('GET', '/agenda/lembrete-cliente', undefined, helena)).corpo;
    expect(l.enviados.map((x: { papel: string }) => x.papel).sort()).toEqual(['cliente', 'testemunha']);
  }, 60_000);
});
