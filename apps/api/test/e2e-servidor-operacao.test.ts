import { describe, expect, it } from 'vitest';
import {
  classificarSituacao24h, dentroDaJanelaAtualizacao, gerarCodigoSuporte,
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

    const sit = await amb.req('GET', '/servidor/situacao-24h', undefined, helena);
    expect(sit.status).toBe(200);
    expect(sit.corpo.resumo).toBeDefined();

    const diag = await amb.req('GET', '/servidor/diagnostico-pacote', undefined, helena);
    expect(diag.status).toBe(200);
    const textoDiag = JSON.stringify(diag.corpo);
    expect(textoDiag).toContain('avisoPrivacidade');
    // Não deve vazar nomes de clientes nem senhas.
    expect(textoDiag).not.toContain('Horizonte');
  });
});
