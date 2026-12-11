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

// Gestão da carteira (backlog 442, 444, 445 e 448).
describe('gestão da carteira: adversário, previsão, simulação e relatório anual (442, 444, 445 e 448)', () => {
  it('adversário recorrente junta as grafias do tribunal e só dá taxa de êxito com base (442)', async () => {
    // Associado sem permissão de relatórios não vê a carteira do adversário.
    expect((await amb.req('GET', '/jurimetria/adversarios', undefined, luisa)).status).toBe(403);

    // O mesmo banco escrito de três jeitos, como vem de varas diferentes.
    const grafias = ['Banco Confronto S.A.', 'BANCO CONFRONTO S/A', 'Banco Confronto SA', 'Banco Confronto S.A.', 'BANCO CONFRONTO SA', 'Banco Confronto S/A'];
    const ids: string[] = [];
    for (let i = 0; i < grafias.length; i++) {
      const p = await amb.req('POST', '/processos', {
        numeroCnj: cnj(9300 + i), area: 'civel', classe: 'Revisional de Contrato',
        cliente: `Consumidor ${i}`, parteContraria: grafias[i], responsavelId: DEMO.helena,
      }, helena);
      expect(p.status, JSON.stringify(p.corpo)).toBe(201);
      ids.push(p.corpo.id as string);
    }
    // Cinco encerrados (quatro procedentes e um improcedente, cliente no polo ativo) e um em andamento.
    for (let i = 0; i < 5; i++) {
      const enc = await amb.req('POST', `/processos/${ids[i]}/encerrar`, {
        resultado: i < 4 ? 'procedente' : 'improcedente', encerradoEm: '2026-11-20', mesmoComPrazos: true,
      }, helena);
      expect(enc.status, JSON.stringify(enc.corpo)).toBe(200);
    }

    const r = await amb.req('GET', '/jurimetria/adversarios', undefined, helena);
    expect(r.status).toBe(200);
    const banco = (r.corpo.adversarios as { nome: string; confrontos: number; temBase: boolean; exitoPct: number | null; emAndamento: number; nomesVistos: string[]; oQueFuncionou: { valor: string } | null }[])
      .find((a) => a.nome.toLowerCase().includes('banco confronto'));
    expect(banco, 'o adversário recorrente não apareceu na lista').toBeTruthy();
    // Seis processos num só adversário, apesar das três grafias.
    expect(banco!.confrontos).toBe(6);
    expect(banco!.nomesVistos.length).toBeGreaterThan(1);
    expect(banco!.emAndamento).toBe(1);
    expect(banco!.temBase).toBe(true);
    expect(banco!.exitoPct).toBe(80);
    expect(banco!.oQueFuncionou?.valor).toBe('Revisional de Contrato');
  });

  it('previsão de entrada diz a semana típica ou avisa que o histórico é curto (444)', async () => {
    expect((await amb.req('GET', '/jurimetria/previsao-entrada', undefined, luisa)).status).toBe(403);
    const r = await amb.req('GET', '/jurimetria/previsao-entrada?semanas=12', undefined, helena);
    expect(r.status).toBe(200);
    const c = r.corpo as {
      semanasObservadas: number; semanasMinimas: number; equipeAtiva: number; porPessoa: number | null;
      previsoes: { tipo: string; temBase: boolean; tipicaSemana: number | null; aviso: string }[];
    };
    expect(c.semanasMinimas).toBe(6);
    expect(c.equipeAtiva).toBeGreaterThan(0);
    expect(c.previsoes.map((p) => p.tipo)).toEqual(['intimacoes', 'prazos']);
    // Histórico curto e número cheio não podem conviver: ou tem base, ou o campo vem vazio com o aviso.
    for (const p of c.previsoes) {
      expect(p.temBase).toBe(c.semanasObservadas >= c.semanasMinimas);
      if (p.temBase) expect(p.tipicaSemana).not.toBeNull();
      else expect(p.tipicaSemana).toBeNull();
      expect(p.aviso.length).toBeGreaterThan(20);
    }
    if (c.semanasObservadas < c.semanasMinimas) expect(c.porPessoa).toBeNull();
  });

  it('simulação de crescimento mostra os dois cenários de caixa e o gargalo de gente (445)', async () => {
    // Soma dinheiro: exige relatórios e financeiro.
    expect((await amb.req('GET', '/jurimetria/simulacao', undefined, luisa)).status).toBe(403);
    const r = await amb.req('GET', '/jurimetria/simulacao?crescimento=30', undefined, helena);
    expect(r.status).toBe(200);
    const c = r.corpo as {
      crescimentoPct: number; temBase: boolean; equipeAtiva: number; pessoasNecessarias: number | null;
      carga: { id: string; hoje: number; simulado: number }[];
      caixa: { cenario: string; receita: number; despesa: number; resultado: number }[];
      premissas: string[]; gargalo: string;
    };
    expect(c.crescimentoPct).toBe(30);
    expect(c.temBase).toBe(true);
    expect(c.carga.map((l) => l.id)).toEqual(['processos', 'prazos', 'pontos']);
    const processos = c.carga.find((l) => l.id === 'processos')!;
    expect(processos.simulado).toBe(Math.round(processos.hoje * 1.3));
    expect(c.caixa).toHaveLength(2);
    // O cenário de estrutura igual nunca pode ter despesa maior que o de estrutura acompanhando.
    expect(c.caixa[0]!.despesa).toBeLessThanOrEqual(c.caixa[1]!.despesa);
    expect(c.caixa[0]!.resultado).toBeGreaterThanOrEqual(c.caixa[1]!.resultado);
    expect(c.premissas.length).toBeGreaterThan(2);
    expect(c.gargalo.length).toBeGreaterThan(20);
  });

  it('relatório anual traz os doze meses e o texto da ata, sem inventar o que não houve (448)', async () => {
    expect((await amb.req('GET', '/jurimetria/relatorio-anual', undefined, luisa)).status).toBe(403);

    const atual = await amb.req('GET', '/jurimetria/relatorio-anual', undefined, helena);
    expect(atual.status).toBe(200);
    const c = atual.corpo as {
      ano: number; anoCompleto: boolean; meses: { mes: number; nome: string }[];
      totais: { carteiraNoFim: number; receita: number; despesa: number; resultado: number; prazosNoPrazoPct: number | null };
      texto: string[];
    };
    expect(c.ano).toBe(new Date().getUTCFullYear());
    expect(c.meses).toHaveLength(12);
    expect(c.meses[0]!.nome).toBe('janeiro');
    expect(c.totais.carteiraNoFim).toBeGreaterThan(0);
    expect(c.totais.resultado).toBe(Math.round((c.totais.receita - c.totais.despesa) * 100) / 100);
    expect(c.texto.length).toBeGreaterThanOrEqual(6);
    expect(c.texto.join(' ')).toContain('processo(s) ativo(s)');

    // Um ano antigo, sem movimento nenhum: nada de melhor mês inventado nem percentual do nada.
    const antigo = await amb.req('GET', '/jurimetria/relatorio-anual?ano=2019', undefined, helena);
    expect(antigo.status).toBe(200);
    expect(antigo.corpo.anoCompleto).toBe(true);
    expect(antigo.corpo.totais.receita).toBe(0);
    expect(antigo.corpo.melhorMes).toBeNull();
    expect(antigo.corpo.totais.prazosNoPrazoPct).toBeNull();
    expect((antigo.corpo.texto as string[]).join(' ')).toContain('Não houve recebimento');
  });
});
