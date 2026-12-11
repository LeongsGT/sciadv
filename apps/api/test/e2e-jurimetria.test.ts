import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Jurimetria e painel do sócio (backlog 435 a 439 e 446).

prepararAmbiente('jurimetria');

const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 250)); v = await fn(); }
  return v;
};

describe('jurimetria e painel do sócio (435 a 439 e 446)', () => {
  it('grava data_ajuizamento do DataJud e consulta amostra externa em tempo-esperado (435 e 436)', async () => {
    const num = cnj(9101);
    amb.datajudProcessos.set(num, [{
      numeroProcesso: num,
      grau: 'G1',
      classe: { codigo: 7, nome: 'Procedimento Comum Cível' },
      orgaoJulgador: { codigo: 1, nome: '1ª Vara Cível de BH' },
      dataAjuizamento: '20260110000000',
      movimentos: [
        { codigo: 26, nome: 'Distribuição', dataHora: '2026-01-10T10:00:00Z' },
        { codigo: 11009, nome: 'Intimação para especificação de provas', dataHora: '2026-03-01T10:00:00Z' },
        { codigo: 193, nome: 'Julgamento procedente', dataHora: '2026-06-10T10:00:00Z' },
      ],
    }]);

    const proc = await amb.req('POST', '/processos', {
      numeroCnj: num, area: 'civel', cliente: 'Cliente Jurimetria', responsavelId: DEMO.helena,
    }, helena);
    expect(proc.status).toBe(201);

    await esperarAte(
      async () => (await amb.req('GET', `/processos/${proc.corpo.id}`, undefined, helena)).corpo,
      (f) => f.andamentos?.length === 3,
    );

    const tempo = await amb.req('GET', '/jurimetria/tempo-esperado?vara=Vara%20Civel&tribunal=TJMG&consultarDatajud=sim', undefined, helena);
    expect(tempo.status).toBe(200);
    expect(tempo.corpo.escritorio.porVaraClasse.some((r: { vara: string; n: number }) => r.vara.includes('1ª Vara') && r.n >= 1)).toBe(true);
    expect(tempo.corpo.datajud).toBeTruthy();

    // Perfil do juízo extrai "Especificação de provas" antes da sentença (436).
    const juizo = await amb.req('GET', '/jurimetria/perfil-juizo?vara=Vara%20Civel', undefined, helena);
    expect(juizo.status).toBe(200);
    const v = juizo.corpo.juizos.find((j: { vara: string }) => j.vara.includes('1ª Vara'));
    expect(v.pedidosFrequentes.some((p: { pedido: string }) => p.pedido === 'Especificação de provas')).toBe(true);
  });

  it('chance de êxito e valor esperado recusam com amostra pequena e calculam com >= 5 casos (437 e 438)', async () => {
    const semBase = await amb.req('GET', '/jurimetria/estimativa?area=trabalhista&proveito=20000&custo=2000', undefined, helena);
    expect(semBase.status).toBe(200);
    expect(semBase.corpo.exito.temBase).toBe(false);
    expect(semBase.corpo.valorEsperado.temBase).toBe(false);

    // Cria e encerra 5 processos trabalhistas (4 procedentes, 1 improcedente -> 80%).
    for (let i = 0; i < 5; i++) {
      const p = await amb.req('POST', '/processos', {
        numeroCnj: cnj(9200 + i), area: 'trabalhista', classe: 'Reclamação Trabalhista',
        orgaoJulgador: '2ª Vara do Trabalho', cliente: `Reclamante ${i}`, responsavelId: DEMO.helena,
      }, helena);
      expect(p.status).toBe(201);
      const enc = await amb.req('POST', `/processos/${p.corpo.id}/encerrar`, {
        resultado: i < 4 ? 'procedente' : 'improcedente', encerradoEm: '2026-11-15', mesmoComPrazos: true,
      }, helena);
      expect(enc.status).toBe(200);
    }

    const comBase = await amb.req('GET', '/jurimetria/estimativa?area=trabalhista&proveito=20000&custo=2000', undefined, helena);
    expect(comBase.status).toBe(200);
    expect(comBase.corpo.exito).toMatchObject({ temBase: true, casos: 5, estimativaPct: 80 });
    expect(comBase.corpo.exito.intervaloMinPct).toBeLessThan(80);
    expect(comBase.corpo.exito.intervaloMaxPct).toBeGreaterThan(80);
    expect(comBase.corpo.valorEsperado).toMatchObject({ temBase: true, valorEsperado: 16000, margemEsperada: 14000, sinal: 'favoravel' });
  });

  it('onde o escritório perde dinheiro (439) e painel do sócio com 6 números (446)', async () => {
    // Associado sem permissão de relatórios recebe 403.
    expect((await amb.req('GET', '/jurimetria/painel-socio', undefined, luisa)).status).toBe(403);

    // Cria despesa paga para estabelecer custo por ponto e tarefa pontuada concluída num processo sem honorários.
    const desp = await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'despesa', categoria: 'outros', descricao: 'Folha de pagamento teste',
      valor: '10000,00', vencimento: '2026-12-01', jaPago: true, formaPagamento: 'pix',
    }, helena);
    expect(desp.status).toBe(201);

    const tipos = (await amb.req('GET', '/pontos/tipos', undefined, helena)).corpo.itens as { id: string; pontos: number }[];
    const tipo = tipos[0]!;
    const tar = await amb.req('POST', '/tarefas', {
      titulo: 'Peça demorada jurimetria', processoId: DEMO.procHorizonte, responsavelId: DEMO.helena, tipoTarefaId: tipo.id,
    }, helena);
    expect(tar.status).toBe(201);
    expect((await amb.req('PATCH', `/tarefas/${tar.corpo.id}`, { status: 'concluida' }, helena)).status).toBe(200);

    const perdas = await amb.req('GET', '/jurimetria/perdas', undefined, helena);
    expect(perdas.status).toBe(200);
    expect(perdas.corpo.temBase).toBe(true);
    expect(perdas.corpo.deficitarios.some((c: { processoId: string }) => c.processoId === DEMO.procHorizonte)).toBe(true);

    const painel = await amb.req('GET', '/jurimetria/painel-socio', undefined, helena);
    expect(painel.status).toBe(200);
    expect(painel.corpo.numeros).toHaveLength(6);
    expect(painel.corpo.numeros.map((n: { id: string }) => n.id)).toEqual([
      'carteira', 'prazos', 'caixa', 'resultado', 'custo_ponto', 'inadimplencia',
    ]);
  });

  // A inadimplência "anterior" tem de ser o que estava em aberto 30 dias atrás, e não o que
  // continua em aberto hoje entre os títulos antigos. Quem venceu antes do corte e foi pago depois
  // estava inadimplente na época: tirá-lo da conta faz o sócio ver a inadimplência crescendo
  // justamente no mês em que a equipe conseguiu receber atrasado.
  it('439: a inadimplência anterior é a situação na data de corte, não a de hoje', async () => {
    const HORIZONTE = '5c1ad000-0000-4000-8000-00000000c001'; // a Construtora Horizonte da demonstração
    const dia = (atras: number) => new Date(Date.now() - atras * 86_400_000).toISOString().slice(0, 10);
    const inadimplencia = async () => {
      const n = (await amb.req('GET', '/jurimetria/painel-socio', undefined, helena))
        .corpo.numeros as { id: string; atual: number; anterior: number }[];
      return n.find((x) => x.id === 'inadimplencia')!;
    };
    const antes = await inadimplencia();

    // Um título que venceu 45 dias atrás: inadimplente no corte de 30 dias e inadimplente hoje.
    const velho = await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'receita', categoria: 'honorarios', descricao: 'Vencido antigo jurimetria',
      valor: 1000, vencimento: dia(45), pessoaId: HORIZONTE,
    }, helena);
    expect(velho.status, JSON.stringify(velho.corpo)).toBe(201);

    // Outro que também venceu 45 dias atrás, mas foi pago 10 dias atrás: estava inadimplente no
    // corte e não está hoje. É este que desaparecia da conta do "anterior".
    const pago = await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'receita', categoria: 'honorarios', descricao: 'Vencido antigo pago depois',
      valor: 400, vencimento: dia(45), pessoaId: HORIZONTE,
    }, helena);
    expect(pago.status, JSON.stringify(pago.corpo)).toBe(201);
    const baixa = await amb.req('POST', `/financeiro/lancamentos/${pago.corpo.ids[0]}/baixa`, { pagoEm: dia(10), valorPago: 400 }, helena);
    expect(baixa.status, JSON.stringify(baixa.corpo)).toBe(200);

    const agora = await inadimplencia();
    // Hoje, só o que segue em aberto conta.
    expect(agora.atual - antes.atual).toBe(1000);
    // No corte de 30 dias atrás, os dois estavam em aberto — inclusive o que foi pago depois.
    expect(agora.anterior - antes.anterior).toBe(1400);
  });
});
