// Testes de ponta a ponta da API (integracoes): Cobrança e nota fiscal, diários, agendas externas, acesso de fora, assinatura, OCR, portal e servidor.
// Sobem banco e API reais (ver ambiente.ts e apoio.ts); rodam em `pnpm test` e no CI.
import { describe, expect, it } from 'vitest';
import { cnj, DEMO, pdfComImagem, pdfComTexto as pdfDiario } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codigoNoPasso, passoAtual } from '../src/seguranca/totp.js';
import { crc16 } from '../src/financeiro/pix.js';

prepararAmbiente('integracoes');

describe('financeiro: divisão de honorários, cobrança e nota fiscal', () => {
  const horizonte = '5c1ad000-0000-4000-8000-00000000c001'; // Construtora Horizonte (CNPJ)
  const correspondente = '5c1ad000-0000-4000-8000-00000000c003';
  let contrato = '';
  let parcelas: { id: string; valor: string; vencimento: string }[] = [];

  type Repasse = { id: string; lancamento_id: string; valor: string; beneficiario: string; tipo: string; pago_em: string | null };
  const repassesDe = async (lancamento: string, situacao = 'todos') =>
    ((await amb.req('GET', `/financeiro/repasses?situacao=${situacao}`, undefined, helena)).corpo.itens as Repasse[])
      .filter((r) => r.lancamento_id === lancamento);
  const lancamento = async (id: string) =>
    ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${horizonte}&situacao=`, undefined, helena)).corpo as Record<string, unknown>[])
      .find((l) => l.id === id)!;

  it('divisão de honorários: rateio do contrato, repasses na baixa, pagamento e travas do estorno', async () => {
    const c = await amb.req('POST', '/financeiro/contratos', {
      pessoaId: horizonte, tipo: 'fixo', descricao: 'Honorários com divisão', valor: '1500', parcelas: 3, primeiroVencimento: '2027-02-10',
    }, helena);
    expect(c.status).toBe(201);
    contrato = c.corpo.id;
    parcelas = ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${horizonte}`, undefined, helena)).corpo as { id: string; descricao: string; valor: string; vencimento: string }[])
      .filter((l) => l.descricao.startsWith('Honorários com divisão')).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    expect(parcelas).toHaveLength(3);

    expect((await amb.req('GET', `/financeiro/contratos/${contrato}/rateio`, undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 60 }, { pessoaId: correspondente, percentual: 41 }],
    }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 30 }, { usuarioId: DEMO.rafael, percentual: 10 }],
    }, helena)).status).toBe(400);
    const salvo = await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 30 }, { pessoaId: correspondente, percentual: '20,5' }],
    }, helena);
    expect(salvo.status).toBe(200);
    expect(salvo.corpo).toMatchObject({ participantes: 2, escritorio: 49.5 });
    const rateio = (await amb.req('GET', `/financeiro/contratos/${contrato}/rateio`, undefined, helena)).corpo;
    expect(rateio.map((r: { tipo: string; percentual: string }) => [r.tipo, r.percentual])).toEqual([['escritorio', '30.00'], ['correspondente', '20.50']]);

    // Recebeu 500 da primeira parcela: 150 para o Rafael e 102,50 para o correspondente.
    const p1 = parcelas[0]!.id;
    const baixa = await amb.req('POST', `/financeiro/lancamentos/${p1}/baixa`, { pagoEm: '2026-11-25', formaPagamento: 'pix' }, helena);
    expect(baixa.corpo).toMatchObject({ repasses: 2 });
    const reps = await repassesDe(p1);
    expect(reps.map((r) => r.valor).sort()).toEqual(['102.50', '150.00']);
    const totais = (await amb.req('GET', '/financeiro/repasses', undefined, helena)).corpo.totais as { beneficiario: string; pendente: number }[];
    expect(totais.find((t) => t.beneficiario.startsWith('Rafael'))?.pendente).toBeGreaterThanOrEqual(150);

    const doRafael = reps.find((r) => r.tipo === 'escritorio')!;
    const pago = await amb.req('POST', `/financeiro/repasses/${doRafael.id}/pagar`, { pagoEm: '2026-11-26', formaPagamento: 'transferencia' }, helena);
    expect(pago.status).toBe(200);
    expect((await amb.req('POST', `/financeiro/repasses/${doRafael.id}/pagar`, { pagoEm: '2026-11-26' }, helena)).status).toBe(400);
    const despesas = (await amb.req('GET', '/financeiro/lancamentos?natureza=despesa&situacao=pago', undefined, helena)).corpo as Record<string, unknown>[];
    expect(despesas.find((l) => l.id === pago.corpo.despesaId)).toMatchObject({ categoria: 'repasse', valor: '150.00', eh_repasse: true });
    // A despesa do repasse só se desfaz pelo repasse; o recebimento não estorna com repasse pago.
    expect((await amb.req('POST', `/financeiro/lancamentos/${pago.corpo.despesaId}/estorno`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p1}/estorno`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/repasses/${doRafael.id}/desfazer`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p1}/estorno`, {}, helena)).status).toBe(200);
    expect(await repassesDe(p1)).toHaveLength(0);
    // Nova baixa gera os repasses de novo.
    await amb.req('POST', `/financeiro/lancamentos/${p1}/baixa`, { pagoEm: '2026-11-27', valorPago: '400' }, helena);
    expect((await repassesDe(p1)).map((r) => r.valor).sort()).toEqual(['120.00', '82.00']);
  });

  it('PIX copia e cola com a chave do escritório, sem integração', async () => {
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { pixChave: 'x' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { pixChave: '12.345.678/0001-95' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', {
      pixChave: '12.345.678/0001-95', pixNome: 'Escritório Demonstração', pixCidade: 'Uberaba',
    }, helena)).status).toBe(200);
    const pix = (await amb.req('GET', `/financeiro/lancamentos/${parcelas[1]!.id}/pix`, undefined, helena)).corpo;
    const codigo: string = pix.copiaECola;
    expect(codigo.startsWith('000201')).toBe(true);
    expect(codigo).toContain('0014br.gov.bcb.pix0114' + '12345678000195');
    expect(codigo).toContain('5406500.00');
    expect(codigo).toContain('5923ESCRITORIO DEMONSTRACAO');
    expect(codigo.slice(-4)).toBe(crc16(codigo.slice(0, -4)));
    expect((await amb.req('GET', `/financeiro/lancamentos/${parcelas[0]!.id}/pix`, undefined, helena)).status).toBe(400); // já recebida
  });

  it('boleto e PIX pelo Asaas: emite, trava edição, dá baixa sozinho ao pagar e gera os repasses', async () => {
    const p2 = parcelas[1]!.id;
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'boleto' }, helena)).status).toBe(400); // sem Asaas
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { asaasChave: 'chave-errada' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', {
      asaasChave: amb.asaasChave, ambiente: 'sandbox', pixChave: '12345678000195', pixNome: 'Escritorio Demo', pixCidade: 'Uberaba',
      nfseServicoCodigo: '17.14', nfseServicoNome: 'Advocacia', nfseIss: '5',
    }, helena)).status).toBe(200);
    const cfg = (await amb.req('GET', '/financeiro/cobranca/config', undefined, helena)).corpo;
    expect(cfg).toMatchObject({ asaas: true, asaasFinal: 'mnop', ambiente: 'sandbox', nfseServicoCodigo: '17.14' });
    expect(JSON.stringify(cfg)).not.toContain(amb.asaasChave);
    expect((await amb.req('POST', '/financeiro/cobranca/testar', {}, helena)).status).toBe(200);

    const semCliente = await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Consulta avulsa', valor: 300, vencimento: '2027-01-10' }, helena);
    const r = await amb.req('POST', `/financeiro/lancamentos/${semCliente.corpo.ids[0]}/cobranca`, { forma: 'boleto' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Escolha o cliente');

    const cb = await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'boleto_pix' }, helena);
    expect(cb.status).toBe(201);
    expect(cb.corpo).toMatchObject({ forma: 'boleto_pix', status: 'pendente', valor: '500.00' });
    expect(cb.corpo.linha_digitavel).toMatch(/^\d{47}$/);
    expect(cb.corpo.pix_copia_cola).toContain('PIX-ASAAS');
    const remota = [...amb.asaasCobrancas.values()].at(-1)!;
    expect(remota).toMatchObject({ billingType: 'UNDEFINED', value: 500, dueDate: parcelas[1]!.vencimento, externalReference: p2 });
    expect(amb.asaasClientes.find((c) => c.cpfCnpj === '12345678000195')).toBeTruthy();

    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'pix' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/financeiro/lancamentos/${p2}`, { valor: 10 }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cancelar`, {}, helena)).status).toBe(400);
    expect(await lancamento(p2)).toMatchObject({ cobranca: { status: 'pendente', forma: 'boleto_pix' } });

    // O cliente paga: a consulta ao Asaas dá baixa e gera os repasses.
    Object.assign(remota, { status: 'RECEIVED', clientPaymentDate: '2026-11-29', paymentDate: '2026-11-30', billingType: 'PIX' });
    expect((await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena)).corpo).toMatchObject({ pagas: 1 });
    expect(await lancamento(p2)).toMatchObject({ situacao: 'pago', pago_em: '2026-11-29', valor_pago: '500.00', forma_pagamento: 'pix', cobranca: { status: 'paga' } });
    expect((await repassesDe(p2)).map((x) => x.valor).sort()).toEqual(['102.50', '150.00']);

    // Cancelar a cobrança libera o lançamento.
    const p3 = parcelas[2]!.id;
    const cb3 = await amb.req('POST', `/financeiro/lancamentos/${p3}/cobranca`, { forma: 'boleto' }, helena);
    expect((await amb.req('POST', `/financeiro/cobrancas/${cb3.corpo.id}/cancelar`, {}, helena)).status).toBe(200);
    expect([...amb.asaasCobrancas.values()].at(-1)).toMatchObject({ status: 'DELETED' });
    expect((await amb.req('POST', `/financeiro/cobrancas/${cb3.corpo.id}/cancelar`, {}, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/financeiro/lancamentos/${p3}`, { vencimento: '2027-05-10' }, helena)).status).toBe(200);
  });

  it('nota fiscal de serviço: emissão pelo Asaas, número que chega depois, cancelamento e registro manual', async () => {
    const p2 = parcelas[1]!.id;
    const n = await amb.req('POST', `/financeiro/lancamentos/${p2}/nota`, {}, helena);
    expect(n.status).toBe(201);
    expect(n.corpo).toMatchObject({ status: 'processando', numero: null });
    const remota = [...amb.asaasNotas.values()].at(-1)!;
    expect(remota).toMatchObject({ value: 500, municipalServiceCode: '17.14', serviceDescription: 'Advocacia: Honorários com divisão (2/3)', taxes: { iss: 5 } });
    expect(remota.payment).toMatch(/^pay_/);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/nota`, {}, helena)).status).toBe(400);

    Object.assign(remota, { status: 'AUTHORIZED', number: '2026000123', pdfUrl: 'https://asaas.teste/nf.pdf', effectiveDate: '2026-11-30' });
    expect((await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena)).corpo).toMatchObject({ notas: 1 });
    const notas = (await amb.req('GET', '/financeiro/notas', undefined, helena)).corpo as Record<string, unknown>[];
    const emitida = notas.find((x) => x.id === n.corpo.id)!;
    expect(emitida).toMatchObject({ status: 'emitida', numero: '2026000123', link_pdf: 'https://asaas.teste/nf.pdf', emitida_em: '2026-11-30', cliente: 'Construtora Horizonte Ltda.' });
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/estorno`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cancelar`, {}, helena)).status).toBe(400); // nota emitida
    expect((await amb.req('GET', '/financeiro/notas', undefined, luisa)).status).toBe(403);

    const cancel = await amb.req('POST', `/financeiro/notas/${n.corpo.id}/cancelar`, {}, helena);
    expect(cancel.corpo).toMatchObject({ status: 'processando' });
    remota.status = 'CANCELED';
    await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena);
    expect(((await amb.req('GET', '/financeiro/notas', undefined, helena)).corpo as Record<string, unknown>[]).find((x) => x.id === n.corpo.id))
      .toMatchObject({ status: 'cancelada' });

    const manual = await amb.req('POST', `/financeiro/lancamentos/${parcelas[0]!.id}/nota/manual`, { numero: '987', emitidaEm: '2026-11-27', link: 'ftp://x' }, helena);
    expect(manual.status).toBe(400);
    const ok = await amb.req('POST', `/financeiro/lancamentos/${parcelas[0]!.id}/nota/manual`, { numero: '987', emitidaEm: '2026-11-27' }, helena);
    expect(ok.corpo).toMatchObject({ status: 'emitida', numero: '987' });
    expect(await lancamento(parcelas[0]!.id)).toMatchObject({ nota: { numero: '987', status: 'emitida' } });
  });
});

describe('integrações: diários fora do DJEN e agenda do Google/Outlook', () => {
  type Intim = { id: string; orgao: string; tipo_comunicacao: string; status: string; criterio_match: string; numero_cnj: string | null; resumo: string };
  const intimacoes = async () => (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as Intim[];

  it('diário com endereço por data: lê a edição, cria a intimação pela OAB e não repete', async () => {
    expect((await amb.req('POST', '/diarios', { nome: 'Diário Oficial de Teste', urlModelo: `${amb.siteFalso}/doe/{AAAA}-{MM}-{DD}.pdf` }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/diarios', { nome: 'Sem data', urlModelo: `${amb.siteFalso}/doe/hoje.pdf` }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/diarios', { nome: 'Tribunal errado', tribunalSigla: 'XYZ' }, helena)).status).toBe(400);
    const d = await amb.req('POST', '/diarios', {
      nome: 'Diário Oficial de Teste', tribunalSigla: 'tjmg', urlModelo: `${amb.siteFalso}/doe/{AAAA}-{MM}-{DD}.pdf`,
    }, helena);
    expect(d.status).toBe(201);
    expect((await amb.req('POST', '/diarios', { nome: 'Diário Oficial de Teste' }, helena)).status).toBe(400);

    const numero = cnj(4545);
    const formatado = `${numero.slice(0, 7)}-${numero.slice(7, 9)}.${numero.slice(9, 13)}.${numero.slice(13, 14)}.${numero.slice(14, 16)}.${numero.slice(16)}`;
    amb.arquivos.set('/doe/2026-11-27.pdf', { tipo: 'application/pdf', corpo: pdfDiario([
      ['DIARIO OFICIAL DE TESTE - EDICAO 1234', `Processo ${formatado} - Fica intimada a parte autora para contrarrazoes.`, 'Adv.: Helena Andrade (OAB/MG 123.456)'],
      [`Processo ${cnj(4546)} - Publicacao de outro escritorio, OAB/SP 999.999`],
    ]) });

    const lida = await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena);
    expect(lida.corpo).toMatchObject({ status: 'lida', paginas: 2, encontradas: 1, novas: 1 });
    const nova = (await intimacoes()).find((i) => i.orgao === 'Diário Oficial de Teste')!;
    expect(nova).toMatchObject({ tipo_comunicacao: 'Publicação em diário', status: 'pendente', criterio_match: 'oab_uf', numero_cnj: formatado });
    expect(nova.resumo).toContain('contrarrazoes');
    expect(nova.resumo).not.toContain('outro escritorio');

    // Ler de novo não duplica; data sem edição fica registrada; data futura é recusada.
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena)).corpo).toMatchObject({ novas: 0, encontradas: 1 });
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-26' }, helena)).corpo).toMatchObject({ status: 'sem_edicao' });
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2099-01-01' }, helena)).status).toBe(400);
    const lista = (await amb.req('GET', '/diarios', undefined, luisa)).corpo as { id: string; edicoes: { data: string; status: string; encontradas: number }[] }[];
    // A rotina automática pode ler a edição de hoje no meio do teste: procura pelas datas, não pela posição.
    const edicoes = lista.find((x) => x.id === d.corpo.id)!.edicoes as { data: string; status: string; encontradas: number }[];
    expect(edicoes.find((e) => e.data === '2026-11-27')).toMatchObject({ status: 'lida', encontradas: 1 });
    expect(edicoes.find((e) => e.data === '2026-11-26')).toMatchObject({ status: 'sem_edicao' });
  });

  it('diário sem endereço: a pessoa envia o PDF; arquivo que não é PDF vira erro', async () => {
    const d = await amb.req('POST', '/diarios', { nome: 'Diário do Município de Teste' }, helena);
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena)).corpo).toMatchObject({ status: 'erro' });
    const pdf = pdfDiario([[`Processo ${cnj(4547)}`, 'Edital: intimado o advogado 123456/MG para regularizar a representacao.']]);
    const r = await amb.req('POST', `/diarios/${d.corpo.id}/enviar`, { data: '2026-11-25', arquivoBase64: pdf.toString('base64') }, helena);
    expect(r.corpo).toMatchObject({ status: 'lida', novas: 1 });
    expect((await intimacoes()).some((i) => i.orgao === 'Diário do Município de Teste' && i.resumo.includes('regularizar'))).toBe(true);
    const ruim = await amb.req('POST', `/diarios/${d.corpo.id}/enviar`, { data: '2026-11-24', arquivoBase64: Buffer.from('<html>oi</html>').toString('base64') }, helena);
    expect(ruim.corpo).toMatchObject({ status: 'erro', mensagem: 'O arquivo não é um PDF.' });
    expect((await amb.req('PATCH', `/diarios/${d.corpo.id}`, { ativo: false }, helena)).status).toBe(200);
    expect((await amb.req('DELETE', `/diarios/${d.corpo.id}`, undefined, rafael)).status).toBe(200);
  });

  it('agenda do Google: lê o iCal, mostra o compromisso só para a dona e ocupa a disponibilidade', async () => {
    const amanha = new Date(Date.now() - 3 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
    const dia = amanha.replace(/-/g, '');
    const calendario = (titulo: string) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
      'BEGIN:VEVENT', 'UID:abc@google.com', `DTSTART;TZID=America/Sao_Paulo:${dia}T140000`, `DTEND;TZID=America/Sao_Paulo:${dia}T150000`,
      `SUMMARY:${titulo}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    amb.arquivos.set('/cal/helena/basic.ics', { tipo: 'text/calendar', corpo: calendario('Dentista') });
    amb.arquivos.set('/cal/pagina.html', { tipo: 'text/html', corpo: '<html>Faça login</html>' });

    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url: `${amb.siteFalso}/cal/pagina.html` }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url: `${amb.siteFalso}/cal/nao-existe.ics` }, helena)).status).toBe(400);
    const url = `${amb.siteFalso}/cal/helena/basic.ics`;
    const a = await amb.req('POST', '/agendas-externas', { provedor: 'google', url }, helena);
    expect(a.status).toBe(201);
    expect(a.corpo.eventos).toBe(1);
    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url }, helena)).status).toBe(400);
    const minhas = (await amb.req('GET', '/agendas-externas', undefined, helena)).corpo;
    expect(minhas).toHaveLength(1);
    expect(JSON.stringify(minhas)).not.toContain('/cal/helena');
    expect((await amb.req('GET', '/agendas-externas', undefined, rafael)).corpo).toHaveLength(0);

    const agenda = (await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo;
    expect(agenda.externos).toMatchObject([{ titulo: 'Dentista', hora_inicio: '14:00', hora_fim: '15:00', provedor: 'google', data: amanha }]);
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, rafael)).corpo.externos).toHaveLength(0);

    const disp = (await amb.req('GET', `/agenda/disponibilidade?de=${amanha}&participantes=${DEMO.helena}&inicio=13:00&fim=16:00&duracao=60`, undefined, rafael)).corpo;
    expect(disp.dias[0].ocupados).toContainEqual({ inicio: '14:00', fim: '15:00', titulo: 'Compromisso na agenda externa', quem: 'Helena Andrade' });
    expect(disp.dias[0].livres).toEqual([{ inicio: '13:00', fim: '14:00' }, { inicio: '15:00', fim: '16:00' }]);

    // Mudou na agenda do Google: "Atualizar agora" traz a mudança; a outra pessoa não mexe na agenda dela.
    amb.arquivos.set('/cal/helena/basic.ics', { tipo: 'text/calendar', corpo: calendario('Consulta médica') });
    expect((await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, rafael)).status).toBe(404);
    expect((await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, helena)).corpo).toMatchObject({ eventos: 1 });
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo.externos[0].titulo).toBe('Consulta médica');

    amb.arquivos.delete('/cal/helena/basic.ics');
    const falha = await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, helena);
    expect(falha.status).toBe(400);
    expect((await amb.req('GET', '/agendas-externas', undefined, helena)).corpo[0].erro).toMatch(/deixou de valer/);

    expect((await amb.req('DELETE', `/agendas-externas/${a.corpo.id}`, undefined, rafael)).status).toBe(404);
    expect((await amb.req('DELETE', `/agendas-externas/${a.corpo.id}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo.externos).toHaveLength(0);
  });
});

describe('acesso e plataforma: acesso de fora, login com Google/Microsoft e modo offline', () => {
  const FORA = { 'x-sciadv-externo': '1' };
  const entrarFora = (email: string, senha: string, codigo?: string) => amb.req('POST', '/auth/entrar', { email, senha, codigo }, undefined, FORA);
  const politica = async (acessoExterno: string) => {
    const p = (await amb.req('GET', '/seguranca/politica', undefined, helena)).corpo;
    return amb.req('PUT', '/seguranca/politica', {
      senhaMinima: p.senha_minima, senhaVariada: p.senha_variada, senhaValidadeDias: p.senha_validade_dias, exigir2fa: p.exigir_2fa,
      inatividadeMinutos: p.inatividade_minutos, acessoExterno,
    }, helena);
  };
  const comDoisFatores = { email: 'fora.2fa.e2e@demo.sciadv.test', segredo: '', id: '' };

  it('acesso de fora do escritório: desligado por padrão, só com 2FA ou liberado; vale no login e em cada pedido', async () => {
    expect((await amb.req('GET', '/seguranca/politica', undefined, helena)).corpo.acesso_externo).toBe('bloqueado');
    expect((await amb.req('POST', '/auth/entrar', { email: 'rafael@demo.sciadv.test', senha: 'sciadv123' })).corpo.token).toBeTruthy();
    const fora = await entrarFora('rafael@demo.sciadv.test', 'sciadv123');
    expect(fora.status).toBe(403);
    expect(fora.corpo.message).toMatch(/desligado/);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).status).toBe(200);

    // Pessoa com verificação em duas etapas, para a regra "só com 2FA".
    const novo = await amb.req('POST', '/usuarios', { nome: 'Pessoa de fora', email: comDoisFatores.email, papel: 'associado', senha: 'senha-e2e-123' }, helena);
    comDoisFatores.id = novo.corpo.id;
    const token = await amb.entrar(comDoisFatores.email, 'senha-e2e-123');
    comDoisFatores.segredo = (await amb.req('POST', '/seguranca/2fa/preparar', {}, token)).corpo.segredo;
    await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: codigoNoPasso(comDoisFatores.segredo, passoAtual()) }, token);

    expect((await amb.req('PUT', '/seguranca/politica', { acessoExterno: 'qualquer' }, helena)).status).toBe(400);
    expect((await politica('com_2fa')).status).toBe(200);
    expect((await entrarFora('rafael@demo.sciadv.test', 'sciadv123')).corpo.message).toMatch(/verificação em duas etapas/);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
    expect((await entrarFora(comDoisFatores.email, 'senha-e2e-123')).corpo).toMatchObject({ precisaCodigo: true, codigo: true, passkey: null });
    expect((await amb.req('GET', '/auth/eu', undefined, token, FORA)).status).toBe(200);

    expect((await politica('liberado')).status).toBe(200);
    expect((await entrarFora('rafael@demo.sciadv.test', 'sciadv123')).corpo.token).toBeTruthy();
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(200);
    expect((await politica('bloqueado')).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
  });

  it('login com Google: configura, confere PKCE, assinatura, nonce e e-mail; só entra quem é do escritório', async () => {
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([]);
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: 'x.apps.googleusercontent.com', googleSegredo: 's' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: 'errado', googleSegredo: 's' }, helena)).status).toBe(400);
    const clientId = 'sciadv-teste.apps.googleusercontent.com';
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: clientId, googleSegredo: 'segredo-de-teste' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/seguranca/login-externo', undefined, helena)).corpo).toMatchObject({ google: true, microsoft: false, googleClientId: clientId });
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([{ escritorio_id: DEMO.escritorio, escritorio: expect.any(String), provedor: 'google' }]);

    const redirectUri = 'http://localhost:3000/entrar/externo/retorno';
    const iniciar = async () => {
      const r = await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'google', redirectUri });
      expect(r.corpo.url.startsWith(`${amb.oidc}/google/auth?`)).toBe(true);
      const q = new URL(r.corpo.url).searchParams;
      expect(q.get('code_challenge_method')).toBe('S256');
      expect(q.get('redirect_uri')).toBe(redirectUri);
      return { state: q.get('state')!, nonce: q.get('nonce')!, desafio: q.get('code_challenge')! };
    };
    expect((await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'google', redirectUri: 'https://mau.exemplo/x' })).status).toBe(400);

    let p = await iniciar();
    amb.oidcCodigos.set('c1', { desafio: p.desafio, clientId, declaracoes: { email: 'RAFAEL@demo.sciadv.test', email_verified: true, nonce: p.nonce } });
    const ok = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c1' });
    expect(ok.corpo.token).toBeTruthy();
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.email).toBe('rafael@demo.sciadv.test');
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c1' })).status).toBe(400); // state já usado

    p = await iniciar();
    amb.oidcCodigos.set('c2', { desafio: p.desafio, clientId, declaracoes: { email: 'estranho@gmail.com', email_verified: true, nonce: p.nonce } });
    const estranho = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c2' });
    expect(estranho.status).toBe(401);
    expect(estranho.corpo.message).toMatch(/não é de nenhuma pessoa ativa/);

    p = await iniciar();
    amb.oidcCodigos.set('c3', { desafio: p.desafio, clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: false, nonce: p.nonce } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c3' })).corpo.message).toMatch(/e-mail verificado/);

    p = await iniciar();
    amb.oidcCodigos.set('c4', { desafio: p.desafio, clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: true, nonce: 'outro' } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c4' })).corpo.message).toMatch(/não corresponde/);

    p = await iniciar();
    amb.oidcCodigos.set('c5', { desafio: 'desafio-errado', clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: true, nonce: p.nonce } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c5' })).status).toBe(400);

    // Quem tem 2FA digita o código depois do Google.
    p = await iniciar();
    amb.oidcCodigos.set('c6', { desafio: p.desafio, clientId, declaracoes: { email: comDoisFatores.email, email_verified: true, nonce: p.nonce } });
    const dois = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c6' });
    expect(dois.corpo).toMatchObject({ precisaCodigo: true });
    expect((await amb.req('POST', '/auth/externo/codigo', { passe: dois.corpo.passe, codigo: '000000' })).status).toBe(401);
    const fim = await amb.req('POST', '/auth/externo/codigo', { passe: dois.corpo.passe, codigo: codigoNoPasso(comDoisFatores.segredo, passoAtual() + 1) });
    expect(fim.corpo.token).toBeTruthy();
    expect((await amb.req('POST', '/auth/externo/codigo', { passe: 'falso.passe', codigo: '123456' })).status).toBe(401);
  });

  it('login com Microsoft: emissor por tenant e nome de login da conta', async () => {
    const clientId = '11111111-2222-3333-4444-555555555555';
    expect((await amb.req('PUT', '/seguranca/login-externo', {
      googleClientId: 'sciadv-teste.apps.googleusercontent.com', microsoftClientId: clientId, microsoftSegredo: 'segredo-de-teste', microsoftTenant: 'organizations',
    }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/seguranca/login-externo', undefined, helena)).corpo).toMatchObject({ google: true, microsoft: true });
    const r = await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'microsoft', redirectUri: 'https://escritorio.exemplo/entrar/externo/retorno' });
    expect(r.corpo.url.startsWith(`${amb.oidc}/ms/organizations/v2.0/auth?`)).toBe(true);
    const q = new URL(r.corpo.url).searchParams;
    amb.oidcCodigos.set('m1', { desafio: q.get('code_challenge')!, clientId, declaracoes: { tid: 'tenant-do-escritorio', preferred_username: 'luisa@demo.sciadv.test', email: 'outro@x.com', nonce: q.get('nonce') } });
    const ok = await amb.req('POST', '/auth/externo/retorno', { state: q.get('state'), code: 'm1' });
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.email).toBe('luisa@demo.sciadv.test');
    // Desliga o Google: some da tela de entrada.
    await amb.req('PUT', '/seguranca/login-externo', { microsoftClientId: clientId, microsoftTenant: 'organizations' }, helena);
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo.map((x: { provedor: string }) => x.provedor)).toEqual(['microsoft']);
    await amb.req('PUT', '/seguranca/login-externo', {}, helena);
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([]);
  });

  it('modo offline: pacote com o essencial e tarefas anotadas sem servidor chegam uma vez só', async () => {
    const pacote = (await amb.req('GET', '/offline/pacote', undefined, helena)).corpo;
    expect(pacote).toMatchObject({ usuario: 'Helena Andrade', escritorio: expect.any(String), hoje: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    for (const k of ['prazos', 'eventos', 'tarefas', 'clientes']) expect(Array.isArray(pacote[k])).toBe(true);
    expect(pacote.clientes.some((c: { nome: string }) => c.nome === 'Marcos Pereira')).toBe(true);

    const id = '7a1d3c5e-0000-4000-8000-0000000000f1';
    const item = { id, tipo: 'tarefa', titulo: 'Ligar para o cliente sobre a audiência', descricao: 'Anotado no fórum', data: '2026-12-20', criadoEm: '2026-12-02T14:00:00Z' };
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [item] }, helena)).corpo).toEqual({ recebidos: 1, novos: 1 });
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [item] }, helena)).corpo).toEqual({ recebidos: 1, novos: 0 });
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [{ ...item, id: 'nao-e-uuid' }] }, helena)).status).toBe(400);
    const depois = (await amb.req('GET', '/offline/pacote', undefined, helena)).corpo.tarefas as { titulo: string; data: string }[];
    expect(depois).toContainEqual(expect.objectContaining({ titulo: 'Ligar para o cliente sobre a audiência', data: '2026-12-20' }));
  });
});

describe('documentos: inteiro teor em PDF e assinatura eletrônica', () => {
  let numeroMarcos = '';
  const novoDocumento = async (nome: string, dados: Buffer, mime: string) => (await amb.req('POST', '/documentos', {
    processoId: DEMO.procMarcos, tipo: 'contrato', descricao: nome, arquivoNome: nome, mime, arquivoBase64: dados.toString('base64'),
  }, helena)).corpo.id as string;
  const arquivo = async (id: string) => {
    const r = await fetch(`${amb.api}/documentos/${id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    return { status: r.status, dados: Buffer.from(await r.arrayBuffer()) };
  };

  it('inteiro teor: baixa o PDF do link, guarda nos documentos do processo; link com login fica indisponível; PDF enviado à mão', async () => {
    numeroMarcos = ((await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.numero_cnj as string).replace(/\D/g, '');
    amb.arquivos.set('/teor/decisao.pdf', { tipo: 'application/pdf', corpo: pdfDiario([['DECISAO INTERLOCUTORIA', 'Defiro a tutela de urgencia requerida pelo autor.', 'Intime-se.']]) });
    amb.arquivos.set('/teor/login.html', { tipo: 'text/html', corpo: '<html><body><form>Acesso restrito: faça login com certificado digital.</form></body></html>' });
    amb.djenItens = [
      { id: 991001, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Decisão. Inteiro teor disponível no link.', link: `${amb.siteFalso}/teor/decisao.pdf` },
      { id: 991002, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Despacho proferido. Ver documento no link.', link: `${amb.siteFalso}/teor/login.html` },
      { id: 991003, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Ato ordinatório sem link para o documento.' },
    ];
    const oab = await amb.req('POST', '/oabs', { numero: '88881', uf: 'MG', nomeAdvogado: 'OAB Inteiro Teor' }, helena);
    expect((await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena)).corpo).toMatchObject({ novas: 3 });
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; resumo: string }[];
    const id = (trecho: string) => caixa.find((i) => i.resumo.includes(trecho))!.id;

    const pdf = await amb.req('POST', `/intimacoes/${id('Inteiro teor disponível')}/inteiro-teor`, {}, luisa);
    expect(pdf.corpo).toMatchObject({ status: 'obtido', documentoId: expect.any(String) });
    const detalhe = (await amb.req('GET', `/intimacoes/${id('Inteiro teor disponível')}`, undefined, helena)).corpo;
    expect(detalhe).toMatchObject({ inteiro_teor_status: 'obtido', inteiro_teor_documento_id: pdf.corpo.documentoId, link_teor: `${amb.siteFalso}/teor/decisao.pdf` });
    expect(detalhe.inteiro_teor).toContain('Defiro a tutela');
    const baixado = await arquivo(pdf.corpo.documentoId);
    expect(baixado.status).toBe(200);
    expect(baixado.dados.subarray(0, 5).toString()).toBe('%PDF-');

    const login = await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor`, {}, helena);
    expect(login.corpo).toMatchObject({ status: 'indisponivel' });
    expect(login.corpo.mensagem).toMatch(/login/);
    expect((await amb.req('POST', `/intimacoes/${id('Ato ordinatório')}/inteiro-teor`, {}, helena)).corpo).toMatchObject({ status: 'indisponivel' });

    const enviado = await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor/enviar`, {
      arquivoBase64: pdfDiario([['DESPACHO', 'Vista ao autor por 5 dias.']]).toString('base64'),
    }, helena);
    expect(enviado.corpo).toMatchObject({ status: 'obtido' });
    expect((await amb.req('GET', `/intimacoes/${id('Despacho proferido')}`, undefined, helena)).corpo.inteiro_teor).toContain('Vista ao autor');
    expect((await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor/enviar`, { arquivoBase64: Buffer.from('<html>').toString('base64') }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/intimacoes/00000000-0000-4000-8000-000000000000/inteiro-teor', {}, helena)).status).toBe(404);
  });

  it('assinatura pela ZapSign: configura, envia o PDF, acompanha e traz o contrato assinado', async () => {
    const contrato = await novoDocumento('Contrato de honorários.pdf', pdfDiario([['CONTRATO DE HONORARIOS', 'Partes: Marcos Pereira e Andrade & Lima.']]), 'application/pdf');
    const assinantes = [{ nome: 'Marcos Pereira', email: 'marcos@exemplo.com' }, { nome: 'Helena Andrade', telefone: '(34) 99999-0000' }];
    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, helena)).corpo.message).toMatch(/Configure a ZapSign/);
    expect((await amb.req('GET', '/assinaturas/config', undefined, luisa)).corpo).toMatchObject({ ligada: false, zapsign: false });
    expect((await amb.req('PUT', '/assinaturas/config', { token: amb.zapsignToken }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/assinaturas/config', { token: 'curto' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/assinaturas/config', { token: amb.zapsignToken, ambiente: 'sandbox' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/assinaturas/config', undefined, luisa)).corpo).toMatchObject({ ligada: true, zapsign: false });
    expect((await amb.req('GET', '/assinaturas/config', undefined, helena)).corpo).toMatchObject({ zapsign: true, final: '6789', ambiente: 'sandbox' });
    expect((await amb.req('POST', '/assinaturas/testar', {}, helena)).status).toBe(200);

    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: [{ nome: 'Sem Contato' }] }, helena)).status).toBe(400);
    const envio = await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, luisa);
    expect(envio.status).toBe(201);
    expect(envio.corpo).toMatchObject({ provedor: 'zapsign', status: 'pendente', documento: 'Contrato de honorários.pdf' });
    expect(envio.corpo.signatarios[0]).toMatchObject({ nome: 'Marcos Pereira', email: 'marcos@exemplo.com', status: 'aguardando', link: expect.stringContaining('zapsign') });
    const remoto = [...amb.zapsignDocs.values()].at(-1)!;
    expect(remoto.external_id).toBe(contrato);
    expect(remoto.signers[1]).toMatchObject({ name: 'Helena Andrade', phone_number: '34999990000' });
    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, helena)).status).toBe(400);

    // Assinaram: a consulta traz o PDF assinado para os documentos do processo.
    amb.arquivos.set('/zap/assinado.pdf', { tipo: 'application/pdf', corpo: pdfDiario([['CONTRATO DE HONORARIOS - ASSINADO']]) });
    Object.assign(remoto, { status: 'signed', signed_file: `${amb.siteFalso}/zap/assinado.pdf` });
    for (const s of remoto.signers) Object.assign(s, { status: 'signed', signed_at: '2026-12-03T12:00:00Z' });
    const pronta = (await amb.req('POST', `/assinaturas/${envio.corpo.id}/atualizar`, {}, helena)).corpo;
    expect(pronta).toMatchObject({ status: 'assinado', documento_assinado_id: expect.any(String) });
    expect(pronta.signatarios.every((s: { status: string }) => s.status === 'assinou')).toBe(true);
    expect((await arquivo(pronta.documento_assinado_id)).dados.toString('latin1')).toContain('ASSINADO');
    expect((await amb.req('POST', `/assinaturas/${envio.corpo.id}/cancelar`, {}, helena)).status).toBe(400);

    // Word não vai para assinatura; cancelar um envio pendente; registrar assinatura feita fora.
    const word = await novoDocumento('Contrato.docx', Buffer.from('PK\x03\x04 docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect((await amb.req('POST', `/documentos/${word}/assinatura`, { signatarios: assinantes }, helena)).corpo.message).toMatch(/precisa estar em PDF/);
    const outro = await novoDocumento('Aditivo.pdf', pdfDiario([['ADITIVO']]), 'application/pdf');
    const env2 = await amb.req('POST', `/documentos/${outro}/assinatura`, { signatarios: assinantes }, helena);
    expect((await amb.req('POST', `/assinaturas/${env2.corpo.id}/cancelar`, {}, helena)).corpo).toMatchObject({ status: 'cancelado' });
    expect([...amb.zapsignDocs.values()].at(-1)!.status).toBe('deleted');
    const manual = await amb.req('POST', `/documentos/${word}/assinatura/manual`, { assinadoEm: '2026-12-01', arquivoBase64: pdfDiario([['ASSINADO NO PAPEL']]).toString('base64') }, helena);
    expect(manual.corpo).toMatchObject({ provedor: 'manual', status: 'assinado' });
    const assinadas = (await amb.req('GET', '/assinaturas?status=assinado', undefined, helena)).corpo as { documento_id: string }[];
    expect(assinadas.map((a) => a.documento_id)).toEqual(expect.arrayContaining([contrato, word]));
    expect((await amb.req('GET', `/documentos/${contrato}/assinaturas`, undefined, helena)).corpo).toHaveLength(1);
  });
});

describe('OCR, portal do cliente e celular', () => {
  const marcos = '5c1ad000-0000-4000-8000-00000000c002';
  const fixture = (nome: string) => readFileSync(join(import.meta.dirname, 'fixtures', nome));
  const novoDoc = async (dados: Buffer, nome: string, mime: string, onde: Record<string, string> = { processoId: DEMO.procMarcos }) =>
    (await amb.req('POST', '/documentos', { ...onde, tipo: 'documento_cliente', descricao: nome, arquivoNome: nome, mime, arquivoBase64: dados.toString('base64') }, helena)).corpo.id as string;
  const esperar = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 60_000): Promise<T> => {
    const fim = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > fim) throw new Error('tempo esgotado');
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  it('OCR: imagem e PDF escaneado entram na busca pelo texto reconhecido', async () => {
    const img = await novoDoc(fixture('ocr-teste.png'), 'contrato-foto.png', 'image/png');
    const pdf = await novoDoc(pdfComImagem(fixture('ocr-teste.jpg'), 1400, 420), 'contrato-escaneado.pdf', 'application/pdf');
    const achados = await esperar(async () => {
      const r = (await amb.req('GET', '/documentos/busca?q=clausula exito', undefined, helena)).corpo.resultados as { id: string; texto_status: string }[];
      return [img, pdf].every((id) => r.some((x) => x.id === id && x.texto_status === 'ocr')) ? r : null;
    }, 90_000);
    expect(achados.length).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('portal do cliente: link com validade, só os processos e documentos marcados, revogação', async () => {
    expect((await amb.req('POST', `/clientes/${DEMO.luisa}/portal`, {}, helena)).status).toBe(404);
    const contraria = (await amb.req('POST', '/contatos', { nome: 'Parte Contrária do Portal', categorias: ['parte_contraria'] }, helena)).corpo.id;
    if (contraria) expect((await amb.req('POST', `/clientes/${contraria}/portal`, {}, helena)).status).toBe(400);
    const g = await amb.req('POST', `/clientes/${marcos}/portal`, { validadeDias: 30 }, luisa);
    expect(g.status).toBe(201);
    expect(g.corpo.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const token = g.corpo.token as string;

    const v = (await amb.req('GET', `/portal/${token}`)).corpo;
    expect(v.cliente).toBe('Marcos Pereira');
    const numero = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.numero_cnj;
    expect(v.processos.map((p: { numero_cnj: string }) => p.numero_cnj)).toContain(numero);
    expect(JSON.stringify(v)).not.toMatch(/prazo|honor|lancamento|valor_causa/i);

    const doc = await novoDoc(pdfDiario([['SENTENCA PARA O CLIENTE']]), 'sentenca.pdf', 'application/pdf');
    const interno = await novoDoc(pdfDiario([['ESTRATEGIA INTERNA']]), 'estrategia.pdf', 'application/pdf');
    const outroCliente = await novoDoc(pdfDiario([['DE OUTRO CLIENTE']]), 'outro.pdf', 'application/pdf', { processoId: DEMO.procHorizonte });
    expect((await amb.req('PATCH', `/documentos/${doc}/compartilhar`, { compartilhar: true }, helena)).status).toBe(200);
    expect((await amb.req('PATCH', `/documentos/${outroCliente}/compartilhar`, { compartilhar: true }, helena)).status).toBe(200);
    const docs = (await amb.req('GET', `/portal/${token}`)).corpo.documentos as { id: string }[];
    expect(docs.map((d) => d.id)).toEqual([doc]);
    const baixado = await fetch(`${amb.api}/portal/${token}/documentos/${doc}`);
    expect(baixado.status).toBe(200);
    expect(Buffer.from(await baixado.arrayBuffer()).toString('latin1')).toContain('SENTENCA');
    expect((await fetch(`${amb.api}/portal/${token}/documentos/${interno}`)).status).toBe(404);
    expect((await fetch(`${amb.api}/portal/${token}/documentos/${outroCliente}`)).status).toBe(404);

    const links = (await amb.req('GET', `/clientes/${marcos}/portal`, undefined, helena)).corpo;
    expect(links[0]).toMatchObject({ valido: true, acessos: 2 });
    expect(JSON.stringify(links)).not.toContain(token);
    expect((await amb.req('POST', `/portal-acessos/${g.corpo.id}/revogar`, {}, helena)).status).toBe(200);
    expect((await amb.req('GET', `/portal/${token}`)).status).toBe(404);
    expect((await amb.req('GET', '/portal/curto')).status).toBe(404);
  });

  it('celular: inscreve o aparelho, testa, avisa os alertas e apaga a inscrição que morreu', async () => {
    const chave = (await amb.req('GET', '/push/chave', undefined, helena)).corpo.chave as string;
    expect(Buffer.from(chave, 'base64url')).toHaveLength(65);
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
    expect((await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: 'nada', keys } }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/push/testar', {}, helena)).status).toBe(400);
    const r = await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: `${amb.siteFalso}/push/celular-helena`, keys }, aparelho: 'Android' }, helena);
    expect(r.status).toBe(201);
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(1);
    expect((await amb.req('GET', '/push/aparelhos', undefined, rafael)).corpo).toHaveLength(0);

    const antes = amb.pushRecebidos.length;
    expect((await amb.req('POST', '/push/testar', {}, helena)).corpo).toEqual({ enviados: 1, removidos: 0 });
    const recebido = amb.pushRecebidos[antes]!;
    expect(recebido.caminho).toBe('/push/celular-helena');
    expect(String(recebido.cabecalhos.authorization)).toMatch(/^vapid t=/);
    expect(recebido.cabecalhos['content-encoding']).toBe('aes128gcm');

    // Intimação nova para a OAB da Helena vira alerta, e o alerta vai para o celular.
    amb.djenItens = [{ id: 993001, numero_processo: cnj(9301), data_disponibilizacao: '2026-12-02', texto: 'Intimação para o celular.' }];
    const oab = await amb.req('POST', '/oabs', { numero: '77331', uf: 'MG', nomeAdvogado: 'Helena celular', usuarioId: DEMO.helena }, helena);
    await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena);
    await esperar(async () => amb.pushRecebidos.length > antes + 1, 20_000);

    await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: `${amb.siteFalso}/push/morto`, keys } }, helena);
    expect((await amb.req('POST', '/push/testar', {}, helena)).corpo).toMatchObject({ removidos: 1 });
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(1);
    await amb.req('DELETE', '/push/inscrever', { endpoint: `${amb.siteFalso}/push/celular-helena` }, helena);
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(0);
  });
});

describe('servidor e dados (infraestrutura)', () => {
  const fs = () => import('node:fs');
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };

  it('saúde do servidor: rotinas registradas, filas, disco e banco; só a gestão vê', async () => {
    const s = await esperarAte(async () => (await amb.req('GET', '/servidor/saude', undefined, helena)).corpo,
      (c) => c.rotinas?.some((r: { nome: string; ok: boolean }) => r.nome === 'prazos' && r.ok));
    expect(s.disco.total).toBeGreaterThan(0);
    expect(s.banco.tamanho).toBeGreaterThan(0);
    expect(s.banco.tipo).toBe(process.env.SCIADV_TESTE_POSTGRES_URL ? 'postgres' : 'embutido');
    expect(Object.keys(s.filas)).toEqual(expect.arrayContaining(['texto', 'ocr', 'push', 'cobrancas']));
    expect(s.rotinas.map((r: { nome: string }) => r.nome)).toEqual(expect.arrayContaining(['prazos', 'captura_djen', 'verificacoes']));
    expect(s.rotinas.find((r: { nome: string }) => r.nome === 'prazos').rotulo).toBe('Alertas de prazo e escalonamento');
    expect(s.compactados.aposAnos).toBe(5);
    expect((await amb.req('GET', '/servidor/saude', undefined, rafael)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/saude', undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: 'x' }, rafael)).status).toBe(403);
  });

  it('limites de tentativas ficam no banco (valem depois de reiniciar a API)', async () => {
    for (let i = 0; i < 5; i++) expect((await amb.req('POST', '/auth/entrar', { email: 'ninguem@infra.test', senha: 'x' })).status).toBe(401);
    const r = await amb.req('POST', '/auth/entrar', { email: 'NINGUEM@infra.test', senha: 'x' });
    expect(r.status).toBe(429);
    expect(r.corpo.message).toMatch(/Tente de novo em 5 minuto/);
    // O portal recusa link inválido e conta a tentativa no mesmo lugar.
    expect((await amb.req('GET', '/portal/curto')).status).toBe(404);
  });

  it('avisos: backup com falha e teste de restauração com falha viram alerta para a sócia; frequência do backup', async () => {
    const { writeFileSync, rmSync, readFileSync } = await fs();
    const { join } = await import('node:path');
    writeFileSync(join(amb.pastaBackups, 'situacao.json'), JSON.stringify({ em: new Date().toISOString(), erro: 'Sem espaço no disco' }));
    writeFileSync(join(amb.pastaBackups, 'teste-restauracao.json'), JSON.stringify({ em: new Date().toISOString(), arquivo: 'sciadv-x.tar.gz', ok: false, erro: 'arquivo danificado' }));
    const v = await amb.req('POST', '/servidor/verificar', {}, helena);
    expect(v.status).toBe(200);
    expect(v.corpo.avisos).toEqual(expect.arrayContaining(['backup_falhou', 'teste_restauracao']));
    const tipos = (await alertasDe(helena)).map((a) => a.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['backup_falhou', 'teste_restauracao']));
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'backup_falhou')).toBe(false);
    // Repetir não duplica o aviso.
    await amb.req('POST', '/servidor/verificar', {}, helena);
    expect((await alertasDe(helena)).filter((a) => a.tipo === 'backup_falhou').length).toBe(1);
    rmSync(join(amb.pastaBackups, 'situacao.json'));

    const saude = (await amb.req('GET', '/servidor/saude', undefined, helena)).corpo;
    expect(saude.backup.teste).toMatchObject({ ok: false, erro: 'arquivo danificado' });
    expect((await amb.req('POST', '/servidor/teste-restauracao', {}, rafael)).status).toBe(202);
    expect(readFileSync(join(amb.pastaBackups, 'pedido-teste-restauracao'), 'utf8')).toMatch(/^\d{4}-/);
    rmSync(join(amb.pastaBackups, 'teste-restauracao.json'));

    expect((await amb.req('PUT', '/backups/agenda', { horas: 6 }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/backups/agenda', { horas: 5 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/backups/agenda', { horas: 6 }, helena)).corpo).toEqual({ horas: 6 });
    expect((await amb.req('GET', '/backups', undefined, helena)).corpo.intervaloHoras).toBe(6);
  });

  it('cópia externa numa pasta: cifrada com a senha, banco, documentos e chave; senha errada não abre; traz de volta', async () => {
    const { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = await fs();
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { abrirIndice, decifrarCopia } = await import('../src/backups/formato-copia.js');
    const destino = mkdtempSync(join(tmpdir(), 'sciadv-copia-'));
    const nome = 'sciadv-2026-12-01-030405.tar.gz';
    const conteudo = Buffer.concat([Buffer.from('CONTEUDO-DO-BANCO '), randomBytes(5000)]);
    writeFileSync(join(amb.pastaBackups, nome), conteudo);

    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'curta' }, helena)).corpo.message).toMatch(/12 caracteres/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: join(destino, 'nao-existe'), senha: 'senha-da-copia-123' }, helena)).corpo.message).toMatch(/não existe/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-123' }, helena)).status).toBe(200);
    const c = await esperarAte(async () => (await amb.req('GET', '/servidor/copia-externa', undefined, rafael)).corpo,
      (x) => x.situacao?.ok && x.situacao?.ultimoBanco === nome && !x.situacao?.pendentes);
    expect(c).toMatchObject({ configurada: true, ativo: true, destino: { tipo: 'pasta', pasta: destino } });
    expect(c.situacao.documentosEnviados).toBeGreaterThan(0);
    expect(c.situacao.verificacao).toMatchObject({ ok: true, arquivo: nome });
    expect(JSON.stringify(c)).not.toMatch(/senha-da-copia/);

    // No destino: tudo cifrado; com a senha, volta igual.
    const banco = readFileSync(join(destino, 'banco', `${nome}.cop`));
    expect(banco.includes(Buffer.from('CONTEUDO-DO-BANCO'))).toBe(false);
    const indice = JSON.parse(readFileSync(join(destino, 'sciadv-copia.json'), 'utf8'));
    expect(await abrirIndice(indice, 'senha-errada-qualquer')).toBeNull();
    const chave = (await abrirIndice(indice, 'senha-da-copia-123'))!;
    expect(decifrarCopia(chave, banco).equals(conteudo)).toBe(true);
    expect(decifrarCopia(chave, readFileSync(join(destino, 'chave-anexos.cop'))).length).toBe(32);
    expect(readdirSync(join(destino, 'arquivos'), { recursive: true }).some((n) => String(n).endsWith('.cop'))).toBe(true);

    // Outro computador com a senha errada não consegue usar o mesmo destino.
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'outra-senha-errada' }, helena)).corpo.message).toMatch(/senha não confere/);

    // Trazer de volta: o backup vem como "-externo" e a restauração fica agendada.
    rmSync(join(amb.pastaBackups, nome));
    const lista = (await amb.req('POST', '/servidor/copia-externa/listar', { usarSalvo: true }, helena)).corpo;
    expect(lista.copias.map((x: { nome: string }) => x.nome)).toContain(nome);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'não' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'RESTAURAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'RESTAURAR' }, helena)).status).toBe(202);
    const t = await esperarAte(async () => (await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo.trazer, (x) => x?.concluidoEm);
    expect(t).toMatchObject({ ok: true, arquivo: 'sciadv-2026-12-01-030405-externo.tar.gz', chaveImportada: false });
    expect(readFileSync(join(amb.pastaBackups, 'sciadv-2026-12-01-030405-externo.tar.gz')).equals(conteudo)).toBe(true);
    expect(JSON.parse(readFileSync(join(amb.pastaBackups, 'restaurar.json'), 'utf8'))).toMatchObject({ arquivo: 'sciadv-2026-12-01-030405-externo.tar.gz', externo: true });
    const b = (await amb.req('GET', '/backups', undefined, helena)).corpo.backups;
    expect(b.find((x: { nome: string }) => x.nome.endsWith('-externo.tar.gz'))).toMatchObject({ externo: true });
    expect((await amb.req('POST', '/backups/restaurar/cancelar', {}, helena)).status).toBe(200);
    expect(existsSync(join(amb.pastaBackups, 'chave-anexos.importar'))).toBe(false);

    expect((await amb.req('DELETE', '/servidor/copia-externa', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo.ativo).toBe(false);
  }, 90_000);

  it('cópia externa num S3: assinatura conferida, só as N mais recentes ficam, segredo errado é recusado', async () => {
    const { writeFileSync } = await fs();
    const { join } = await import('node:path');
    const s3 = { tipo: 's3', endpoint: `http://127.0.0.1:${amb.portaS3}`, regiao: 'sa-east-1', bucket: 'sciadv-copias', prefixo: 'escritorio', chaveAcesso: amb.s3Chave };
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, segredo: 'segredo-errado-123', senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/segredo da chave de acesso incorreto/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, bucket: 'nao-existe', segredo: amb.s3Segredo, senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/bucket não existe/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, endpoint: 'http://exemplo.com', segredo: amb.s3Segredo, senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/https/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, segredo: amb.s3Segredo, senha: 'senha-da-copia-456', manter: 3 }, helena)).status).toBe(200);
    for (let i = 1; i <= 4; i++) {
      writeFileSync(join(amb.pastaBackups, `sciadv-2026-12-1${i}-010000.tar.gz`), `banco ${i}`);
      const r = await amb.req('POST', '/servidor/copia-externa/agora', {}, helena);
      expect(r.corpo).toMatchObject({ ok: true, ultimoBanco: `sciadv-2026-12-1${i}-010000.tar.gz` });
    }
    const bancos = [...amb.s3Objetos.keys()].filter((k) => k.startsWith('sciadv-copias/escritorio/banco/')).sort();
    expect(bancos).toEqual([2, 3, 4].map((i) => `sciadv-copias/escritorio/banco/sciadv-2026-12-1${i}-010000.tar.gz.cop`));
    expect(amb.s3Objetos.has('sciadv-copias/escritorio/sciadv-copia.json')).toBe(true);
    // Sem o segredo no formulário, mantém o guardado (e a senha também).
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, manter: 5 }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo).toMatchObject({ manter: 5, destino: { tipo: 's3', temSegredo: true } });
    expect((await amb.req('DELETE', '/servidor/copia-externa', undefined, helena)).status).toBe(200);
  });

  it('anexos no S3: envia, libera a pasta local, abre pelo S3 e, desligado, traz de volta', async () => {
    const { readdirSync, utimesSync, existsSync, statSync } = await fs();
    const { join } = await import('node:path');
    const pasta = join(import.meta.dirname, '.arquivos');
    const listar = () => new Set(readdirSync(pasta, { recursive: true }).map(String).filter((n) => !n.startsWith('.') && statSync(join(pasta, n)).isFile()));
    const antes = listar();
    const conteudo = Buffer.from('%PDF-1.4 anexo que vai para o S3');
    const doc = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'outro', arquivoNome: 's3.pdf', mime: 'application/pdf', arquivoBase64: conteudo.toString('base64') }, luisa);
    expect(doc.status).toBe(201);
    const novo = [...listar()].find((n) => !antes.has(n))!;
    expect(novo).toBeTruthy();

    const s3 = { endpoint: `http://127.0.0.1:${amb.portaS3}`, regiao: 'auto', bucket: 'sciadv-anexos', chaveAcesso: amb.s3Chave, segredo: amb.s3Segredo };
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 1 }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 0 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 1 }, helena)).status).toBe(200);
    const r = await esperarAte(async () => (await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena)).corpo, (x) => x?.ok && x.pendentes === 0);
    expect(r.naNuvem).toBeGreaterThan(0);
    const chaveS3 = `sciadv-anexos/anexos/${novo.split(/[\\/]/).join('/')}`;
    expect(amb.s3Objetos.get(chaveS3)?.subarray(0, 8).toString()).toBe('SCIAENC1');

    // Arquivo "antigo": sai da pasta local e continua abrindo, agora pelo S3.
    const velho = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    utimesSync(join(pasta, novo), velho, velho);
    await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena);
    expect(existsSync(join(pasta, novo))).toBe(false);
    const baixado = await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(baixado.status).toBe(200);
    expect(Buffer.from(await baixado.arrayBuffer()).equals(conteudo)).toBe(true);
    expect((await amb.req('DELETE', '/servidor/anexos-nuvem', undefined, helena)).corpo.message).toMatch(/só estão no S3/);

    // Desligado: traz de volta para a pasta tudo o que só estava no S3.
    expect((await amb.req('POST', '/servidor/anexos-nuvem/desligar', {}, helena)).status).toBe(200);
    const volta = await esperarAte(async () => (await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena)).corpo, (x) => x?.ok && x.soNaNuvem === 0);
    expect(volta.soNaNuvem).toBe(0);
    expect(existsSync(join(pasta, novo))).toBe(true);
    expect((await amb.req('DELETE', '/servidor/anexos-nuvem', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/anexos-nuvem', undefined, helena)).corpo.configurada).toBe(false);
  }, 90_000);

  it('dados antigos: compacta os andamentos de processo encerrado há anos; a ficha mostra; reativar desfaz', async () => {
    const numero = cnj(9701);
    amb.datajudProcessos.set(numero, [{
      grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, assuntos: [], orgaoJulgador: { codigo: 1, nome: '1ª Vara' },
      movimentos: [
        { codigo: 26, nome: 'Distribuição', dataHora: '2015-03-02T10:00:00.000Z' },
        { codigo: 11010, nome: 'Mero expediente', dataHora: '2016-03-10T14:00:00.000Z' },
        { codigo: 246, nome: 'Arquivamento definitivo', dataHora: '2018-06-01T15:30:00.000Z' },
      ],
    }]);
    const p = await amb.req('POST', '/processos', { numeroCnj: numero, cliente: 'Cliente Antigo' }, helena);
    expect(p.status).toBe(201);
    const ficha = async () => (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo;
    await esperarAte(ficha, (f) => f.andamentos?.length === 3);
    expect((await amb.req('POST', `/processos/${p.corpo.id}/encerrar`, { resultado: 'procedente', encerradoEm: '2018-06-01' }, helena)).status).toBe(200);

    expect((await amb.req('POST', '/servidor/compactacao/agora', {}, rafael)).status).toBe(403);
    const r = await amb.req('POST', '/servidor/compactacao/agora', {}, helena);
    expect(r.corpo.processos).toBeGreaterThanOrEqual(1);
    const f = await ficha();
    expect(f.andamentos_compactados).toBe(3);
    expect(f.andamentos.map((a: { descricao: string }) => a.descricao)).toEqual(['Arquivamento definitivo', 'Mero expediente', 'Distribuição']);
    expect((await amb.req('GET', '/servidor/saude', undefined, helena)).corpo.compactados.andamentos).toBeGreaterThanOrEqual(3);

    expect((await amb.req('POST', `/processos/${p.corpo.id}/reativar`, {}, helena)).status).toBe(200);
    const depois = await ficha();
    expect(depois.andamentos_compactados).toBeNull();
    expect(depois.andamentos).toHaveLength(3);

    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 'nunca' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 'nunca' }, helena)).corpo).toEqual({ anos: null });
    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 5 }, helena)).corpo).toEqual({ anos: 5 });
  });
});
