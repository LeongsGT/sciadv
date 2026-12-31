import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  avaliarLicenca, detectarDadosPessoaisNoTexto, emitirChaveOffline, verificarChaveOffline,
} from '../src/infra/licenca.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';
import { DEMO, LICENCA_TESTE } from './ambiente.js';

// Testes do Pacote I: licença, ativação offline, painel do operador, telemetria, recursos por plano,
// loja de integrações, pedidos de recurso, indicação e comunidade (backlog 489 a 499).

prepararAmbiente('licenca');

describe('licença e lado comercial (backlog 489 a 499)', () => {
  it('regras puras: chave offline assinada, avaliação de assentos/validade e bloqueio de dados pessoais', () => {
    const { publica, privada } = LICENCA_TESTE;
    const chave = emitirChaveOffline({ plano: 'profissional', assentos: 15, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, privada);
    expect(chave.startsWith('SCIA2.')).toBe(true);
    expect(verificarChaveOffline(chave, publica)).toEqual({ plano: 'profissional', assentos: 15, validaAte: '2027-12-31', escritorioId: DEMO.escritorio });
    expect(verificarChaveOffline(`${chave}x`, publica)).toBeNull();
    // Outro par de chaves não confere, e a chave pública não emite: é ela que fica no servidor.
    const outra = generateKeyPairSync('ed25519');
    expect(verificarChaveOffline(chave, outra.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'))).toBeNull();
    expect(() => emitirChaveOffline({ plano: 'completo', assentos: 999, validaAte: '2099-12-31', escritorioId: DEMO.escritorio }, publica)).toThrow();
    // Sem escritório a chave não vale: não passa de uma instalação para outra.
    const corpo = Buffer.from(JSON.stringify({ plano: 'completo', assentos: 5, validaAte: '2027-12-31' })).toString('base64url');
    const semEscritorio = `SCIA2.${corpo}.${sign(null, Buffer.from(`SCIA2.${corpo}`), createPrivateKey({ key: Buffer.from(privada, 'base64'), format: 'der', type: 'pkcs8' })).toString('base64url')}`;
    expect(verificarChaveOffline(semEscritorio, publica)).toBeNull();

    const av = avaliarLicenca(
      { plano: 'essencial', assentos: 3, valida_ate: '2026-12-20', situacao: 'ativa', recursos: { ia: true } },
      4,
      '2026-12-10',
    );
    expect(av.excedeuAssentos).toBe(true);
    expect(av.podeConvidar).toBe(false);
    // O ajuste do escritório não liga o que o plano não inclui.
    expect(av.recursosAtivos.ia).toBe(false);
    expect(av.recursosAtivos.jurimetria).toBe(false);
    expect(avaliarLicenca({ plano: 'completo', assentos: 3, valida_ate: null, situacao: 'ativa', recursos: { ia: false } }, 1, '2026-12-10')
      .recursosAtivos.ia).toBe(false);

    expect(detectarDadosPessoaisNoTexto('Modelo limpo com {{cliente.nome}}')).toEqual([]);
    expect(detectarDadosPessoaisNoTexto('CPF 123.456.789-00 e fulano@teste.com')).toEqual(['CPF', 'e-mail']);

    // Sem pontuação também é dado de cliente: quem copia de sistema antigo ou de PDF traz assim.
    expect(detectarDadosPessoaisNoTexto('Outorgante inscrito sob 52998224725')).toEqual(['CPF']);
    expect(detectarDadosPessoaisNoTexto('A empresa 11222333000181 contratou')).toEqual(['CNPJ']);
    expect(detectarDadosPessoaisNoTexto('Nos autos 00022131720265030112 foi decidido')).toEqual(['número CNJ']);
    // O dígito verificador é obrigatório: um celular com DDD tem 11 dígitos e não pode travar a
    // publicação de um modelo que fale de telefone.
    expect(detectarDadosPessoaisNoTexto('Ligar para 11987654321 em caso de dúvida')).toEqual([]);
    expect(detectarDadosPessoaisNoTexto('Protocolo interno 12345678901234567890')).toEqual([]);
    // E não repete o mesmo aviso quando o texto tem o número das duas formas.
    expect(detectarDadosPessoaisNoTexto('CPF 529.982.247-25, ou 52998224725')).toEqual(['CPF']);
  });

  it('489, 490, 493, 494 e 498: ativa chave offline, alterna recursos e telemetria e gera indicação', async () => {
    const chave = emitirChaveOffline(
      { plano: 'profissional', assentos: 20, validaAte: '2027-12-31', escritorioId: DEMO.escritorio },
      LICENCA_TESTE.privada, // a pública vai para a API em ambiente.ts
    );

    // Associado não pode ativar licença.
    const negado = await amb.req('POST', '/licenca/ativar-offline', { chave }, luisa);
    expect(negado.status).toBe(403);

    // Chave vencida não ativa, nem a de outro escritório.
    const vencida = emitirChaveOffline({ plano: 'completo', assentos: 50, validaAte: '2020-01-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave: vencida }, helena)).status).toBe(400);
    const alheia = emitirChaveOffline({ plano: 'completo', assentos: 50, validaAte: '2027-12-31', escritorioId: '5c1ad000-0000-4000-8000-0000000000ff' }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave: alheia }, helena)).status).toBe(400);

    const ativada = await amb.req('POST', '/licenca/ativar-offline', { chave }, helena);
    expect(ativada.status).toBe(200);
    expect(ativada.corpo.plano).toBe('profissional');
    expect(ativada.corpo.assentosContratados).toBe(20);

    const rec = await amb.req('PUT', '/licenca/recursos', { jurimetria: false }, helena);
    expect(rec.status).toBe(200);
    expect((rec.corpo.recursosAtivos as Record<string, boolean>).jurimetria).toBe(false);
    // O plano profissional não tem filiais: pedir para ligar não liga.
    const acima = await amb.req('PUT', '/licenca/recursos', { filiais: true }, helena);
    expect((acima.corpo.recursosAtivos as Record<string, boolean>).filiais).toBe(false);

    const tel = await amb.req('PUT', '/licenca/telemetria', { ativa: true }, helena);
    expect(tel.status).toBe(200);
    expect(tel.corpo.ativa).toBe(true);

    const cod = await amb.req('POST', '/licenca/indicacao/gerar', {}, helena);
    expect(cod.status).toBe(200);
    expect(String(cod.corpo.codigo)).toMatch(/^IND-/);

    // Não permite indicar a si mesmo.
    const auto = await amb.req('POST', '/licenca/indicacao/aplicar', { codigo: cod.corpo.codigo }, helena);
    expect(auto.status).toBe(400);

    const ind = await amb.req('POST', '/licenca/indicacao/aplicar', { codigo: 'IND-PARCEIRO' }, helena);
    expect(ind.status).toBe(200);
    expect(ind.corpo.indicadoPor).toBe('IND-PARCEIRO');
  });

  it('495, 497 e 499: loja de integrações, pedido de recurso e comunidade recusando dados de cliente', async () => {
    const loja = await amb.req('GET', '/integracoes/loja', undefined, helena);
    expect(loja.status).toBe(200);
    expect((loja.corpo as unknown[]).length).toBeGreaterThanOrEqual(6);

    const ped = await amb.req('POST', '/comunidade/pedidos', {
      titulo: 'Atalho para duplicar prazo',
      descricao: 'Ajudaria muito ter um botão rápido para duplicar um prazo recorrente.',
    }, luisa);
    expect(ped.status).toBe(201);

    // Comunidade recusa publicação com CPF real.
    const vazado = await amb.req('POST', '/comunidade/acervo', {
      tipo: 'modelo',
      area: 'civel',
      titulo: 'Procuração com CPF vazado',
      conteudo: 'Outorgante João da Silva, CPF 123.456.789-00, residente na Rua A.',
    }, helena);
    expect(vazado.status).toBe(400);

    const limpo = await amb.req('POST', '/comunidade/acervo', {
      tipo: 'modelo',
      area: 'civel',
      titulo: 'Procuração ad judicia limpa',
      conteudo: 'Outorgante {{cliente.nome}}, inscrito no CPF {{cliente.documento}}, confere poderes.',
    }, helena);
    expect(limpo.status).toBe(201);

    const acervo = await amb.req('GET', '/comunidade/acervo', undefined, luisa);
    expect(acervo.status).toBe(200);
    expect((acervo.corpo as { id: string }[]).some((a) => a.id === limpo.corpo.id)).toBe(true);
  });

  it('492: painel do operador recusa sem segredo interno', async () => {
    const sem = await amb.req('GET', '/plataforma/operador');
    expect(sem.status).toBe(404);
  });

  it('499: o acervo só chega a outro escritório depois da curadoria', async () => {
    const interno = { 'x-sciadv-interno': amb.segredoInterno };
    const publicado = await amb.req('POST', '/comunidade/acervo', {
      tipo: 'tese', area: 'trabalhista',
      titulo: 'Tese de horas in itinere para curadoria',
      conteudo: 'Fundamento aplicável ao caso de {{cliente.nome}}, sem nenhum dado real de ninguém.',
    }, helena);
    expect(publicado.status).toBe(201);
    // A resposta não finge que já está compartilhado.
    expect(publicado.corpo.curado).toBe(false);
    expect(String(publicado.corpo.aviso)).toContain('revisar');

    // Sem o segredo do operador, a curadoria não existe nem para ser tentada.
    const semSegredo = await amb.req('PUT', `/plataforma/comunidade/${publicado.corpo.id}/curadoria`, { curado: true }, helena);
    expect(semSegredo.status).toBe(404);

    const pendentes = await amb.req('GET', '/plataforma/comunidade/pendentes', undefined, undefined, interno);
    expect(pendentes.status).toBe(200);
    expect((pendentes.corpo.itens as { id: string; curado: boolean }[]).some((i) => i.id === publicado.corpo.id && !i.curado)).toBe(true);

    const curado = await amb.req('PUT', `/plataforma/comunidade/${publicado.corpo.id}/curadoria`, { curado: true }, undefined, interno);
    expect(curado.status).toBe(200);
    expect(curado.corpo.curado).toBe(true);
  });

  it('489: o plano não deixa entrar mais gente do que os assentos contratados', async () => {
    // Uma licença de um assento só: o escritório da demonstração já tem gente, então nem o primeiro
    // cadastro cabe. O importante é a recusa vir do servidor, e não apenas do aviso na tela.
    const chave = emitirChaveOffline(
      { plano: 'essencial', assentos: 1, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave }, helena)).status).toBe(200);

    const barrado = await amb.req('POST', '/usuarios', {
      nome: 'Pessoa Além do Plano', email: `alem-${Date.now()}@teste.com`, papel: 'associado',
    }, helena);
    expect(barrado.status).toBe(400);
    expect(String(barrado.corpo.message)).toContain('assento');

    // Com assentos de sobra, o mesmo cadastro passa.
    const folgada = emitirChaveOffline(
      { plano: 'completo', assentos: 50, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave: folgada }, helena)).status).toBe(200);
    const aceito = await amb.req('POST', '/usuarios', {
      nome: 'Pessoa Dentro do Plano', email: `dentro-${Date.now()}@teste.com`, papel: 'associado',
    }, helena);
    expect(aceito.status).toBe(201);
  });

  // Conferir e depois inserir são duas coisas, e entre elas cabe outro pedido: com um assento
  // sobrando, dois cadastros ao mesmo tempo contavam o mesmo número e os dois passavam. É a mesma
  // armadilha da régua de cobrança, e a correção é a mesma ideia: serializar a reserva do assento.
  it('489: dois cadastros ao mesmo tempo não passam do plano', async () => {
    const ativos = (await amb.req('GET', '/licenca', undefined, helena)).corpo.assentosUsados as number;
    // Um assento livre, exatamente um.
    const chave = emitirChaveOffline(
      { plano: 'completo', assentos: ativos + 1, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave }, helena)).status).toBe(200);

    const marca = Date.now();
    const respostas = await Promise.all([
      amb.req('POST', '/usuarios', { nome: 'Corrida A', email: `corrida-a-${marca}@teste.com`, papel: 'associado' }, helena),
      amb.req('POST', '/usuarios', { nome: 'Corrida B', email: `corrida-b-${marca}@teste.com`, papel: 'associado' }, helena),
    ]);
    // Um entra, o outro é recusado: o escritório não passa do que contratou.
    expect(respostas.filter((r) => r.status === 201)).toHaveLength(1);
    expect(respostas.filter((r) => r.status === 400)).toHaveLength(1);

    const depois = (await amb.req('GET', '/licenca', undefined, helena)).corpo;
    expect(depois.assentosUsados).toBe(ativos + 1);
    expect(depois.excedeuAssentos).toBe(false);

    // Devolve o plano folgado, para os outros testes deste arquivo não tropeçarem.
    const folgada = emitirChaveOffline(
      { plano: 'completo', assentos: 50, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave: folgada }, helena)).status).toBe(200);
  });

  it('494: recurso desligado no plano deixa de responder, e não apenas de aparecer', async () => {
    const chave = emitirChaveOffline(
      { plano: 'completo', assentos: 50, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave }, helena)).status).toBe(200);

    expect((await amb.req('PUT', '/licenca/recursos', { jurimetria: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/jurimetria/tempo-esperado', undefined, helena)).status).not.toBe(403);

    expect((await amb.req('PUT', '/licenca/recursos', { jurimetria: false }, helena)).status).toBe(200);
    const recusado = await amb.req('GET', '/jurimetria/tempo-esperado', undefined, helena);
    expect(recusado.status).toBe(403);
    expect(String(recusado.corpo.message)).toContain('Jurimetria');

    // A IA também: o plano essencial não inclui, e desligá-la tem de calar as rotas que gastam com
    // ela, não só esconder o botão.
    expect((await amb.req('PUT', '/licenca/recursos', { ia: false }, helena)).status).toBe(200);
    const semIa = await amb.req('POST', '/ia/linguagem-simples', { texto: 'Trata-se de ação de cobrança.' }, helena);
    expect(semIa.status).toBe(403);
    expect(String(semIa.corpo.message)).toContain('Inteligência artificial');
    // Ver a configuração da IA continua possível: o sócio precisa saber o que está configurado.
    expect((await amb.req('GET', '/ia/config', undefined, helena)).status).toBe(200);

    // Religa, para não atrapalhar quem rodar depois neste mesmo ambiente.
    expect((await amb.req('PUT', '/licenca/recursos', { jurimetria: true, ia: true }, helena)).status).toBe(200);
  });

  // Os quatro que faltavam: Open Finance, API pública, filiais e assinatura própria. Nenhum deles
  // tem um controlador só seu, então a marca ficou na rota certa — e o que não é do recurso
  // continua respondendo, que é a outra metade do acerto.
  it('494: Open Finance, API pública, filiais e assinatura própria também deixam de responder', async () => {
    const chave = emitirChaveOffline(
      { plano: 'completo', assentos: 50, validaAte: '2027-12-31', escritorioId: DEMO.escritorio }, LICENCA_TESTE.privada);
    expect((await amb.req('POST', '/licenca/ativar-offline', { chave }, helena)).status).toBe(200);

    const chaveApi = (await amb.req('POST', '/integracoes/chaves', { nome: 'Integrador do teste' }, helena))
      .corpo.chave as string;
    const porChave = (caminho: string) => fetch(`${amb.api}${caminho}`, { headers: { authorization: `Bearer ${chaveApi}` } });
    const umUuid = '00000000-0000-4000-8000-000000000001';

    // Com tudo ligado, nenhuma das quatro responde 403.
    expect((await amb.req('PUT', '/licenca/recursos',
      { open_finance: true, api_publica: true, filiais: true, assinatura_propria: true }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/financeiro/contas/puxar', {}, helena)).status).not.toBe(403);
    expect((await porChave('/v1/processos')).status).toBe(200);
    expect((await amb.req('GET', '/grupo/consolidado', undefined, helena)).status).not.toBe(403);
    expect((await amb.req('POST', `/documentos/${umUuid}/assinatura/sciadv`,
      { signatarios: [] }, helena)).status).not.toBe(403);

    // Desligados, as quatro recusam explicando qual recurso falta.
    expect((await amb.req('PUT', '/licenca/recursos',
      { open_finance: false, api_publica: false, filiais: false, assinatura_propria: false }, helena)).status).toBe(200);

    const semOf = await amb.req('POST', '/financeiro/contas/puxar', {}, helena);
    expect(semOf.status).toBe(403);
    expect(String(semOf.corpo.message)).toContain('Open Finance');

    const semApi = await porChave('/v1/processos');
    expect(semApi.status).toBe(403);
    expect(String(((await semApi.json()) as { message?: string }).message)).toContain('API pública');

    const semFiliais = await amb.req('GET', '/grupo/consolidado', undefined, helena);
    expect(semFiliais.status).toBe(403);
    expect(String(semFiliais.corpo.message)).toContain('Filiais');

    const semAssinatura = await amb.req('POST', `/documentos/${umUuid}/assinatura/sciadv`, { signatarios: [] }, helena);
    expect(semAssinatura.status).toBe(403);
    expect(String(semAssinatura.corpo.message)).toContain('Assinatura própria');

    // O que não é do recurso continua valendo: cadastrar conta bancária e conciliar não são Open
    // Finance, e a validação pública de um documento já assinado não depende de plano nenhum.
    expect((await amb.req('GET', '/financeiro/contas', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/financeiro/contas/conciliacao/config', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/equipe/produtividade', undefined, helena)).status).not.toBe(403);
    expect([200, 404]).toContain((await amb.req('GET', `/validar/SEM-CODIGO-ALGUM`, undefined, helena)).status);

    // Religa, para não atrapalhar quem rodar depois neste mesmo ambiente.
    expect((await amb.req('PUT', '/licenca/recursos',
      { open_finance: true, api_publica: true, filiais: true, assinatura_propria: true }, helena)).status).toBe(200);
  });

  // Quem não tem a permissão de financeiro não pode receber número de dinheiro zerado como se fosse
  // o número verdadeiro: a política de acesso esconde os lançamentos, as somas voltam zero, e a
  // margem do caso parece melhor do que é. Recusar é mais honesto que entregar o número errado.
  it('435 e 439: número de jurimetria que soma dinheiro exige a permissão de financeiro', async () => {
    // As permissões são por papel. Luísa é associada e não tem financeiro por padrão; dou a ela os
    // relatórios, que é exatamente a combinação do achado: relatórios sim, financeiro não.
    const matriz = (await amb.req('GET', '/seguranca/permissoes', undefined, helena))
      .corpo as { papel: string; permissao: string; permitido: boolean }[];
    const original = matriz.filter((x) => x.permitido).map((x) => `${x.papel}:${x.permissao}`);
    const comRelatorios = [...new Set([...original, 'associado:relatorios'])].filter((x) => x !== 'associado:financeiro');
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: comRelatorios }, helena)).status).toBe(200);

    // O que não soma dinheiro continua acessível.
    expect((await amb.req('GET', '/jurimetria/tempo-esperado', undefined, luisa)).status).not.toBe(403);

    // Os três que somam, não — e a recusa explica por quê, em vez de devolver zero.
    for (const rota of ['/jurimetria/estimativa', '/jurimetria/perdas', '/jurimetria/painel-socio']) {
      const r = await amb.req('GET', rota, undefined, luisa);
      expect(r.status, `${rota}: ${JSON.stringify(r.corpo)}`).toBe(403);
      expect(String(r.corpo.message)).toContain('zerado');
    }

    // Com o financeiro junto, os mesmos números respondem.
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: [...comRelatorios, 'associado:financeiro'] }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/jurimetria/painel-socio', undefined, luisa)).status).toBe(200);

    // Devolve a matriz como estava, para o resto do arquivo não herdar permissão trocada.
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: original }, helena)).status).toBe(200);
  });
});
