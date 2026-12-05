// Testes de ponta a ponta da API (financeiro, terceira rodada): contas a pagar com aprovação,
// impostos, fechamento do mês, relatório, orçamento, risco, honorários por fase, distribuição de
// lucros e cartão de crédito (backlog 251 a 260).
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

prepararAmbiente('financeiro3');

const marcos = '5c1ad000-0000-4000-8000-00000000c002';
// Data do escritório (horário de Brasília), não a de UTC.
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 300)); v = await fn(); }
  return v;
};
const lancar = async (dados: Record<string, unknown>, quem: string) => {
  const r = await amb.req('POST', '/financeiro/lancamentos', { categoria: 'outros', ...dados }, quem);
  return { ...r, corpo: { ...r.corpo, id: r.corpo?.ids?.[0] as string } };
};
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1').toString('base64');

describe('contas a pagar (251)', () => {
  it('acima do limite, a despesa espera o sócio; boleto anexado; aviso de vencimento', async () => {
    expect((await amb.req('PUT', '/financeiro/aprovacoes/limite', { limite: '500' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/financeiro/aprovacoes/limite', { limite: '500' }, helena)).corpo).toEqual({ limite: 500 });
    const d = (await lancar({ natureza: 'despesa', categoria: 'sistemas', descricao: 'Licença anual E2E', valor: '800', vencimento: hoje() }, rafael)).corpo;
    const pequena = (await lancar({ natureza: 'despesa', descricao: 'Café E2E', valor: '50', vencimento: hoje() }, rafael)).corpo;
    const daSocia = (await lancar({ natureza: 'despesa', descricao: 'Aluguel E2E', valor: '900', vencimento: hoje() }, helena)).corpo;
    const ap = (await amb.req('GET', '/financeiro/aprovacoes', undefined, rafael)).corpo;
    expect(ap.pendentes.map((x: { id: string }) => x.id)).toEqual([d.id]);
    expect(ap.limite).toBe('500.00');

    const baixa = await amb.req('POST', `/financeiro/lancamentos/${d.id}/baixa`, { pagoEm: hoje(), formaPagamento: 'pix' }, rafael);
    expect(baixa.status).toBe(400);
    expect(baixa.corpo.message).toMatch(/aguardando aprovação/);
    expect((await amb.req('POST', `/financeiro/lancamentos/${pequena.id}/baixa`, { pagoEm: hoje(), formaPagamento: 'pix' }, rafael)).status).toBeLessThan(300);
    expect((await amb.req('POST', `/financeiro/lancamentos/${daSocia.id}/baixa`, { pagoEm: hoje(), formaPagamento: 'pix' }, rafael)).status).toBeLessThan(300);

    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/boleto`, { arquivoNome: 'boleto.pdf', mime: 'application/pdf', arquivoBase64: pdf, codigoBarras: '23793.38128 60000.000003 00000.000400 1 84340000080000' }, rafael)).corpo)
      .toMatchObject({ boleto: 'boleto.pdf', codigoBarras: '23793381286000000000300000000400184340000080000' });
    const arq = await fetch(`${amb.api}/financeiro/lancamentos/${d.id}/boleto`, { headers: { authorization: `Bearer ${rafael}` } });
    expect(arq.status).toBe(200);
    expect(arq.headers.get('content-type')).toBe('application/pdf');
    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/boleto`, { codigoBarras: '123' }, rafael)).status).toBe(400);

    const alerta = await esperarAte(() => alertasDe(rafael), (l) => l.some((a) => a.tipo === 'conta_pagar' && a.titulo === 'Vence hoje: Licença anual E2E'));
    expect(alerta.find((a) => a.titulo === 'Vence hoje: Licença anual E2E')?.nivel).toBe('alto');

    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/aprovacao`, { decisao: 'aprovar' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/aprovacao`, { decisao: 'recusar' }, helena)).status).toBe(400); // recusar pede motivo
    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/aprovacao`, { decisao: 'aprovar' }, helena)).corpo).toEqual({ aprovacao: 'aprovada' });
    expect((await amb.req('POST', `/financeiro/lancamentos/${d.id}/baixa`, { pagoEm: hoje(), formaPagamento: 'pix' }, rafael)).status).toBeLessThan(300);
    expect((await amb.req('GET', '/financeiro/aprovacoes', undefined, rafael)).corpo.pendentes).toEqual([]);
    expect((await amb.req('PUT', '/financeiro/aprovacoes/limite', { limite: null }, helena)).corpo).toEqual({ limite: null });
  });
});

describe('impostos, fechamento e relatório (252 a 254)', () => {
  it('provisão no lucro presumido, lançada uma vez por competência', async () => {
    for (const [venc, valor] of [['2024-01-15', '20000'], ['2024-02-15', '20000'], ['2024-03-15', '30000']]) {
      expect((await lancar({ natureza: 'receita', categoria: 'honorarios', descricao: `Honorários ${venc}`, valor, vencimento: venc, jaPago: true, formaPagamento: 'pix', pessoaId: marcos }, helena)).status).toBe(201);
    }
    expect((await amb.req('PUT', '/financeiro/impostos/config', { regime: 'simples' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/impostos/config', { regime: 'presumido', issAliquota: '2' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/financeiro/impostos/config', { regime: 'presumido', issAliquota: '2', issDia: 10 }, helena)).status).toBe(200);
    const r = (await amb.req('GET', '/financeiro/impostos?ano=2024', undefined, rafael)).corpo;
    const marco = r.meses[2];
    expect(marco.receita).toBeGreaterThanOrEqual(30000);
    const t = Object.fromEntries(marco.tributos.map((x: { tributo: string; valor: number; vencimento: string }) => [x.tributo, x]));
    expect(t.pis.valor).toBeCloseTo(marco.receita * 0.0065, 2);
    expect(t.cofins).toMatchObject({ vencimento: '2024-04-25' });
    expect(t.iss).toMatchObject({ vencimento: '2024-04-10' });
    expect(t.irpj.vencimento).toBe('2024-04-30');
    expect(Object.keys(t).sort()).toEqual(['cofins', 'csll', 'irpj', 'iss', 'pis']);
    expect(r.meses[0].tributos.map((x: { tributo: string }) => x.tributo)).not.toContain('irpj');
    const l = (await amb.req('POST', '/financeiro/impostos/2024-03/lancar', {}, rafael)).corpo;
    expect(l.lancados).toBe(5);
    expect((await amb.req('POST', '/financeiro/impostos/2024-03/lancar', {}, rafael)).corpo.lancados).toBe(0);
    expect((await amb.req('GET', '/financeiro/impostos?ano=2024', undefined, rafael)).corpo.meses[2].tributos.every((x: { lancado: unknown }) => x.lancado)).toBe(true);
  });

  it('mês fechado não aceita mudança no que foi pago até o sócio reabrir', async () => {
    const mesAtual = hoje().slice(0, 7);
    expect((await amb.req('POST', `/financeiro/fechamentos/${mesAtual}/fechar`, {}, helena)).status).toBe(400);
    const f = (await amb.req('POST', '/financeiro/fechamentos/2024-03/fechar', {}, rafael)).corpo;
    expect(f.totais.receitas).toBeGreaterThanOrEqual(30000);
    const nova = await lancar({ natureza: 'receita', descricao: 'Retroativa E2E', valor: '100', vencimento: '2024-03-20', jaPago: true, formaPagamento: 'pix' }, rafael);
    expect(nova.status).toBe(400);
    expect(nova.corpo.message).toMatch(/03\/2024 está fechado/);
    const pagos = (await amb.req('GET', '/financeiro/lancamentos?situacao=pago&de=2024-03-01&ate=2024-03-31', undefined, rafael)).corpo as { id: string; descricao: string }[];
    const marco = pagos.find((p) => p.descricao === 'Honorários 2024-03-15')!;
    expect((await amb.req('POST', `/financeiro/lancamentos/${marco.id}/estorno`, {}, rafael)).status).toBe(400);
    // Lançar em aberto com vencimento no mês fechado continua livre (não foi pago nele).
    expect((await lancar({ natureza: 'despesa', descricao: 'Conta esquecida E2E', valor: '10', vencimento: '2024-03-20' }, rafael)).status).toBe(201);
    expect((await amb.req('POST', '/financeiro/fechamentos/2024-03/reabrir', { motivo: 'Faltou nota' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/financeiro/fechamentos/2024-03/reabrir', { motivo: 'Faltou uma receita de março' }, helena)).status).toBe(200);
    expect((await lancar({ natureza: 'receita', descricao: 'Retroativa E2E', valor: '100', vencimento: '2024-03-20', jaPago: true, formaPagamento: 'pix' }, rafael)).status).toBe(201);
    expect((await amb.req('POST', '/financeiro/fechamentos/2024-03/fechar', {}, rafael)).status).toBe(201);
    const lista = (await amb.req('GET', '/financeiro/fechamentos', undefined, helena)).corpo;
    expect(lista[0]).toMatchObject({ mes: '2024-03', reaberto_em: null, fechado_por: 'Rafael Costa' });
    expect((await amb.req('GET', '/financeiro/fechamentos', undefined, luisa)).status).toBe(403);
  });

  it('relatório do mês para os sócios, por e-mail', async () => {
    const r = (await amb.req('GET', '/financeiro/relatorio-mensal?mes=2024-03', undefined, rafael)).corpo;
    expect(r.ligado).toBe(true);
    expect(r.relatorio).toMatchObject({ mes: '2024-03-01', maiores: expect.arrayContaining([expect.objectContaining({ cliente: 'Marcos Pereira' })]) });
    expect(r.relatorio.recebido).toBeGreaterThanOrEqual(30100);
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <financeiro@demo.sciadv.test>', ativo: true }, helena);
    amb.emails.length = 0;
    expect((await amb.req('POST', '/financeiro/relatorio-mensal/enviar', { mes: '2024-03' }, rafael)).corpo).toEqual({ enviados: 1 });
    // O assunto vai codificado (tem acento); o corpo diz o mês e os números.
    const email = await esperarAte(async () => amb.emails.find((e) => e.para.includes('<helena@demo.sciadv.test>')), (e) => !!e);
    expect(email!.para).toEqual(['<helena@demo.sciadv.test>']);
    expect(email!.dados).toMatch(/Inadimpl/);
    expect((await amb.req('PUT', '/financeiro/relatorio-mensal', { ligado: false }, rafael)).status).toBe(403);
  });
});

describe('orçamento, risco e honorários por fase (256 a 258)', () => {
  it('orçamento anual comparado com o realizado', async () => {
    const centro = (await amb.req('POST', '/financeiro/centros', { nome: 'Contencioso E2E' }, helena)).corpo;
    expect((await amb.req('PUT', '/financeiro/orcamento', { ano: 2024, natureza: 'receita', anual: '120000,00' }, rafael)).corpo).toMatchObject({ total: 120000 });
    const meses = Array.from({ length: 12 }, (_, i) => (i === 0 ? '500' : '100'));
    expect((await amb.req('PUT', '/financeiro/orcamento', { ano: 2024, natureza: 'despesa', centroId: centro.id, valores: meses }, rafael)).corpo.total).toBe(1600);
    const o = (await amb.req('GET', '/financeiro/orcamento?ano=2024', undefined, rafael)).corpo;
    const geral = o.linhas.find((l: { centroId: string | null; natureza: string }) => l.centroId === null && l.natureza === 'receita');
    expect(geral.meses[0]).toMatchObject({ mes: 1, previsto: 10000 });
    expect(geral.meses[0].realizado).toBeGreaterThanOrEqual(20000);
    expect(geral.previsto).toBe(120000);
    const doCentro = o.linhas.find((l: { centroId: string | null; natureza: string }) => l.centroId === centro.id && l.natureza === 'despesa');
    expect(doCentro).toMatchObject({ centro: 'Contencioso E2E', previsto: 1600, realizado: 0, percentual: 0 });
  });

  it('risco de inadimplência pelo histórico do cliente', async () => {
    await lancar({ natureza: 'receita', categoria: 'honorarios', descricao: 'Parcela atrasada E2E', valor: '700', vencimento: '2024-05-10', pessoaId: marcos }, helena);
    const r = (await amb.req('GET', `/clientes/${marcos}/risco`, undefined, rafael)).corpo;
    expect(r.vencidos).toBeGreaterThanOrEqual(1);
    expect(['medio', 'alto']).toContain(r.nivel);
    expect(r.motivo).toMatch(/vencida\(s\) em aberto/);
    const lista = (await amb.req('GET', '/financeiro/risco-clientes', undefined, rafael)).corpo;
    expect(lista.find((x: { pessoaId: string }) => x.pessoaId === marcos)).toMatchObject({ nome: 'Marcos Pereira' });
    expect((await amb.req('GET', `/clientes/${marcos}/risco`, undefined, luisa)).status).toBe(403);
  });

  it('a parcela da fase é lançada quando o processo entra nela, mesmo editado por quem não vê o financeiro', async () => {
    const h = (await amb.req('POST', `/processos/${DEMO.procMarcos}/honorarios-fase`, { fase: 'recursal', descricao: 'Parcela do recurso', valor: '3.000,00', prazoDias: 5 }, helena)).corpo;
    expect(h.id).toBeTruthy();
    expect((await amb.req('PATCH', `/processos/${DEMO.procMarcos}`, { fase: 'Fase Recursal (TRT)' }, luisa)).status).toBe(200);
    const r = (await amb.req('GET', `/processos/${DEMO.procMarcos}/honorarios-fase`, undefined, rafael)).corpo;
    const p = r.parcelas.find((x: { id: string }) => x.id === h.id);
    expect(p.faturado_em).toBeTruthy();
    const somar = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    expect(p.vencimento).toBe(somar(hoje(), 5));
    expect((await alertasDe(helena)).some((a) => a.tipo === 'honorarios_fase')).toBe(true);
    expect((await amb.req('DELETE', `/honorarios-fase/${h.id}`, undefined, helena)).status).toBe(400);
    const outra = (await amb.req('POST', `/processos/${DEMO.procMarcos}/honorarios-fase`, { fase: 'execução', descricao: 'Parcela da execução', valor: '1000' }, helena)).corpo;
    expect((await amb.req('POST', `/honorarios-fase/${outra.id}/faturar`, {}, helena)).corpo).toEqual({ lancadas: 1 });
    expect((await amb.req('GET', `/processos/${DEMO.procMarcos}/honorarios-fase`, undefined, luisa)).status).toBe(403);
  });
});

describe('distribuição de lucros e cartão (259 e 260)', () => {
  it('quotas, simulação e registro com demonstrativo', async () => {
    expect((await amb.req('PUT', '/financeiro/socios/quotas', { quotas: [{ usuarioId: DEMO.helena, percentual: 60 }, { usuarioId: DEMO.rafael, percentual: 30 }] }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/socios/quotas', { quotas: [{ usuarioId: DEMO.helena, percentual: 60 }, { usuarioId: DEMO.rafael, percentual: 40 }] }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/financeiro/socios/quotas', { quotas: [{ usuarioId: DEMO.helena, percentual: '66,67' }, { usuarioId: DEMO.rafael, percentual: '33,33' }] }, helena)).status).toBe(200);
    const s = (await amb.req('POST', '/financeiro/distribuicoes/simular', { de: '2024-01-01', ate: '2024-02-29', reservaPercentual: 10 }, rafael)).corpo;
    expect(s).toMatchObject({ receitas: 40000, despesas: 0, resultado: 40000, reserva: 4000, distribuido: 36000 });
    expect(s.itens.map((i: { valor: number }) => i.valor)).toEqual([24001.2, 11998.8]);
    expect((await amb.req('POST', '/financeiro/distribuicoes', { de: '2024-01-01', ate: '2024-02-29', reservaPercentual: 10 }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/financeiro/distribuicoes', { de: '2024-01-01', ate: '2024-02-29', reservaPercentual: 10, observacao: 'Bimestre' }, helena)).status).toBe(201);
    const d = (await amb.req('GET', '/financeiro/socios', undefined, rafael)).corpo;
    expect(d.distribuicoes[0]).toMatchObject({ de: '2024-01-01', distribuido: '36000.00', observacao: 'Bimestre' });
    expect(d.quotas.map((q: { nome: string }) => q.nome)).toEqual(['Helena Andrade', 'Rafael Costa']);
  });

  it('fatura em CSV: importa sem repetir, sugere, concilia e lança', async () => {
    const k = (await amb.req('POST', '/financeiro/cartoes', { nome: 'Visa do escritório', final: '1234', diaVencimento: 10 }, rafael)).corpo;
    const csv = 'Data;Descrição;Valor\n05/02/2025;PAPELARIA CENTRAL;150,00\n06/02/2025;PAGAMENTO FATURA;-900,00\n07/02/2025;UBER *TRIP 1/1;32,50\n';
    const imp = (await amb.req('POST', `/financeiro/cartoes/${k.id}/fatura`, { arquivoNome: 'fatura.csv', arquivoBase64: Buffer.from(csv).toString('base64') }, rafael)).corpo;
    expect(imp).toEqual({ lidos: 3, novos: 3, ignorados: 1, repetidos: 0 });
    expect((await amb.req('POST', `/financeiro/cartoes/${k.id}/fatura`, { arquivoNome: 'fatura.csv', arquivoBase64: Buffer.from(csv).toString('base64') }, rafael)).corpo.novos).toBe(0);
    const desp = (await lancar({ natureza: 'despesa', categoria: 'copias', descricao: 'Papelaria Central', valor: '150', vencimento: '2025-02-05' }, rafael)).corpo;
    const f = (await amb.req('GET', `/financeiro/cartoes/${k.id}/fatura`, undefined, rafael)).corpo;
    expect(f).toMatchObject({ mes: '2025-03', total: 182.5 });
    const pap = f.itens.find((i: { descricao: string }) => i.descricao === 'PAPELARIA CENTRAL');
    expect(pap.sugestoes[0]).toMatchObject({ id: desp.id, descricao: 'Papelaria Central' });
    expect((await amb.req('POST', `/financeiro/cartao-itens/${pap.id}/conciliar`, { lancamentoId: desp.id }, rafael)).corpo).toEqual({ situacao: 'conciliado' });
    const uber = f.itens.find((i: { descricao: string }) => i.descricao.startsWith('UBER'));
    expect(uber.parcela).toBe('1/1');
    expect((await amb.req('POST', `/financeiro/cartao-itens/${uber.id}/lancar`, { categoria: 'deslocamento' }, rafael)).status).toBe(201);
    expect((await amb.req('POST', `/financeiro/cartao-itens/${uber.id}/ignorar`, {}, rafael)).status).toBe(400);
    const pagos = (await amb.req('GET', '/financeiro/lancamentos?situacao=pago&de=2025-02-01&ate=2025-02-28', undefined, rafael)).corpo as { descricao: string; forma_pagamento: string }[];
    expect(pagos.filter((p) => p.forma_pagamento === 'cartao').map((p) => p.descricao).sort()).toEqual(['Papelaria Central', 'UBER *TRIP 1/1']);
    expect((await amb.req('GET', '/financeiro/cartoes', undefined, rafael)).corpo[0]).toMatchObject({ nome: 'Visa do escritório', pendentes: 0 });
  });
});

describe('calendário (correção do 231)', () => {
  it('em novembro e dezembro, a gestão recebe o aviso de revisar o calendário do ano seguinte', async () => {
    if (new Date().getUTCMonth() < 10) return;
    const ano = new Date().getUTCFullYear() + 1;
    const a = await esperarAte(() => alertasDe(helena), (l) => l.some((x) => x.tipo === 'revisar_calendario'));
    expect(a.find((x) => x.tipo === 'revisar_calendario')?.titulo).toBe(`Revise o calendário de ${ano}`);
  });
});
