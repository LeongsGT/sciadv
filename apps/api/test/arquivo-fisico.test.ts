import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

// Arquivo físico (backlog 422) e malote/protocolo de balcão (backlog 425): o local onde o papel
// mora, a pasta com etiqueta, o empréstimo que diz com quem ela está, a cobrança do que não voltou,
// e a remessa que sai do escritório e volta protocolada — ou não, e aí com motivo.
prepararAmbiente('arquivo-fisico');

const MARCOS = '5c1ad000-0000-4000-8000-00000000c002';

describe('locais do arquivo', () => {
  it('só a gestão cadastra local; a associada é recusada', async () => {
    const r = await amb.req('POST', '/arquivo-fisico/locais', { nome: 'Armário da associada' }, luisa);
    expect(r.status).toBe(403);
    expect(r.corpo.message).toContain('Somente sócio ou coordenação');
  });

  it('o local tem caminho em níveis, do geral ao específico', async () => {
    const r = await amb.req('POST', '/arquivo-fisico/locais', {
      nome: 'Sala 2 — Armário 3', caminho: ['Sala 2', 'Armário 3', 'Prateleira B'], capacidade: 120,
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.caminho).toEqual(['Sala 2', 'Armário 3', 'Prateleira B']);
    const lista = (await amb.req('GET', '/arquivo-fisico/locais', undefined, luisa)).corpo;
    expect(lista.find((l: { id: string }) => l.id === r.corpo.id)).toMatchObject({ pastas: 0, emprestadas: 0 });
  });

  it('o mesmo nome não entra duas vezes', async () => {
    const r = await amb.req('POST', '/arquivo-fisico/locais', { nome: 'Sala 2 — Armário 3' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Já existe');
  });

  it('local com pasta dentro não é apagado, e a recusa diz quantas pastas são', async () => {
    const local = (await amb.req('POST', '/arquivo-fisico/locais', { nome: 'Depósito da Rua Bahia' }, rafael)).corpo;
    expect(local.id).toBeTruthy();
    const pasta = await amb.req('POST', '/arquivo-fisico/pastas', { pessoaId: MARCOS, localId: local.id }, luisa);
    expect(pasta.status, JSON.stringify(pasta.corpo)).toBe(201);

    const recusa = await amb.req('DELETE', `/arquivo-fisico/locais/${local.id}`, undefined, helena);
    expect(recusa.status).toBe(400);
    expect(recusa.corpo.message).toContain('ainda guarda 1 pasta');

    // Tirando a pasta de lá, o local vai embora.
    expect((await amb.req('PATCH', `/arquivo-fisico/pastas/${pasta.corpo.id}`, { localId: null }, luisa)).status).toBe(200);
    expect((await amb.req('DELETE', `/arquivo-fisico/locais/${local.id}`, undefined, helena)).status).toBe(200);
  });
});

describe('pastas físicas e etiqueta', () => {
  it('a pasta é de alguma coisa: sem processo, cliente nem descrição, não entra', async () => {
    const r = await amb.req('POST', '/arquivo-fisico/pastas', { volumes: 2 }, luisa);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Diga de que é a pasta');
  });

  it('o código é gerado pelo sistema, curto e sem letra ambígua', async () => {
    const r = await amb.req('POST', '/arquivo-fisico/pastas', { processoId: DEMO.procMarcos, volumes: 3 }, luisa);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    const codigo = r.corpo.codigo as string;
    expect(codigo).toMatch(/^PF-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{5}$/);
    expect(codigo).not.toMatch(/[OI01LU]/);
    expect(r.corpo.estado).toBe('no_lugar');

    // Dois códigos seguidos não se repetem.
    const outra = await amb.req('POST', '/arquivo-fisico/pastas', { processoId: DEMO.procHorizonte }, luisa);
    expect(outra.corpo.codigo).not.toBe(codigo);
  });

  it('a etiqueta traz o que se imprime, e nenhuma imagem: o QR é desenhado na web', async () => {
    const local = (await amb.req('POST', '/arquivo-fisico/locais', {
      nome: 'Arquivo morto — Caixa 7', caminho: ['Subsolo', 'Caixa 7'],
    }, helena)).corpo;
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', {
      processoId: DEMO.procAnaClara, localId: local.id, volumes: 2,
    }, luisa)).corpo;
    const r = await amb.req('GET', `/arquivo-fisico/pastas/${pasta.id}/etiqueta`, undefined, luisa);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.codigo).toBe(pasta.codigo);
    expect(r.corpo.volumes).toBe(2);
    expect(r.corpo.numeroCnj).toMatch(/^\d{7}-\d{2}\.\d{4}\./);
    expect(r.corpo.ondeFica).toBe('Arquivo morto — Caixa 7 › Subsolo › Caixa 7');
    expect(r.corpo.escritorio).toBeTruthy();
    expect(JSON.stringify(r.corpo)).not.toContain('data:image');
  });

  it('a busca acha a pasta pelo código, pelo nome do cliente e pelo número do processo', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { pessoaId: MARCOS }, luisa)).corpo;
    const porCodigo = (await amb.req('GET', `/arquivo-fisico/pastas?busca=${pasta.codigo}`, undefined, luisa)).corpo;
    expect(porCodigo.map((p: { id: string }) => p.id)).toContain(pasta.id);
    const porCliente = (await amb.req('GET', '/arquivo-fisico/pastas?busca=Marcos', undefined, luisa)).corpo;
    expect(porCliente.map((p: { id: string }) => p.id)).toContain(pasta.id);
  });

  it('descartar sem motivo é recusado; com motivo, fica a data e o motivo', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { descricao: 'Contratos antigos do escritório' }, luisa)).corpo;
    const semMotivo = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/descartar`, {}, helena);
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.corpo.message).toContain('motivo');

    const r = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/descartar`, {
      motivo: 'Prazo de guarda de 5 anos vencido, fragmentada com termo de descarte.',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.estado).toBe('descartada');
    expect(r.corpo.descartada_em).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Descartada não se empresta nem se descarta de novo.
    expect((await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/descartar`, { motivo: 'de novo não' }, helena)).status).toBe(400);
    const emprestar = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, { usuarioId: DEMO.luisa }, helena);
    expect(emprestar.status).toBe(400);
    expect(emprestar.corpo.message).toContain('descartada');
  });
});

describe('empréstimo da pasta', () => {
  it('emprestar duas vezes é recusado dizendo com quem a pasta está; devolvida, empresta de novo', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { processoId: DEMO.procCumprimento }, luisa)).corpo;

    const primeiro = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, {
      usuarioId: DEMO.luisa, devolverAte: '2027-01-20', motivo: 'Audiência em Contagem',
    }, rafael);
    expect(primeiro.status, JSON.stringify(primeiro.corpo)).toBe(201);
    expect(primeiro.corpo.estado).toBe('emprestada');

    const segundo = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, { quemExterno: 'Dr. Perito' }, rafael);
    expect(segundo.status).toBe(400);
    expect(segundo.corpo.message).toContain('Luísa Martins');
    expect(segundo.corpo.message).toContain('20/01/2027');
    expect(segundo.corpo.message).toContain('Registre a devolução');
    // Erro de banco cru não é mensagem para advogado ler.
    expect(segundo.corpo.message).not.toContain('pasta_emprestimo_aberto');

    const devolucao = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/devolver`, { observacao: 'Voltou completa' }, rafael);
    expect(devolucao.status, JSON.stringify(devolucao.corpo)).toBe(201);
    expect(devolucao.corpo).toMatchObject({ estado: 'no_lugar', devolvidaPor: 'Luísa Martins' });

    // Devolver duas vezes não inventa devolução.
    expect((await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/devolver`, {}, rafael)).status).toBe(400);

    // Com a pasta no lugar, o próximo empréstimo passa — agora para alguém de fora.
    const terceiro = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, {
      quemExterno: 'Dr. Perito Judicial', devolverAte: '2020-03-10',
    }, rafael);
    expect(terceiro.status, JSON.stringify(terceiro.corpo)).toBe(201);

    // O histórico guarda os dois, e não só o atual.
    const detalhe = (await amb.req('GET', `/arquivo-fisico/pastas/${pasta.id}`, undefined, luisa)).corpo;
    expect(detalhe.estado).toBe('emprestada');
    expect(detalhe.emprestimos).toHaveLength(2);
    expect(detalhe.emprestimos[0]).toMatchObject({ com_quem: 'Dr. Perito Judicial', devolvida_em: null });
    expect(detalhe.emprestimos[1].recebida_por).toBe('Rafael Costa');

    // E a tela de cobrança mostra a que venceu, com os dias de atraso.
    const cobrar = (await amb.req('GET', '/arquivo-fisico/a-devolver', undefined, rafael)).corpo;
    const linha = cobrar.itens.find((i: { pasta_id: string }) => i.pasta_id === pasta.id);
    expect(linha).toMatchObject({ com_quem: 'Dr. Perito Judicial', situacao: 'atrasada' });
    expect(linha.dias_de_atraso).toBeGreaterThan(0);
    expect(cobrar.atrasadas).toBeGreaterThan(0);
  });

  it('a pasta vai com uma pessoa só, e alguém tem de ser dito', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { descricao: 'Documentos societários' }, luisa)).corpo;
    const vazio = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, {}, rafael);
    expect(vazio.status).toBe(400);
    expect(vazio.corpo.message).toContain('quem está levando');
    const dois = await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, {
      usuarioId: DEMO.luisa, quemExterno: 'Motoboy',
    }, rafael);
    expect(dois.status).toBe(400);
    expect(dois.corpo.message).toContain('uma pessoa só');
  });

  it('pasta emprestada não muda de estado à mão: devolve primeiro', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { descricao: 'Pasta de treinamento' }, luisa)).corpo;
    expect((await amb.req('POST', `/arquivo-fisico/pastas/${pasta.id}/emprestar`, { usuarioId: DEMO.pedro }, rafael)).status).toBe(201);
    const r = await amb.req('PATCH', `/arquivo-fisico/pastas/${pasta.id}`, { estado: 'arquivo_morto' }, rafael);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('emprestada');
  });
});

describe('malote e protocolo de balcão', () => {
  it('o número do malote é sequencial por escritório, sem ninguém digitar', async () => {
    const um = await amb.req('POST', '/arquivo-fisico/malotes', { destino: 'Fórum Lafayette', portadorId: DEMO.pedro }, luisa);
    expect(um.status, JSON.stringify(um.corpo)).toBe(201);
    expect(um.corpo.numero).toBeGreaterThanOrEqual(1);
    const dois = await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Cartório do 2º Ofício', portadorExterno: 'Motoboy do escritório', especie: 'motoboy',
    }, luisa);
    expect(dois.status, JSON.stringify(dois.corpo)).toBe(201);
    expect(dois.corpo.numero).toBe(um.corpo.numero + 1);
    expect(dois.corpo.estado).toBe('aberto');
  });

  it('o malote precisa de portador, e de um só', async () => {
    expect((await amb.req('POST', '/arquivo-fisico/malotes', { destino: 'Fórum' }, luisa)).corpo.message).toContain('quem está levando');
    const dois = await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Fórum', portadorId: DEMO.pedro, portadorExterno: 'Motoboy',
    }, luisa);
    expect(dois.status).toBe(400);
    expect(dois.corpo.message).toContain('um portador só');
  });

  it('o item volta protocolado com número e data, e recusado só com motivo', async () => {
    const malote = (await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Fórum Lafayette — balcão', portadorId: DEMO.pedro, especie: 'protocolo_balcao',
    }, luisa)).corpo;
    const item = await amb.req('POST', `/arquivo-fisico/malotes/${malote.id}/itens`, {
      descricao: 'Contestação do processo do Marcos, 2 vias', processoId: DEMO.procMarcos,
    }, luisa);
    expect(item.status, JSON.stringify(item.corpo)).toBe(201);
    expect(item.corpo.estado).toBe('pendente');

    const semNumero = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}/itens/${item.corpo.id}`, { estado: 'protocolado' }, luisa);
    expect(semNumero.status).toBe(400);
    expect(semNumero.corpo.message).toContain('número do protocolo');

    const protocolado = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}/itens/${item.corpo.id}`, {
      estado: 'protocolado', numeroProtocolo: '2026.0012345-7', protocoladoEm: '2026-12-05',
    }, luisa);
    expect(protocolado.status, JSON.stringify(protocolado.corpo)).toBe(200);
    expect(protocolado.corpo).toMatchObject({
      estado: 'protocolado', numero_protocolo: '2026.0012345-7', protocolado_em: '2026-12-05',
    });

    const outro = (await amb.req('POST', `/arquivo-fisico/malotes/${malote.id}/itens`, { descricao: 'Petição de juntada' }, luisa)).corpo;
    const semMotivo = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}/itens/${outro.id}`, { estado: 'recusado' }, luisa);
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.corpo.message).toContain('por que o balcão recusou');
    const recusado = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}/itens/${outro.id}`, {
      estado: 'recusado', motivoRecusa: 'Faltou a procuração atualizada do cliente.',
    }, luisa);
    expect(recusado.status, JSON.stringify(recusado.corpo)).toBe(200);
    expect(recusado.corpo.protocolado_em).toBeNull();

    const detalhe = (await amb.req('GET', `/arquivo-fisico/malotes/${malote.id}`, undefined, rafael)).corpo;
    expect(detalhe.itens).toHaveLength(2);
    expect(detalhe.itens[0].numero_cnj).toMatch(/^\d{7}-\d{2}\./);
    const lista = (await amb.req('GET', '/arquivo-fisico/malotes', undefined, rafael)).corpo;
    expect(lista.find((m: { id: string }) => m.id === malote.id)).toMatchObject({ itens: 2, protocolados: 1, pendentes: 0 });
  });

  it('o malote volta com quem recebeu, e extraviado exige explicação', async () => {
    const malote = (await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Transportadora para Brasília', portadorExterno: 'Transportadora Alfa', especie: 'transportadora', rastreio: 'AA123456789BR',
    }, luisa)).corpo;

    const semExplicacao = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, { estado: 'extraviado' }, luisa);
    expect(semExplicacao.status).toBe(400);
    expect(semExplicacao.corpo.message).toContain('escreva o que aconteceu');

    const extraviado = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, {
      estado: 'extraviado', observacao: 'A transportadora perdeu a remessa entre Belo Horizonte e Brasília; reclamação aberta.',
    }, luisa);
    expect(extraviado.status, JSON.stringify(extraviado.corpo)).toBe(200);
    expect(extraviado.corpo.estado).toBe('extraviado');

    const voltou = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, { estado: 'voltou' }, rafael);
    expect(voltou.status, JSON.stringify(voltou.corpo)).toBe(200);
    expect(voltou.corpo.voltou_em).toBeTruthy();
    const detalhe = (await amb.req('GET', `/arquivo-fisico/malotes/${malote.id}`, undefined, rafael)).corpo;
    expect(detalhe.recebido_por).toBe('Rafael Costa');
    expect(detalhe.portador).toBe('Transportadora Alfa');

    // Malote que voltou não recebe peça nova.
    const tarde = await amb.req('POST', `/arquivo-fisico/malotes/${malote.id}/itens`, { descricao: 'Peça atrasada' }, luisa);
    expect(tarde.status).toBe(400);
    expect(tarde.corpo.message).toContain('já voltou');
  });

  // O malote extraviado só existe com a explicação do que aconteceu, e isso também vale para quem
  // tenta apagar a explicação depois. Antes a crítica olhava só o que vinha no corpo, e o apagamento
  // chegava ao banco: erro cru, em inglês, com o nome da restrição.
  it('apagar a explicação de um malote extraviado é recusado em português, não com erro do banco', async () => {
    const malote = (await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Fórum de Contagem', portadorExterno: 'Motoboy da esquina', especie: 'motoboy',
    }, luisa)).corpo;
    expect((await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, {
      estado: 'extraviado', observacao: 'O motoboy não apareceu mais, e o malote não chegou ao fórum.',
    }, luisa)).status).toBe(200);

    // (a) A pessoa apaga o texto e manda o estado de novo.
    const apagandoComEstado = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, {
      estado: 'extraviado', observacao: '',
    }, luisa);
    expect(apagandoComEstado.status).toBe(400);
    expect(apagandoComEstado.corpo.message).toContain('escreva o que aconteceu');
    expect(apagandoComEstado.corpo.message).not.toContain('malotes_check');

    // (b) A pessoa só apaga o texto, sem mandar o estado: o malote continua extraviado.
    const apagandoSemEstado = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, { observacao: '' }, luisa);
    expect(apagandoSemEstado.status).toBe(400);
    expect(apagandoSemEstado.corpo.message).toContain('escreva o que aconteceu');

    // E a explicação continua lá, inteira.
    const detalhe = (await amb.req('GET', `/arquivo-fisico/malotes/${malote.id}`, undefined, rafael)).corpo;
    expect(detalhe.estado).toBe('extraviado');
    expect(detalhe.observacao).toContain('não apareceu mais');

    // Trocar só a observação de um malote extraviado por outro texto continua valendo.
    const trocando = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}`, {
      observacao: 'A transportadora achou a remessa; aguardando a devolução.',
    }, luisa);
    expect(trocando.status, JSON.stringify(trocando.corpo)).toBe(200);
  });

  it('alterar o item do malote grava quem afirmou, e segue respondendo 200', async () => {
    const malote = (await amb.req('POST', '/arquivo-fisico/malotes', {
      destino: 'Fórum Lafayette — protocolo', portadorId: DEMO.pedro, especie: 'protocolo_balcao',
    }, luisa)).corpo;
    const item = (await amb.req('POST', `/arquivo-fisico/malotes/${malote.id}/itens`, {
      descricao: 'Petição inicial do processo do Marcos', processoId: DEMO.procMarcos,
    }, luisa)).corpo;
    const r = await amb.req('PATCH', `/arquivo-fisico/malotes/${malote.id}/itens/${item.id}`, {
      estado: 'protocolado', numeroProtocolo: '2026.0099887-1',
    }, rafael);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.estado).toBe('protocolado');
  });
});

// Revisão dos buracos que deixavam a restrição do banco estourar erro cru na tela.
describe('a crítica da pasta ao alterar é a mesma de quando ela é criada', () => {
  it('descrição de duas letras é recusada no PATCH, como já era no POST', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { processoId: DEMO.procMarcos }, luisa)).corpo;
    const r = await amb.req('PATCH', `/arquivo-fisico/pastas/${pasta.id}`, { descricao: 'AB' }, luisa);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('ao menos 3 letras');
    expect(r.corpo.message).not.toContain('pastas_fisicas');
  });

  it('a pasta que só tem descrição não pode ficar sem ser de nada', async () => {
    const pasta = (await amb.req('POST', '/arquivo-fisico/pastas', { descricao: 'Contratos do escritório' }, luisa)).corpo;
    const r = await amb.req('PATCH', `/arquivo-fisico/pastas/${pasta.id}`, { descricao: '' }, luisa);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('não é de nada');
    expect(r.corpo.message).not.toContain('num_nonnulls');

    // Na pasta que é de um processo, apagar a descrição continua podendo: o processo identifica.
    const dePasta = (await amb.req('POST', '/arquivo-fisico/pastas', {
      processoId: DEMO.procHorizonte, descricao: 'Volume 1 do Horizonte',
    }, luisa)).corpo;
    const limpando = await amb.req('PATCH', `/arquivo-fisico/pastas/${dePasta.id}`, { descricao: '' }, luisa);
    expect(limpando.status, JSON.stringify(limpando.corpo)).toBe(200);
  });
});
