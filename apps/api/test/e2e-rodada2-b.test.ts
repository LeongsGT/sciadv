// Testes de ponta a ponta da API (rodada2-b): Segunda rodada: financeiro, clientes, equipe e validação; convite e primeiro acesso (sempre por último).
// Sobem banco e API reais (ver ambiente.ts e apoio.ts); rodam em `pnpm test` e no CI.
import { describe, expect, it, vi } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import zlib from 'node:zlib';

prepararAmbiente('rodada2-b');

describe('financeiro (segunda rodada)', () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // fuso de Brasília
  const somar = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  const ofxData = (iso: string) => iso.replace(/-/g, '');
  let cliente = '';
  let processo = '';
  let receita = '';
  let tarifa = '';

  it('preparo: cliente com e-mail e WhatsApp e um processo dele', async () => {
    // CPF válido gerado na hora, para não colidir com os de outros blocos.
    const base = Array.from({ length: 9 }, (_, i) => (i * 7 + Date.now()) % 10);
    const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
    const cpf = [...base, dv(base), dv([...base, dv(base)])].join('');
    const rc = await amb.req('POST', '/clientes', { nome: 'Joaquim Financeiro Silva', documento: cpf, email: 'joaquim@cliente.test', whatsapp: '(34) 98888-1111' }, helena);
    expect(rc.corpo).toMatchObject({ id: expect.any(String) });
    cliente = rc.corpo.id;
    processo = (await amb.req('POST', '/processos', { numeroCnj: cnj(9971), clienteId: cliente, responsavelId: DEMO.helena, area: 'trabalhista' }, helena)).corpo.id;
    expect(processo).toBeTruthy();
    receita = (await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Honorários iniciais E2E', valor: '1.234,56', vencimento: hoje, pessoaId: cliente, processoId: processo }, helena)).corpo.ids[0];
  });

  it('conciliação: OFX importado, sugestão pelo valor e nome, baixa pelo banco, tarifa lançada, repetido não duplica', async () => {
    const pago = (await amb.req('POST', '/financeiro/lancamentos', { natureza: 'despesa', categoria: 'sistemas', descricao: 'Sistema E2E', valor: 50, vencimento: hoje, jaPago: true, formaPagamento: 'pix' }, helena)).corpo.ids[0];
    const ofx = `OFXHEADER:100\nDATA:OFXSGML\nCHARSET:1252\n\n<OFX><BANKACCTFROM><BANKID>0341<BRANCHID>1<ACCTID>E2E-1</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>1234.56<FITID>E1<MEMO>PIX RECEBIDO JOAQUIM SILVA
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>-12.34<FITID>E2<NAME>TARIFA PACOTE
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>-50.00<FITID>E3<NAME>SISTEMA
</BANKTRANLIST></OFX>`;
    const b64 = Buffer.from(ofx, 'latin1').toString('base64');
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: Buffer.from('nada').toString('base64') }, helena)).status).toBe(400);
    const imp = (await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, helena)).corpo;
    expect(imp).toMatchObject({ conta: '0341/1/E2E-1', itens: 3, novos: 3, repetidos: 0, automaticos: 1 });
    const lista = (await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo.itens as { id: string; valor: number; sugestoes: { id: string; motivo: string }[] }[];
    const credito = lista.find((i) => i.valor === 1234.56)!;
    expect(credito.sugestoes[0]).toMatchObject({ id: receita, motivo: expect.stringContaining('nome do cliente') });
    const conc = await amb.req('POST', `/financeiro/extrato/${credito.id}/conciliar`, { lancamentoId: receita }, helena);
    expect(conc.corpo).toMatchObject({ baixado: true });
    const l = (await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo as { id: string; situacao: string; pago_em: string; forma_pagamento: string }[];
    expect(l.find((x) => x.id === receita)).toMatchObject({ situacao: 'pago', pago_em: hoje, forma_pagamento: 'transferencia' });
    const debito = lista.find((i) => i.valor === -12.34)!;
    tarifa = (await amb.req('POST', `/financeiro/extrato/${debito.id}/lancar`, { categoria: 'tarifas', descricao: 'Tarifa bancária' }, helena)).corpo.lancamentoId;
    expect((await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo.itens.filter((i: { descricao: string }) => /E2E|JOAQUIM|TARIFA|SISTEMA/.test(i.descricao))).toEqual([]);
    const conciliados = (await amb.req('GET', '/financeiro/extrato?situacao=conciliado', undefined, helena)).corpo.itens as { lancamento_id: string }[];
    expect(conciliados.map((i) => i.lancamento_id)).toEqual(expect.arrayContaining([receita, tarifa, pago]));
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, helena)).corpo).toMatchObject({ novos: 0, repetidos: 3 });
  });

  it('DRE do ano e fluxo projetado de 12 meses', async () => {
    const dre = (await amb.req('GET', `/financeiro/dre?ano=${hoje.slice(0, 4)}`, undefined, helena)).corpo;
    const mes = Number(hoje.slice(5, 7)) - 1;
    expect(dre.receitas.find((r: { categoria: string }) => r.categoria === 'honorarios').porMes[mes]).toBeGreaterThanOrEqual(1234.56);
    expect(dre.despesas.find((r: { categoria: string }) => r.categoria === 'tarifas').porMes[mes]).toBe(12.34);
    expect(dre.resultado).toHaveLength(12);
    const fluxo = (await amb.req('GET', '/financeiro/fluxo-projetado?saldo=1000', undefined, helena)).corpo;
    expect(fluxo).toMatchObject({ saldoInicial: 1000 });
    expect(fluxo.meses[0]).toBe(hoje.slice(0, 7));
    expect(fluxo.saldo).toHaveLength(12);
  });

  it('honorários de êxito previstos: ponderados pela chance, lançados e acompanhados até o recebimento', async () => {
    const p = await amb.req('POST', `/processos/${processo}/honorarios-previstos`, { tipo: 'exito', base: '100.000,00', percentual: '20', previstoPara: somar(hoje, 200) }, helena);
    expect(p.corpo.valor).toBe(20000);
    const s = (await amb.req('POST', `/processos/${processo}/honorarios-previstos`, { tipo: 'sucumbencia', valor: '5.000' }, helena)).corpo.id;
    await amb.req('PATCH', `/processos/${processo}`, { chanceExito: 70 }, helena);
    let lista = (await amb.req('GET', `/financeiro/honorarios-previstos?processoId=${processo}`, undefined, helena)).corpo as { id: string; ponderado: string; situacao: string; cliente: string }[];
    expect(lista.find((x) => x.id === p.corpo.id)).toMatchObject({ ponderado: '14000.00', situacao: 'previsto', cliente: 'Joaquim Financeiro Silva' });
    const lanc = (await amb.req('POST', `/financeiro/honorarios-previstos/${p.corpo.id}/lancar`, { vencimento: somar(hoje, 30) }, helena)).corpo.lancamentoId;
    expect((await amb.req('POST', `/financeiro/honorarios-previstos/${p.corpo.id}/lancar`, { vencimento: hoje }, helena)).status).toBe(400);
    await amb.req('POST', `/financeiro/lancamentos/${lanc}/baixa`, { pagoEm: hoje, formaPagamento: 'pix' }, helena);
    expect((await amb.req('POST', `/financeiro/honorarios-previstos/${s}/perdido`, {}, helena)).status).toBe(200);
    lista = (await amb.req('GET', `/financeiro/honorarios-previstos?processoId=${processo}`, undefined, helena)).corpo;
    expect(lista.map((x) => x.situacao).sort()).toEqual(['perdido', 'recebido']);
  });

  it('régua de cobrança: e-mail e WhatsApp 3 dias antes, uma vez só', async () => {
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <cobranca@demo.sciadv.test>', ativo: true }, helena);
    await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' }, helena);
    // Descrição única e **sem acento**: é por ela que as mensagens deste lançamento são contadas (o
    // cliente da demonstração pode ter outras cobranças), e o corpo do e-mail chega codificado, onde
    // um "é" virou "=C3=A9" e nenhuma busca por texto acentuado casa.
    const descricao = `Cobranca regua E2E ${Date.now().toString().slice(-6)}`;
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao, valor: 800, vencimento: somar(hoje, 3), pessoaId: cliente }, helena);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '-3, 0, 3', email: false, whatsapp: false }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '0, -3, 3', email: true, whatsapp: true }, helena)).corpo).toMatchObject({ dias: [-3, 0, 3] });

    // A régua é disparada pelo vigia a cada ciclo **e** por esta chamada. Quem dos dois manda a
    // mensagem é indiferente — e contar o retorno da chamada manual era justamente o que tornava
    // este teste instável: se o vigia reservou o e-mail primeiro, a chamada devolve só o WhatsApp.
    // O que a regra quer dizer é sobre o efeito: o cliente é avisado nos dois canais, uma vez só.
    const doLancamento = () => ({
      emails: amb.emails.filter((e) => e.dados.includes('Cobranca regua E2E')),
      whats: amb.whatsappMensagens.filter((w) => JSON.stringify(w.corpo).includes('vence em 3 dias')),
    });
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    await vi.waitFor(() => {
      const r = doLancamento();
      expect(r.emails.length, 'e-mail da régua').toBeGreaterThanOrEqual(1);
      expect(r.whats.length, 'WhatsApp da régua').toBeGreaterThanOrEqual(1);
    }, { timeout: 10_000, interval: 250 });
    expect(doLancamento().emails[0]!.para.some((x) => x.includes('joaquim@cliente.test'))).toBe(true);
    expect((amb.whatsappMensagens.find((w) => JSON.stringify(w.corpo).includes('vence em 3 dias'))!.corpo as { to: string }).to).toBe('5534988881111');

    // Executar de novo (e deixar o vigia passar mais uma vez) não cobra o cliente outra vez.
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    expect(doLancamento().emails).toHaveLength(1);
    expect((await amb.req('GET', '/financeiro/regua', undefined, helena)).corpo.enviados.some((e: { dia: number; canal: string }) => e.dia === -3 && e.canal === 'whatsapp')).toBe(true);
    await amb.req('PUT', '/financeiro/regua', { ativa: false, dias: '-3,0,3', email: true }, helena);
  });

  // A régua é disparada pelo vigia a cada ciclo **e** pelo botão "executar agora". Se as duas
  // execuções se cruzarem, ambas leem a lista de lembretes já enviados antes de qualquer gravação e
  // ambas mandam a mensagem — o cliente recebe duas cobranças do mesmo valor no mesmo dia. É o que
  // este teste prova que não acontece.
  it('régua de cobrança: duas execuções ao mesmo tempo não cobram o cliente duas vezes', async () => {
    // Contado antes de ligar a régua: o vigia (a cada 1,5 s nos testes) também a executa, e pode
    // mandar a cobrança logo depois de ela ser ligada. Contar depois deixava esse envio de fora, e o
    // teste via zero cobranças.
    const antes = amb.emails.length;
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <cobranca@demo.sciadv.test>', ativo: true }, helena);
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Parcela corrida E2E', valor: 900, vencimento: somar(hoje, 3), pessoaId: cliente }, helena);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '-3', email: true, whatsapp: false }, helena)).status).toBe(200);

    // Em paralelo de propósito: é o cruzamento que produz a cobrança repetida.
    await Promise.all([
      amb.req('POST', '/financeiro/regua/executar', {}, helena),
      amb.req('POST', '/financeiro/regua/executar', {}, helena),
    ]);
    const paraOCliente = () => amb.emails.slice(antes).filter((e) => e.dados.includes('Parcela corrida E2E'));
    // Espera a entrega chegar ao servidor de e-mail de teste e mais um ciclo do vigia: se fosse
    // repetir, repetiria aí.
    await expect.poll(() => paraOCliente().length, { timeout: 10_000, interval: 250 }).toBeGreaterThanOrEqual(1);
    await new Promise((r) => setTimeout(r, 2000));
    expect(paraOCliente()).toHaveLength(1);

    await amb.req('PUT', '/financeiro/regua', { ativa: false, dias: '-3,0,3', email: true }, helena);
  });

  // A reserva que evita a cobrança dobrada não pode virar o contrário: um lembrete reservado e não
  // entregue (servidor de e-mail fora do ar, ou a API derrubada no meio) tem de ser tentado outra
  // vez, senão o cliente simplesmente nunca é avisado e ninguém percebe.
  it('régua de cobrança: lembrete que não saiu é tentado de novo na execução seguinte', async () => {
    const descricao = `Cobranca retomada E2E ${Date.now().toString().slice(-6)}`;
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao, valor: 700, vencimento: somar(hoje, 3), pessoaId: cliente }, helena);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '-3', email: true, whatsapp: false }, helena)).status).toBe(200);

    // Primeira tentativa com o e-mail apontando para uma porta onde não há ninguém: falha.
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: 1, remetente: 'SciAdv <cobranca@demo.sciadv.test>', ativo: true }, helena);
    const antes = amb.emails.length;
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    expect(amb.emails.slice(antes).filter((e) => e.dados.includes('Cobranca retomada E2E'))).toHaveLength(0);

    // Com o e-mail de volta, a execução seguinte avisa o cliente: o lembrete não ficou perdido.
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <cobranca@demo.sciadv.test>', ativo: true }, helena);
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    await vi.waitFor(() => {
      expect(amb.emails.filter((e) => e.dados.includes('Cobranca retomada E2E')).length).toBeGreaterThanOrEqual(1);
    }, { timeout: 10_000, interval: 250 });

    // E uma vez entregue, não é repetido.
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    await new Promise((ok) => setTimeout(ok, 500));
    expect(amb.emails.filter((e) => e.dados.includes('Cobranca retomada E2E'))).toHaveLength(1);

    await amb.req('PUT', '/financeiro/regua', { ativa: false, dias: '-3,0,3', email: true }, helena);
  });

  it('faturamento por horas: cobra o mês do cliente pelo valor de cada pessoa; cancelar libera as horas', async () => {
    const mes = hoje.slice(0, 7);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '1:30', processoId: processo, descricao: 'Reunião com o cliente E2E' }, helena);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '1', processoId: processo, descricao: 'Pesquisa E2E' }, luisa);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '2', processoId: processo, descricao: 'Interno', faturavel: false }, luisa);
    expect((await amb.req('PUT', '/financeiro/valores-hora', { valores: [{ usuarioId: DEMO.helena, valor: '300' }] }, helena)).status).toBe(200);
    const venc = somar(hoje, 10);
    const semValor = await amb.req('POST', '/financeiro/horas/faturar', { mes, pessoaId: cliente, vencimento: venc }, helena);
    expect(semValor.corpo.message).toMatch(/Falta o valor da hora de Luísa Martins/);
    await amb.req('PUT', '/financeiro/valores-hora', { valores: [{ usuarioId: DEMO.luisa, valor: '200,00' }] }, helena);
    const horas = (await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.find((c: { pessoaId: string }) => c.pessoaId === cliente);
    expect(horas).toMatchObject({ minutos: 150, valor: 650, semValor: 0 });
    const f = (await amb.req('POST', '/financeiro/horas/faturar', { mes, pessoaId: cliente, vencimento: venc }, helena)).corpo;
    expect(f).toMatchObject({ valor: 650, minutos: 150 });
    const fatura = (await amb.req('GET', `/financeiro/faturas/${f.lancamentoId}`, undefined, helena)).corpo;
    expect(fatura.itens.map((i: { usuario: string; valor: string }) => `${i.usuario}:${Number(i.valor)}`).sort()).toEqual(['Helena Andrade:450', 'Luísa Martins:200']);
    expect((await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.some((c: { pessoaId: string }) => c.pessoaId === cliente)).toBe(false);
    await amb.req('POST', `/financeiro/lancamentos/${f.lancamentoId}/cancelar`, {}, helena);
    expect((await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.find((c: { pessoaId: string }) => c.pessoaId === cliente)).toMatchObject({ minutos: 150 });
  });

  it('centros de custo com rateio e metas acompanhadas', async () => {
    const trab = (await amb.req('POST', '/financeiro/centros', { nome: 'Trabalhista E2E' }, helena)).corpo.id;
    const soc = (await amb.req('POST', '/financeiro/centros', { nome: 'Sócia Helena E2E', usuarioId: DEMO.helena }, helena)).corpo.id;
    expect((await amb.req('POST', '/financeiro/centros', { nome: 'Trabalhista E2E' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/financeiro/lancamentos/${tarifa}/centros`, { partes: [{ centroId: trab, percentual: 50 }, { centroId: soc, percentual: 40 }] }, helena)).corpo.message).toMatch(/soma 90%/);
    expect((await amb.req('PUT', `/financeiro/lancamentos/${tarifa}/centros`, { partes: [{ centroId: trab, percentual: '50' }, { centroId: soc, percentual: '50' }] }, helena)).status).toBe(200);
    await amb.req('PUT', `/financeiro/lancamentos/${receita}/centros`, { partes: [{ centroId: trab, percentual: 100 }] }, helena);
    const r = (await amb.req('GET', `/financeiro/centros/resultado?de=${hoje}&ate=${hoje}`, undefined, helena)).corpo.centros as { centro: string; receitas: number; despesas: number }[];
    expect(r.find((x) => x.centro === 'Trabalhista E2E')).toMatchObject({ receitas: 1234.56, despesas: 6.17 });
    expect(r.find((x) => x.centro === 'Sócia Helena E2E')).toMatchObject({ receitas: 0, despesas: 6.17 });

    const ano = Number(hoje.slice(0, 4));
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'escritorio', valor: '500.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'socio', usuarioId: DEMO.helena, valor: '100.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'trabalhista', valor: '50.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'trabalhista', valor: '60.000' }, helena);
    expect((await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'astrologia', valor: '1' }, helena)).status).toBe(400);
    const metas = (await amb.req('GET', `/financeiro/metas?ano=${ano}`, undefined, helena)).corpo;
    expect(metas.metas).toHaveLength(3);
    const area = metas.metas.find((m: { alvo: string }) => m.alvo === 'area');
    expect(Number(area.valor)).toBe(60000);
    expect(Number(area.realizado)).toBeGreaterThanOrEqual(1234.56 + 20000);
    // A fração do ano que já passou, calculada aqui do mesmo jeito (o teste valia só em dezembro).
    const inicio = Date.parse(`${ano}-01-01T00:00:00Z`);
    const fracao = (Date.parse(`${hoje}T00:00:00Z`) - inicio) / (Date.parse(`${ano + 1}-01-01T00:00:00Z`) - inicio);
    expect(metas.fracaoAno).toBeCloseTo(fracao, 2);
  });

  it('exportação para o contador com o plano de contas do escritório', async () => {
    expect((await amb.req('PUT', '/financeiro/plano-contas', { caixa: 'conta inválida!' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/plano-contas', { caixa: '1.01', tarifas: '5.09' }, helena)).corpo.plano).toMatchObject({ caixa: '1.01', honorarios: '3.1.1.01' });
    const r = await fetch(`${amb.api}/financeiro/contabil.csv?de=${hoje}&ate=${hoje}`, { headers: { authorization: `Bearer ${helena}` } });
    expect(r.headers.get('content-disposition')).toContain(`lancamentos-contabeis-${hoje}`);
    const csv = await r.text();
    expect(csv).toContain(';1.01;3.1.1.01;1234,56;Honorários iniciais E2E;');
    expect(csv).toContain(';5.09;1.01;12,34;Tarifa bancária;');
    expect((await fetch(`${amb.api}/financeiro/contabil.csv?de=${hoje}&ate=${hoje}`, { headers: { authorization: `Bearer ${luisa}` } })).status).toBe(403);
  });

  it('mensalidade recorrente por PIX no Asaas: as cobranças do mês viram lançamentos e dão baixa sozinhas', async () => {
    await amb.req('PUT', '/financeiro/cobranca/config', { asaasChave: amb.asaasChave, ambiente: 'sandbox', pixChave: '12345678000195', pixNome: 'Escritorio Demo', pixCidade: 'Uberaba' }, helena);
    const fixo = (await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'fixo', descricao: 'Contrato fixo E2E', valor: '900' }, helena)).corpo.id;
    expect((await amb.req('POST', `/financeiro/contratos/${fixo}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena)).corpo.message).toMatch(/Só contrato mensal/);
    const k = (await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'mensal', descricao: 'Mensalidade E2E', valor: '500' }, helena)).corpo.id;
    const a = await amb.req('POST', `/financeiro/contratos/${k}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena);
    // A rotina das assinaturas pode importar a primeira cobrança antes desta resposta: o que vale é
    // a assinatura ter sido criada e, logo abaixo, existir um lançamento só (a trava por cobrança).
    expect(a.corpo.assinatura).toBeTruthy();
    expect(amb.asaasAssinaturas.get(a.corpo.assinatura)).toMatchObject({ billingType: 'PIX', value: 500, cycle: 'MONTHLY' });
    expect((await amb.req('POST', `/financeiro/contratos/${k}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena)).status).toBe(400);
    const mensais = async () => ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo as { id: string; descricao: string; situacao: string; cobranca: { status: string } | null }[])
      .filter((l) => l.descricao.startsWith('Mensalidade E2E'));
    expect((await mensais())).toEqual([expect.objectContaining({ situacao: 'aberto', cobranca: expect.objectContaining({ status: 'pendente' }) })]);
    // O Asaas gera a do mês seguinte; a primeira é paga.
    const primeira = [...amb.asaasCobrancas.values()].find((c) => c.subscription === a.corpo.assinatura)!;
    amb.asaasCobrancas.set('pay_e2e_mes2', { id: 'pay_e2e_mes2', subscription: a.corpo.assinatura, billingType: 'PIX', value: 500, dueDate: somar(hoje, 40), status: 'PENDING' });
    // A rotina automática pode importar antes da chamada manual: o que importa é a do mês 2 aparecer.
    expect((await amb.req('POST', '/financeiro/assinaturas/atualizar', {}, helena)).status).toBe(200);
    expect(await mensais()).toHaveLength(2);
    Object.assign(primeira, { status: 'RECEIVED', paymentDate: hoje, billingType: 'PIX' });
    await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena);
    expect((await mensais()).map((l) => l.situacao).sort()).toEqual(['aberto', 'pago']);
    expect((await amb.req('DELETE', `/financeiro/contratos/${k}/assinatura`, undefined, helena)).status).toBe(200);
    expect(amb.asaasAssinaturas.get(a.corpo.assinatura)!.status).toBe('INACTIVE');
  });

  it('adiantamento do cliente: depósito, quita reembolso com o saldo, não fica negativo e desfaz', async () => {
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'despesa', categoria: 'custas', descricao: 'Custas iniciais E2E', valor: 300, vencimento: hoje, pessoaId: cliente, processoId: processo, reembolsavel: true, jaPago: true, formaPagamento: 'pix' }, helena);
    expect((await amb.req('POST', '/financeiro/adiantamentos', { pessoaId: cliente, tipo: 'devolucao', valor: 10, data: hoje }, helena)).corpo.message).toMatch(/maior que o saldo/);
    const dep = (await amb.req('POST', '/financeiro/adiantamentos', { pessoaId: cliente, tipo: 'deposito', valor: '500', data: hoje, forma: 'pix' }, helena)).corpo;
    expect(dep.saldo).toBe(500);
    let conta = (await amb.req('GET', `/financeiro/adiantamentos/${cliente}`, undefined, helena)).corpo;
    const reembolso = conta.reembolsos.find((r: { descricao: string }) => r.descricao.includes('Custas iniciais E2E'));
    expect(reembolso).toBeTruthy();
    const uso = (await amb.req('POST', '/financeiro/adiantamentos/usar', { lancamentoId: reembolso.id }, helena)).corpo;
    expect(uso.saldo).toBe(200);
    const l = (await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo.find((x: { id: string }) => x.id === reembolso.id);
    expect(l).toMatchObject({ situacao: 'pago', forma_pagamento: 'adiantamento' });
    expect((await amb.req('POST', `/financeiro/adiantamentos/${dep.id}/cancelar`, {}, helena)).corpo.message).toMatch(/já foi usada/);
    await amb.req('POST', `/financeiro/adiantamentos/${uso.id}/cancelar`, {}, helena);
    conta = (await amb.req('GET', `/financeiro/adiantamentos/${cliente}`, undefined, helena)).corpo;
    expect(conta.saldo).toBe(500);
    expect(conta.reembolsos.some((r: { id: string }) => r.id === reembolso.id)).toBe(true);
    expect((await amb.req('GET', '/financeiro/adiantamentos', undefined, helena)).corpo.find((s: { pessoa_id: string }) => s.pessoa_id === cliente).saldo).toBe('500.00');
  });
});

describe('clientes e atendimento (segunda rodada)', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1').toString('base64');
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const cpfNovo = () => {
    const base = Array.from({ length: 9 }, (_, i) => (i * 3 + Math.floor(Date.now() / 7)) % 10);
    const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
    return [...base, dv(base), dv([...base, dv(base)])].join('');
  };
  let cliente = '';
  let portalToken = '';

  it('pré-cadastro pelo link: o cliente preenche e anexa; o escritório aprova e vira cliente com os documentos', async () => {
    const g = (await amb.req('POST', '/pre-cadastros', { nome: 'Paula Pré-Cadastro' }, luisa)).corpo;
    expect(g.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await amb.req('GET', '/publico/pre-cadastro/token-que-nao-existe-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await amb.req('GET', `/publico/pre-cadastro/${g.token}`)).corpo).toMatchObject({ nome: 'Paula Pré-Cadastro', enviado: false });
    const dados = { nome: 'Paula Pré-Cadastro Souza', documento: cpfNovo(), email: 'paula@cliente.test', whatsapp: '(31) 97777-2222', profissao: 'Engenheira', cidade: 'Belo Horizonte', uf: 'MG' };
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, dados)).corpo.message).toMatch(/autoriza/);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, documento: '123.456.789-00', aceite: true })).status).toBe(400);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true, arquivos: [{ arquivoNome: 'virus.exe', mime: 'application/x-msdownload', arquivoBase64: 'AAAA' }] })).status).toBe(400);
    const env = await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true, arquivos: [{ arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: pdf }] });
    expect(env.status).toBe(201);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true })).status).toBe(400);
    const lista = (await amb.req('GET', '/pre-cadastros?status=enviado', undefined, luisa)).corpo as { id: string; nome_enviado: string; arquivos: number }[];
    expect(lista.find((p) => p.id === g.id)).toMatchObject({ nome_enviado: 'Paula Pré-Cadastro Souza', arquivos: 1 });
    expect((await amb.req('GET', `/pre-cadastros/${g.id}`, undefined, luisa)).corpo.dados).toMatchObject({ profissao: 'Engenheira' });
    const ap = (await amb.req('POST', `/pre-cadastros/${g.id}/aprovar`, {}, luisa)).corpo;
    cliente = ap.pessoaId;
    expect(ap.documentos).toBe(1);
    const ficha = (await amb.req('GET', `/clientes/${cliente}`, undefined, luisa)).corpo;
    expect(ficha).toMatchObject({ nome: 'Paula Pré-Cadastro Souza', profissao: 'Engenheira', email: 'paula@cliente.test' });
    expect(ficha.documentos.map((d: { nome_arquivo: string }) => d.nome_arquivo)).toContain('rg.pdf');
    expect((await amb.req('POST', `/pre-cadastros/${g.id}/aprovar`, {}, luisa)).status).toBe(400);
  });

  it('portal: o cliente manda mensagem e documento; o escritório lê e responde', async () => {
    portalToken = (await amb.req('POST', `/clientes/${cliente}/portal`, { validadeDias: 30 }, luisa)).corpo.token;
    expect((await amb.req('POST', `/portal/${portalToken}/mensagens`, { texto: 'Bom dia, enviei o comprovante de residência.' })).status).toBe(201);
    expect((await amb.req('POST', `/portal/${portalToken}/documentos`, { arquivoNome: 'comprovante.pdf', mime: 'application/pdf', arquivoBase64: pdf, descricao: 'Comprovante de residência' })).status).toBe(201);
    expect((await amb.req('POST', `/portal/${portalToken}/mensagens`, { texto: 'x', processoId: DEMO.procMarcos })).status).toBe(404);
    const naoLidas = (await amb.req('GET', '/mensagens/nao-lidas', undefined, luisa)).corpo as { pessoa_id: string; quantidade: number }[];
    expect(naoLidas.find((m) => m.pessoa_id === cliente)).toMatchObject({ quantidade: 1 });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'documento_cliente')).toBe(true);
    const r = await amb.req('POST', `/clientes/${cliente}/mensagens`, { texto: 'Recebemos, obrigado!', canais: 'portal,email' }, luisa);
    expect(r.corpo.canais.find((c: { canal: string }) => c.canal === 'portal')).toMatchObject({ ok: true });
    const conversa = (await amb.req('GET', `/portal/${portalToken}/conversa`)).corpo;
    expect(conversa.mensagens.map((m: { direcao: string; texto: string }) => `${m.direcao}:${m.texto}`)).toEqual(
      expect.arrayContaining(['saida:Recebemos, obrigado!', 'entrada:Bom dia, enviei o comprovante de residência.']));
    expect(conversa.enviados.map((d: { nome: string }) => d.nome)).toContain('comprovante.pdf');
    expect(((await amb.req('GET', '/mensagens/nao-lidas', undefined, luisa)).corpo as { pessoa_id: string }[]).some((m) => m.pessoa_id === cliente)).toBe(false);
  });

  it('WhatsApp: o aviso da Meta só entra com a assinatura certa e vira mensagem do cliente', async () => {
    expect((await amb.req('PUT', '/whatsapp/recebimento', { appSecret: 'segredo-do-app-e2e', verifyToken: 'verificacao-e2e-123456' }, luisa)).status).toBe(403);
    const cfg = (await amb.req('PUT', '/whatsapp/recebimento', { appSecret: 'segredo-do-app-e2e', verifyToken: 'verificacao-e2e-123456' }, helena)).corpo;
    expect(cfg.caminho).toBe(`/publico/whatsapp/${DEMO.escritorio}`);
    const v = await fetch(`${amb.api}${cfg.caminho}?hub.mode=subscribe&hub.verify_token=verificacao-e2e-123456&hub.challenge=desafio42`);
    expect(await v.text()).toBe('desafio42');
    expect((await fetch(`${amb.api}${cfg.caminho}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=x`)).status).toBe(403);
    const corpo = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: 'wamid.E2E1', from: '5531977772222', type: 'text', text: { body: 'Oi, tenho uma dúvida sobre o processo' } }] } }] }] });
    const { createHmac } = await import('node:crypto');
    const assinar = (s: string) => `sha256=${createHmac('sha256', s).update(corpo).digest('hex')}`;
    const ruim = await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('outro') }, body: corpo });
    expect(ruim.status).toBe(403);
    const ok = await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('segredo-do-app-e2e') }, body: corpo });
    expect(await ok.json()).toEqual({ recebidas: 1 });
    await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('segredo-do-app-e2e') }, body: corpo });
    const msgs = (await amb.req('GET', `/clientes/${cliente}/mensagens`, undefined, luisa)).corpo.itens as { canal: string; direcao: string; texto: string }[];
    expect(msgs.filter((m) => m.canal === 'whatsapp' && m.direcao === 'entrada')).toEqual([expect.objectContaining({ texto: 'Oi, tenho uma dúvida sobre o processo' })]);
    // Dentro de 24h da mensagem do cliente, a resposta vai como texto livre.
    const antes = amb.whatsappMensagens.length;
    await amb.req('POST', `/clientes/${cliente}/mensagens`, { texto: 'Olá! Pode perguntar.', canais: 'whatsapp' }, luisa);
    expect(amb.whatsappMensagens.slice(antes)[0]!.corpo).toMatchObject({ type: 'text', to: '5531977772222', text: { body: 'Olá! Pode perguntar.' } });
  });

  it('aviso de andamento importante: rascunho automático, aprovação do advogado e envio ao portal', async () => {
    const numero = cnj(9981);
    const processo = (await amb.req('POST', '/processos', { numeroCnj: numero, clienteId: cliente, responsavelId: DEMO.luisa }, luisa)).corpo.id;
    const agora = new Date().toISOString();
    amb.datajudProcessos.set(numero, [{ grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, orgaoJulgador: { codigo: 1, nome: '1ª Vara Cível' },
      movimentos: [{ codigo: 219, nome: 'Julgado procedente o pedido', dataHora: agora }, { codigo: 51, nome: 'Conclusos para despacho', dataHora: agora }] }]);
    await amb.req('POST', `/processos/${processo}/andamentos`, undefined, luisa);
    // O vigia também prepara os avisos (a cada 1,5 s nos testes) e pode chegar antes: o que vale é haver um só.
    expect((await amb.req('POST', '/avisos-cliente/verificar', {}, luisa)).status).toBe(200);
    const avisos = (await amb.req('GET', `/avisos-cliente?processoId=${processo}`, undefined, luisa)).corpo as { id: string; marco: string; texto: string; pedir_avaliacao: boolean }[];
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ marco: 'sentenca', pedir_avaliacao: true });
    expect(avisos[0]!.texto).toContain('Saiu a sentença');
    const texto = `${avisos[0]!.texto}\n\nVamos ligar amanhã para explicar.`;
    expect((await amb.req('POST', `/avisos-cliente/${avisos[0]!.id}/enviar`, { texto, canais: 'portal', pedirAvaliacao: false }, luisa)).status).toBe(201);
    expect((await amb.req('POST', `/avisos-cliente/${avisos[0]!.id}/descartar`, {}, luisa)).status).toBe(400);
    const conversa = (await amb.req('GET', `/portal/${portalToken}/conversa`)).corpo.mensagens as { texto: string }[];
    expect(conversa.some((m) => m.texto.includes('Vamos ligar amanhã'))).toBe(true);
    expect((await amb.req('POST', '/avisos-cliente/verificar', {}, luisa)).corpo.novos).toBe(0);
  });

  it('pesquisa de satisfação: link de uso único, nota baixa avisa quem cuida do cliente e entra no NPS', async () => {
    const r = (await amb.req('POST', `/clientes/${cliente}/nps`, { canais: 'portal' }, luisa)).corpo;
    const token = String(r.link).split('/avaliar/')[1]!;
    expect((await amb.req('POST', `/clientes/${cliente}/nps`, { canais: 'portal' }, luisa)).status).toBe(400);
    expect((await amb.req('GET', `/publico/avaliacao/${token}`)).corpo).toMatchObject({ respondida: false });
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 11 })).status).toBe(400);
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 4, comentario: 'Demoraram a responder.' })).status).toBe(200);
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 10 })).status).toBe(400);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'nps_detrator' && a.nivel === 'alto')).toBe(true);
    const nps = (await amb.req('GET', '/nps', undefined, luisa)).corpo;
    expect(nps.total).toBeGreaterThanOrEqual(1);
    expect(nps.respostas[0]).toMatchObject({ nota: 4, comentario: 'Demoraram a responder.' });
  });

  it('aniversários e datas importantes', async () => {
    const daqui2 = new Date(Date.parse(`${hoje}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
    await amb.req('PATCH', `/clientes/${cliente}`, { nascimento: `1990${daqui2.slice(4)}` }, luisa);
    await amb.req('POST', `/clientes/${cliente}/datas`, { titulo: 'Casamento', data: `2015${daqui2.slice(4)}` }, luisa);
    const lista = ((await amb.req('GET', '/aniversariantes?dias=5', undefined, luisa)).corpo as { pessoa_id: string; titulo: string; dias: number; idade: number | null }[])
      .filter((l) => l.pessoa_id === cliente);
    expect(lista.map((l) => `${l.titulo}:${l.dias}`).sort()).toEqual(['Aniversário:2', 'Casamento:2']);
    expect(lista.find((l) => l.titulo === 'Aniversário')!.idade).toBe(Number(daqui2.slice(0, 4)) - 1990);
  });

  it('página do escritório: contato vira lead e o cliente marca horário livre na agenda do advogado', async () => {
    expect((await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'Demo E2E' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'demo-e2e', apresentacao: 'Advocacia cível e trabalhista.' }, luisa)).status).toBe(403);
    await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'demo-e2e', apresentacao: 'Advocacia cível e trabalhista.' }, helena);
    await amb.req('PUT', '/agenda-publica/minha', { ativa: true, diasSemana: '0,1,2,3,4,5,6', horaInicio: '08:00', horaFim: '20:00', duracaoMin: 60, antecedenciaHoras: 0, janelaDias: 3 }, luisa);
    const pagina = (await amb.req('GET', '/publico/escritorio/demo-e2e')).corpo;
    expect(pagina).toMatchObject({ apresentacao: 'Advocacia cível e trabalhista.' });
    expect(pagina.advogados.map((a: { id: string }) => a.id)).toContain(DEMO.luisa);
    const h = (await amb.req('GET', `/publico/escritorio/demo-e2e/horarios?usuario=${DEMO.luisa}`)).corpo;
    expect(h.horarios.length).toBeGreaterThan(0);
    const horario = h.horarios[h.horarios.length - 1];
    const dados = { usuarioId: DEMO.luisa, horario, nome: 'Rodrigo Interessado', email: 'rodrigo@lead.test', assunto: 'Revisão de contrato de aluguel', aceite: true };
    const ag = await amb.req('POST', '/publico/escritorio/demo-e2e/agendar', dados);
    expect(ag.corpo).toMatchObject({ ok: true, advogado: 'Luísa Martins' });
    expect((await amb.req('GET', `/publico/escritorio/demo-e2e/horarios?usuario=${DEMO.luisa}`)).corpo.horarios).not.toContain(horario);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/agendar', dados)).corpo.message).toMatch(/ocupado/);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Robô', email: 'x@y.z', mensagem: 'spam', aceite: true, site: 'http://spam' })).status).toBe(400);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Carla Contato', email: 'carla@lead.test', mensagem: 'Fui demitida sem justa causa.', area: 'trabalhista' })).corpo.message).toMatch(/autoriza/);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Carla Contato', email: 'carla@lead.test', mensagem: 'Fui demitida sem justa causa.', area: 'trabalhista', aceite: true })).status).toBe(201);
    const funil = (await amb.req('GET', '/funil', undefined, helena)).corpo.itens as { pessoa: string; origem: string; area: string | null }[];
    expect(funil.filter((o) => o.origem === 'site').map((o) => o.pessoa)).toEqual(expect.arrayContaining(['Rodrigo Interessado', 'Carla Contato']));
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'agendamento_site')).toBe(true);
    expect((await amb.req('GET', '/publico/escritorio/nao-existe')).status).toBe(404);
  });

  it('conflito de interesses ao cadastrar: cliente que já é parte contrária gera alerta para a gestão', async () => {
    // A parte contrária de um processo do escritório...
    expect((await amb.req('POST', `/processos/${DEMO.procCumprimento}/partes`, { nome: 'Empresa Ré Ltda', polo: 'passivo' }, helena)).status).toBe(201);
    // ...cadastrada depois como cliente.
    const r = (await amb.req('POST', '/clientes', { nome: 'Empresa Ré Ltda' }, luisa)).corpo;
    expect(r.conflito.length).toBeGreaterThanOrEqual(1);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'conflito_interesses')).toBe(true);
  });

  it('atendimento gravado: só com consentimento; a transcrição fica no atendimento e na busca', async () => {
    const audio = Buffer.from('1A45DFA3 audio de teste').toString('base64');
    const base = { resumo: 'Reunião sobre a sentença', canal: 'videochamada', transcricao: 'Cliente perguntou sobre o recurso de apelação.', arquivoBase64: audio, mime: 'audio/webm' };
    expect((await amb.req('POST', `/clientes/${cliente}/atendimentos/gravacao`, base, luisa)).corpo.message).toMatch(/concordou/);
    const r = (await amb.req('POST', `/clientes/${cliente}/atendimentos/gravacao`, { ...base, consentimento: true, comoConsentiu: 'verbal_gravado' }, luisa)).corpo;
    expect(r.documentoId).toBeTruthy();
    const ficha = (await amb.req('GET', `/clientes/${cliente}`, undefined, luisa)).corpo;
    expect(ficha.atendimentos.some((a: { resumo: string }) => a.resumo === 'Reunião sobre a sentença')).toBe(true);
    const busca = (await amb.req('GET', '/documentos/busca?q=apelação', undefined, luisa)).corpo.resultados as { id: string }[];
    expect(busca.some((d) => d.id === r.documentoId)).toBe(true);
  });
});

describe('equipe e gestão (segunda rodada)', () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const somar = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  const br = (iso: string) => iso.split('-').reverse().join('/');
  const sufixo = Date.now().toString(36);
  let bia = '';
  let caio = '';
  let tokenBia = '';

  /** ZIP sem compressão, com o CRC do próprio Node. */
  const zip = (arquivos: [string, Buffer][]) => {
    const locais: Buffer[] = [];
    const centrais: Buffer[] = [];
    let pos = 0;
    for (const [nome, dados] of arquivos) {
      const n = Buffer.from(nome, 'utf8');
      const crc = zlib.crc32(dados);
      const l = Buffer.alloc(30);
      l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt32LE(crc, 14);
      l.writeUInt32LE(dados.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(dados.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
      locais.push(l, n, dados);
      centrais.push(c, n);
      pos += 30 + n.length + dados.length;
    }
    const central = Buffer.concat(centrais);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
    fim.writeUInt32LE(central.length, 12); fim.writeUInt32LE(pos, 16);
    return Buffer.concat([...locais, central, fim]);
  };

  it('preparo: duas pessoas novas na equipe', async () => {
    bia = (await amb.req('POST', '/usuarios', { nome: 'Bia Equipe', email: `bia.${sufixo}@demo.sciadv.test`, papel: 'associado', senha: 'Senha-Forte-2026!' }, helena)).corpo.id;
    caio = (await amb.req('POST', '/usuarios', { nome: 'Caio Equipe', email: `caio.${sufixo}@demo.sciadv.test`, papel: 'associado', senha: 'Senha-Forte-2026!' }, helena)).corpo.id;
    expect(bia && caio).toBeTruthy();
    tokenBia = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
  });

  it('ausência: o que é atribuído vai para o substituto; o que já estava pode ser redistribuído; sem substituto, a gestão é avisada', async () => {
    const tipos = (await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[];
    const tipo = tipos.find((t) => t.codigo === 'manifestacao') ?? tipos[0]!;
    const prazoAntes = (await amb.req('POST', '/prazos', { processoId: DEMO.procHorizonte, tipoPrazoId: tipo.id, descricao: 'Prazo antes das férias E2E', quantidade: 2,
      unidade: 'dias_corridos', dataDisponibilizacao: hoje, responsavelId: bia }, helena)).corpo;
    expect(prazoAntes.id).toBeTruthy();

    // A ausência tem de cobrir o vencimento de verdade deste prazo, e não "hoje mais dez dias":
    // no recesso (20/12 a 20/01) um prazo aberto hoje só vence depois da volta, e o teste passava
    // a dizer que não havia prazo nenhum no período — reprovando em dezembro e janeiro todo ano.
    const prazos = (await amb.req('GET', '/prazos?status=todos', undefined, helena)).corpo as
      { id: string; data_vencimento: string }[] | { itens: { id: string; data_vencimento: string }[] };
    const lista0 = Array.isArray(prazos) ? prazos : prazos.itens;
    const vencimento = lista0.find((x) => x.id === prazoAntes.id)?.data_vencimento;
    expect(vencimento, 'o prazo recém-criado tem de aparecer na lista com vencimento').toBeTruthy();
    const fimAusencia = somar(vencimento!.slice(0, 10), 1);

    expect((await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: fimAusencia, motivo: 'ferias', substitutoId: caio }, luisa)).status).toBe(403);
    // 353: com prazo vencendo no período, não entra sem quem cubra.
    const semCobertura = await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: fimAusencia, motivo: 'ferias' }, helena);
    expect(semCobertura.status).toBe(400);
    expect(semCobertura.corpo.message).toMatch(/Há 1 prazo aberto vencendo nesse período\. Escolha quem cobre/);
    const aus = (await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: fimAusencia, motivo: 'ferias', substitutoId: caio }, helena)).corpo;
    expect((await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: somar(hoje, 2), fim: somar(hoje, 3) }, helena)).corpo.message).toMatch(/Já há uma ausência/);
    const t = (await amb.req('POST', '/tarefas', { titulo: 'Tarefa durante as férias E2E', responsavelId: bia }, helena)).corpo;
    const tarefa = ((await amb.req('GET', '/tarefas?escopo=todas', undefined, helena)).corpo as { id: string; responsavel_id: string }[]).find((x) => x.id === t.id);
    expect(tarefa?.responsavel_id).toBe(caio);
    const pend = (await amb.req('GET', `/ausencias/${aus.id}/pendencias`, undefined, helena)).corpo;
    expect(pend.prazos.map((p: { id: string }) => p.id)).toContain(prazoAntes.id);
    expect((await amb.req('POST', `/ausencias/${aus.id}/redistribuir`, { prazos: [prazoAntes.id] }, helena)).corpo).toMatchObject({ prazos: 1 });
    const lista = (await amb.req('GET', '/ausencias', undefined, helena)).corpo.itens as { id: string; fora_hoje: boolean; substituto: string }[];
    expect(lista.find((a) => a.id === aus.id)).toMatchObject({ fora_hoje: true, substituto: 'Caio Equipe' });
    // Sem substituto: segue para quem está fora, mas a gestão fica sabendo.
    await amb.req('POST', `/ausencias/${aus.id}/cancelar`, {}, helena);
    const aus2 = (await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: somar(hoje, 1), motivo: 'curso' }, tokenBia)).corpo;
    expect(aus2.id).toBeTruthy();
    await amb.req('POST', '/tarefas', { titulo: 'Tarefa sem substituto E2E', responsavelId: bia }, helena);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'atribuido_ausente' && a.titulo.includes('Bia Equipe'))).toBe(true);
    await amb.req('POST', `/ausencias/${aus2.id}/cancelar`, {}, tokenBia);
  });

  it('produtividade: a gestão vê a equipe; cada um vê só os próprios números', async () => {
    const g = (await amb.req('GET', '/equipe/produtividade', undefined, helena)).corpo;
    expect(g.todos).toBe(true);
    expect(g.pessoas.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([bia, caio, DEMO.luisa]));
    expect(g.pessoas.find((p: { id: string }) => p.id === caio).carga_tarefas).toBeGreaterThanOrEqual(1);
    const proprio = (await amb.req('GET', '/equipe/produtividade', undefined, tokenBia)).corpo;
    expect(proprio).toMatchObject({ todos: false });
    expect(proprio.pessoas.map((p: { id: string }) => p.id)).toEqual([bia]);
  });

  it('carteira por área e correspondente externo: cada um vê só o que é dele', async () => {
    const todos = (await amb.req('GET', '/processos?status=todos', undefined, tokenBia)).corpo as { id: string; area: string | null }[];
    expect(todos.length).toBeGreaterThan(1);
    expect((await amb.req('PATCH', `/usuarios/${bia}`, { areas: 'astrologia' }, helena)).status).toBe(400);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: 'trabalhista' }, helena);
    const tokenBia2 = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
    const trab = (await amb.req('GET', '/processos?status=todos', undefined, tokenBia2)).corpo as { id: string; area: string | null }[];
    expect(trab.length).toBeLessThan(todos.length);
    expect(trab.every((p) => p.area === 'trabalhista' || p.area === null)).toBe(true);
    const fora = todos.find((p) => p.area && p.area !== 'trabalhista')!;
    expect((await amb.req('GET', `/processos/${fora.id}`, undefined, tokenBia2)).status).toBe(404);

    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { externo: true }, helena)).corpo.message).toMatch(/não pode ser sócio nem coordenador/);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: '', externo: true }, helena);
    const proc = (await amb.req('POST', '/processos', { numeroCnj: cnj(9993), cliente: 'Cliente do Correspondente', responsavelId: bia }, helena)).corpo.id;
    const tokenBia3 = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
    expect(((await amb.req('GET', '/processos?status=todos', undefined, tokenBia3)).corpo as { id: string }[]).map((p) => p.id)).toEqual([proc]);
    expect(((await amb.req('GET', '/clientes', undefined, tokenBia3)).corpo as { nome: string }[]).map((c) => c.nome)).toEqual(['Cliente do Correspondente']);
    expect(((await amb.req('GET', '/intimacoes', undefined, tokenBia3)).corpo as { processo_id: string | null }[]).every((i) => i.processo_id)).toBe(true);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: '', soAtribuidos: false, externo: false }, helena);
  });

  it('treinamento: trilha do perfil e o andamento da equipe', async () => {
    const t = (await amb.req('GET', '/treinamento', undefined, tokenBia)).corpo;
    expect(t).toMatchObject({ perfil: 'associado', concluidos: 0 });
    expect((await amb.req('POST', '/treinamento/nao-existe', {}, tokenBia)).status).toBe(404);
    await amb.req('POST', '/treinamento/meu-dia', {}, tokenBia);
    expect((await amb.req('GET', '/treinamento', undefined, tokenBia)).corpo.concluidos).toBe(1);
    expect(((await amb.req('GET', '/treinamento/equipe', undefined, helena)).corpo as { id: string; concluidos: number }[]).find((p) => p.id === bia)!.concluidos).toBe(1);
    expect((await amb.req('GET', '/treinamento/equipe', undefined, tokenBia)).status).toBe(403);
  });

  it('alertas no Slack: só endereço do serviço; teste e envio dos alertas altos', async () => {
    expect((await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: 'https://evil.example/hooks' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: `${amb.siteFalso}/chat/slack` }, luisa)).status).toBe(403);
    const w = (await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: `${amb.siteFalso}/chat/slack`, niveis: 'critico,alto' }, helena)).corpo;
    expect(JSON.stringify((await amb.req('GET', '/integracoes/chat', undefined, helena)).corpo)).not.toContain('/chat/slack');
    const antes = amb.chatRecebidos.length;
    expect((await amb.req('POST', `/integracoes/chat/${w.id}/testar`, {}, helena)).status).toBe(200);
    // O vigia também manda os alertas pendentes a cada volta: a ordem das mensagens pode variar.
    expect(amb.chatRecebidos.slice(antes).some((m) => m.caminho === '/chat/slack' && String(m.corpo.text).includes('Teste do SciAdv'))).toBe(true);
    await amb.req('POST', '/integracoes/chat/enviar', {}, helena);
    expect(amb.chatRecebidos.slice(antes).some((m) => String(m.corpo.text).includes('Atribuído a quem está ausente'))).toBe(true);
    expect((await amb.req('POST', '/integracoes/chat/enviar', {}, helena)).corpo).toEqual({ enviados: 0 });
    await amb.req('DELETE', `/integracoes/chat/${w.id}`, undefined, helena);
  });

  it('API pública com chave: leitura, escrita só com chave de escrita, revogação', async () => {
    const leitura = (await amb.req('POST', '/integracoes/chaves', { nome: 'Painel BI' }, helena)).corpo.chave as string;
    expect(leitura).toMatch(/^sciadv_[a-z0-9]{8}_/);
    const procs = (await amb.req('GET', '/v1/processos?limite=5', undefined, leitura)).corpo;
    expect(procs.itens.length).toBeGreaterThan(0);
    expect(procs.itens[0]).toHaveProperty('numero');
    expect((await amb.req('GET', '/v1/prazos', undefined, leitura)).status).toBe(200);
    expect((await amb.req('POST', '/v1/clientes', { nome: 'Via API' }, leitura)).status).toBe(403);
    const escrita = (await amb.req('POST', '/integracoes/chaves', { nome: 'Site', escrita: true }, helena)).corpo;
    const novo = await amb.req('POST', '/v1/clientes', { nome: 'Cliente pela API E2E', email: 'api@cliente.test' }, escrita.chave);
    expect(novo.status).toBe(201);
    expect((await amb.req('POST', `/v1/clientes/${novo.corpo.id}/atendimentos`, { resumo: 'Contato pelo site' }, escrita.chave)).status).toBe(201);
    expect((await amb.req('GET', '/v1/processos', undefined, 'sciadv_aaaaaaaa_' + 'x'.repeat(40))).status).toBe(401);
    expect((await amb.req('GET', '/v1/processos', undefined, helena)).status).toBe(401);
    await amb.req('POST', `/integracoes/chaves/${escrita.id}/revogar`, {}, helena);
    expect((await amb.req('GET', '/v1/clientes', undefined, escrita.chave)).status).toBe(401);
    expect((await amb.req('GET', '/integracoes/chaves', undefined, luisa)).status).toBe(403);
  });

  it('importação de outros sistemas: processos, prazos, financeiro e documentos por pasta', async () => {
    const n1 = cnj(9994);
    const fmt = (n: string) => `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16)}`;
    const csv = (linhas: string[]) => Buffer.from(linhas.join('\r\n'), 'utf8').toString('base64');
    const procs = csv(['Número do Processo;Cliente;Parte Adversa;Área do Direito;Situação;Advogado Responsável',
      `${fmt(n1)};Cliente Importado Astrea;Banco Adverso S.A.;Direito do Trabalho;Em andamento;helena@demo.sciadv.test`,
      '1234567-00.2026.8.13.0024;Errado;;;;', `${fmt(n1)};Repetido;;;;`, `${fmt(cnj(9995))};Sem Dono;;;;fulano@nao.existe`]);
    const previa = (await amb.req('POST', '/importar/outros', { tipo: 'processos', arquivoNome: 'astrea.csv', arquivoBase64: procs }, helena)).corpo;
    expect(previa).toMatchObject({ total: 4, validas: 1, importadas: 0 });
    expect(previa.linhas.map((l: { erro?: string }) => l.erro ?? 'ok')).toEqual(['ok', expect.stringMatching(/CNJ inválido/), 'número repetido na planilha', expect.stringMatching(/não está na equipe/)]);
    expect((await amb.req('GET', `/processos/consulta-numero?numero=${n1}`, undefined, helena)).corpo.jaCadastrado).toBeNull();
    expect((await amb.req('POST', '/importar/outros', { tipo: 'processos', arquivoNome: 'astrea.csv', arquivoBase64: procs, confirmar: true }, helena)).corpo.importadas).toBe(1);
    const procId = (await amb.req('GET', `/processos/consulta-numero?numero=${n1}`, undefined, helena)).corpo.jaCadastrado;
    const ficha = (await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo;
    expect(ficha).toMatchObject({ area: 'trabalhista' });
    expect(ficha.partes.map((p: { nome: string }) => p.nome)).toEqual(expect.arrayContaining(['Cliente Importado Astrea', 'Banco Adverso S.A.']));

    const prazos = csv(['Processo;Descrição;Data Fatal', `${fmt(n1)};Manifestação sobre laudo;${br(somar(hoje, 15))}`, `${fmt(n1)};Antigo;01/01/2020`]);
    const rp = (await amb.req('POST', '/importar/outros', { tipo: 'prazos', arquivoNome: 'prazos.csv', arquivoBase64: prazos, confirmar: true }, helena)).corpo;
    expect(rp).toMatchObject({ importadas: 1 });
    expect(rp.linhas[1].erro).toMatch(/já vencido/);
    expect((await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo.prazos.some((p: { descricao: string }) => p.descricao === 'Manifestação sobre laudo')).toBe(true);

    const fin = csv(['Tipo;Histórico;Valor;Vencimento;Pago em;Cliente;Processo',
      `Receita;Honorários iniciais importados;R$ 2.500,00;${br(hoje)};${br(hoje)};Cliente Importado Astrea;${fmt(n1)}`,
      `Despesa;Aluguel importado;1.800,00;${br(somar(hoje, 5))};;;`]);
    expect((await amb.req('POST', '/importar/outros', { tipo: 'financeiro', arquivoNome: 'fin.csv', arquivoBase64: fin, confirmar: true }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/importar/outros', { tipo: 'financeiro', arquivoNome: 'fin.csv', arquivoBase64: fin, confirmar: true }, helena)).corpo.importadas).toBe(2);
    const lancs = (await amb.req('GET', `/financeiro/lancamentos?processoId=${procId}`, undefined, helena)).corpo as { descricao: string; situacao: string; categoria: string }[];
    expect(lancs.find((l) => l.descricao === 'Honorários iniciais importados')).toMatchObject({ situacao: 'pago', categoria: 'honorarios' });

    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1');
    const arq = zip([[`${fmt(n1)} - Cliente Importado/peticao inicial.pdf`, pdf], ['sem numero/outro.pdf', pdf], [`${fmt(n1)}/procuracao.pdf`, Buffer.from('%PDF-1.4 procuracao\n%%EOF\n', 'latin1')]]);
    const rd = (await amb.req('POST', '/importar/outros', { tipo: 'documentos', arquivoNome: 'documentos.zip', arquivoBase64: arq.toString('base64'), confirmar: true }, helena)).corpo;
    expect(rd).toMatchObject({ total: 3, importadas: 2 });
    expect((await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo.documentos.map((d: { nome_arquivo: string }) => d.nome_arquivo).sort()).toEqual(['peticao inicial.pdf', 'procuracao.pdf']);
  });

  it('filial e números consolidados do grupo; modo apresentação para a gestão', async () => {
    expect((await amb.req('POST', '/filiais', { nome: 'Filial', administrador: 'X', email: `x.${sufixo}@demo.test`, senha: 'curta' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/filiais', { nome: 'Filial', administrador: 'X', email: `x.${sufixo}@demo.test`, senha: 'senha-filial-2026' }, luisa)).status).toBe(403);
    const f = (await amb.req('POST', '/filiais', { nome: 'Andrade & Lima Uberlândia', administrador: 'Gerente Filial', email: `filial.${sufixo}@demo.test`, senha: 'senha-filial-2026' }, helena)).corpo;
    expect(f.id).toBeTruthy();
    const cons = (await amb.req('GET', '/grupo/consolidado', undefined, helena)).corpo;
    expect(cons.escritorios).toHaveLength(2);
    expect(cons.escritorios[0]).toMatchObject({ atual: true });
    expect(cons.total.processos_ativos).toBe(cons.escritorios.reduce((s: number, e: { processos_ativos: number }) => s + e.processos_ativos, 0));
    const tokenFilial = await amb.entrar(`filial.${sufixo}@demo.test`, 'senha-filial-2026');
    expect((await amb.req('GET', '/processos?status=todos', undefined, tokenFilial)).corpo).toEqual([]);
    expect((await amb.req('GET', '/grupo/consolidado', undefined, tokenFilial)).corpo.escritorios).toHaveLength(2);

    const ap = (await amb.req('GET', '/apresentacao', undefined, helena)).corpo;
    expect(ap.processos.ativos).toBeGreaterThan(0);
    expect(ap.financeiro).not.toBeNull();
    expect((await amb.req('GET', '/apresentacao', undefined, luisa)).status).toBe(403);
  });
});

describe('validação (segunda rodada)', () => {
  it('sugestão de dentro do app: diagnóstico só com consentimento, sem nomes; o sócio vê todas; vai ao suporte', async () => {
    expect((await amb.req('POST', '/sugestoes', { tipo: 'problema', texto: 'oi' }, luisa)).status).toBe(400);
    const sem = (await amb.req('POST', '/sugestoes', { tipo: 'sugestao', texto: 'Seria bom ter atalho para o prazo de hoje.', tela: '/prazos' }, luisa)).corpo;
    expect(sem).toMatchObject({ encaminhar: true, diagnostico: null });
    const com = (await amb.req('POST', '/sugestoes', { tipo: 'problema', texto: 'A tela de documentos demorou para abrir.', tela: '/documentos', anexarDiagnostico: true, navegador: 'Teste/1.0' }, luisa)).corpo;
    expect(com.diagnostico).toMatchObject({ navegador: 'Teste/1.0', contagens: { processos: expect.any(Number) } });
    expect(JSON.stringify(com.diagnostico)).not.toMatch(/Luísa|luisa@|Helena/);
    expect(((await amb.req('GET', '/sugestoes', undefined, luisa)).corpo as { id: string }[]).map((s) => s.id).sort()).toEqual([com.id, sem.id].sort());
    expect(((await amb.req('GET', '/sugestoes', undefined, rafael)).corpo as { id: string }[]).some((s) => s.id === com.id)).toBe(false);
    expect(((await amb.req('GET', '/sugestoes', undefined, helena)).corpo as { id: string }[]).some((s) => s.id === com.id)).toBe(true);
    // Encaminhada ao destino do suporte, sem o nome de quem mandou.
    const fim = Date.now() + 10_000;
    while (!amb.chatRecebidos.some((m) => m.caminho === '/chat/feedback' && m.corpo.id === com.id) && Date.now() < fim) await new Promise((r) => setTimeout(r, 200));
    const enviado = amb.chatRecebidos.find((m) => m.caminho === '/chat/feedback' && m.corpo.id === com.id)!;
    expect(enviado.corpo).toMatchObject({ tipo: 'problema', tela: '/documentos' });
    expect(JSON.stringify(enviado.corpo)).not.toMatch(/Luísa|luisa@/);
    expect((await amb.req('POST', `/sugestoes/${com.id}/resolvida`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/sugestoes/${com.id}/resolvida`, {}, helena)).status).toBe(200);
  });

  it('conferência da captura: o DJEN consultado de novo acha o que faltou, recaptura e avisa a gestão', async () => {
    const antes = amb.djenItens;
    const ontem = new Date(Date.now() - 27 * 3600_000).toISOString().slice(0, 10);
    const oab = (await amb.req('POST', '/oabs', { numero: '88888', uf: 'MG', nomeAdvogado: 'Conferência E2E' }, helena)).corpo;
    expect(oab.id).toBeTruthy();
    amb.djenItens = [{ id: 987650, numero_processo: cnj(9996), texto: 'Intimação para conferência E2E: manifeste-se em 5 dias.', data_disponibilizacao: ontem }];
    expect((await amb.req('POST', '/conferencia-captura/agora', {}, luisa)).status).toBe(403);
    const r = (await amb.req('POST', '/conferencia-captura/agora', {}, helena)).corpo;
    expect(r.djenFaltando).toBeGreaterThanOrEqual(1);
    // A captura automática da OAB nova pode chegar antes: a falta aparece em alguma das OABs conferidas.
    const lista = (await amb.req('GET', '/conferencia-captura', undefined, helena)).corpo;
    const djen = lista.itens.filter((i: { fonte: string }) => i.fonte === 'djen') as { alvo: string; esperado: number; faltando: number; detalhes: { id: string }[] }[];
    expect(djen.some((i) => i.alvo === '88888/MG' && i.esperado === 1)).toBe(true);
    expect(djen.some((i) => i.detalhes.some((d) => d.id === '987650'))).toBe(true);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'conferencia_captura')).toBe(true);
    // A recaptura guardou a publicação: na próxima conferência, nada falta.
    await amb.req('POST', '/conferencia-captura/agora', {}, helena);
    const depois = (await amb.req('GET', '/conferencia-captura', undefined, helena)).corpo;
    const djen2 = depois.itens.filter((i: { fonte: string }) => i.fonte === 'djen') as { esperado: number; encontrado: number; faltando: number }[];
    expect(djen2.length).toBeGreaterThan(0);
    expect(djen2.every((i) => i.faltando === 0 && i.encontrado === i.esperado)).toBe(true);
    expect(depois.dias[0]).toHaveProperty('djen_esperado');
    amb.djenItens = antes;
  });
});

describe('convite de usuário', () => {
  it('sócia convida sem senha; código errado não entra; o certo define a senha uma única vez', async () => {
    const r = await amb.req('POST', '/usuarios', { nome: 'Convidada E2E', email: 'convidada.e2e@demo.sciadv.test', papel: 'estagiario' }, helena);
    expect(r.status).toBe(201);
    const { codigo } = r.corpo.convite as { codigo: string };
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const equipe = (await amb.req('GET', '/equipe', undefined, helena)).corpo as { email: string; tem_senha: boolean; convite_expira_em: string | null }[];
    expect(equipe.find((p) => p.email === 'convidada.e2e@demo.sciadv.test')).toMatchObject({ tem_senha: false });
    expect(equipe.find((p) => p.email === 'convidada.e2e@demo.sciadv.test')!.convite_expira_em).not.toBeNull();
    await expect(amb.entrar('convidada.e2e@demo.sciadv.test', 'qualquer-coisa')).rejects.toThrow();

    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo: 'AAAA-BBBB', senha: 'minha-senha-1' })).status).toBe(400);
    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo, senha: 'curta' })).status).toBe(400);
    const ok = await amb.req('POST', '/auth/convite', { email: 'Convidada.E2E@demo.sciadv.test', codigo: codigo.toLowerCase().replace('-', ' '), senha: 'minha-senha-1' });
    expect(ok.status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.nome).toBe('Convidada E2E');
    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo, senha: 'outra-senha-2' })).status).toBe(400);
    await amb.entrar('convidada.e2e@demo.sciadv.test', 'minha-senha-1');

    expect((await amb.req('POST', `/usuarios/${DEMO.pedro}/convite`, {}, luisa)).status).toBe(403);
  });
});

// Por último: criar o escritório de verdade desliga as contas de demonstração.

describe('primeiro acesso', () => {
  it('cria o escritório real uma única vez, isolado da demonstração, e desliga as contas demo', async () => {
    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toEqual({ podeCriarEscritorio: true, podePedirAcesso: false, demonstracaoAtiva: true });
    const r = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Silva & Souza Advocacia', nome: 'Carla Silva', email: 'carla@silvasouza.test', senha: 'senha-forte-1',
    });
    expect(r.status).toBe(201);
    const eu = (await amb.req('GET', '/auth/eu', undefined, r.corpo.token)).corpo;
    expect(eu).toMatchObject({ nome: 'Carla Silva', papel: 'socio_admin' });
    expect((await amb.req('GET', '/processos', undefined, r.corpo.token)).corpo).toEqual([]);
    expect((await amb.req('GET', '/clientes', undefined, r.corpo.token)).corpo).toEqual([]);

    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toEqual({ podeCriarEscritorio: false, podePedirAcesso: true, demonstracaoAtiva: false });
    expect((await amb.req('POST', '/onboarding/escritorio', { escritorio: 'Outro', nome: 'X', email: 'x@x.test', senha: 'senha-forte-2' })).status).toBe(403);
    await expect(amb.entrar('rafael@demo.sciadv.test')).rejects.toThrow();
    await amb.entrar('carla@silvasouza.test', 'senha-forte-1');
  });
});
