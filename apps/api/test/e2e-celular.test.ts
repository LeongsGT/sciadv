// Testes de ponta a ponta da API (celular e acesso, terceira rodada): botões da notificação, modo
// audiência com rota e resultado, e assinatura do cliente na tela (backlog 293, 294, 296 e 297).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente } from './apoio.js';

prepararAmbiente('celular');

const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 300)); v = await fn(); }
  return v;
};
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

describe('notificação com ação (293)', () => {
  it('tarefa: concluir e adiar direto do aviso', async () => {
    const t1 = (await amb.req('POST', '/tarefas', { titulo: 'Ligar para o perito', responsavelId: DEMO.luisa, dataInterna: hoje() }, helena)).corpo;
    const t2 = (await amb.req('POST', '/tarefas', { titulo: 'Separar documentos', responsavelId: DEMO.luisa }, helena)).corpo;
    const avisos = await esperarAte(() => alertasDe(luisa), (l) => l.filter((a) => a.tipo === 'tarefa_atribuida').length >= 2);
    const a1 = avisos.find((a) => a.titulo.includes('Ligar para o perito'))!;
    const a2 = avisos.find((a) => a.titulo.includes('Separar documentos'))!;
    expect((await amb.req('POST', `/alertas/${a1.id}/acao`, { acao: 'adiar' }, luisa)).corpo).toEqual({ feito: true, mensagem: 'Tarefa adiada para amanhã.' });
    expect((await amb.req('POST', `/alertas/${a2.id}/acao`, { acao: 'concluir' }, luisa)).corpo).toEqual({ feito: true, mensagem: 'Tarefa concluída.' });
    expect((await amb.req('POST', `/alertas/${a2.id}/acao`, { acao: 'concluir' }, luisa)).corpo).toMatchObject({ feito: false, mensagem: /já foi concluída/ });
    expect((await amb.req('POST', `/alertas/${a1.id}/acao`, { acao: 'cumprido' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/alertas/${a1.id}/acao`, { acao: 'adiar' }, helena)).status).toBe(404); // aviso de outra pessoa
    const tarefas = (await amb.req('GET', '/tarefas', undefined, luisa)).corpo as { id: string; status: string; data_interna: string | null }[];
    expect(tarefas.find((t) => t.id === t2.id)?.status ?? 'concluida').toBe('concluida');
    const adiada = tarefas.find((t) => t.id === t1.id);
    if (adiada?.data_interna) expect(adiada.data_interna.slice(0, 10) > hoje()).toBe(true);
  });

  it('prazo: cumprido pelo aviso só para quem pode dar baixa sem comprovante', async () => {
    const criar = async (quem: string, responsavelId: string) => (await amb.req('POST', '/prazos', {
      processoId: DEMO.procMarcos, descricao: `Prazo do aviso ${responsavelId.slice(-2)}`, quantidade: 1, unidade: 'dias_corridos', dataPublicacao: hoje(), responsavelId,
    }, quem)).corpo as { id: string };
    const p1 = await criar(luisa, DEMO.helena); // quem cria o próprio prazo não recebe aviso
    const p2 = await criar(helena, DEMO.luisa);
    const daHelena = (await esperarAte(() => alertasDe(helena), (l) => l.some((a) => a.titulo.includes('Prazo do aviso a1')))).find((a) => a.titulo.includes('Prazo do aviso a1'))!;
    const daLuisa = (await esperarAte(() => alertasDe(luisa), (l) => l.some((a) => a.titulo.includes('Prazo do aviso a3')))).find((a) => a.titulo.includes('Prazo do aviso a3'))!;
    expect((await amb.req('POST', `/alertas/${daLuisa.id}/acao`, { acao: 'cumprido' }, luisa)).corpo)
      .toEqual({ feito: false, abrir: `/processos/${DEMO.procMarcos}`, mensagem: 'Anexe o comprovante de protocolo para dar baixa.' });
    expect((await amb.req('POST', `/alertas/${daHelena.id}/acao`, { acao: 'cumprido' }, helena)).corpo).toEqual({ feito: true, mensagem: 'Prazo marcado como cumprido.' });
    const prazos = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.prazos as { id: string; status: string }[];
    expect(prazos.find((p) => p.id === p1.id)?.status).toBe('cumprido_sem_comprovante');
    expect(prazos.find((p) => p.id === p2.id)?.status).toBe('aberto');
  });
});

describe('modo audiência (294 e 297)', () => {
  it('ficha resumida, rota e resultado anotado no processo', async () => {
    const ev = (await amb.req('POST', '/agenda', { tipo: 'audiencia', titulo: 'Audiência de instrução', data: hoje(), horaInicio: '23:00', horaFim: '23:30', processoId: DEMO.procMarcos, modalidade: 'presencial',
      endereco: 'Av. Augusto de Lima, 1549, Belo Horizonte - MG', participantes: [DEMO.luisa] }, helena)).corpo;
    expect(ev.id).toBeTruthy();
    const a = (await amb.req('GET', `/eventos/${ev.id}/audiencia`, undefined, luisa)).corpo;
    expect(a.evento).toMatchObject({ titulo: 'Audiência de instrução', resultado: null });
    expect(a.rota.google).toBe('https://www.google.com/maps/dir/?api=1&destination=Av.%20Augusto%20de%20Lima%2C%201549%2C%20Belo%20Horizonte%20-%20MG');
    expect(a.rota.waze).toContain('navigate=yes');
    expect(a.processo).toMatchObject({ id: DEMO.procMarcos });
    expect(a.partes.some((p: { eh_cliente: boolean }) => p.eh_cliente)).toBe(true);
    expect((await amb.req('POST', `/eventos/${ev.id}/resultado`, { resultado: 'x' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/eventos/${ev.id}/resultado`, { resultado: 'Sem acordo; prazo de 15 dias para memoriais.' }, luisa)).status).toBe(200);
    const depois = (await amb.req('GET', `/eventos/${ev.id}/audiencia`, undefined, helena)).corpo;
    expect(depois.evento).toMatchObject({ resultado: 'Sem acordo; prazo de 15 dias para memoriais.', resultado_por: 'Luísa Martins' });
    expect(depois.notas[0].corpo).toBe('Resultado (Audiência de instrução): Sem acordo; prazo de 15 dias para memoriais.');
  });
});

describe('assinatura na tela (296)', () => {
  it('PDF novo com a página de assinatura', async () => {
    const original = await PDFDocument.create();
    original.addPage([595, 842]).drawText('Contrato de honorários', { x: 50, y: 760, size: 14 });
    const doc = (await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'contrato', arquivoNome: 'contrato.pdf', mime: 'application/pdf',
      arquivoBase64: Buffer.from(await original.save()).toString('base64') }, helena)).corpo;
    const png = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'assinatura.png')).toString('base64');
    expect((await amb.req('POST', `/documentos/${doc.id}/assinar-na-tela`, { nome: 'Marcos Pereira', assinaturaPng: 'abc' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/documentos/${doc.id}/assinar-na-tela`, { nome: 'Marcos Pereira', cpf: '123', assinaturaPng: png }, luisa)).status).toBe(400);
    const r = await amb.req('POST', `/documentos/${doc.id}/assinar-na-tela`, { nome: 'Marcos Pereira', cpf: '529.982.247-25', assinaturaPng: `data:image/png;base64,${png}` }, luisa);
    expect(r.status).toBe(201);
    const ficha = (await amb.req('GET', `/documento/${r.corpo.id}`, undefined, helena)).corpo;
    expect(ficha).toMatchObject({ nome_arquivo: 'contrato (assinado na tela).pdf', descricao: 'Assinado na tela por Marcos Pereira', mime_type: 'application/pdf' });
    const arq = await fetch(`${amb.api}/documentos/${r.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    const pdf = await PDFDocument.load(Buffer.from(await arq.arrayBuffer()));
    expect(pdf.getPageCount()).toBe(2);
  });
});
