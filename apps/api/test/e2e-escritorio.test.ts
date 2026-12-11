// Testes de ponta a ponta da API (escritorio): Agenda, horas, documentos, clientes, ritos e IA, infraestrutura e qualidade.
// Sobem banco e API reais (ver ambiente.ts e apoio.ts); rodam em `pnpm test` e no CI.
import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

prepararAmbiente('escritorio');

describe('agenda: séries, salas, disponibilidade e iCal', () => {
  const doMes = async (token: string, de: string, ate: string) =>
    (await amb.req('GET', `/agenda?de=${de}&ate=${ate}`, undefined, token)).corpo.eventos as
      { id: string; titulo: string; data: string; hora_inicio: string; serie_id: string | null; sala: string | null }[];

  it('compromisso semanal vira série; editar e cancelar "este e os seguintes"', async () => {
    const r = await amb.req('POST', '/agenda', {
      tipo: 'reuniao', titulo: 'Reunião semanal E2E', data: '2027-02-01', horaInicio: '09:00', horaFim: '10:00',
      recorrencia: 'semanal', repetirAte: '2027-03-01', participantes: [DEMO.luisa],
    }, helena);
    expect(r.corpo.ocorrencias).toBe(5);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'x', data: '2027-02-01', horaInicio: '09:00', recorrencia: 'semanal', repetirAte: '2027-01-01' }, helena)).status).toBe(400);
    const serie = (await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo === 'Reunião semanal E2E');
    expect(serie.map((e) => e.data)).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22', '2027-03-01']);
    const terceira = serie[2]!;
    const ed = await amb.req('PATCH', `/agenda/${terceira.id}`, {
      tipo: 'reuniao', titulo: 'Reunião semanal E2E (nova hora)', data: '2027-02-16', horaInicio: '14:00', horaFim: '15:00', participantes: [DEMO.luisa], escopo: 'seguintes',
    }, helena);
    expect(ed.corpo.alterados).toBe(3);
    const depois = (await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo.startsWith('Reunião semanal E2E'));
    expect(depois.map((e) => `${e.data} ${e.hora_inicio}`)).toEqual(['2027-02-01 09:00', '2027-02-08 09:00', '2027-02-16 14:00', '2027-02-23 14:00', '2027-03-02 14:00']);
    const c = await amb.req('POST', `/agenda/${depois[3]!.id}/cancelar`, { escopo: 'seguintes' }, helena);
    expect(c.corpo.cancelados).toBe(2);
    expect((await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo.startsWith('Reunião semanal E2E'))).toHaveLength(3);
    // Mensal no dia 31 cai no último dia dos meses curtos.
    const m = await amb.req('POST', '/agenda', { tipo: 'outro', titulo: 'Fechamento mensal E2E', data: '2027-01-31', horaInicio: '17:00', recorrencia: 'mensal', repetirAte: '2027-04-30' }, helena);
    expect(m.corpo.ocorrencias).toBe(4);
    expect((await doMes(helena, '2027-01-01', '2027-04-30')).filter((e) => e.titulo === 'Fechamento mensal E2E').map((e) => e.data))
      .toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('sala não pode ser reservada duas vezes no mesmo horário; só a gestão cadastra salas', async () => {
    expect((await amb.req('POST', '/salas', { nome: 'Sala X' }, luisa)).status).toBe(403);
    const sala = await amb.req('POST', '/salas', { nome: 'Sala de reuniões E2E', capacidade: 8 }, helena);
    expect(sala.status).toBe(201);
    expect((await amb.req('POST', '/salas', { nome: 'Sala de reuniões E2E' }, helena)).status).toBe(400);
    const base = { tipo: 'reuniao', data: '2027-05-10', salaId: sala.corpo.id };
    expect((await amb.req('POST', '/agenda', { ...base, titulo: 'Reunião na sala E2E', horaInicio: '10:00', horaFim: '11:00' }, luisa)).status).toBe(201);
    const choque = await amb.req('POST', '/agenda', { ...base, titulo: 'Outra reunião', horaInicio: '10:30', horaFim: '11:30' }, rafael);
    expect(choque.status).toBe(400);
    expect(choque.corpo.message).toMatch(/Sala de reuniões E2E.*10\/05 às 10:00.*Reunião na sala E2E/);
    expect((await amb.req('POST', '/agenda', { ...base, titulo: 'Logo depois', horaInicio: '11:00', horaFim: '12:00' }, rafael)).status).toBe(201);
    // Série com uma ocorrência em choque: nada é criado.
    const serie = await amb.req('POST', '/agenda', { ...base, data: '2027-05-03', titulo: 'Série na sala', horaInicio: '10:15', recorrencia: 'semanal', repetirAte: '2027-05-17' }, rafael);
    expect(serie.status).toBe(400);
    expect((await doMes(rafael, '2027-05-01', '2027-05-31')).some((e) => e.titulo === 'Série na sala')).toBe(false);
    expect((await doMes(rafael, '2027-05-10', '2027-05-10')).find((e) => e.titulo === 'Logo depois')?.sala).toBe('Sala de reuniões E2E');
  });

  it('disponibilidade mostra os horários livres em comum', async () => {
    await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Ocupa Luísa E2E', data: '2027-06-07', horaInicio: '09:00', horaFim: '12:00', participantes: [DEMO.luisa] }, helena);
    await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Ocupa Rafael E2E', data: '2027-06-07', horaInicio: '14:00', horaFim: '15:30', participantes: [DEMO.rafael] }, helena);
    const r = (await amb.req('GET', `/agenda/disponibilidade?de=2027-06-07&dias=2&duracao=60&participantes=${DEMO.luisa},${DEMO.rafael}`, undefined, helena)).corpo;
    expect(r.dias[0].livres).toEqual([{ inicio: '08:00', fim: '09:00' }, { inicio: '12:00', fim: '14:00' }, { inicio: '15:30', fim: '19:00' }]);
    expect(r.dias[0].ocupados.map((o: { titulo: string }) => o.titulo)).toEqual(['Ocupa Luísa E2E', 'Ocupa Rafael E2E']);
    expect(r.dias[1].livres).toEqual([{ inicio: '08:00', fim: '19:00' }]);
    const longa = (await amb.req('GET', `/agenda/disponibilidade?de=2027-06-07&duracao=150&participantes=${DEMO.luisa},${DEMO.rafael}`, undefined, helena)).corpo;
    expect(longa.dias[0].livres).toEqual([{ inicio: '15:30', fim: '19:00' }]);
    expect((await amb.req('GET', '/agenda/disponibilidade?de=2027-06-07', undefined, helena)).status).toBe(400);
  });

  it('link iCal pessoal: compromissos e prazos da pessoa, sem sessão, e pode ser desligado', async () => {
    expect((await amb.req('GET', '/agenda/assinatura', undefined, luisa)).corpo.ativa).toBe(false);
    const { token } = (await amb.req('POST', '/agenda/assinatura', {}, luisa)).corpo;
    const ics = await fetch(`${amb.api}/ical/${token}.ics`);
    expect(ics.status).toBe(200);
    expect(ics.headers.get('content-type')).toMatch(/text\/calendar/);
    const texto = await ics.text();
    expect(texto).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(texto).toContain('X-WR-CALNAME:SciAdv · Luísa Martins');
    expect(texto).toContain('SUMMARY:Reunião na sala E2E');
    expect(texto).toContain('LOCATION:Sala Sala de reuniões E2E');
    expect(texto).toMatch(/SUMMARY:Prazo fatal: /);
    expect(texto).not.toContain('Ocupa Rafael E2E');
    expect(texto.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect((await fetch(`${amb.api}/ical/${token.slice(0, -2)}xx`)).status).toBe(404);
    await amb.req('DELETE', '/agenda/assinatura', undefined, luisa);
    expect((await fetch(`${amb.api}/ical/${token}`)).status).toBe(404);
  });
});

describe('timesheet e cronômetro', () => {
  it('cronômetro na tarefa, lançamento manual, totais e quem vê o quê', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa cronometrada E2E', responsavelId: DEMO.luisa, processoId: DEMO.procHorizonte }, helena);
    const ini = await amb.req('POST', '/timesheet/iniciar', { tarefaId: t.corpo.id }, luisa);
    expect(ini.status).toBe(200);
    const rodando = (await amb.req('GET', '/timesheet/rodando', undefined, luisa)).corpo;
    expect(rodando).toMatchObject({ tarefa: 'Tarefa cronometrada E2E', processo_id: DEMO.procHorizonte, minutos: null });
    // Ligar outro cronômetro encerra o anterior.
    const outro = await amb.req('POST', '/timesheet/iniciar', { descricao: 'Estudo E2E' }, luisa);
    expect(outro.corpo.parado.id).toBe(ini.corpo.id);
    expect((await amb.req('POST', '/timesheet/parar', {}, luisa)).corpo.minutos).toBe(1);
    expect((await amb.req('POST', '/timesheet/parar', {}, luisa)).status).toBe(400);

    expect((await amb.req('POST', '/timesheet', { data: '2026-11-25', tempo: 'abc' }, luisa)).status).toBe(400);
    const man = await amb.req('POST', '/timesheet', { data: '2026-11-25', tempo: '1:30', processoId: DEMO.procHorizonte, descricao: 'Petição E2E' }, luisa);
    expect(man.status).toBe(201);
    await amb.req('POST', '/timesheet', { data: '2026-11-26', tempo: '2', descricao: 'Interno E2E', faturavel: false }, rafael);

    const minha = (await amb.req('GET', '/timesheet?de=2026-11-01', undefined, luisa)).corpo;
    expect(minha.itens.every((i: { usuario: string }) => i.usuario === 'Luísa Martins')).toBe(true);
    expect(minha.itens.find((i: { descricao: string }) => i.descricao === 'Petição E2E')).toMatchObject({ minutos: 90, cliente: 'Construtora Horizonte Ltda.' });
    expect(minha.porCliente.find((x: { nome: string }) => x.nome === 'Construtora Horizonte Ltda.').minutos).toBeGreaterThanOrEqual(91);

    const gestao = (await amb.req('GET', '/timesheet?de=2026-11-01', undefined, helena)).corpo;
    const rafa = gestao.porPessoa.find((x: { nome: string }) => x.nome === 'Rafael Costa');
    expect(rafa).toMatchObject({ minutos: 120, faturaveis: 0 });
    expect(gestao.total).toBeGreaterThanOrEqual(212);

    expect((await amb.req('PATCH', `/timesheet/${man.corpo.id}`, { tempo: '45min' }, helena)).status).toBe(404);
    expect((await amb.req('PATCH', `/timesheet/${man.corpo.id}`, { tempo: '45min' }, luisa)).status).toBe(200);
    expect((await amb.req('DELETE', `/timesheet/${man.corpo.id}`, undefined, rafael)).status).toBe(404);
    const x = await fetch(`${amb.api}/timesheet/planilha?de=2026-11-01`, { headers: { authorization: `Bearer ${helena}` } });
    expect(x.status).toBe(200);
    expect(Buffer.from(await x.arrayBuffer()).toString('utf8')).toContain('Interno E2E');
    expect((await amb.req('DELETE', `/timesheet/${man.corpo.id}`, undefined, luisa)).status).toBe(200);
  });
});

describe('documentos: modelos, Word e busca no texto', () => {
  /** PDF mínimo e válido com uma linha de texto (Helvetica), com a tabela xref certa. */
  const pdfComTexto = (texto: string) => {
    const conteudo = `BT /F1 12 Tf 72 720 Td (${texto}) Tj ET`;
    const objetos = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ];
    let saida = '%PDF-1.4\n';
    const offsets: number[] = [];
    objetos.forEach((o, i) => { offsets.push(Buffer.byteLength(saida, 'latin1')); saida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(saida, 'latin1');
    saida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    saida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(saida, 'latin1');
  };
  const buscar = async (q: string, token = helena) => (await amb.req('GET', `/documentos/busca?q=${encodeURIComponent(q)}`, undefined, token)).corpo as
    { resultados: { id: string; nome_arquivo: string; trecho: string | null; numero_cnj: string | null }[]; pendentes: number };
  const esperar = async (cond: () => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 250)); }
    return false;
  };

  it('modelos padrão, campos, criação, duplicação e padrão protegido', async () => {
    const lista = (await amb.req('GET', '/modelos', undefined, luisa)).corpo as { id: string; nome: string; padrao: boolean }[];
    expect(lista.filter((m) => m.padrao).map((m) => m.nome)).toEqual(expect.arrayContaining([
      'Procuração ad judicia et extra', 'Contrato de prestação de serviços advocatícios', 'Declaração de hipossuficiência', 'Substabelecimento com reserva de poderes']));
    expect((await amb.req('GET', '/modelos/campos', undefined, luisa)).corpo.flatMap((g: { campos: string[][] }) => g.campos.map((c) => c[0]))).toContain('cliente.qualificacao');
    const proc = lista.find((m) => m.nome === 'Procuração ad judicia et extra')!;
    expect((await amb.req('PATCH', `/modelos/${proc.id}`, { nome: 'x', categoria: 'outro', conteudo: 'texto qualquer aqui' }, helena)).status).toBe(404);
    const copia = await amb.req('POST', `/modelos/${proc.id}/duplicar`, {}, luisa);
    expect(copia.status).toBe(201);
    expect((await amb.req('GET', `/modelos/${copia.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ nome: 'Procuração ad judicia et extra (cópia)', padrao: false });
    const novo = await amb.req('POST', '/modelos', { nome: 'Notificação E2E', categoria: 'notificacao', conteudo: 'Prezado {{cliente.nome}}, processo {{processo.numero}}. {{campo.inexistente}}' }, luisa);
    expect(novo.status).toBe(201);
    expect((await amb.req('POST', '/modelos', { nome: 'notificação e2e', categoria: 'outro', conteudo: 'outro texto aqui' }, luisa)).status).toBe(400);
    const g = (await amb.req('POST', `/modelos/${novo.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo;
    expect(g.texto).toMatch(/^Prezado Construtora Horizonte Ltda\., processo \d{7}-\d{2}\.\d{4}/);
    expect(g.desconhecidos).toEqual(['campo.inexistente']);
    expect((await amb.req('DELETE', `/modelos/${proc.id}`, undefined, helena)).status).toBe(404);
    expect((await amb.req('DELETE', `/modelos/${novo.corpo.id}`, undefined, luisa)).status).toBe(200);
  });

  it('procuração e contrato preenchidos pelo cadastro, com o que falta apontado', async () => {
    const lista = (await amb.req('GET', '/modelos', undefined, helena)).corpo as { id: string; nome: string }[];
    const id = (n: string) => lista.find((m) => m.nome === n)!.id;
    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean; pessoa_id: string | null }) => x.eh_cliente && x.pessoa_id).pessoa_id as string;

    const p = (await amb.req('POST', `/modelos/${id('Procuração ad judicia et extra')}/gerar`, { processoId: DEMO.procHorizonte }, helena)).corpo;
    expect(p.texto).toContain('**Construtora Horizonte Ltda.**, pessoa jurídica de direito privado');
    expect(p.texto).toContain('Helena Andrade, advogado(a), inscrito(a) na OAB/MG nº 123.456');
    expect(p.texto).toMatch(/FINALIDADE ESPECÍFICA:\*\* Processo nº \d{7}-/);

    await amb.req('POST', '/financeiro/contratos', { pessoaId, tipo: 'misto', descricao: 'Defesa na ação de cobrança', valor: '5.000,00', percentualExito: '20' }, helena);
    const c = (await amb.req('POST', `/modelos/${id('Contrato de prestação de serviços advocatícios')}/gerar`, { pessoaId }, helena)).corpo;
    expect(c.texto).toContain('Defesa na ação de cobrança');
    expect(c.texto).toContain('o valor de R$ 5.000,00 (cinco mil reais), acrescido de 20% (20 por cento) sobre o proveito econômico obtido');
    expect(c.faltando).toContain('escritorio.cidade');
    expect(c.texto).toContain('comarca de [preencher: cidade/uf do escritório]');
    expect(c.arquivo).toBe('Contrato de prestação de serviços advocatícios - Construtora Horizonte Ltda.');

    // Salvar gera o Word nos documentos do cliente e do processo, já pesquisável.
    const s = await amb.req('POST', `/modelos/${id('Procuração ad judicia et extra')}/salvar`, { processoId: DEMO.procHorizonte }, helena);
    expect(s.status).toBe(201);
    const arq = await fetch(`${amb.api}/documentos/${s.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    expect(arq.headers.get('content-type')).toMatch(/wordprocessingml/);
    const bin = Buffer.from(await arq.arrayBuffer());
    expect(bin.subarray(0, 2).toString()).toBe('PK');
    expect(bin.toString('utf8')).toContain('Construtora Horizonte Ltda.');
    expect(bin.toString('utf8')).toContain('<w:jc w:val="center"/>');
    expect((await buscar('outorgante horizonte')).resultados.some((r) => r.id === s.corpo.id)).toBe(true);
    const baixar = await fetch(`${amb.api}/modelos/${id('Declaração de hipossuficiência')}/docx?pessoaId=${pessoaId}`, { headers: { authorization: `Bearer ${helena}` } });
    expect(baixar.status).toBe(200);
    expect(baixar.headers.get('content-disposition')).toMatch(/Declara%C3%A7%C3%A3o/);
  });

  it('blocos reutilizáveis: mudar o endereço num bloco vale em todos os modelos e apagar em uso avisa (backlog 430)', async () => {
    // Campo escritorio.endereco disponível em /modelos/campos e salvo em PATCH /escritorio.
    const campos = (await amb.req('GET', '/modelos/campos', undefined, helena)).corpo.flatMap((g: { campos: string[][] }) => g.campos.map((c) => c[0]));
    expect(campos).toContain('escritorio.endereco');
    const escAtual = (await amb.req('GET', '/escritorio', undefined, helena)).corpo;
    const salvarEsc = await amb.req('PATCH', '/escritorio', {
      nome: escAtual.nome, cidade: escAtual.cidade ?? 'Belo Horizonte', uf: escAtual.uf ?? 'MG',
      endereco: 'Av. Afonso Pena, 1500, sala 801',
      minuta: 4, revisao: 2, protocolo: 1, horaProtocolo: '16:00',
    }, helena);
    expect(salvarEsc.status).toBe(200);
    expect((await amb.req('GET', '/escritorio', undefined, helena)).corpo.endereco).toBe('Av. Afonso Pena, 1500, sala 801');

    // Validação do nome do bloco (inválido, reservado, duplicado).
    expect((await amb.req('POST', '/modelos/blocos', { nome: 'Rodapé', conteudo: 'x' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/modelos/blocos', { nome: 'escritorio', conteudo: 'x' }, luisa)).status).toBe(400);
    const bloco = await amb.req('POST', '/modelos/blocos', {
      nome: 'rodape_escritorio', descricao: 'Endereço para o fecho',
      conteudo: '{{escritorio.nome}} — {{escritorio.endereco}}',
    }, luisa);
    expect(bloco.status).toBe(201);
    expect((await amb.req('POST', '/modelos/blocos', { nome: 'rodape_escritorio', conteudo: 'outro' }, luisa)).status).toBe(400);

    // Dois modelos citando o mesmo bloco.
    const m1 = await amb.req('POST', '/modelos', { nome: 'Petição com bloco 1', categoria: 'peticao', conteudo: 'Peça 1 para {{cliente.nome}}.\n{{bloco.rodape_escritorio}}' }, luisa);
    const m2 = await amb.req('POST', '/modelos', { nome: 'Petição com bloco 2', categoria: 'peticao', conteudo: 'Peça 2.\n{{bloco.rodape_escritorio}}' }, luisa);
    expect(m1.status).toBe(201);
    expect(m2.status).toBe(201);

    const g1Antes = (await amb.req('POST', `/modelos/${m1.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo;
    const g2Antes = (await amb.req('POST', `/modelos/${m2.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo;
    expect(g1Antes.texto).toContain('Av. Afonso Pena, 1500, sala 801');
    expect(g2Antes.texto).toContain('Av. Afonso Pena, 1500, sala 801');

    // Prévia de texto avulso e criação de peça a partir do modelo também expandem o bloco.
    const prev = (await amb.req('POST', '/modelos/previa', { conteudo: 'Topo\n{{bloco.rodape_escritorio}}' }, luisa)).corpo;
    expect(prev.texto).toContain('Av. Afonso Pena, 1500, sala 801');
    const peca = await amb.req('POST', `/processos/${DEMO.procHorizonte}/pecas`, {
      titulo: 'Peça gerada com bloco', tipoPeca: 'manifestacao', modeloId: m1.corpo.id,
    }, luisa);
    expect(peca.status).toBe(201);
    const pecaLida = (await amb.req('GET', `/pecas/${peca.corpo.id}`, undefined, luisa)).corpo;
    expect(pecaLida.texto).toContain('Av. Afonso Pena, 1500, sala 801');

    // Trocar o conteúdo do bloco muda os dois modelos na hora.
    expect((await amb.req('PATCH', `/modelos/blocos/${bloco.corpo.id}`, {
      nome: 'rodape_escritorio', descricao: 'Novo endereço',
      conteudo: 'Rua da Bahia, 2000 — Belo Horizonte/MG',
    }, luisa)).status).toBe(200);
    expect((await amb.req('POST', `/modelos/${m1.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo.texto).toContain('Rua da Bahia, 2000');
    expect((await amb.req('POST', `/modelos/${m2.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo.texto).toContain('Rua da Bahia, 2000');

    // Listagem aponta onde o bloco é usado, e apagar sem confirmar é recusado com 409.
    const listaBlocos = (await amb.req('GET', '/modelos/blocos', undefined, luisa)).corpo as { id: string; nome: string; usado_em: { id: string; nome: string }[] }[];
    const item = listaBlocos.find((b) => b.id === bloco.corpo.id)!;
    expect(item.usado_em.map((m) => m.nome)).toEqual(['Petição com bloco 1', 'Petição com bloco 2']);
    const recusa = await amb.req('DELETE', `/modelos/blocos/${bloco.corpo.id}`, undefined, luisa);
    expect(recusa.status).toBe(409);
    expect(recusa.corpo.message).toContain('Petição com bloco 1');

    // Com confirmação explícita apaga, e o modelo passa a mostrar a marca visível de bloco faltando.
    expect((await amb.req('DELETE', `/modelos/blocos/${bloco.corpo.id}?forcar=sim`, undefined, luisa)).status).toBe(200);
    const depois = (await amb.req('POST', `/modelos/${m1.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo;
    expect(depois.texto).toContain('[[bloco não encontrado: rodape_escritorio]]');
    expect(depois.faltando).toContain('bloco.rodape_escritorio');

    // Limpeza dos modelos criados no teste.
    await amb.req('DELETE', `/modelos/${m1.corpo.id}`, undefined, luisa);
    await amb.req('DELETE', `/modelos/${m2.corpo.id}`, undefined, luisa);
  });

  it('busca acha o texto de dentro do PDF e do Word, sem acento, e respeita o sigilo', async () => {
    const pdf = pdfComTexto('Contestacao trabalhista sobre horas extras do reclamante Zebedeu');
    const env = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'peca', arquivoNome: 'contestacao.pdf', mime: 'application/pdf', arquivoBase64: pdf.toString('base64'),
    }, helena);
    expect(env.status).toBe(201);
    expect(await esperar(async () => (await buscar('zebedeu')).resultados.length > 0)).toBe(true);
    const r = (await buscar('horas  EXTRAS zebed')).resultados[0]!;
    expect(r).toMatchObject({ id: env.corpo.id, nome_arquivo: 'contestacao.pdf' });
    expect(r.trecho).toMatch(/\[\[Zebedeu\]\]/);
    expect((await buscar('zebedeu inexistentepalavra')).resultados).toHaveLength(0);
    expect((await amb.req('GET', '/documentos/busca?q=a', undefined, helena)).status).toBe(400);

    // Sigilo: some da busca de quem não tem acesso ao processo.
    expect((await buscar('zebedeu', luisa)).resultados.length).toBe(1);
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: true, acessos: [] }, helena);
    expect((await buscar('zebedeu', luisa)).resultados).toHaveLength(0);
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: false, acessos: [] }, helena);

    // PDF só com imagem fica marcado como sem texto (precisaria de OCR).
    const vazio = pdfComTexto('');
    const env2 = await amb.req('POST', '/documentos', { processoId: DEMO.procHorizonte, tipo: 'outro', arquivoNome: 'digitalizado.pdf', mime: 'application/pdf', arquivoBase64: vazio.toString('base64') }, helena);
    expect(await esperar(async () => (await buscar('digitalizado')).resultados.some((x) => x.id === env2.corpo.id))).toBe(true);
  });
});

describe('clientes e contatos', () => {
  /** CPF válido a partir de 9 dígitos. */
  const cpf = (base: string) => {
    const dv = (s: string, p: number) => { const r = s.split('').reduce((t, d, i) => t + Number(d) * (p - i), 0) % 11; return r < 2 ? 0 : 11 - r; };
    const d1 = dv(base, 10);
    return `${base}${d1}${dv(base + d1, 11)}`;
  };

  it('contatos reutilizáveis: perito e advogado adverso ligados ao processo, parte contrária pelo cadastro', async () => {
    expect((await amb.req('POST', '/contatos', { nome: 'Sem categoria' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/contatos', { nome: 'Dr. Adverso E2E', categorias: ['advogado_adverso'], oab: '12345SP' }, luisa)).status).toBe(400);
    const adv = await amb.req('POST', '/contatos', { nome: 'Dr. Adverso E2E', categorias: ['advogado_adverso'], oab: '12345/sp', telefone: '(11) 98888-7777' }, luisa);
    expect(adv.status).toBe(201);
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/contatos`, { pessoaId: adv.corpo.id, papel: 'advogado_adverso' }, luisa)).status).toBe(201);
    const perito = await amb.req('POST', `/processos/${DEMO.procHorizonte}/contatos`, { nome: 'Perita Contábil E2E', papel: 'perito', observacao: 'Laudo em 30 dias' }, luisa);
    expect(perito.status).toBe(201);
    const contraria = await amb.req('POST', '/contatos', { nome: 'Empresa Ré Reutilizável E2E', categorias: ['parte_contraria'], documento: '11.444.777/0001-61' }, luisa);
    expect((await amb.req('POST', `/processos/${DEMO.procCumprimento}/partes`, { polo: 'passivo', contatoId: contraria.corpo.id }, luisa)).status).toBe(201);

    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, luisa)).corpo;
    expect(ficha.envolvidos.map((e: { nome: string; papel: string }) => `${e.papel}:${e.nome}`)).toEqual(
      expect.arrayContaining(['advogado_adverso:Dr. Adverso E2E', 'perito:Perita Contábil E2E']));
    expect(ficha.envolvidos.find((e: { nome: string }) => e.nome === 'Dr. Adverso E2E').oab).toBe('12345/SP');

    const lista = (await amb.req('GET', '/contatos?categoria=perito', undefined, luisa)).corpo as { nome: string; processos: number }[];
    expect(lista.find((x) => x.nome === 'Perita Contábil E2E')?.processos).toBe(1);
    const cf = (await amb.req('GET', `/contatos/${contraria.corpo.id}`, undefined, luisa)).corpo;
    expect(cf.processos[0]).toMatchObject({ papel: 'parte (réu)' });
    expect((await amb.req('GET', '/contatos?busca=reutilizavel', undefined, luisa)).corpo.some((x: { id: string }) => x.id === contraria.corpo.id)).toBe(true);
    expect((await amb.req('DELETE', `/processos/${DEMO.procHorizonte}/contatos/${perito.corpo.id}/perito`, undefined, luisa)).status).toBe(200);
  });

  it('conflito de interesses: cliente que já é parte contrária, por nome sem acento/sufixo ou por CPF', async () => {
    const doc = cpf('529982247');
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(7400), cliente: 'Cliente Conflito E2E', parteContraria: 'José da Conceição Comércio LTDA' }, helena);
    expect(p.status).toBe(201);
    const novo = await amb.req('POST', '/clientes', { nome: 'Jose da Conceicao Comercio', documento: doc }, helena);
    const ficha = (await amb.req('GET', `/clientes/${novo.corpo.id}`, undefined, helena)).corpo;
    expect(ficha.conflito.map((x: { processo_id: string }) => x.processo_id)).toContain(p.corpo.id);
    const proc = (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo;
    expect(proc.conflito).toEqual([{ parte: 'José da Conceição Comércio LTDA', clientes: [{ id: novo.corpo.id, nome: 'Jose da Conceicao Comercio' }] }]);
    const avulso = (await amb.req('GET', `/conflitos?nome=${encodeURIComponent('JOSÉ DA CONCEIÇÃO COMÉRCIO S/A')}`, undefined, helena)).corpo;
    expect(avulso.clientes.map((x: { id: string }) => x.id)).toContain(novo.corpo.id);
    expect(avulso.contrarias.map((x: { processo_id: string }) => x.processo_id)).toContain(p.corpo.id);
    expect((await amb.req('GET', '/conflitos?nome=Ninguem%20Assim%20Existe', undefined, helena)).corpo).toEqual({ clientes: [], contrarias: [] });
  });

  it('aniversariantes do mês aparecem no Meu dia', async () => {
    const hoje = (await amb.req('GET', '/cockpit', undefined, luisa)).corpo.hoje as string;
    const nasc = `1980-${hoje.slice(5, 7)}-${hoje.slice(8, 10)}`;
    await amb.req('POST', '/clientes', { nome: 'Aniversariante E2E', nascimento: nasc, whatsapp: '(31) 99999-0000' }, luisa);
    const a = (await amb.req('GET', '/cockpit', undefined, luisa)).corpo.aniversariantes as { nome: string; idade: number; dia: string }[];
    expect(a.find((x) => x.nome === 'Aniversariante E2E')).toMatchObject({ idade: Number(hoje.slice(0, 4)) - 1980, dia: `${hoje.slice(8, 10)}/${hoje.slice(5, 7)}` });
  });

  it('importar clientes de CSV (Excel em português) e de .xlsx, com prévia e erros por linha', async () => {
    const d1 = cpf('111444777');
    const csv = `Nome;CPF/CNPJ;E-mail;Celular;Data de Nascimento;Cidade;UF;Coluna Estranha\n`
      + `Maria Importada E2E;${d1};maria@exemplo.com;(31) 98765-4321;15/03/1985;Belo Horizonte;mg;x\n`
      + `"Silva; Pedro Importado E2E";;pedro@exemplo;;;;;\n`
      + `Repetida E2E;${d1};;;;;;\n`
      + `;;;;;;;\n`;
    const enviar = (corpo: Record<string, unknown>) => amb.req('POST', '/clientes/importar', corpo, helena);
    const previa = (await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64') })).corpo;
    expect(previa.colunas.map((c: { rotulo: string | null }) => c.rotulo)).toEqual(['Nome', 'CPF/CNPJ', 'E-mail', 'Telefone', 'Nascimento', 'Cidade', 'UF', null]);
    expect(previa).toMatchObject({ total: 3, validas: 1, importados: 0 });
    expect(previa.linhas[1]).toMatchObject({ linha: 3, nome: 'Silva; Pedro Importado E2E', erro: 'E-mail inválido.' });
    expect(previa.linhas[2].erro).toMatch(/repetido/);
    const ok = (await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64'), confirmar: true })).corpo;
    expect(ok.importados).toBe(1);
    const maria = (await amb.req('GET', '/clientes?busca=Maria%20Importada', undefined, helena)).corpo[0];
    expect(maria).toMatchObject({ documento: d1, uf: 'MG', telefone: '31987654321', cidade: 'Belo Horizonte' });
    expect((await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64') })).corpo.linhas[0].erro).toMatch(/Já cadastrado/);

    // .xlsx gerado pelo próprio SciAdv (mesmo formato do Excel), com data como número.
    const { planilha } = await import('../src/relatorios/xlsx.js');
    const xlsx = planilha({ aba: 'Clientes', titulo: 'ignorado', colunas: [{ nome: 'Nome' }, { nome: 'Nascimento' }, { nome: 'Profissão' }],
      linhas: [['Xavier Planilha E2E', { data: '1990-07-04' }, 'Engenheiro']] });
    // A planilha do SciAdv tem título na linha 1: tirando a linha 1, o cabeçalho é a linha 3; aqui testamos o erro amigável.
    expect((await enviar({ arquivoNome: 'c.xlsx', arquivoBase64: xlsx.toString('base64') })).corpo.message).toMatch(/coluna do nome/);
    const xlsx2 = planilha({ aba: 'Clientes', titulo: 'Nome', colunas: [{ nome: 'Xavier Planilha E2E' }], linhas: [] });
    expect((await enviar({ arquivoNome: 'c.xlsx', arquivoBase64: xlsx2.toString('base64') })).corpo).toMatchObject({ total: 1, validas: 1, linhas: [{ nome: 'Xavier Planilha E2E', erro: null }] });
    expect((await enviar({ arquivoNome: 'c.pdf', arquivoBase64: Buffer.from('x').toString('base64') })).corpo.message).toMatch(/xlsx/);
  });

  it('funil: lead vira proposta e, fechado, vira cliente; perdido pede motivo', async () => {
    const r = await amb.req('POST', '/funil', { titulo: 'Revisional de contrato E2E', nome: 'Lead Captado E2E', telefone: '(31) 3333-4444', origem: 'indicacao', valorEstimado: '8.000,00', area: 'civel' }, luisa);
    expect(r.status).toBe(201);
    let f = (await amb.req('GET', '/funil', undefined, luisa)).corpo;
    expect(f.itens.find((x: { id: string }) => x.id === r.corpo.id)).toMatchObject({ etapa: 'lead', pessoa: 'Lead Captado E2E', eh_cliente: false, valor_estimado: '8000.00' });
    expect((await amb.req('GET', '/clientes?busca=Lead%20Captado', undefined, luisa)).corpo).toHaveLength(0);
    await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'proposta' }, luisa);
    expect((await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'perdido' }, luisa)).status).toBe(400);
    await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'fechado' }, luisa);
    expect((await amb.req('GET', '/clientes?busca=Lead%20Captado', undefined, luisa)).corpo).toHaveLength(1);
    const outro = await amb.req('POST', '/funil', { titulo: 'Consulta E2E', nome: 'Lead Perdido E2E', origem: 'site' }, luisa);
    await amb.req('PATCH', `/funil/${outro.corpo.id}`, { etapa: 'perdido', motivoPerda: 'Achou caro' }, luisa);
    f = (await amb.req('GET', '/funil', undefined, luisa)).corpo;
    expect(f.fechados).toBeGreaterThanOrEqual(1);
    expect(f.perdidos).toBeGreaterThanOrEqual(1);
    expect(f.porOrigem.find((x: { origem: string }) => x.origem === 'indicacao')).toMatchObject({ fechados: 1 });
  });
});

describe('processos e prazos: ritos, horas, casos, classificação e IA', () => {
  it('rito do processo muda a contagem: Juizado sem dobro, penal em dias corridos', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(7500), cliente: 'Cliente Juizado E2E', rito: 'juizado_especial' }, helena);
    expect(p.status).toBe(201);
    const calc = (await amb.req('POST', '/prazos/calcular', { processoId: p.corpo.id, quantidade: 10, unidade: 'dias_uteis', emDobro: true, dataPublicacao: '2026-03-02' }, helena)).corpo;
    expect(calc).toMatchObject({ rito: 'juizado_especial', quantidadeEfetiva: 10 });
    expect(calc.avisos[0]).toMatch(/Juizado Especial não há prazo em dobro/);
    expect((await amb.req('PATCH', `/processos/${p.corpo.id}`, { rito: 'penal' }, helena)).status).toBe(200);
    const penal = (await amb.req('POST', '/prazos/calcular', { processoId: p.corpo.id, quantidade: 5, unidade: 'dias_uteis', dataPublicacao: '2026-03-06' }, helena)).corpo;
    expect(penal).toMatchObject({ rito: 'penal', unidade: 'dias_corridos', inicioContagem: '2026-03-09', vencimento: '2026-03-13' });
    expect((await amb.req('PATCH', `/processos/${p.corpo.id}`, { rito: 'eleitoral' }, helena)).status).toBe(400);
    expect((await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo.rito).toBe('penal');
  });

  it('prazo em horas: vencimento com hora, sem marcos e sem recálculo', async () => {
    const semHora = await amb.req('POST', '/prazos', { processoId: DEMO.procHorizonte, descricao: 'x', quantidade: 48, unidade: 'horas', dataPublicacao: '2026-03-02' }, helena);
    expect(semHora.corpo.message).toMatch(/data e a hora/);
    const r = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, descricao: 'Manifestação em 48 horas E2E', quantidade: 48, unidade: 'horas', dataHoraIntimacao: '2026-12-02T15:30',
    }, helena);
    expect(r.status).toBe(201);
    expect(r.corpo.vencimento).toBe('2026-12-04');
    const pz = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo.prazos.find((x: { id: string }) => x.id === r.corpo.id);
    expect(pz).toMatchObject({ hora_vencimento: '15:30:00', unidade: 'horas' });
    expect((await amb.req('POST', `/prazos/${r.corpo.id}/recalcular`, {}, helena)).corpo.message).toMatch(/horas/);
    await amb.req('POST', `/prazos/${r.corpo.id}/cancelar`, {}, helena);
  });

  it('caso sem número CNJ: consultivo e administrativo com número interno, sem captura', async () => {
    expect((await amb.req('POST', '/processos', { tipoCaso: 'consultivo', cliente: 'Cliente Consultivo E2E' }, helena)).corpo.message).toMatch(/Descreva o caso/);
    const a = await amb.req('POST', '/processos', { tipoCaso: 'consultivo', assunto: 'Parecer sobre reorganização societária', cliente: 'Cliente Consultivo E2E', area: 'empresarial' }, helena);
    const b = await amb.req('POST', '/processos', { tipoCaso: 'administrativo', classe: 'Processo administrativo no PROCON', cliente: 'Cliente Consultivo E2E' }, helena);
    expect(a.status).toBe(201);
    const fa = (await amb.req('GET', `/processos/${a.corpo.id}`, undefined, helena)).corpo;
    const fb = (await amb.req('GET', `/processos/${b.corpo.id}`, undefined, helena)).corpo;
    expect(fa.numero_cnj).toMatch(/^Caso \d+\/\d{4}$/);
    expect(Number(fb.numero_cnj.match(/^Caso (\d+)/)[1])).toBe(Number(fa.numero_cnj.match(/^Caso (\d+)/)[1]) + 1);
    expect(fa).toMatchObject({ tipo_caso: 'consultivo', tribunal: null });
    // Prazo e busca funcionam como num processo.
    const prazo = await amb.req('POST', '/prazos', { processoId: a.corpo.id, descricao: 'Entregar parecer E2E', quantidade: 10, unidade: 'dias_corridos', dataPublicacao: '2026-03-02' }, helena);
    expect(prazo.status).toBe(201);
    expect((await amb.req('GET', '/processos', undefined, helena)).corpo.some((x: { numero_cnj: string }) => x.numero_cnj === fa.numero_cnj)).toBe(true);
    expect((await amb.req('POST', '/processos', { cliente: 'x' }, helena)).status).toBe(400);
  });

  it('intimações recebem a classificação automática por regras', async () => {
    const { classificarPorRegras } = await import('../src/intimacoes/classificar.js');
    expect(classificarPorRegras('Vistos. JULGO PROCEDENTE o pedido para condenar...')).toBe('sentenca');
    expect(classificarPorRegras('ACÓRDÃO. Vistos, relatados e discutidos estes autos')).toBe('acordao');
    expect(classificarPorRegras('Designo audiência de conciliação para o dia 10/04')).toBe('audiencia');
    expect(classificarPorRegras('Defiro a tutela de urgência requerida')).toBe('decisao');
    expect(classificarPorRegras('Intime-se o autor para, no prazo de 15 dias, manifestar-se sobre a contestação')).toBe('manifestacao');
    expect(classificarPorRegras('Cite-se o réu')).toBe('citacao');
    expect(classificarPorRegras('Conclusos. Cumpra-se.')).toBe('despacho');
    expect(classificarPorRegras('Texto qualquer sem pistas')).toBe('outro');
    let lista: { classificacao: string | null; classificacao_origem: string | null }[] = [];
    for (let i = 0; i < 20; i++) {
      lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo;
      if (lista.length && lista.every((x) => x.classificacao)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(lista.length).toBeGreaterThan(0);
    expect(lista.every((x) => x.classificacao && x.classificacao_origem === 'regras')).toBe(true);
  });

  it('assistente de IA: só o sócio cadastra a chave, teste e resumo pela API da Anthropic (falsa)', async () => {
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo).toMatchObject({ ligada: false, configurada: false });
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/não está ligado/);
    const chave = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/config', { chave: 'abc', ativo: true }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, helena)).corpo).toMatchObject({ ligada: true, configurada: true, chaveFinal: 'ABCD' });
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo).toMatchObject({ ligada: true, configurada: false, chaveFinal: null });

    amb.anthropic.length = 0;
    expect((await amb.req('POST', '/ia/testar', {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/ia/testar', {}, helena)).status).toBe(200);
    // O pedido é achado pelo papel que ele dá ao assistente, e não por ser o último: as rotinas do
    // vigia também falam com a IA falsa, então o último pedido pode ser de outra rotina (foi assim
    // que este teste caiu, encontrando o modelo da triagem do atendimento em vez do do teste).
    const pedido = amb.anthropic.filter((a) => String((a.corpo as { system?: string }).system ?? '')
      .includes('Responda apenas com a palavra OK')).at(-1)!;
    expect(pedido, 'o pedido do teste de conexão não apareceu na IA falsa').toBeDefined();
    expect(pedido.chave).toBe(chave);
    // O teste da chave usa o modelo rápido e barato (backlog 324: modelo por tarefa).
    expect(pedido.corpo).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low' } });
    // Haiku não tem troca de modelo no servidor: nada de fallbacks nesse pedido.
    expect(pedido.corpo.fallbacks).toBeUndefined();
    expect(pedido.beta).not.toContain('server-side-fallback');

    const r = await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa);
    expect(r.status).toBe(200);
    expect(r.corpo.resumo).toMatch(/^Resumo de teste: Processo /);
    expect(String(amb.anthropic.at(-1)!.corpo.messages)).not.toContain('Nota interna');
    expect((await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, luisa)).corpo).toMatchObject({ resumo_ia: r.corpo.resumo, ia_ligada: true });

    amb.anthropicModo = 'recusa';
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/não respondeu/);
    amb.anthropicModo = 'chave_invalida';
    expect((await amb.req('POST', '/ia/testar', {}, helena)).corpo.message).toMatch(/chave da API da Anthropic foi recusada/);
    amb.anthropicModo = 'ok';
    expect((await amb.req('DELETE', '/ia/config', undefined, rafael)).status).toBe(400);
    expect((await amb.req('DELETE', '/ia/config', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo.ligada).toBe(false);
  });
});

describe('infraestrutura: anexos cifrados, exportação e registro de erros', () => {
  it('anexo fica cifrado no disco e volta original pela API', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const conteudo = Buffer.from('Conteudo secreto do anexo E2E 12345');
    const env = await amb.req('POST', '/documentos', { processoId: DEMO.procHorizonte, tipo: 'outro', arquivoNome: 'segredo.txt', mime: 'text/plain', arquivoBase64: conteudo.toString('base64') }, helena);
    expect(env.status).toBe(201);
    const pasta = join(import.meta.dirname, '.arquivos');
    const achar = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? achar(p) : [p];
    });
    const arq = achar(pasta).filter((p) => p.endsWith('segredo.txt')).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!;
    const bruto = readFileSync(arq);
    expect(bruto.subarray(0, 8).toString()).toBe('SCIAENC1');
    expect(bruto.includes(conteudo)).toBe(false);
    const volta = await fetch(`${amb.api}/documentos/${env.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    expect(Buffer.from(await volta.arrayBuffer()).equals(conteudo)).toBe(true);
  });

  it('exportação completa (só sócio) e dados de um cliente, em zip legível', async () => {
    const { lerZip } = await import('../src/documentos/texto.js');
    expect((await amb.req('GET', '/exportacao', undefined, rafael)).status).toBe(403);
    const r = await fetch(`${amb.api}/exportacao`, { headers: { authorization: `Bearer ${helena}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toMatch(/sciadv-exportacao-\d{4}-\d{2}-\d{2}\.zip/);
    const zip = lerZip(Buffer.from(await r.arrayBuffer()));
    const nomes = [...zip.keys()];
    expect(nomes).toEqual(expect.arrayContaining(['escritorio.json', 'dados/processos.json', 'dados/prazos.json', 'dados/pessoas.json', 'auditoria.json', 'LEIA-ME.txt']));
    expect(nomes.some((n) => n.startsWith('dados/config_'))).toBe(false);
    const processos = JSON.parse(zip.get('dados/processos.json')!.toString('utf8')) as { id: string }[];
    expect(processos.some((p) => p.id === DEMO.procHorizonte)).toBe(true);
    const segredo = nomes.find((n) => n.startsWith('documentos/') && n.endsWith('segredo.txt'))!;
    expect(zip.get(segredo)!.toString()).toBe('Conteudo secreto do anexo E2E 12345');
    const aud = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string } }[];
    expect(aud.some((a) => a.detalhe.acao === 'exportacao_completa')).toBe(true);

    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean; pessoa_id: string | null }) => x.eh_cliente && x.pessoa_id).pessoa_id;
    expect((await amb.req('GET', `/clientes/${pessoaId}/exportacao`, undefined, luisa)).status).toBe(403);
    const rc = await fetch(`${amb.api}/clientes/${pessoaId}/exportacao`, { headers: { authorization: `Bearer ${rafael}` } });
    expect(rc.status).toBe(200);
    const zc = lerZip(Buffer.from(await rc.arrayBuffer()));
    const d = JSON.parse(zc.get('dados.json')!.toString('utf8'));
    expect(d.pessoa.nome).toBe('Construtora Horizonte Ltda.');
    expect(d.processos.length).toBeGreaterThan(0);
    expect([...zc.keys()].some((n) => n.endsWith('segredo.txt'))).toBe(true);
  });

  it('erro da interface vai para o registro da API; tela Sobre tem as versões', async () => {
    expect((await amb.req('POST', '/diagnostico/erro', { mensagem: 'Erro de teste E2E', url: '/processos', digest: 'abc' })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 200));
    expect(amb.registros()).toContain('Erro de teste E2E | tela: /processos | ref: abc');
    const s = (await amb.req('GET', '/diagnostico', undefined, luisa)).corpo;
    expect(s.node).toMatch(/^v\d+/);
    expect(s.documentos).toBeGreaterThanOrEqual(1);
    expect((await amb.req('GET', '/diagnostico')).status).toBe(401);

    // Painel de erros para o suporte (backlog 116): agrupado pela mensagem, só o sócio vê.
    await amb.req('POST', '/diagnostico/erro', { mensagem: 'Erro de teste E2E', url: '/agenda', digest: 'def' });
    await new Promise((r) => setTimeout(r, 300));
    expect((await amb.req('GET', '/diagnostico/erros', undefined, luisa)).status).toBe(403);
    const erros = (await amb.req('GET', '/diagnostico/erros', undefined, helena)).corpo as { mensagem: string; vezes: number; tela: string }[];
    expect(erros.find((e) => e.mensagem === 'Erro de teste E2E')).toMatchObject({ vezes: 2, tela: '/agenda' });
    expect((await amb.req('DELETE', '/diagnostico/erros', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/diagnostico/erros', undefined, helena)).corpo).toEqual([]);
  });
});

describe('qualidade e uso', () => {
  it('tour de primeiro uso fica marcado por pessoa e pode ser refeito', async () => {
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(false);
    expect((await amb.req('POST', '/notificacoes/tour', {}, rafael)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(true);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.tourConcluido).toBe(false);
    await amb.req('POST', '/notificacoes/tour', { refazer: true }, rafael);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(false);
  });
});
