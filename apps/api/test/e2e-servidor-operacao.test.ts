import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classificarSituacao24h, decidirAtualizacao, dentroDaJanelaAtualizacao, gerarCodigoSuporte,
  proximaAberturaDaJanela,
} from '../src/infra/servidor-operacao.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Testes do Pacote H: segunda cópia externa, troca guiada, suporte remoto autorizado,
// contingência, janela de atualização, guia TI, situação 24h e diagnóstico em 1 clique (477-488).

prepararAmbiente('servidor-operacao');

describe('servidor e operação (backlog 477 a 488)', () => {
  it('regras puras: janela de atualização, código de suporte e classificação 24h', () => {
    const janela = { ativa: true, diasSemana: [6, 7], horaInicio: '20:00', horaFim: '06:00', avisarEquipeAntesMin: 30 };
    // Sábado às 22:00 → dentro
    expect(dentroDaJanelaAtualizacao(janela, new Date(2026, 11, 12, 22, 0))).toBe(true);
    // Sábado às 14:00 → fora
    expect(dentroDaJanelaAtualizacao(janela, new Date(2026, 11, 12, 14, 0))).toBe(false);
    // Segunda às 22:00 → fora (não é sábado/domingo)
    expect(dentroDaJanelaAtualizacao(janela, new Date(2026, 11, 14, 22, 0))).toBe(false);

    const cod = gerarCodigoSuporte();
    expect(cod.codigo).toMatch(/^SUP-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(cod.hash).toHaveLength(64);

    const sit = classificarSituacao24h([
      { nome: 'a', rotulo: 'A', ok: true, duracao_ms: 200, falhas24h: 0, erro: null },
      { nome: 'b', rotulo: 'B', ok: true, duracao_ms: 7500, falhas24h: 0, erro: null },
      { nome: 'c', rotulo: 'C', ok: false, duracao_ms: 100, falhas24h: 2, erro: 'erro teste' },
    ]);
    expect(sit.map((x) => x.estado)).toEqual(['funcionando', 'lento', 'falhou']);
  });

  // O que o atualizador do app de desktop pergunta antes de baixar e antes de instalar. Esta é a
  // regra que faltava para a janela sair do papel: antes ela era só configuração guardada.
  it('484: a decisão do atualizador respeita a janela e o aviso prévio', () => {
    const janela = { ativa: true, diasSemana: [6, 7], horaInicio: '20:00', horaFim: '06:00', avisarEquipeAntesMin: 30 };
    const nada = { baixada: false, avisadaEm: null };

    // Segunda às 14:00, no meio do expediente: não baixa nem instala, e diz quando pode.
    const expediente = decidirAtualizacao(janela, new Date(2026, 11, 14, 14, 0), { baixada: true, avisadaEm: null });
    expect(expediente.podeBaixar).toBe(false);
    expect(expediente.podeInstalar).toBe(false);
    expect(expediente.avisarEquipe).toBe(false);
    expect(expediente.motivo).toContain('sábado às 20:00');
    expect(new Date(expediente.proximaJanela!)).toEqual(new Date(2026, 11, 19, 20, 0));

    // Sábado às 22:00, sem nada baixado: pode baixar, nada a instalar nem a avisar.
    const podeBaixar = decidirAtualizacao(janela, new Date(2026, 11, 12, 22, 0), nada);
    expect(podeBaixar).toMatchObject({ podeBaixar: true, podeInstalar: false, avisarEquipe: false });

    // Baixada e dentro da janela, ninguém avisado ainda: avisa agora e marca a hora da instalação.
    const avisa = decidirAtualizacao(janela, new Date(2026, 11, 12, 22, 0), { baixada: true, avisadaEm: null });
    expect(avisa.avisarEquipe).toBe(true);
    expect(avisa.podeInstalar).toBe(false);
    expect(new Date(avisa.instalaEm!)).toEqual(new Date(2026, 11, 12, 22, 30));

    // Avisada há 10 minutos: ainda espera, e não avisa de novo (a contagem não reinicia).
    const esperando = decidirAtualizacao(janela, new Date(2026, 11, 12, 22, 10),
      { baixada: true, avisadaEm: new Date(2026, 11, 12, 22, 0).toISOString() });
    expect(esperando).toMatchObject({ podeInstalar: false, avisarEquipe: false });
    expect(esperando.motivo).toContain('22:30');

    // Avisada há 30 minutos: instala.
    const instala = decidirAtualizacao(janela, new Date(2026, 11, 12, 22, 30),
      { baixada: true, avisadaEm: new Date(2026, 11, 12, 22, 0).toISOString() });
    expect(instala.podeInstalar).toBe(true);

    // Janela desligada: volta a ser o de antes, e o motivo diz isso em voz alta.
    const semJanela = decidirAtualizacao({ ...janela, ativa: false }, new Date(2026, 11, 14, 14, 0),
      { baixada: true, avisadaEm: null });
    expect(semJanela).toMatchObject({ podeBaixar: true, podeInstalar: true });
    expect(semJanela.motivo).toContain('qualquer hora');
    expect(proximaAberturaDaJanela({ ...janela, ativa: false }, new Date())).toBeNull();

    // Dentro da janela, perto do fim dela: a decisão não finge que cabe. Quem decide se cabe é a
    // própria janela na próxima pergunta, de minuto em minuto — aqui só não se instala fora dela.
    expect(decidirAtualizacao(janela, new Date(2026, 11, 13, 6, 30), { baixada: true, avisadaEm: null }).podeInstalar)
      .toBe(false);
  });

  // A rota que o app de desktop consulta. É aqui que a janela deixa de ser configuração guardada:
  // o atualizador pergunta, obedece, e é a API que avisa a equipe no tempo configurado.
  it('484: o atualizador consulta a janela pela rota interna, e a equipe é avisada de verdade', async () => {
    const interno = { 'x-sciadv-interno': amb.segredoInterno };
    const perguntar = (corpo: unknown) =>
      amb.req('POST', '/servidor/manutencao/atualizacao/janela', corpo, undefined, interno);

    // Sem o segredo da instalação a rota não existe: não é rota de usuário.
    expect((await amb.req('POST', '/servidor/manutencao/atualizacao/janela', {}, undefined,
      { 'x-sciadv-interno': 'errado' })).status).toBe(404);
    expect((await amb.req('POST', '/servidor/manutencao/atualizacao/janela', {}, helena)).status).toBe(404);

    // Janela que exclui hoje: não baixa nem instala, e diz quando abre.
    const hojeIso = new Date().getDay() === 0 ? 7 : new Date().getDay();
    const outroDia = hojeIso === 1 ? 2 : 1;
    expect((await amb.req('PUT', '/servidor/janela-atualizacao',
      { ativa: true, diasSemana: [outroDia], horaInicio: '20:00', horaFim: '06:00', avisarEquipeAntesMin: 30 },
      helena)).status).toBe(200);
    const fora = await perguntar({ baixada: true, versao: '9.9.9' });
    expect(fora.status).toBe(200);
    expect(fora.corpo.podeBaixar).toBe(false);
    expect(fora.corpo.podeInstalar).toBe(false);
    expect(String(fora.corpo.motivo)).toContain('Fora da janela');
    // Fora da janela, ninguém é avisado: aviso de madrugada que não vai acontecer é só susto.
    expect((await amb.req('GET', '/servidor/manutencao', undefined, helena)).corpo.aviso).toBe(null);

    // Janela que vale agora, com aviso prévio curto.
    expect((await amb.req('PUT', '/servidor/janela-atualizacao',
      { ativa: true, diasSemana: [1, 2, 3, 4, 5, 6, 7], horaInicio: '00:00', horaFim: '23:59', avisarEquipeAntesMin: 5 },
      helena)).status).toBe(200);

    // Nada baixado: libera o download e não avisa ninguém.
    const baixar = await perguntar({ baixada: false, versao: '9.9.9' });
    expect(baixar.corpo).toMatchObject({ podeBaixar: true, podeInstalar: false, avisarEquipe: false });
    expect((await amb.req('GET', '/servidor/manutencao', undefined, helena)).corpo.aviso).toBe(null);

    // Baixada: avisa a equipe agora, e o aviso aparece para todo o escritório.
    const avisa = await perguntar({ baixada: true, versao: '9.9.9' });
    expect(avisa.corpo.avisarEquipe).toBe(true);
    expect(avisa.corpo.podeInstalar).toBe(false);
    const comAviso = await amb.req('GET', '/servidor/manutencao', undefined, luisa);
    expect(String(comAviso.corpo.aviso?.mensagem)).toContain('5 minuto(s)');
    expect(String(comAviso.corpo.aviso?.mensagem)).toContain('9.9.9');
    // Gravação continua liberada: avisar não é bloquear.
    expect(comAviso.corpo.bloqueada).toBe(false);

    // Perguntar de novo não reinicia a contagem nem avisa duas vezes.
    const denovo = await perguntar({ baixada: true, versao: '9.9.9' });
    expect(denovo.corpo.avisarEquipe).toBe(false);
    expect(denovo.corpo.instalaEm).toBe(avisa.corpo.instalaEm);

    // Versão diferente: o aviso da anterior não serve, e a equipe é avisada outra vez.
    const outraVersao = await perguntar({ baixada: true, versao: '9.9.10' });
    expect(outraVersao.corpo.avisarEquipe).toBe(true);

    // Desliga a janela: volta a valer o de antes, dito em voz alta.
    expect((await amb.req('PUT', '/servidor/janela-atualizacao',
      { ativa: false, diasSemana: [6, 7], horaInicio: '20:00', horaFim: '06:00' }, helena)).status).toBe(200);
    const livre = await perguntar({ baixada: true, versao: '9.9.11' });
    expect(livre.corpo).toMatchObject({ podeBaixar: true, podeInstalar: true, avisarEquipe: false });
  });

  it('480, 483 e 484: configura segunda cópia externa (cifrando credencial), contingência e janela (só sócio)', async () => {
    const recusado = await amb.req('PUT', '/servidor/copia-secundaria', { ativa: true, provedor: 's3', destino: 's3://b2' }, luisa);
    expect(recusado.status).toBe(403);

    const c2 = await amb.req('PUT', '/servidor/copia-secundaria', {
      ativa: true,
      provedor: 'backblaze',
      destino: 'b2://escritorio-backup-2',
      retencaoDias: 45,
      rodizioComPrimaria: true,
      credencial: 'segredo-super-confidencial',
    }, helena);
    expect(c2.status).toBe(200);
    expect(c2.corpo.temCredencial).toBe(true);
    expect(c2.corpo.credencialCifrada).toBeUndefined();

    const cont = await amb.req('PUT', '/servidor/contingencia', {
      ativa: true,
      enderecoSecundario: 'http://192.168.1.50:47801',
      modoLeituraPrimeiro: true,
      intervaloVerificacaoSeg: 30,
    }, helena);
    expect(cont.status).toBe(200);
    expect(cont.corpo.modoLeituraPrimeiro).toBe(true);

    const jan = await amb.req('PUT', '/servidor/janela-atualizacao', {
      ativa: true,
      diasSemana: [6, 7],
      horaInicio: '21:00',
      horaFim: '05:00',
      avisarEquipeAntesMin: 45,
    }, helena);
    expect(jan.status).toBe(200);
    expect(jan.corpo.horaInicio).toBe('21:00');
  });

  it('481 e 482: troca de servidor guiada (6 passos) e suporte remoto autorizado com revogação', async () => {
    const troca = await amb.req('GET', '/servidor/troca', undefined, helena);
    expect(troca.status).toBe(200);
    expect(troca.corpo.total).toBe(6);

    const p1 = await amb.req('POST', '/servidor/troca/1', { concluido: true, observacao: 'Backup conferido' }, helena);
    expect(p1.status).toBe(200);

    const aut = await amb.req('POST', '/servidor/suporte/autorizar', {
      motivo: 'Diagnóstico de lentidão na rede local',
      duracaoMin: 30,
    }, helena);
    expect(aut.status).toBe(201);
    expect(String(aut.corpo.codigo)).toMatch(/^SUP-/);

    const lista = await amb.req('GET', '/servidor/suporte', undefined, helena);
    expect(lista.status).toBe(200);
    expect((lista.corpo as { id: string; ativa: boolean }[]).some((s) => s.id === aut.corpo.id && s.ativa)).toBe(true);

    const rev = await amb.req('POST', `/servidor/suporte/${aut.corpo.id}/revogar`, {}, helena);
    expect(rev.status).toBe(200);
    expect(rev.corpo.revogada).toBe(true);
  });

  it('485, 487 e 488: guia TI, situação 24h e pacote de diagnóstico sem dados pessoais', async () => {
    const guia = await amb.req('GET', '/servidor/guia-ti', undefined, helena);
    expect(guia.status).toBe(200);
    const portas = guia.corpo.portas as { porta: number; uso: string }[];

    // A porta que o guia manda abrir no firewall é a da interface na rede local — 47800, que é a
    // que o SciAdv escuta em todos os endereços no modo servidor (ver apps/desktop/src/main.cjs).
    // Um guia com a porta errada faz o escritório abrir o que ninguém usa e concluir que o SciAdv
    // não funciona em rede, com a interface seguindo inacessível.
    const web = portas.find((x) => x.porta === 47800);
    expect(web, 'o guia precisa listar a porta 47800').toBeDefined();
    expect(web!.uso).toMatch(/rede local/i);
    expect(String(guia.corpo.comandoFirewallWindows)).toContain('47800');

    // A 47801 é o acesso de fora e escuta só em 127.0.0.1: o guia precisa dizer para NÃO abrir.
    const externa = portas.find((x) => x.porta === 47801);
    expect(externa, 'o guia precisa explicar a porta 47801').toBeDefined();
    expect(externa!.uso).toMatch(/não abrir|nao abrir/i);

    // E não manda configurar coisa que não existe: SCIADV_DADOS nunca foi lido por lugar nenhum.
    expect(JSON.stringify(guia.corpo)).not.toContain('SCIADV_DADOS');

    // O guia de TI em papel (docs/TI-INSTALACAO.md) dizia o contrário do guia da tela: mandava
    // abrir a 47801 no firewall e dava esse endereço à equipe. Quem seguisse ficaria sem acesso
    // pela rede e com uma porta aberta à toa. As duas fontes têm de dizer a mesma coisa.
    const doc = readFileSync(join(process.cwd(), '..', '..', 'docs', 'TI-INSTALACAO.md'), 'utf8');
    expect(doc).toContain('-LocalPort 47800');
    expect(doc).not.toContain('-LocalPort 47801');
    expect(doc).not.toMatch(/<ip-do-servidor>:47801/);

    const sit = await amb.req('GET', '/servidor/situacao-24h', undefined, helena);
    expect(sit.status).toBe(200);
    expect(sit.corpo.resumo).toBeDefined();

    // As rotinas rodam sozinhas e engolem o erro no registro: uma consulta com coluna errada fica
    // meses quebrada sem ninguém notar (foi o que aconteceu com os resumos da IA, que liam
    // `limite_em` numa tabela que não tem essa coluna). Aqui as que já rodaram neste ambiente são
    // conferidas: falhar por serviço externo é esperado, falhar por SQL errado não é.
    let itens = sit.corpo.itens as { nome: string; erro: string | null }[];
    for (let i = 0; i < 20 && itens.length === 0; i += 1) {
      await new Promise((ok) => { setTimeout(ok, 1000); });
      itens = (await amb.req('GET', '/servidor/situacao-24h', undefined, helena)).corpo.itens;
    }
    expect(itens.length, 'nenhuma rotina rodou: este teste não estaria conferindo nada').toBeGreaterThan(4);
    const erroDeProgramacao = /does not exist|syntax error|relation .* does not|operator does not exist/i;
    expect(itens.filter((x) => x.erro && erroDeProgramacao.test(x.erro)).map((x) => `${x.nome}: ${x.erro}`))
      .toEqual([]);

    const diag = await amb.req('GET', '/servidor/diagnostico-pacote', undefined, helena);
    expect(diag.status).toBe(200);
    const textoDiag = JSON.stringify(diag.corpo);
    expect(textoDiag).toContain('avisoPrivacidade');
    // Não deve vazar nomes de clientes nem senhas.
    expect(textoDiag).not.toContain('Horizonte');
  });
});
