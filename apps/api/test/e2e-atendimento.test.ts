import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

// Atendimento e captação (backlog 301 a 320): a caixa de atendimento com o WhatsApp oficial, a
// triagem, o tempo de primeira resposta, o rodízio, a proposta de honorários pelo link, a
// avaliação do atendimento, o parceiro que indica e a conferência da publicidade.
prepararAmbiente('atendimento');

const NUMERO = '5531988887777';
let caminho = '';
let conversa = '';
let oportunidade = '';
let pessoaLead = '';
let atendenteDoLead = '';

const assinar = (corpo: string) => `sha256=${createHmac('sha256', 'segredo-atendimento-e2e').update(corpo).digest('hex')}`;

/** Espera a rotina do atendimento fazer o que tem de fazer (o vigia roda a cada 1,5 s nos testes). */
async function esperar(condicao: () => Promise<boolean>, oQue: string, limiteMs = 30_000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (await condicao()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Esperei demais por ${oQue}.`);
}

/** O dia de hoje no fuso do escritório, para montar um horário de atendimento que não seja agora. */
const diaDeHoje = () => new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())).getUTCDay();

async function receber(texto: string, de = NUMERO, id = `wamid.${Math.random().toString(36).slice(2)}`) {
  const corpo = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id, from: de, type: 'text', text: { body: texto } }] } }] }] });
  const r = await fetch(`${amb.api}${caminho}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(corpo) }, body: corpo,
  });
  return (await r.json()) as { recebidas: number };
}

describe('caixa de atendimento (301, 302, 307)', () => {
  it('número desconhecido vira contato, oportunidade e conversa na caixa', async () => {
    await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' }, helena);
    caminho = (await amb.req('PUT', '/whatsapp/recebimento', { appSecret: 'segredo-atendimento-e2e', verifyToken: 'verificacao-atendimento-123' }, helena)).corpo.caminho;
    expect(await receber('Bom dia, fui demitido sem justa causa e queria saber meus direitos')).toEqual({ recebidas: 1 });
    // A mesma mensagem reenviada pela Meta não entra duas vezes.
    const caixa = (await amb.req('GET', '/atendimento', undefined, helena)).corpo;
    const item = caixa.itens.find((i: { pessoa: string }) => i.pessoa.includes('88887777'));
    expect(item).toMatchObject({ canal: 'whatsapp', estado: 'aberta', eh_cliente: false, assunto: 'Primeiro contato', mensagens: 1, nao_lidas: 1 });
    expect(item.oportunidade).toBe('Contato pelo WhatsApp');
    conversa = item.id;
    oportunidade = item.oportunidade_id;
    pessoaLead = item.pessoa_id;
    expect(caixa.resumo.abertas).toBeGreaterThanOrEqual(1);
    // O funil já mostra o lead, com a origem registrada.
    const funil = (await amb.req('GET', '/funil', undefined, helena)).corpo;
    expect(funil.itens.find((o: { id: string }) => o.id === oportunidade)).toMatchObject({ etapa: 'lead', titulo: 'Contato pelo WhatsApp' });
  });

  it('abrir a conversa mostra as mensagens, marca como lida e responder volta pelo WhatsApp', async () => {
    const aberta = (await amb.req('GET', `/atendimento/${conversa}`, undefined, helena)).corpo;
    expect(aberta.mensagens).toHaveLength(1);
    expect(aberta.mensagens[0]).toMatchObject({ direcao: 'entrada', canal: 'whatsapp' });
    expect(aberta.conversa.primeira_em).toBeTruthy();
    expect(aberta.conversa.primeira_resposta_em).toBeNull();
    const antes = amb.whatsappMensagens.length;
    expect((await amb.req('POST', `/atendimento/${conversa}/responder`, { texto: 'Bom dia! Vamos analisar o seu caso.' }, luisa)).corpo.resultado)
      .toEqual([{ canal: 'whatsapp', ok: true }]);
    expect(amb.whatsappMensagens.slice(antes)[0]!.corpo).toMatchObject({ type: 'text', to: NUMERO });
    const depois = (await amb.req('GET', `/atendimento/${conversa}`, undefined, helena)).corpo;
    expect(depois.conversa.estado).toBe('aguardando');
    expect(depois.conversa.primeira_resposta_em).toBeTruthy();
    expect(depois.conversa.atendente).toBe('Luísa Martins');
    expect(depois.mensagens.map((m: { direcao: string }) => m.direcao)).toEqual(['entrada', 'saida']);
    expect(depois.mensagens[1]!.autor).toBe('Luísa Martins');
  });

  it('a mesma pessoa continua na mesma conversa, e o relatório mede a primeira resposta', async () => {
    await receber('Obrigado! Trabalhei 3 anos lá.');
    const caixa = (await amb.req('GET', '/atendimento?estado=aberta', undefined, helena)).corpo;
    expect(caixa.itens.filter((i: { pessoa_id: string }) => i.pessoa_id === pessoaLead)).toHaveLength(1);
    const rel = (await amb.req('GET', '/atendimento/relatorio/resposta', undefined, helena)).corpo;
    const whats = rel.porCanal.find((c: { canal: string }) => c.canal === 'whatsapp');
    expect(whats).toMatchObject({ conversas: expect.any(Number), respondidas: expect.any(Number) });
    expect(whats.respondidas).toBeGreaterThanOrEqual(1);
    expect(whats.mediana_min).toBeGreaterThanOrEqual(0);
    expect(rel.meta).toBe(60);
    expect(rel.porPessoa.find((p: { nome: string }) => p.nome === 'Luísa Martins')).toBeTruthy();
  });

  it('assumir, resolver e reabrir a conversa', async () => {
    expect((await amb.req('PATCH', `/atendimento/${conversa}`, { atendenteId: DEMO.helena }, helena)).status).toBe(200);
    expect((await amb.req('PATCH', `/atendimento/${conversa}`, { estado: 'resolvida' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/atendimento?estado=resolvida', undefined, helena)).corpo.itens.some((i: { id: string }) => i.id === conversa)).toBe(true);
    // Mensagem nova numa conversa resolvida reabre a mesma conversa.
    await receber('Esqueci de dizer: tenho as conversas no celular.');
    const depois = (await amb.req('GET', `/atendimento/${conversa}`, undefined, helena)).corpo;
    expect(depois.conversa.estado).toBe('aberta');
    expect((await amb.req('PATCH', `/atendimento/${conversa}`, {}, helena)).status).toBe(400);
  });

  it('conversa de telefone: a anotação do que a pessoa disse e a resposta ficam no histórico', async () => {
    const nova = (await amb.req('POST', '/atendimento', { pessoaId: pessoaLead, canal: 'telefone', assunto: 'Ligou pedindo retorno' }, luisa)).corpo;
    expect((await amb.req('POST', `/atendimento/${nova.id}/anotar`, { texto: 'Ligou às 9h perguntando do prazo.' }, luisa)).corpo).toEqual({ ok: true });
    const antes = amb.whatsappMensagens.length;
    expect((await amb.req('POST', `/atendimento/${nova.id}/responder`, { texto: 'Expliquei que o prazo começa na intimação.' }, luisa)).corpo.resultado)
      .toEqual([{ canal: 'telefone', ok: true }]);
    expect(amb.whatsappMensagens).toHaveLength(antes);   // telefone não manda nada para fora
    expect((await amb.req('GET', `/atendimento/${nova.id}`, undefined, luisa)).corpo.mensagens.map((m: { direcao: string }) => m.direcao))
      .toEqual(['entrada', 'saida']);
  });
});

describe('triagem e distribuição (304, 310)', () => {
  it('com a IA ligada, a primeira mensagem do lead vira área, urgência e comarca', async () => {
    await amb.req('PUT', '/ia/config', { chave: 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD', ativo: true }, helena);
    await amb.req('PUT', '/atendimento/config', { triagemIa: true, distribuicao: 'manual', horaInicio: '09:00', horaFim: '18:00' }, helena);
    await receber('Fui demitido sem justa causa em Contagem e não recebi nada', '5531966665555');
    await esperar(async () => {
      const i = (await amb.req('GET', '/atendimento', undefined, helena)).corpo.itens.find((x: { pessoa: string }) => x.pessoa.includes('66665555'));
      return Boolean(i?.triagem);
    }, 'a triagem da IA');
    const item = (await amb.req('GET', '/atendimento', undefined, helena)).corpo.itens.find((x: { pessoa: string }) => x.pessoa.includes('66665555'));
    expect(item.triagem).toMatchObject({ area: 'trabalhista', urgencia: 'alta', comarca: 'Contagem', juridico: true, por: 'ia' });
    expect(item.triagem.resumo).toContain('Demitido sem justa causa');
    // A área sugerida entra na oportunidade, que nasceu sem área.
    expect((await amb.req('GET', '/funil', undefined, helena)).corpo.itens.find((o: { id: string }) => o.id === item.oportunidade_id).area).toBe('trabalhista');
    // Só o texto da conversa vai para a IA, com o nome de quem escreveu.
    const pedidos = amb.anthropic.filter((a) => String((a.corpo as { system?: string }).system ?? '').includes('atendimento de um escritório'));
    expect(pedidos.some((p) => JSON.stringify(p.corpo).includes('Fui demitido sem justa causa'))).toBe(true);
    await amb.req('PUT', '/atendimento/config', { triagemIa: false, distribuicao: 'manual', horaInicio: '09:00', horaFim: '18:00' }, helena);
  });

  it('a triagem conferida por gente entra na conversa e na oportunidade, e a IA não a apaga', async () => {
    expect((await amb.req('PUT', `/atendimento/${conversa}/triagem`, { area: 'trabalhista', urgencia: 'alta', comarca: 'Belo Horizonte', resumo: 'Demissão sem justa causa', doEscritorio: true }, luisa)).status).toBe(200);
    const aberta = (await amb.req('GET', `/atendimento/${conversa}`, undefined, helena)).corpo;
    expect(aberta.conversa.triagem).toMatchObject({ area: 'trabalhista', urgencia: 'alta', comarca: 'Belo Horizonte', por: 'pessoa', do_escritorio: true });

    // O que a pessoa conferiu fica. A rotina da IA roda a cada ciclo do vigia e pode ter escolhido
    // esta conversa antes de alguém abri-la: ao voltar da IA, ela não pode trocar o que a pessoa
    // decidiu por "por: ia" — quem conferiu não seria avisado e não teria como saber.
    await new Promise((ok) => setTimeout(ok, 3500));
    const depois = (await amb.req('GET', `/atendimento/${conversa}`, undefined, helena)).corpo;
    expect(depois.conversa.triagem).toMatchObject({ comarca: 'Belo Horizonte', por: 'pessoa' });
    expect(aberta.conversa.area).toBe('trabalhista');
    // Guardar a triagem já calcula o score do caso (312).
    expect(Number(aberta.conversa.score)).toBeGreaterThan(0);
    expect(aberta.conversa.score_detalhe.pontos.map((p: { rotulo: string }) => p.rotulo)).toEqual(['Êxito na área', 'Valor', 'Duração']);
    expect(['baixa', 'media', 'alta']).toContain(aberta.conversa.score_detalhe.confianca);
  });

  it('o rodízio escolhe quem tem menos conversa aberta e avisa a pessoa', async () => {
    expect((await amb.req('PUT', '/atendimento/config/rodizio', { usuarios: [DEMO.luisa, DEMO.rafael] }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/atendimento/config/rodizio', { usuarios: [DEMO.luisa, DEMO.rafael] }, helena)).corpo).toEqual({ no_rodizio: 2 });
    const antes = (await amb.req('GET', '/atendimento/config/proximo', undefined, helena)).corpo;
    expect(antes.candidatos.map((c: { nome: string }) => c.nome).sort()).toEqual(['Luísa Martins', 'Rafael Costa']);
    // Quem tem menos conversa aberta é o próximo, e a tela mostra isso antes de ligar o rodízio.
    const menos = [...antes.candidatos].sort((a: { abertos: number }, b: { abertos: number }) => a.abertos - b.abertos)[0];
    expect(antes.proximo.id).toBe(menos.id);
    expect((await amb.req('PUT', '/atendimento/config', { distribuicao: 'rodizio', metaRespostaMin: 5, horaInicio: '09:00', horaFim: '18:00' }, helena)).corpo).toEqual({ ok: true });
    await receber('Oi, vi o anúncio de vocês sobre revisão de aposentadoria', '5531955554444');
    // Os leads que chegaram sem dono ganham um dos dois do rodízio, e ninguém de fora dele.
    const leads = async () => ((await amb.req('GET', '/atendimento', undefined, helena)).corpo.itens as { pessoa: string; atendente_id: string | null }[])
      .filter((i) => i.pessoa.includes('55554444') || i.pessoa.includes('66665555'));
    await esperar(async () => {
      const l = await leads();
      return l.length === 2 && l.every((i) => i.atendente_id);
    }, 'o rodízio distribuir os leads novos');
    const distribuidas = await leads();
    expect(distribuidas.every((i) => [DEMO.luisa, DEMO.rafael].includes(i.atendente_id!))).toBe(true);
    // Dois leads, duas pessoas: o rodízio não empilha os dois na mesma.
    expect(new Set(distribuidas.map((i) => i.atendente_id)).size).toBe(2);
    const dono = distribuidas.find((i) => i.pessoa.includes('55554444'))!.atendente_id;
    atendenteDoLead = dono === DEMO.rafael ? rafael : luisa;
    expect((await alertasDe(atendenteDoLead)).some((a) => a.tipo === 'lead_distribuido')).toBe(true);
  });

  it('a demora na primeira resposta avisa quem está atendendo', async () => {
    // Nos testes a meta conta em segundos (SCIADV_ATENDIMENTO_TESTE): 5 segundos sem resposta.
    const cv = (await amb.req('GET', '/atendimento', undefined, helena)).corpo.itens.find((i: { pessoa: string }) => i.pessoa.includes('55554444'));
    await esperar(async () => (await alertasDe(atendenteDoLead)).some((a) => a.tipo === 'atendimento_demora'),
      'o aviso de demora na primeira resposta');
    const item = (await amb.req('GET', '/atendimento', undefined, helena)).corpo.itens.find((i: { id: string }) => i.id === cv.id);
    expect(item.resposta_atrasada).toBe(true);
    const rel = (await amb.req('GET', '/atendimento/relatorio/resposta', undefined, helena)).corpo;
    expect(rel.porPessoa.reduce((s: number, p: { atrasadas: number }) => s + p.atrasadas, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe('modelo aprovado da Meta (303)', () => {
  it('cadastra o modelo, confere os campos e envia fora da janela de 24 horas', async () => {
    expect((await amb.req('POST', '/atendimento/modelos', { nome: 'retomada_lead', rotulo: 'Retomada do lead', corpo: 'Olá {{1}}, ainda podemos ajudar no seu caso? {{2}}', campos: ['cliente'], uso: 'retomada' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/atendimento/modelos', { nome: 'Retomada Lead', rotulo: 'x', corpo: 'Olá {{1}}', campos: ['cliente'] }, helena)).status).toBe(400);
    const m = (await amb.req('POST', '/atendimento/modelos', {
      nome: 'retomada_lead', rotulo: 'Retomada do lead', corpo: 'Olá {{1}}, ainda podemos ajudar no seu caso? Responda esta mensagem. {{2}}',
      campos: ['cliente', 'escritorio'], uso: 'retomada',
    }, helena)).corpo;
    expect((await amb.req('POST', `/atendimento/modelos/${m.id}/previa`, { parametros: ['Marcos', 'Silva Advocacia'] }, helena)).corpo.texto)
      .toBe('Olá Marcos, ainda podemos ajudar no seu caso? Responda esta mensagem. Silva Advocacia');
    // O envio por modelo é o caminho de fora da janela de 24 horas: vai sempre como "template",
    // com os campos preenchidos pelo sistema, e não como texto livre.
    const antes = amb.whatsappMensagens.length;
    const r = (await amb.req('POST', `/atendimento/${conversa}/modelo`, { modeloId: m.id }, luisa)).corpo;
    const enviado = amb.whatsappMensagens.slice(antes)[0]!.corpo as { type: string; template: { name: string; components: { parameters: { text: string }[] }[] } };
    expect(enviado.type).toBe('template');
    expect(enviado.template.name).toBe('retomada_lead');
    expect(enviado.template.components[0]!.parameters.map((p) => p.text)).toEqual([expect.stringContaining('Contato do WhatsApp'), 'Andrade & Lima Advogados (demonstração)']);
    expect(r.texto).toContain('ainda podemos ajudar');
    // O texto do modelo preenchido fica no histórico da conversa.
    expect((await amb.req('GET', `/atendimento/${conversa}`, undefined, luisa)).corpo.mensagens.at(-1)).toMatchObject({ direcao: 'saida', texto: r.texto });
    expect((await amb.req('PATCH', `/atendimento/modelos/${m.id}`, { ativo: false }, helena)).status).toBe(200);
    expect((await amb.req('POST', `/atendimento/${conversa}/modelo`, { modeloId: m.id }, luisa)).status).toBe(400);
  });
});

describe('proposta de honorários (313, 308, 309, 319)', () => {
  let proposta = '';
  let link = '';

  it('a proposta tem de uma a três opções e validade no futuro', async () => {
    expect((await amb.req('POST', '/captacao/propostas', { oportunidadeId: oportunidade, validade: '2020-01-01', opcoes: [{ nome: 'A', entrada: 1000 }] }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/captacao/propostas', { oportunidadeId: oportunidade, validade: '2027-06-30', opcoes: [] }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/captacao/propostas', { oportunidadeId: oportunidade, validade: '2027-06-30', opcoes: [{ nome: 'Vazia' }] }, luisa)).status).toBe(400);
    proposta = (await amb.req('POST', '/captacao/propostas', {
      oportunidadeId: oportunidade, validade: '2027-06-30',
      opcoes: [
        { nome: 'Só êxito', descricao: 'Sem entrada', exitoPct: 30 },
        { nome: 'Entrada e parcelas', entrada: 1000, parcelas: 5, valorParcela: 400 },
      ],
    }, luisa)).corpo.id;
    expect((await amb.req('GET', '/captacao/propostas', undefined, luisa)).corpo.itens[0]).toMatchObject({ id: proposta, estado: 'rascunho' });
  });

  it('enviada pelo WhatsApp, o cliente abre o link sem login e aceita uma opção', async () => {
    const antes = amb.whatsappMensagens.length;
    const r = (await amb.req('POST', `/captacao/propostas/${proposta}/enviar`, { canal: 'whatsapp' }, luisa)).corpo;
    link = r.link;
    expect(link).toMatch(/\/proposta\/[A-Za-z0-9_-]{40,}$/);
    expect((amb.whatsappMensagens.slice(antes)[0]!.corpo as { text?: { body: string } }).text?.body ?? JSON.stringify(amb.whatsappMensagens.slice(antes)[0]!.corpo)).toContain(link);
    // A oportunidade andou para "proposta".
    expect((await amb.req('GET', '/funil', undefined, helena)).corpo.itens.find((o: { id: string }) => o.id === oportunidade).etapa).toBe('proposta');
    const token = link.split('/').at(-1)!;
    const publica = await (await fetch(`${amb.api}/publico/proposta/${token}`)).json() as { opcoes: unknown[]; estado: string; escritorio: string };
    expect(publica.opcoes).toHaveLength(2);
    expect(publica.estado).toBe('enviada');
    expect(publica.escritorio).toBe('Andrade & Lima Advogados (demonstração)');
    expect((await fetch(`${amb.api}/publico/proposta/${'x'.repeat(45)}`)).status).toBe(404);
    // Opção que não existe é recusada.
    const ruim = await fetch(`${amb.api}/publico/proposta/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aceita: true, opcao: 7 }) });
    expect(ruim.status).toBe(400);
    const ok = await fetch(`${amb.api}/publico/proposta/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aceita: true, opcao: 1 }) });
    expect(await ok.json()).toEqual({ ok: true, aceita: true });
    // Responder duas vezes não vale.
    expect((await fetch(`${amb.api}/publico/proposta/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aceita: false }) })).status).toBe(400);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'proposta_aceita')).toBe(true);
  });

  it('fechar a proposta cria cliente, contrato, as parcelas e a comissão do parceiro', async () => {
    // 319: o parceiro que indicou, com 10% de comissão.
    const rc = await amb.req('POST', '/contatos', { nome: 'Contabilidade Parceira ME', categorias: ['outro'], telefone: '3133334444' }, helena);
    expect(rc.status, JSON.stringify(rc.corpo)).toBe(201);
    const rp = await amb.req('POST', '/captacao/parceiros', { pessoaId: rc.corpo.id, comissaoPct: 10, observacao: 'Indica casos trabalhistas' }, helena);
    expect(rp.status, JSON.stringify(rp.corpo)).toBe(201);
    const ri = await amb.req('POST', '/captacao/indicacoes', { parceiroId: rp.corpo.id, oportunidadeId: oportunidade }, helena);
    expect(ri.status, JSON.stringify(ri.corpo)).toBe(201);
    // Fechar é dinheiro: a associada não fecha, a sócia fecha.
    expect((await amb.req('POST', `/captacao/propostas/${proposta}/fechar`, {}, luisa)).status).toBe(403);
    const resposta = await amb.req('POST', `/captacao/propostas/${proposta}/fechar`, {}, helena);
    expect(resposta.status, JSON.stringify(resposta.corpo)).toBe(201);
    const r = resposta.corpo;
    expect(r.lancamentos).toHaveLength(6);                 // entrada + 5 parcelas
    expect(r.contratoId).toBeTruthy();
    expect(r.comissaoId).toBeTruthy();
    const lista = (await amb.req('GET', '/captacao/indicacoes', undefined, helena)).corpo.itens;
    // 10% de (1000 + 5 × 400) = 300.
    expect(lista[0]).toMatchObject({ parceiro: 'Contabilidade Parceira ME', etapa: 'fechado', comissao_valor: '300.00' });
    expect((await amb.req('GET', '/funil', undefined, helena)).corpo.itens.find((o: { id: string }) => o.id === oportunidade).etapa).toBe('fechado');
    expect((await amb.req('GET', `/clientes/${pessoaLead}`, undefined, helena)).corpo.eh_cliente).toBe(true);
    expect((await amb.req('GET', '/captacao/parceiros', undefined, helena)).corpo.itens[0]).toMatchObject({ indicacoes: 1, fechadas: 1 });
  });

  it('o link de pagamento da entrada vai para a conversa (309)', async () => {
    const lancamentos = (await amb.req('GET', '/financeiro/lancamentos?natureza=receita', undefined, helena)).corpo as { id: string; descricao: string }[];
    const lancamento = lancamentos.find((l) => l.descricao.startsWith('Entrada —'));
    expect(lancamento).toBeTruthy();
    // O lead veio só com o número: para emitir a cobrança falta o CPF, como na vida real.
    const cpf = (() => {
      const base = Array.from({ length: 9 }, (_, i) => (i * 3 + Math.floor(Date.now() / 7)) % 10);
      const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
      return [...base, dv(base), dv([...base, dv(base)])].join('');
    })();
    expect((await amb.req('PATCH', `/clientes/${pessoaLead}`, { documento: cpf, nome: 'Marcelo Lead do WhatsApp' }, helena)).status).toBe(200);
    await amb.req('PUT', '/financeiro/cobranca/config', {
      asaasChave: amb.asaasChave, ambiente: 'sandbox', pixChave: '12345678000195', pixNome: 'Escritorio Demo', pixCidade: 'Uberaba',
    }, helena);
    const rcob = await amb.req('POST', `/financeiro/lancamentos/${lancamento!.id}/cobranca`, { forma: 'pix' }, helena);
    expect(rcob.status, JSON.stringify(rcob.corpo)).toBe(201);
    const cobranca = rcob.corpo;
    const antes = amb.whatsappMensagens.length;
    // A cobrança é do financeiro: quem não o vê também não manda o link dela.
    expect((await amb.req('POST', `/captacao/conversas/${conversa}/link`, { tipo: 'cobranca', alvoId: cobranca.id }, luisa)).status).toBe(400);
    const r = (await amb.req('POST', `/captacao/conversas/${conversa}/link`, { tipo: 'cobranca', alvoId: cobranca.id }, helena)).corpo;
    expect(r.link).toBeTruthy();
    expect(JSON.stringify(amb.whatsappMensagens.slice(antes)[0]!.corpo)).toContain(r.link);
    expect((await amb.req('POST', `/captacao/conversas/${conversa}/link`, { tipo: 'assinatura', alvoId: cobranca.id }, helena)).status).toBe(400);
  });
});

describe('fora do horário, retomada e avaliação (306, 314, 315)', () => {
  it('quem escreve fora do horário recebe o aviso de quando o escritório responde', async () => {
    // Para o teste não depender da hora em que roda: o escritório atende em todos os dias menos
    // hoje, então qualquer mensagem de agora cai fora do horário.
    const menosHoje = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== diaDeHoje());
    await amb.req('PUT', '/atendimento/config', {
      distribuicao: 'manual', foraHorarioAtivo: true, foraHorarioTexto: 'Plantão para urgências: (31) 90000-0000.',
      diasSemana: menosHoje, horaInicio: '09:00', horaFim: '18:00',
    }, helena);
    const antes = amb.whatsappMensagens.length;
    await receber('Alguém aí? É urgente!', '5531922221111');
    // Outras conversas abertas do escritório também recebem o aviso (é para isso que ele serve):
    // o que se conta aqui é só o que foi para este número.
    const paraEsteNumero = () => amb.whatsappMensagens.filter((w) => {
      const c = w.corpo as { to?: string };
      return c.to === '5531922221111' && JSON.stringify(w.corpo).includes('fora do horário de atendimento');
    }).length;
    await esperar(async () => paraEsteNumero() === 1, 'a resposta fora do horário para este número');
    const texto = JSON.stringify(amb.whatsappMensagens.slice(antes));
    expect(texto).toContain('Plantão para urgências');
    expect(texto).toContain('a partir das 09:00');
    // E uma vez só, mesmo com a rotina rodando de novo.
    await new Promise((r) => setTimeout(r, 3000));
    expect(paraEsteNumero()).toBe(1);
  });

  it('lead parado volta para a fila nos degraus da régua', async () => {
    // Régua com o primeiro degrau no mesmo dia: o lead cadastrado agora já entra na fila de hoje.
    await amb.req('PUT', '/atendimento/config', { distribuicao: 'manual', retomadaDias: [0, 7, 30], horaInicio: '09:00', horaFim: '18:00' }, helena);
    const lead = (await amb.req('POST', '/funil', { nome: 'Joana Lead Parada', titulo: 'Revisão de benefício', area: 'previdenciario', responsavelId: DEMO.luisa }, luisa)).corpo;
    await esperar(async () => (await alertasDe(luisa)).some((a) => a.titulo === 'Retomar: Joana Lead Parada'), 'o aviso de retomada do lead');
    const o = (await amb.req('GET', '/funil', undefined, luisa)).corpo.itens.find((x: { id: string }) => x.id === lead.id);
    expect(o.retomadas).toBe(1);
    expect(o.proxima_retomada).toBeTruthy();                // o segundo degrau já está agendado
    expect(o.proxima_retomada > new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it('a conversa resolvida pede nota, e nota baixa avisa a coordenação', async () => {
    await amb.req('PUT', '/atendimento/config', { avaliacaoAtiva: true, distribuicao: 'manual', horaInicio: '09:00', horaFim: '18:00' }, helena);
    const nova = (await amb.req('POST', '/atendimento', { pessoaId: pessoaLead, canal: 'whatsapp', assunto: 'Dúvida rápida' }, luisa)).corpo;
    await amb.req('PATCH', `/atendimento/${nova.id}`, { estado: 'resolvida' }, luisa);
    // Nos testes a avaliação sai 2 segundos depois de resolver, em vez de 2 horas.
    await esperar(async () => JSON.stringify(amb.whatsappMensagens).includes('/nota/'), 'o pedido de avaliação do atendimento');
    const token = JSON.stringify(amb.whatsappMensagens).match(/\/nota\/([A-Za-z0-9_-]{40,64})/)?.[1];
    expect(token).toBeTruthy();
    expect(await (await fetch(`${amb.api}/publico/avaliar/${token}`)).json()).toMatchObject({ escritorio: 'Andrade & Lima Advogados (demonstração)', respondida: false });
    const ruim = await fetch(`${amb.api}/publico/avaliar/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nota: 9 }) });
    expect(ruim.status).toBe(400);
    const ok = await fetch(`${amb.api}/publico/avaliar/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nota: 2, comentario: 'Demorou para responder.' }) });
    expect(await ok.json()).toEqual({ ok: true });
    expect((await alertasDe(helena)).some((a) => a.tipo === 'avaliacao_baixa')).toBe(true);
    // Responder duas vezes não vale.
    expect((await fetch(`${amb.api}/publico/avaliar/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nota: 5 }) })).status).toBe(400);
  });
});

describe('origem, perdas e publicidade (305, 311, 320)', () => {
  it('a origem do lead é guardada e o relatório mostra o que traz e o que perde caso', async () => {
    const lead = (await amb.req('POST', '/funil', { nome: 'Caio Veio do Anúncio', titulo: 'Acidente de trânsito', origem: 'redes_sociais', valorEstimado: '12.000,00' }, luisa)).corpo;
    expect((await amb.req('PATCH', `/captacao/oportunidades/${lead.id}/origem`, {}, luisa)).status).toBe(400);
    expect((await amb.req('PATCH', `/captacao/oportunidades/${lead.id}/origem`, {
      campanha: 'Acidentes BH', anuncio: 'video-15s', utm_source: 'meta', utm_medium: 'cpc', termo: 'advogado acidente',
    }, luisa)).corpo.origem).toMatchObject({ campanha: 'Acidentes BH', utm_source: 'meta' });
    const perdido = (await amb.req('POST', '/funil', { nome: 'Rui Não Fechou', titulo: 'Cobrança indevida' }, luisa)).corpo;
    // 311: perder exige o motivo.
    expect((await amb.req('PATCH', `/funil/${perdido.id}`, { etapa: 'perdido' }, luisa)).status).toBe(400);
    expect((await amb.req('PATCH', `/funil/${perdido.id}`, { etapa: 'perdido', motivoPerda: 'Achou os honorários altos' }, luisa)).status).toBe(200);
    const rel = (await amb.req('GET', '/captacao/relatorio', undefined, helena)).corpo;
    expect(rel.perdas.find((p: { motivo: string }) => p.motivo === 'Achou os honorários altos')).toMatchObject({ total: 1 });
    expect(rel.origens.find((o: { campanha: string }) => o.campanha === 'Acidentes BH')).toMatchObject({ origem: 'redes_sociais', total: 1 });
    expect(rel.propostas).toMatchObject({ enviadas: 1, aceitas: 1 });
    expect(rel.avaliacoes.respostas).toBe(1);
    expect(rel.avaliacoes.media).toBe('2.00');
  });

  it('a publicidade é conferida pelo Provimento 205/2021 e a decisão fica registrada', async () => {
    const pontos = (await amb.req('POST', '/atendimento/publicidade/conferir', { texto: 'Garantimos a sua aposentadoria! A partir de R$ 99, só hoje.' }, luisa)).corpo.pontos;
    expect(pontos.map((p: { regra: string }) => p.regra)).toEqual(expect.arrayContaining(['Promessa de resultado', 'Mercantilização', 'Falta a identificação']));
    const g = (await amb.req('POST', '/atendimento/publicidade', {
      titulo: 'Post sobre revisão de benefício', onde: 'instagram',
      texto: 'Atuação em direito previdenciário. Agende uma análise do seu caso. Escritório Modelo — OAB/MG 12.345.',
    }, luisa)).corpo;
    expect(g.pontos).toEqual([]);
    // Associado não aprova publicidade; a coordenação sim.
    expect((await amb.req('PATCH', `/atendimento/publicidade/${g.id}`, { decisao: 'aprovado' }, luisa)).status).toBe(403);
    expect((await amb.req('PATCH', `/atendimento/publicidade/${g.id}`, { decisao: 'ajustar' }, luisa)).status).toBe(200);
    expect((await amb.req('PATCH', `/atendimento/publicidade/${g.id}`, { decisao: 'aprovado' }, helena)).status).toBe(200);
    const lista = (await amb.req('GET', '/atendimento/publicidade', undefined, luisa)).corpo.itens;
    expect(lista.find((i: { id: string }) => i.id === g.id)).toMatchObject({ decisao: 'aprovado', decidido_por: 'Helena Andrade' });
  });
});
