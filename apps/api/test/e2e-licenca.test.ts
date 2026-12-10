import { describe, expect, it } from 'vitest';
import {
  avaliarLicenca, detectarDadosPessoaisNoTexto, emitirChaveOffline, verificarChaveOffline,
} from '../src/infra/licenca.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Testes do Pacote I: licença, ativação offline, painel do operador, telemetria, recursos por plano,
// loja de integrações, pedidos de recurso, indicação e comunidade (backlog 489 a 499).

prepararAmbiente('licenca');

describe('licença e lado comercial (backlog 489 a 499)', () => {
  it('regras puras: chave offline assinada, avaliação de assentos/validade e bloqueio de dados pessoais', () => {
    const segredo = 'segredo-teste-490';
    const chave = emitirChaveOffline({ plano: 'profissional', assentos: 15, validaAte: '2027-12-31' }, segredo);
    expect(chave.startsWith('SCIA1.')).toBe(true);
    expect(verificarChaveOffline(chave, segredo)).toEqual({ plano: 'profissional', assentos: 15, validaAte: '2027-12-31' });
    expect(verificarChaveOffline(chave, 'segredo-errado')).toBeNull();
    expect(verificarChaveOffline(`${chave}x`, segredo)).toBeNull();

    const av = avaliarLicenca(
      { plano: 'essencial', assentos: 3, valida_ate: '2026-12-20', situacao: 'ativa', recursos: { ia: true } },
      4,
      '2026-12-10',
    );
    expect(av.excedeuAssentos).toBe(true);
    expect(av.podeConvidar).toBe(false);
    expect(av.recursosAtivos.ia).toBe(true);
    expect(av.recursosAtivos.jurimetria).toBe(false);

    expect(detectarDadosPessoaisNoTexto('Modelo limpo com {{cliente.nome}}')).toEqual([]);
    expect(detectarDadosPessoaisNoTexto('CPF 123.456.789-00 e fulano@teste.com')).toEqual(['CPF', 'e-mail']);
  });

  it('489, 490, 493, 494 e 498: ativa chave offline, alterna recursos e telemetria e gera indicação', async () => {
    const chave = emitirChaveOffline(
      { plano: 'profissional', assentos: 20, validaAte: '2027-12-31' },
      process.env.SCIADV_LICENCA_SEGREDO || 'sciadv-licenca-dev-local',
    );

    // Associado não pode ativar licença.
    const negado = await amb.req('POST', '/licenca/ativar-offline', { chave }, luisa);
    expect(negado.status).toBe(403);

    const ativada = await amb.req('POST', '/licenca/ativar-offline', { chave }, helena);
    expect(ativada.status).toBe(200);
    expect(ativada.corpo.plano).toBe('profissional');
    expect(ativada.corpo.assentosContratados).toBe(20);

    const rec = await amb.req('PUT', '/licenca/recursos', { jurimetria: false }, helena);
    expect(rec.status).toBe(200);
    expect((rec.corpo.recursosAtivos as Record<string, boolean>).jurimetria).toBe(false);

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
});
