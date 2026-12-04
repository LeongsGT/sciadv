// Unidades do bloco Equipe e gestão: importação de outros sistemas (200), trilhas (196) e mensagens
// para o Slack e o Teams (198). Sem banco.
import { describe, expect, it } from 'vitest';
import { mensagemChat, TRILHAS, trilhaDe, webhookValido } from '../src/equipe/equipe.js';
import { areaImportada, categoriaImportada, dataImportada, mapearColunas, naturezaImportada, numeroCnj, statusImportado, valorImportado } from '../src/equipe/importar-outros.js';

describe('importação de outros sistemas', () => {
  it('reconhece os títulos de colunas mais comuns e aponta o que falta', () => {
    const m = mapearColunas(['Número do Processo', 'Cliente', 'Parte Adversa', 'Área do Direito', 'Advogado Responsável', 'Valor da Causa', 'Situação', 'Outra'], 'processos');
    expect(m.colunas.map((c) => c.campo)).toEqual(['numero', 'cliente', 'contraria', 'area', 'responsavel', 'valor', 'status', null]);
    expect(m.faltando).toEqual([]);
    expect(mapearColunas(['Processo', 'Data Fatal'], 'prazos').faltando).toEqual(['descricao']);
    expect(mapearColunas(['Histórico', 'Valor (R$)', 'Data de Vencimento', 'Data de Pagamento', 'Tipo'], 'financeiro').colunas.map((c) => c.campo))
      .toEqual(['descricao', 'valor', 'vencimento', 'pagoEm', 'tipo']);
  });

  it('número CNJ, datas e valores', () => {
    expect(numeroCnj('5001234-21.2026.8.13.0024')).toBeNull();
    const d = '0000001';
    const resto = '20268130024';
    const dv = String(98n - (BigInt(d + resto + '00') % 97n)).padStart(2, '0');
    expect(numeroCnj(`${d}-${dv}.2026.8.13.0024`)).toBe(`${d}${dv}${resto}`);
    expect(dataImportada('05/03/2026')).toBe('2026-03-05');
    expect(dataImportada('5-3-26')).toBe('2026-03-05');
    expect(dataImportada('2026-02-30')).toBeNull();
    expect(valorImportado('R$ 1.234,56')).toEqual({ valor: 1234.56, negativo: false });
    expect(valorImportado('-150,00')).toEqual({ valor: 150, negativo: true });
    expect(valorImportado('60.000')).toEqual({ valor: 60000, negativo: false });
    expect(valorImportado('abc')).toBeNull();
  });

  it('área, situação, natureza e categoria pelo texto', () => {
    expect(areaImportada('Direito do Trabalho')).toBe('trabalhista');
    expect(areaImportada('Família e Sucessões')).toBe('familia');
    expect(areaImportada('Ambiental')).toBe('outra');
    expect(statusImportado('Arquivado definitivamente')).toBe('arquivado');
    expect(statusImportado('Em andamento')).toBe('ativo');
    expect(naturezaImportada('Despesa', false)).toBe('despesa');
    expect(naturezaImportada('', true)).toBe('despesa');
    expect(categoriaImportada('Honorários contratuais', 'receita')).toBe('honorarios');
    expect(categoriaImportada('Aluguel sala', 'despesa')).toBe('aluguel');
    expect(categoriaImportada('Honorários', 'despesa')).toBe('outros');
  });
});

describe('trilhas e chat', () => {
  it('cada perfil tem a sua trilha, sem passos repetidos', () => {
    for (const t of TRILHAS) expect(new Set(t.passos.map((p) => p.id)).size).toBe(t.passos.length);
    expect(trilhaDe('estagiario').passos.map((p) => p.id)).toContain('horas');
    expect(trilhaDe('desconhecido').perfil).toBe('associado');
  });

  it('Slack e Teams: formato de cada um e só endereços dos serviços', () => {
    const a = { nivel: 'critico', titulo: 'Prazo vence hoje', corpo: 'Contestação', destinatario: 'Luísa', link: 'https://sciadv/prazos' };
    expect(mensagemChat('slack', a)).toMatchObject({ text: '🔴 Prazo vence hoje (Luísa)' });
    const t = mensagemChat('teams', a) as { attachments: { content: { body: { text: string }[]; actions: { url: string }[] } }[] };
    expect(t.attachments[0]!.content.body[0]!.text).toBe('🔴 Prazo vence hoje');
    expect(t.attachments[0]!.content.actions[0]!.url).toBe('https://sciadv/prazos');
    expect(webhookValido('slack', 'https://hooks.slack.com/services/T/B/X')).toBe(true);
    expect(webhookValido('slack', 'https://evil.com/hooks.slack.com')).toBe(false);
    expect(webhookValido('teams', 'https://prod-01.westus.logic.azure.com/workflows/x')).toBe(true);
    expect(webhookValido('teams', 'http://example.com')).toBe(false);
    expect(webhookValido('slack', 'http://127.0.0.1:9999/x')).toBe(true);
  });
});
