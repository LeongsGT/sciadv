// @vitest-environment happy-dom
// Testes de componentes dos formulários críticos (backlog 215): prazo, baixa de prazo, cliente e o
// envio genérico. As Server Actions são trocadas por funções falsas; o que se testa é a tela.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const simularPrazo = vi.fn();
const buscarCep = vi.fn();
vi.mock('@/app/acoes', () => ({
  simularPrazo: (fd: FormData) => simularPrazo(fd),
  buscarCep: (cep: string) => buscarCep(cep),
  enviarDocumento: vi.fn(), excluirDocumento: vi.fn(),
}));

const { BaixaPrazo, FormAcao, NovoPrazo } = await import('@/components/formularios');
const { FormCliente } = await import('@/components/clientes');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

/** Server Action falsa, com a assinatura das de verdade (estado anterior e FormData). */
const acaoFalsa = (fn: () => Promise<{ ok?: string; erro?: string }>) => vi.fn<(estado: unknown, fd: FormData) => Promise<{ ok?: string; erro?: string }>>(fn);

const enviar = async (botao: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: botao })); });
};

describe('FormAcao', () => {
  it('manda os campos para a ação e mostra o erro sem apagar o que foi digitado', async () => {
    const acao = acaoFalsa(async () => ({ erro: 'CPF inválido.' }));
    render(<FormAcao acao={acao} rotulo="Salvar" limparAoSalvar><input aria-label="Nome" name="nome" defaultValue="" /></FormAcao>);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Maria' } });
    await enviar('Salvar');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('CPF inválido.'));
    const fd = acao.mock.calls[0]![1];
    expect(fd.get('nome')).toBe('Maria');
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Maria');
  });

  it('deu certo: mostra a mensagem e limpa quando pedido', async () => {
    const acao = acaoFalsa(async () => ({ ok: 'Salvo.' }));
    render(<FormAcao acao={acao} rotulo="Salvar" limparAoSalvar><input aria-label="Nome" name="nome" defaultValue="" /></FormAcao>);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Maria' } });
    await enviar('Salvar');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Salvo.'));
    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('');
  });
});

const tipos = [
  { id: 't1', codigo: 'contestacao', nome: 'Contestação', quantidade: 15, unidade: 'dias_uteis', base_legal: 'CPC, art. 335', esteira_modelo_codigo: 'peca' },
  { id: 't2', codigo: 'manifestacao', nome: 'Manifestação', quantidade: 5, unidade: 'dias_corridos', base_legal: null, esteira_modelo_codigo: null },
] as never[];
const usuarios = [{ id: 'u1', nome: 'Helena', eu: true }, { id: 'u2', nome: 'Rafael', eu: false }] as never[];
const calculo = {
  dataDisponibilizacao: '2026-03-02', dataPublicacao: '2026-03-03', inicioContagem: '2026-03-04', vencimento: '2026-03-24',
  quantidadeEfetiva: 15, unidade: 'dias_uteis', rito: 'comum', avisos: [], marcos: [{ tipo: 'protocolo', data: '2026-03-23' }],
  diasExcluidos: [{ data: '2026-03-10', motivo: 'dia_nao_util', descricao: 'Feriado municipal' }], prorrogacoes: [],
};

describe('NovoPrazo', () => {
  const montar = (sugestao?: { tipoPrazoId: string; quantidade: number; unidade: string }) => {
    const acao = acaoFalsa(async () => ({ ok: 'Prazo criado.' }));
    render(<NovoPrazo acao={acao} processoId="p1" intimacaoId="i1" dataInicial="2026-03-02" tipos={tipos} usuarios={usuarios} euId="u1" sugestao={sugestao} />);
    return acao;
  };

  it('a sugestão da intimação já vem escolhida, com quantidade e descrição', () => {
    montar({ tipoPrazoId: 't1', quantidade: 15, unidade: 'dias_uteis' });
    expect((screen.getByLabelText('Tipo de prazo') as HTMLSelectElement).value).toBe('t1');
    expect((screen.getByLabelText('Descrição') as HTMLInputElement).value).toBe('Contestação');
    expect(screen.getByText('CPC, art. 335')).toBeTruthy();
    expect(screen.getByLabelText(/Criar as tarefas da esteira/)).toBeTruthy();
  });

  it('só cria depois de calcular; mudar um campo invalida o cálculo', async () => {
    simularPrazo.mockResolvedValue({ calculo });
    const acao = montar();
    const criar = () => screen.getByRole('button', { name: 'Criar prazo' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Tipo de prazo'), { target: { value: 't2' } });
    expect((screen.getByLabelText('Prazo') as HTMLInputElement).value).toBe('5');
    expect((screen.getByLabelText('Contagem') as HTMLSelectElement).value).toBe('dias_corridos');
    expect(criar().disabled).toBe(true);

    await enviar('Calcular vencimento');
    await waitFor(() => expect(screen.getByText('24/03/2026')).toBeTruthy());
    const fd = simularPrazo.mock.calls[0]![0] as FormData;
    expect([fd.get('processoId'), fd.get('intimacaoId'), fd.get('tipoPrazoId'), fd.get('data')]).toEqual(['p1', 'i1', 't2', '2026-03-02']);
    expect(screen.getByText(/Feriado municipal 10\/03\/2026/)).toBeTruthy();
    expect(screen.getByText(/Protocolo 23\/03\/2026/)).toBeTruthy();
    expect(criar().disabled).toBe(false);

    fireEvent.change(screen.getByLabelText('Prazo'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Prazo').closest('form')!);
    expect(criar().disabled).toBe(true);
    expect(acao).not.toHaveBeenCalled();
  });

  it('dobro pede o motivo; horas pedem a hora; ajuste do vencimento pede justificativa', async () => {
    simularPrazo.mockResolvedValue({ calculo });
    montar();
    fireEvent.click(screen.getByLabelText('Prazo em dobro'));
    expect((screen.getByLabelText('Motivo do prazo em dobro') as HTMLInputElement).required).toBe(true);
    fireEvent.change(screen.getByLabelText('Contagem'), { target: { value: 'horas' } });
    expect(screen.getByLabelText('Hora da intimação')).toBeTruthy();
    expect(screen.queryByLabelText('A data é de')).toBeNull();
    await enviar('Calcular vencimento');
    await waitFor(() => screen.getByText(/Usar outra data de vencimento/));
    fireEvent.click(screen.getByLabelText(/Usar outra data de vencimento/));
    // Defeito achado por este teste: o clique no ajuste apagava o cálculo (e os campos do ajuste sumiam).
    expect((screen.getByLabelText('Justificativa do ajuste') as HTMLInputElement).required).toBe(true);
    fireEvent.change(screen.getByLabelText('Justificativa do ajuste'), { target: { value: 'Portaria de suspensão local' } });
    expect((screen.getByRole('button', { name: 'Criar prazo' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('erro do cálculo aparece para a pessoa', async () => {
    simularPrazo.mockResolvedValue({ erro: 'Data inválida.' });
    montar();
    await enviar('Calcular vencimento');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Data inválida.'));
  });
});

describe('BaixaPrazo', () => {
  it('quem não é gestor só baixa com comprovante', () => {
    render(<BaixaPrazo acao={vi.fn()} id="pz1" gestor={false} />);
    expect((screen.getByLabelText(/Comprovante de protocolo/) as HTMLInputElement).required).toBe(true);
    expect(screen.queryByLabelText('Sem comprovante')).toBeNull();
  });

  it('gestor pode baixar sem comprovante, com justificativa', async () => {
    const acao = acaoFalsa(async () => ({ ok: 'Baixado.' }));
    render(<BaixaPrazo acao={acao} id="pz1" gestor />);
    fireEvent.click(screen.getByLabelText('Sem comprovante'));
    expect(screen.queryByLabelText(/Comprovante de protocolo/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Justificativa/), { target: { value: 'Protocolado no balcão do fórum.' } });
    await enviar('Confirmar baixa');
    await waitFor(() => expect(acao).toHaveBeenCalled());
    const fd = acao.mock.calls[0]![1];
    expect([fd.get('id'), fd.get('modo'), fd.get('justificativa')]).toEqual(['pz1', 'sem_comprovante', 'Protocolado no balcão do fórum.']);
  });
});

describe('FormCliente', () => {
  it('máscaras de CPF, CNPJ e telefone; pessoa jurídica troca os campos', () => {
    render(<FormCliente acao={vi.fn()} rotulo="Cadastrar" />);
    fireEvent.change(screen.getByLabelText('CPF'), { target: { value: '12345678901' } });
    expect((screen.getByLabelText('CPF') as HTMLInputElement).value).toBe('123.456.789-01');
    fireEvent.change(screen.getByLabelText('WhatsApp'), { target: { value: '31999990001' } });
    expect((screen.getByLabelText('WhatsApp') as HTMLInputElement).value).toBe('(31) 99999-0001');
    fireEvent.click(screen.getByLabelText('Pessoa jurídica'));
    expect(screen.getByLabelText('Razão social *')).toBeTruthy();
    expect(screen.queryByLabelText('RG')).toBeNull();
    fireEvent.change(screen.getByLabelText('CNPJ'), { target: { value: '12345678000195' } });
    expect((screen.getByLabelText('CNPJ') as HTMLInputElement).value).toBe('12.345.678/0001-95');
  });

  it('CEP preenche o endereço; CEP não achado avisa', async () => {
    buscarCep.mockResolvedValueOnce({ logradouro: 'Rua da Bahia', bairro: 'Centro', cidade: 'Belo Horizonte', uf: 'MG' }).mockResolvedValueOnce(null);
    render(<FormCliente acao={vi.fn()} rotulo="Cadastrar" />);
    const cep = screen.getByLabelText(/^CEP/);
    fireEvent.change(cep, { target: { value: '30160-011' } });
    await act(async () => { fireEvent.blur(cep); });
    await waitFor(() => expect((screen.getByLabelText('Cidade') as HTMLInputElement).value).toBe('Belo Horizonte'));
    expect((screen.getByLabelText('UF') as HTMLSelectElement).value).toBe('MG');
    expect(buscarCep).toHaveBeenCalledWith('30160-011');
    fireEvent.change(cep, { target: { value: '00000-000' } });
    await act(async () => { fireEvent.blur(cep); });
    await waitFor(() => expect(screen.getByText(/CEP não encontrado/)).toBeTruthy());
  });
});
