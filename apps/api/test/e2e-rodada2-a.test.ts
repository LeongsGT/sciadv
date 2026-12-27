// Testes de ponta a ponta da API (rodada2-a): Segunda rodada: segurança e LGPD, intimações e prazos, processos e tribunais, documentos e IA.
// Sobem banco e API reais (ver ambiente.ts e apoio.ts); rodam em `pnpm test` e no CI.
import { describe, expect, it } from 'vitest';
import { cnj, DEMO, pdfComTexto as pdfDiario } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { randomBytes } from 'node:crypto';
import forge from 'node-forge';
import { gerarDocx } from '../src/modelos/docx.js';

prepararAmbiente('rodada2-a');

describe('segurança e LGPD', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const FIREFOX = { 'x-sciadv-ua': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0' };

  it('sessões por aparelho: lista, aviso de aparelho novo e encerrar uma sessão sozinha', async () => {
    const outra = await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123' }, undefined, FIREFOX);
    expect(outra.status).toBe(200);
    const tokenFirefox = outra.corpo.token as string;
    const lista = (await amb.req('GET', '/auth/sessoes', undefined, helena)).corpo;
    const firefox = lista.sessoes.find((s: { navegador: string; sistema: string }) => s.navegador === 'Firefox' && s.sistema === 'Linux');
    expect(firefox).toBeTruthy();
    expect(lista.atual).toBeTruthy();
    expect(lista.sessoes.some((s: { id: string }) => s.id === lista.atual)).toBe(true);
    const aviso = await esperarAte(() => alertasDe(helena), (a) => a.some((x) => x.tipo === 'login_suspeito'));
    expect(aviso.find((x) => x.tipo === 'login_suspeito')).toMatchObject({ titulo: 'Novo acesso à sua conta' });

    expect((await amb.req('GET', '/auth/eu', undefined, tokenFirefox)).status).toBe(200);
    expect((await amb.req('POST', `/auth/sessoes/${firefox.id}/encerrar`, {}, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/auth/sessoes/${lista.atual}/encerrar`, {}, helena)).corpo.message).toMatch(/está usando agora/);
    expect((await amb.req('POST', `/auth/sessoes/${firefox.id}/encerrar`, {}, helena)).status).toBe(200);
    const depois = await amb.req('GET', '/auth/eu', undefined, tokenFirefox);
    expect(depois.status).toBe(401);
    expect(depois.corpo.message).toMatch(/encerrada/);
    expect((await amb.req('GET', '/auth/eu', undefined, helena)).status).toBe(200);
    // A sócia vê as sessões de outra pessoa; a associada não vê as da sócia.
    expect((await amb.req('GET', `/usuarios/${DEMO.luisa}/sessoes`, undefined, helena)).corpo.sessoes.length).toBeGreaterThan(0);
    expect((await amb.req('GET', `/usuarios/${DEMO.helena}/sessoes`, undefined, luisa)).status).toBe(400);
  });

  it('somente leitura e acesso até uma data: consulta sim, mudança não', async () => {
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: true }, rafael)).status).toBe(403);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.helena}`, { somenteLeitura: true }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/processos', undefined, rafael)).status).toBe(200);
    const r = await amb.req('POST', '/processos', { numeroCnj: cnj(9801), cliente: 'Não Pode' }, rafael);
    expect(r.status).toBe(403);
    expect(r.corpo.message).toMatch(/somente leitura/);
    expect((await amb.req('POST', '/alertas/lidos', {}, rafael)).status).toBeLessThan(300);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo).toMatchObject({ somenteLeitura: true });
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { acessoAte: '2020-01-01' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { acessoAte: '2099-12-31' }, helena)).status).toBe(200);
    const equipe = (await amb.req('GET', '/equipe', undefined, helena)).corpo.find((p: { id: string }) => p.id === DEMO.rafael);
    expect(equipe).toMatchObject({ somente_leitura: true, acesso_ate: '2099-12-31' });
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: false, acessoAte: '' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/processos', { numeroCnj: cnj(9801), cliente: 'Agora Pode' }, rafael)).status).toBe(201);
  });

  it("documentos: quem abriu fica registrado; PDF baixado por quem não é sócio sai com marca d'água", async () => {
    const pdf = pdfDiario([['Peça de teste para a marca d\'água.']]);
    const d = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'peca', arquivoNome: 'peca.pdf', mime: 'application/pdf', arquivoBase64: pdf.toString('base64') }, luisa);
    expect(d.status).toBe(201);
    const baixar = (token: string) => fetch(`${amb.api}/documentos/${d.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${token}` } });
    const daLuisa = await baixar(luisa);
    expect(daLuisa.headers.get('x-sciadv-marca-dagua')).toBe('1');
    const marcado = Buffer.from(await daLuisa.arrayBuffer());
    expect(marcado.subarray(0, 5).toString()).toBe('%PDF-');
    expect(marcado.equals(pdf)).toBe(false);
    const daHelena = await baixar(helena);
    expect(daHelena.headers.get('x-sciadv-marca-dagua')).toBeNull();
    expect(Buffer.from(await daHelena.arrayBuffer()).equals(pdf)).toBe(true);

    const acessos = (await amb.req('GET', `/documentos/${d.corpo.id}/acessos`, undefined, helena)).corpo;
    expect(acessos.map((a: { nome: string }) => a.nome)).toEqual(expect.arrayContaining(['Luísa Martins', 'Helena Andrade']));
    expect((await amb.req('GET', `/documentos/${d.corpo.id}/acessos`, undefined, luisa)).status).toBe(403);

    expect((await amb.req('PUT', '/lgpd/guarda', { anos: 10, marcaDagua: false }, helena)).status).toBe(200);
    expect(Buffer.from(await (await baixar(luisa)).arrayBuffer()).equals(pdf)).toBe(true);
    expect((await amb.req('PUT', '/lgpd/guarda', { anos: 10, marcaDagua: true }, helena)).status).toBe(200);
  });

  it('chave de segurança (FIDO2): cadastra, entra com ela, desafio de uso único; endereço por IP não serve', async () => {
    const { createHash: hash, generateKeyPairSync, sign: assinar } = await import('node:crypto');
    const b64 = (b: Buffer) => b.toString('base64url');
    // CBOR mínimo (inteiros, bytes, texto e mapas) para montar a credencial como um autenticador de verdade.
    const cab = (maior: number, n: number) => (n < 24 ? Buffer.from([(maior << 5) | n]) : n < 256 ? Buffer.from([(maior << 5) | 24, n]) : Buffer.from([(maior << 5) | 25, n >> 8, n & 255]));
    const cbor = (v: unknown): Buffer => {
      if (typeof v === 'number') return v >= 0 ? cab(0, v) : cab(1, -1 - v);
      if (Buffer.isBuffer(v)) return Buffer.concat([cab(2, v.length), v]);
      if (typeof v === 'string') return Buffer.concat([cab(3, Buffer.byteLength(v)), Buffer.from(v)]);
      const m = v as Map<unknown, unknown>;
      return Buffer.concat([cab(5, m.size), ...[...m].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
    };
    const origem = 'http://localhost:3000';
    const rpHash = hash('sha256').update('localhost').digest();
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const credId = randomBytes(16);
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));

    expect((await amb.req('POST', '/auth/passkeys/opcoes', { origem: 'http://192.168.0.10:47800' }, helena)).corpo.message).toMatch(/endereço IP/);
    const op = (await amb.req('POST', '/auth/passkeys/opcoes', { origem }, helena)).corpo;
    expect(op.rp.id).toBe('localhost');
    const authData = Buffer.concat([rpHash, Buffer.from([0x41]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, 16]), credId, cose]);
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: op.challenge, origin: origem, crossOrigin: false }));
    const att = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    const cad = await amb.req('POST', '/auth/passkeys', {
      nome: 'Chave de teste',
      resposta: { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(clientData), attestationObject: b64(att), transports: ['usb'] } },
    }, helena);
    expect(cad.status).toBe(201);
    expect((await amb.req('GET', '/auth/passkeys', undefined, helena)).corpo.map((k: { nome: string }) => k.nome)).toEqual(['Chave de teste']);
    expect((await amb.req('GET', '/auth/eu', undefined, helena)).corpo.passkeys).toBe(1);

    // Login: depois da senha, pede a chave.
    const passo1 = (await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem })).corpo;
    expect(passo1).toMatchObject({ precisaCodigo: true, codigo: false });
    expect(passo1.passkey.allowCredentials[0].id).toBe(b64(credId));
    const assertar = (desafio: string, contador: number) => {
      const ad = Buffer.concat([rpHash, Buffer.from([0x01]), Buffer.from([0, 0, 0, contador])]);
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: desafio, origin: origem, crossOrigin: false }));
      const sig = assinar('sha256', Buffer.concat([ad, hash('sha256').update(cd).digest()]), privateKey);
      return { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(sig) } };
    };
    const assercao = assertar(passo1.passkey.challenge, 1);
    const entrou = await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao });
    expect(entrou.status).toBe(200);
    expect(entrou.corpo.token).toBeTruthy();
    // A mesma assinatura não serve de novo (o desafio é de uso único).
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao })).status).toBe(401);
    // Assinatura com outra chave é recusada.
    const p2 = (await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem })).corpo;
    const falsa = assertar(p2.passkey.challenge, 2);
    falsa.response.signature = b64(assinar('sha256', Buffer.from('outra coisa'), generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey));
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao: falsa })).status).toBe(401);
    // Pelo IP da rede, sem o aplicativo autenticador, não há como confirmar.
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem: 'http://192.168.0.10:47800' })).corpo.message).toMatch(/chave de segurança/);

    const id = (await amb.req('GET', '/auth/passkeys', undefined, helena)).corpo[0].id;
    expect((await amb.req('DELETE', `/auth/passkeys/${id}`, undefined, luisa)).status).toBe(400);
    expect((await amb.req('DELETE', `/auth/passkeys/${id}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123' })).corpo.token).toBeTruthy();
  });

  it('titular: relatório do que guardamos, pedido com prazo de 15 dias e eliminação quando nada obriga a guardar', async () => {
    const c = await amb.req('POST', '/clientes', { nome: 'Titular de Teste', email: 'titular@exemplo.com', telefone: '(31) 99999-0000' }, luisa);
    expect(c.status).toBe(201);
    const pessoa = c.corpo.id as string;
    const doc = await amb.req('POST', '/documentos', { pessoaId: pessoa, tipo: 'documento_pessoal', arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('%PDF-1.4 rg').toString('base64') }, luisa);
    expect(doc.status).toBe(201);
    expect((await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, luisa)).status).toBe(403);
    const rel = (await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, helena)).corpo;
    expect(rel.campos.map((x: { campo: string }) => x.campo)).toEqual(expect.arrayContaining(['nome', 'email', 'telefone']));
    expect(rel).toMatchObject({ podeEliminar: true, guarda: [], quantidades: { documentos: 1 } });

    const pedido = await amb.req('POST', '/lgpd/solicitacoes', { tipo: 'eliminacao', pessoaId: pessoa, recebidaEm: '2026-12-01', canal: 'e-mail' }, rafael);
    expect(pedido.corpo).toMatchObject({ titular: 'Titular de Teste', status: 'aberta', recebida_em: '2026-12-01', prazo: '2026-12-16' });
    expect((await amb.req('GET', '/lgpd/solicitacoes', undefined, luisa)).status).toBe(403);

    expect((await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, { confirmacao: 'ELIMINAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, {}, helena)).status).toBe(400);
    const el = await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, { confirmacao: 'ELIMINAR', solicitacaoId: pedido.corpo.id }, helena);
    expect(el.corpo).toMatchObject({ ok: true, documentos: 1, pendencias: [] });
    const depois = (await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, helena)).corpo;
    expect(depois.pessoa).toMatchObject({ eliminada: true });
    expect(depois.campos.map((x: { campo: string }) => x.campo)).toEqual(['nome', 'tipo']);
    expect((await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);
    expect((await amb.req('GET', '/lgpd/solicitacoes', undefined, helena)).corpo.find((s: { id: string }) => s.id === pedido.corpo.id).status).toBe('atendida');

    // Cliente com processo em andamento: precisa guardar, e o relatório diz por quê.
    const marcos = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.partes.find((p: { eh_cliente: boolean; pessoa_id: string | null }) => p.eh_cliente && p.pessoa_id);
    const comProcesso = (await amb.req('GET', `/clientes/${marcos.pessoa_id}/titular`, undefined, helena)).corpo;
    expect(comProcesso.podeEliminar).toBe(false);
    expect(comProcesso.guarda[0].motivo).toMatch(/em andamento/);
    expect((await amb.req('POST', `/clientes/${marcos.pessoa_id}/titular/eliminar`, { confirmacao: 'ELIMINAR' }, helena)).corpo.message).toMatch(/precisam ser guardados/);
  });

  it('pedidos: resposta registrada e aviso à gestão quando o prazo está perto', async () => {
    const quatorze = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    const p = await amb.req('POST', '/lgpd/solicitacoes', { tipo: 'acesso', titular: 'Pessoa Sem Cadastro', recebidaEm: quatorze }, helena);
    expect(p.status).toBe(201);
    const aviso = await esperarAte(() => alertasDe(rafael), (a) => a.some((x) => x.tipo === 'lgpd_prazo'));
    expect(aviso.some((x) => x.tipo === 'lgpd_prazo')).toBe(true);
    expect((await amb.req('PATCH', `/lgpd/solicitacoes/${p.corpo.id}`, { status: 'atendida' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/lgpd/solicitacoes/${p.corpo.id}`, { status: 'atendida', resposta: 'Relatório enviado por e-mail.' }, helena)).corpo).toMatchObject({ status: 'atendida' });
  });

  it('guarda: processo encerrado há mais de 10 anos tem os documentos eliminados com confirmação; o ativo não', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9802), cliente: 'Cliente Antiquíssimo' }, helena);
    expect(p.status).toBe(201);
    const doc = await amb.req('POST', '/documentos', { processoId: p.corpo.id, tipo: 'peca', arquivoNome: 'inicial.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('%PDF-1.4 inicial').toString('base64') }, helena);
    expect((await amb.req('POST', `/processos/${p.corpo.id}/encerrar`, { resultado: 'procedente', encerradoEm: '2014-03-10' }, helena)).status).toBe(200);
    const g = (await amb.req('GET', '/lgpd/guarda', undefined, helena)).corpo;
    expect(g.anos).toBe(10);
    expect(g.processos.find((x: { id: string }) => x.id === p.corpo.id)).toMatchObject({ guarda_ate: '2024-03-10', documentos: 1 });
    expect((await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [p.corpo.id], confirmacao: 'ELIMINAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [DEMO.procMarcos], confirmacao: 'ELIMINAR' }, helena)).corpo.message).toMatch(/prazo de guarda/);
    const r = await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [p.corpo.id], confirmacao: 'ELIMINAR' }, helena);
    expect(r.corpo).toMatchObject({ processos: 1, documentos: 1 });
    expect((await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);
    expect((await amb.req('GET', '/lgpd/guarda', undefined, helena)).corpo.processos.some((x: { id: string }) => x.id === p.corpo.id)).toBe(false);
  });

  it('RIPD: montado com o que o escritório usa; só a gestão vê', async () => {
    // Os serviços ligados entram no relatório: liga o Asaas e a ZapSign aqui mesmo.
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { asaasChave: amb.asaasChave, ambiente: 'sandbox' }, helena)).status).toBe(200);
    expect((await amb.req('PUT', '/assinaturas/config', { token: amb.zapsignToken, ambiente: 'sandbox' }, helena)).status).toBe(200);
    const r = (await amb.req('GET', '/lgpd/ripd', undefined, helena)).corpo;
    expect(r.escritorio.nome).toBeTruthy();
    expect(r.volumes.processos).toBeGreaterThan(0);
    expect(r.servicos).toMatchObject({ asaas: true, zapsign: true });
    expect((await amb.req('GET', '/lgpd/ripd', undefined, luisa)).status).toBe(403);
  });
});

describe('intimações e prazos (segunda rodada)', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  let processo = '';

  it('conferência dupla por tipo de prazo, histórico do prazo e painel com troca de responsável', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9901), cliente: 'Cliente Conferência' }, helena);
    processo = p.corpo.id;
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: ['contestacao'] }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: ['contestacao'] }, helena)).corpo).toEqual({ tipos: ['contestacao'] });
    const tipos = (await amb.req('GET', '/prazos/conferencia-dupla', undefined, luisa)).corpo as { codigo: string; dupla: boolean }[];
    expect(tipos.find((t) => t.codigo === 'contestacao')?.dupla).toBe(true);
    const contestacao = ((await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[]).find((t) => t.codigo === 'contestacao')!;
    const pr = await amb.req('POST', '/prazos', { processoId: processo, tipoPrazoId: contestacao.id, descricao: 'Contestação com dupla conferência', quantidade: 15, unidade: 'dias_uteis', dataDisponibilizacao: '2027-03-01', responsavelId: DEMO.luisa }, helena);
    expect(pr.status).toBe(201);
    const id = pr.corpo.id as string;
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, rafael)).corpo).toMatchObject({ conferencias: 1, faltam: 1 });
    expect((await amb.req('GET', '/prazos?filtro=sem_conferencia', undefined, helena)).corpo.some((x: { id: string }) => x.id === id)).toBe(true);
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, rafael)).corpo.message).toMatch(/outra pessoa/);
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, luisa)).corpo).toMatchObject({ conferencias: 2, faltam: 0 });
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, luisa)).corpo.message).toMatch(/já foi conferido/);
    const lista = (await amb.req('GET', '/prazos?filtro=abertos', undefined, helena)).corpo.find((x: { id: string }) => x.id === id);
    expect(lista).toMatchObject({ conferencias_exigidas: 2, conferido_por: 'Rafael Costa', conferido2_por: 'Luísa Martins' });

    // Painel: a gestão passa o prazo para outra pessoa; o histórico mostra quem mudou.
    const painel = (await amb.req('GET', '/prazos/painel?dias=60', undefined, helena)).corpo;
    expect(painel.pessoas.some((x: { id: string }) => x.id === DEMO.rafael)).toBe(true);
    expect((await amb.req('PATCH', `/prazos/${id}/responsavel`, { responsavelId: DEMO.rafael }, luisa)).status).toBe(403);
    expect((await amb.req('PATCH', `/prazos/${id}/responsavel`, { responsavelId: DEMO.rafael }, helena)).status).toBe(200);
    expect((await alertasDe(rafael)).some((a) => a.titulo === 'Prazo para você: Contestação com dupla conferência')).toBe(true);
    const hist = (await amb.req('GET', `/prazos/${id}/historico`, undefined, luisa)).corpo as { quem: string; mudancas: { campo: string; antes: string; depois: string }[] }[];
    const troca = hist.find((h) => h.mudancas.some((m) => m.campo === 'responsavel_id' && m.antes === 'Luísa Martins'));
    expect(troca).toMatchObject({ quem: 'Helena Andrade' });
    expect(troca!.mudancas.find((m) => m.campo === 'responsavel_id')!.depois).toBe('Rafael Costa');
    expect(hist.at(-1)!.mudancas.some((m) => m.campo === 'data_vencimento')).toBe(true);

    // Portaria de indisponibilidade no dia do vencimento: o prazo é prorrogado sozinho e o histórico registra.
    const venc = lista.data_vencimento as string;
    const ev = await amb.req('POST', '/calendario/eventos', { descricao: 'Portaria 77/2027: PJe fora do ar', efeito: 'indisponibilidade_sistema', dataInicio: venc, abrangencia: 'todos', fonte: 'Portaria de teste' }, helena);
    const rec = ev.corpo.recalculados.find((x: { id: string }) => x.id === id);
    expect(rec).toMatchObject({ antes: venc, mudou: true });
    const aviso = (await alertasDe(rafael)).find((a) => a.tipo === 'prazo_recalculado' && a.titulo.includes('dupla conferência'));
    expect(aviso).toBeTruthy();
    const hist2 = (await amb.req('GET', `/prazos/${id}/historico`, undefined, helena)).corpo as { mudancas: { campo: string; depois: string }[]; justificativa: string | null }[];
    expect(hist2[0]!.mudancas.find((m) => m.campo === 'data_vencimento')?.depois).toBe(rec.depois);
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: [] }, helena)).status).toBe(200);
  });

  it('catálogo de feriados: só entra depois de conferido; vale na comarca e recalcula', async () => {
    const cat = (await amb.req('GET', '/calendario/catalogo?uf=MG&municipio=Belo%20Horizonte&ano=2027', undefined, helena)).corpo;
    expect(cat.municipios).toContain('Belo Horizonte');
    const assuncao = cat.itens.find((i: { descricao: string }) => i.descricao === 'Assunção de Nossa Senhora');
    expect(assuncao.datas[0]).toMatchObject({ ano: 2027, data: '2027-08-15', importado: false });
    const carnaval = cat.itens.find((i: { regra: string }) => i.regra === 'carnaval_terca');
    expect(carnaval.datas.map((d: { data: string }) => d.data)).toEqual(['2027-02-09', '2028-02-29']);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027] }, helena)).corpo.message).toMatch(/conferiu/);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027], conferido: true }, luisa)).status).toBe(403);
    const imp = await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id, carnaval.id], anos: [2027], conferido: true }, helena);
    expect(imp.corpo.importados).toBe(2);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027], conferido: true }, helena)).corpo.importados).toBe(0);
    const depois = (await amb.req('GET', '/calendario/catalogo?uf=MG&municipio=Belo%20Horizonte&ano=2027', undefined, helena)).corpo;
    expect(depois.itens.find((i: { id: number }) => i.id === assuncao.id).datas[0].importado).toBe(true);
    // Vale para processo da comarca de Belo Horizonte (qualquer tribunal) e não para outra comarca.
    const bh = await amb.req('POST', '/processos', { numeroCnj: cnj(9902), cliente: 'Cliente BH', comarca: 'Belo Horizonte' }, helena);
    const base = { quantidade: 1, unidade: 'dias_uteis', dataDisponibilizacao: '2027-08-12' };
    expect((await amb.req('POST', '/prazos/calcular', { ...base, processoId: bh.corpo.id }, helena)).corpo.diasExcluidos.some((d: { data: string }) => d.data === '2027-08-15')).toBe(false); // domingo
    const sim = await amb.req('POST', '/prazos/calcular', { quantidade: 3, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-03', processoId: bh.corpo.id }, helena);
    expect(sim.corpo.diasExcluidos.some((d: { data: string }) => d.data === '2027-02-09')).toBe(true);
  });

  it('sugestão da IA: prazo e tarefa já preenchidos na intimação', async () => {
    await amb.req('PUT', '/ia/config', { chave: 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD', ativo: true }, helena);
    const lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string }[];
    expect(lista.length).toBeGreaterThan(0);
    const id = lista[0]!.id;
    const sug = await amb.req('POST', `/intimacoes/${id}/sugestao-ia`, {}, helena);
    expect(sug.corpo).toMatchObject({ tipoCodigo: 'contestacao', dias: 15, tarefa: { titulo: 'Elaborar contestação' } });
    const pedido = amb.anthropic.at(-1)!;
    expect(String(pedido.corpo.system)).toMatch(/contestacao: Contestação/);
    const intim = (await amb.req('GET', `/intimacoes/${id}`, undefined, helena)).corpo;
    expect(intim.sugestao.ia).toMatchObject({ tipoCodigo: 'contestacao', quantidade: 15, tipoNome: expect.any(String) });
    expect(intim.sugestao.ia.tipoPrazoId).toBeTruthy();
    // Resposta fora do formato: erro claro, sem quebrar a tela.
    const antes = amb.anthropicSugestao;
    amb.anthropicSugestao = 'Não sei.';
    expect((await amb.req('POST', `/intimacoes/${id}/sugestao-ia`, {}, helena)).corpo.message).toMatch(/formato esperado/);
    amb.anthropicSugestao = antes;
  });

  it('intimações por e-mail: só dos remetentes aceitos, ligadas ao processo pelo número', async () => {
    const numero = (await amb.req('GET', `/processos/${processo}`, undefined, helena)).corpo.numero_cnj as string;
    const email = (de: string, assunto: string, corpo: string, id: string) => [
      `From: Secretaria <${de}>`, 'To: intimacoes@escritorio.test', `Subject: ${assunto}`, 'Date: Thu, 03 Dec 2026 10:00:00 -0300',
      `Message-ID: <${id}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', corpo, ''].join('\r\n');
    amb.imapMensagens = [
      { uid: 3, bruto: email('secretaria@tjmg.jus.br', 'Intimação eletrônica', `Fica Vossa Senhoria intimado(a) no processo ${numero} para manifestação em 5 dias.`, 'a1@tjmg') },
      { uid: 5, bruto: email('promocao@loja.com', 'Oferta', `Compre já! ${numero}`, 'a2@loja') },
    ];
    const cfg = { host: '127.0.0.1', porta: amb.portaImap, tls: false, usuario: 'intimacoes@escritorio.test', remetentes: '@tjmg.jus.br' };
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha, remetentes: '' }, helena)).corpo.message).toMatch(/remetentes/);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: 'errada' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo.message).toMatch(/Não foi possível ler a caixa/);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo).toEqual({ importadas: 1 });
    expect(amb.imapComandos.some((c) => c.startsWith('EXAMINE'))).toBe(true); // só leitura
    const lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { processo_id: string; tipo_comunicacao: string; id: string }[];
    const nova = lista.find((i) => i.tipo_comunicacao === 'Intimação por e-mail');
    expect(nova?.processo_id).toBe(processo);
    // Lida de novo: nada repetido.
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo).toEqual({ importadas: 0 });
    expect((await amb.req('GET', '/caixa-intimacoes', undefined, helena)).corpo).toMatchObject({ importadas: 1, ultimo_erro: null, remetentes: ['@tjmg.jus.br'] });
    expect(JSON.stringify((await amb.req('GET', '/caixa-intimacoes', undefined, helena)).corpo)).not.toMatch(/senha/);
  });

  it('plantão: fora do expediente o alerta crítico vai também para o plantonista, e por WhatsApp', async () => {
    expect((await amb.req('PUT', '/auth/whatsapp', { whatsapp: '123' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/auth/whatsapp', { whatsapp: '(31) 98888-7777' }, rafael)).corpo).toEqual({ whatsapp: '5531988887777' });
    expect((await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-errado' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/whatsapp/testar', {}, helena)).corpo.message).toMatch(/Cadastre o seu WhatsApp/);
    expect((await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' }, helena)).status).toBe(200);
    expect(JSON.stringify((await amb.req('GET', '/whatsapp/config', undefined, helena)).corpo)).not.toMatch(/token-whatsapp/);

    // Expediente que já acabou: agora é "fora do horário".
    expect((await amb.req('PUT', '/plantoes/expediente', { inicio: '00:00', fim: '00:01' }, helena)).status).toBe(200);
    const pl = await amb.req('POST', '/plantoes', { usuarioId: DEMO.rafael, inicio: new Date(Date.now() - 3600_000).toISOString(), fim: new Date(Date.now() + 3600_000).toISOString() }, helena);
    expect(pl.status).toBe(201);
    expect((await amb.req('GET', '/plantoes', undefined, luisa)).corpo.plantoes.some((p: { agora: boolean; nome: string }) => p.agora && p.nome === 'Rafael Costa')).toBe(true);
    // Prazo fatal hoje para a Luísa: alerta crítico; o Rafael (plantão) recebe a cópia e o WhatsApp.
    // Publicado há 40 dias, e não há 10: entre 20/12 e 20/01 os prazos ficam suspensos (recesso
    // forense, CPC art. 220), e uma publicação de 10 dias atrás só começaria a contar em janeiro,
    // depois do vencimento de hoje — o banco recusa, e o teste quebrava todo fim de ano.
    const publicacao = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    const pr = await amb.req('POST', '/prazos', { processoId: processo, descricao: 'Prazo de plantão', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: publicacao, dataVencimentoAjustada: hoje(), justificativaAjuste: 'Teste do plantão', responsavelId: DEMO.luisa }, helena);
    expect(pr.status).toBe(201);
    const copia = await esperarAte(() => alertasDe(rafael), (a) => a.some((x) => x.titulo.startsWith('Plantão: ') && x.titulo.includes('Prazo de plantão')));
    expect(copia.find((x) => x.titulo.startsWith('Plantão: ') && x.titulo.includes('Prazo de plantão'))?.nivel).toBe('critico');
    const zap = await esperarAte(async () => amb.whatsappMensagens, (m) => m.some((x) => JSON.stringify(x.corpo).includes('Prazo de plantão')));
    const msg = zap.find((x) => JSON.stringify(x.corpo).includes('Plantão: '))!;
    expect(msg.telefoneId).toBe('1234567890');
    expect(msg.corpo).toMatchObject({ messaging_product: 'whatsapp', to: '5531988887777', type: 'template', template: { name: 'aviso_prazo', language: { code: 'pt_BR' } } });

    await amb.req('DELETE', `/plantoes/${pl.corpo.id}`, undefined, helena);
    await amb.req('PUT', '/plantoes/expediente', { inicio: '08:00', fim: '19:00' }, helena);
    await amb.req('DELETE', '/whatsapp/config', undefined, helena);
  });
});

describe('processos e tribunais (segunda rodada)', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const tjsp = cnj(9951, '2026', '8', '26', '0100');
  const fmt = (n: string) => `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16)}`;
  let processoSp = '';

  it('cadastro pelo número: a consulta pública traz vara, juiz, partes e os andamentos mais recentes', async () => {
    amb.esajPaginas.set(fmt(tjsp), `<html><span id="classeProcesso">Procedimento Comum Cível</span><span id="varaProcesso">3ª Vara Cível</span>
      <span id="juizProcesso">Juiz de Teste</span><div id="valorAcaoProcesso">R$ 50.000,00</div>
      <table id="tableTodasPartes"><tr><td><span class="tipoDeParticipacao">Reqte</span></td><td class="nomeParteEAdvogado">Cliente Paulista</td></tr>
      <tr><td><span class="tipoDeParticipacao">Reqdo</span></td><td class="nomeParteEAdvogado">Empresa Ré Ltda<br><span>Advogado:</span> Dr. Fulano</td></tr></table>
      <tbody id="tabelaTodasMovimentacoes"><tr><td class="dataMovimentacao">01/12/2026</td><td class="descricaoMovimentacao">Recebidos os autos</td></tr></tbody></html>`);
    const prev = (await amb.req('GET', `/processos/consulta-numero?numero=${tjsp}`, undefined, luisa)).corpo;
    expect(prev).toMatchObject({ tribunal: 'TJSP', jaCadastrado: null, orgao: '3ª Vara Cível', juiz: 'Juiz de Teste', valor: 50000 });
    expect(prev.partes.map((p: { nome: string; polo: string }) => `${p.polo}:${p.nome}`)).toEqual(['ativo:Cliente Paulista', 'passivo:Empresa Ré Ltda']);
    expect(prev.fontes).toContain('consulta pública do TJSP');

    const p = await amb.req('POST', '/processos', { numeroCnj: tjsp, cliente: 'Cliente Paulista' }, luisa);
    processoSp = p.corpo.id;
    const ficha = await esperarAte(async () => (await amb.req('GET', `/processos/${processoSp}`, undefined, luisa)).corpo, (f) => Boolean(f.consulta_publica_em));
    expect(ficha).toMatchObject({ juiz: 'Juiz de Teste', orgao_julgador: '3ª Vara Cível' });
    expect(ficha.partes.find((x: { eh_cliente: boolean }) => !x.eh_cliente)).toMatchObject({ nome: 'Empresa Ré Ltda', polo: 'passivo' });
    expect(ficha.partes.filter((x: { nome: string }) => x.nome === 'Cliente Paulista')).toHaveLength(1);
    expect(ficha.andamentos.some((a: { descricao: string }) => a.descricao === 'Recebidos os autos')).toBe(true);
    expect((await amb.req('GET', `/processos/consulta-numero?numero=${tjsp}`, undefined, luisa)).corpo.jaCadastrado).toBe(processoSp);
  });

  // O eSAJ informa só a data, sem hora, e o tribunal publica mais de um ato no mesmo dia. Descartar
  // tudo daquela data na consulta seguinte fazia o segundo ato nunca chegar — e o advogado nunca
  // ficava sabendo dele.
  it('consulta pública: o segundo ato publicado no mesmo dia também entra', async () => {
    const antes = (await amb.req('GET', `/processos/${processoSp}`, undefined, luisa)).corpo
      .andamentos as { descricao: string }[];
    expect(antes.some((a) => a.descricao === 'Recebidos os autos')).toBe(true);

    // Mesma data do andamento que já temos, com um ato novo depois dele.
    amb.esajPaginas.set(fmt(tjsp), `<html><span id="classeProcesso">Procedimento Comum Cível</span>
      <tbody id="tabelaTodasMovimentacoes">
      <tr><td class="dataMovimentacao">01/12/2026</td><td class="descricaoMovimentacao">Recebidos os autos</td></tr>
      <tr><td class="dataMovimentacao">01/12/2026</td><td class="descricaoMovimentacao">Despacho do mesmo dia</td></tr>
      </tbody></html>`);
    expect((await amb.req('POST', `/processos/${processoSp}/andamentos`, undefined, luisa)).status).toBe(200);

    const depois = await esperarAte(
      async () => (await amb.req('GET', `/processos/${processoSp}`, undefined, luisa)).corpo.andamentos as { descricao: string }[],
      (lista) => lista.some((a) => a.descricao === 'Despacho do mesmo dia'),
    );
    // E o que já estava lá não duplicou: a desduplicação é por hash de cada movimento.
    expect(depois.filter((a) => a.descricao === 'Recebidos os autos')).toHaveLength(1);
  });

  it('acompanhamento de processo de terceiros: sem cliente, fora da carteira e dos relatórios', async () => {
    const n = cnj(9952);
    expect((await amb.req('POST', '/processos', { numeroCnj: n }, luisa)).status).toBe(400);
    const p = await amb.req('POST', '/processos', { numeroCnj: n, acompanhamento: true, motivo: 'Caso paradigma do mesmo juízo' }, luisa);
    expect(p.status).toBe(201);
    const carteira = (await amb.req('GET', '/processos?status=todos', undefined, luisa)).corpo as { id: string }[];
    expect(carteira.some((x) => x.id === p.corpo.id)).toBe(false);
    const acomp = (await amb.req('GET', '/processos?vinculo=acompanhamento&status=todos', undefined, luisa)).corpo as { id: string; motivo_acompanhamento: string }[];
    expect(acomp.find((x) => x.id === p.corpo.id)?.motivo_acompanhamento).toBe('Caso paradigma do mesmo juízo');
    const rel = (await amb.req('GET', '/relatorios/processos?status=todos', undefined, helena)).corpo;
    expect(rel.linhas.some((l: { id: string }) => l.id === p.corpo.id)).toBe(false);
  });

  it('provisão e chance de êxito com histórico; relatório da carteira com resumo e planilha em duas abas', async () => {
    expect((await amb.req('PATCH', `/processos/${processoSp}`, { chanceExito: 120 }, helena)).status).toBe(400);
    await amb.req('PATCH', `/processos/${processoSp}`, { risco: 'possivel', valorProvisionado: '10.000,00', chanceExito: 60 }, helena);
    await amb.req('PATCH', `/processos/${processoSp}`, { risco: 'provavel', valorProvisionado: '25.000,00', chanceExito: 30 }, helena);
    const hist = (await amb.req('GET', `/processos/${processoSp}/provisoes`, undefined, helena)).corpo as { risco: string; valor: string; chance_exito: number; registrado_por: string }[];
    expect(hist.slice(0, 2).map((h) => `${h.risco}:${Number(h.valor)}:${h.chance_exito}`)).toEqual(['provavel:25000:30', 'possivel:10000:60']);
    expect(hist[0]!.registrado_por).toBe('Helena Andrade');

    const hoje = new Date().toISOString().slice(0, 10);
    const rel = (await amb.req('GET', `/relatorios/processos?status=todos&de=2026-01-01&ate=${hoje}`, undefined, helena)).corpo;
    expect(rel.resumo.total).toBe(rel.linhas.length);
    expect(rel.resumo.porRisco.find((x: { risco: string }) => x.risco === 'provavel').provisao).toBeGreaterThanOrEqual(25000);
    expect(rel.resumo.maioresProvisoes.some((x: { numero_cnj: string }) => x.numero_cnj === fmt(tjsp))).toBe(true);
    expect(rel.resumo.periodo.novos).toBeGreaterThan(0);
    const x = await fetch(`${amb.api}/relatorios/processos.xlsx?status=todos`, { headers: { authorization: `Bearer ${helena}` } });
    const { lerZip } = await import('../src/documentos/texto.js');
    const partes = lerZip(Buffer.from(await x.arrayBuffer()));
    expect([...partes.keys()]).toEqual(expect.arrayContaining(['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']));
    expect(partes.get('xl/workbook.xml')!.toString()).toMatch(/name="Resumo".*name="Processos"/);
  });

  it('linha do tempo e árvore de relacionados com o próximo prazo de cada um', async () => {
    const lt = (await amb.req('GET', `/processos/${DEMO.procMarcos}/linha-do-tempo`, undefined, helena)).corpo as { tipo: string; quando: string }[];
    expect([...new Set(lt.map((x) => x.tipo))]).toEqual(expect.arrayContaining(['prazo', 'documento']));
    expect(lt.every((x, i) => i === 0 || x.quando <= lt[i - 1]!.quando)).toBe(true);
    const so = (await amb.req('GET', `/processos/${DEMO.procMarcos}/linha-do-tempo?tipos=prazo`, undefined, helena)).corpo as { tipo: string }[];
    expect(so.length).toBeGreaterThan(0);
    expect(so.every((x) => x.tipo === 'prazo')).toBe(true);

    const recurso = await amb.req('POST', '/processos', { numeroCnj: cnj(9953), cliente: 'Cliente Paulista' }, helena);
    const incidente = await amb.req('POST', '/processos', { numeroCnj: cnj(9954), cliente: 'Cliente Paulista' }, helena);
    await amb.req('POST', `/processos/${processoSp}/relacionados`, { tipo: 'recurso', numeroCnj: cnj(9953) }, helena);
    await amb.req('POST', `/processos/${recurso.corpo.id}/relacionados`, { tipo: 'incidente', numeroCnj: cnj(9954) }, helena);
    await amb.req('POST', '/prazos', { processoId: recurso.corpo.id, descricao: 'Contrarrazões', quantidade: 15, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-01' }, helena);
    const arv = (await amb.req('GET', `/processos/${incidente.corpo.id}/arvore`, undefined, helena)).corpo as { id: string; nivel: number; tipo: string | null; atual: boolean; proximo_prazo: { descricao: string } | null }[];
    expect(arv.map((x) => [x.id, x.nivel, x.tipo])).toEqual([[processoSp, 0, null], [recurso.corpo.id, 1, 'recurso'], [incidente.corpo.id, 2, 'incidente']]);
    expect(arv[1]!.proximo_prazo?.descricao).toBe('Contrarrazões');
    expect(arv[2]!.atual).toBe(true);
  });

  it('jurisprudência: atalhos de pesquisa com os termos do processo e julgados guardados', async () => {
    const j = (await amb.req('GET', `/processos/${processoSp}/jurisprudencia`, undefined, luisa)).corpo;
    expect(j.termos).toMatch(/Procedimento Comum Cível/);
    expect(j.pesquisar.map((x: { base: string }) => x.base)).toEqual(['STJ', 'STF', 'TST']);
    expect(j.pesquisar[0].url).toMatch(/^https:\/\/scon\.stj\.jus\.br\/SCON\/pesquisar\.jsp\?livre=/);
    expect((await amb.req('POST', `/processos/${processoSp}/jurisprudencia`, { tribunal: 'STJ', ementa: 'curta' }, luisa)).status).toBe(400);
    const g = await amb.req('POST', `/processos/${processoSp}/jurisprudencia`, { tribunal: 'STJ', numero: 'REsp 1.234.567', julgadoEm: '2025-05-10', ementa: 'Responsabilidade civil. Dano moral configurado. Precedente favorável.', link: 'https://scon.stj.jus.br/x' }, luisa);
    expect(g.status).toBe(201);
    expect((await amb.req('GET', `/processos/${processoSp}/jurisprudencia`, undefined, luisa)).corpo.julgados[0]).toMatchObject({ numero: 'REsp 1.234.567', criado_por: 'Luísa Martins' });
    expect((await amb.req('DELETE', `/processos/${processoSp}/jurisprudencia/${g.corpo.id}`, undefined, luisa)).status).toBe(200);
  });

  it('cálculo judicial com índices do Banco Central, guardado no processo', async () => {
    const corpo = { parcelas: [{ descricao: 'Indenização', valor: '10.000,00', data: '2025-01-15' }], dataCalculo: '2026-01-15', correcao: 'ipca', juros: 'simples', honorariosPercentual: '10' };
    const s = (await amb.req('POST', '/calculos/simular', corpo, luisa)).corpo;
    expect(s.resultado.linhas[0].fatorCorrecao).toBeCloseTo(1.005 ** 12, 6);
    expect(s.resultado.linhas[0].jurosPercentual).toBeCloseTo(12.1667, 3);
    expect(s.resultado.honorarios).toBeCloseTo(s.resultado.subtotal * 0.1, 2);
    expect(amb.bcbConsultas.some((u) => u.includes('bcdata.sgs.433'))).toBe(true);
    // Segunda vez: os índices já estão no banco, sem nova consulta.
    const antes = amb.bcbConsultas.length;
    await amb.req('POST', '/calculos/simular', corpo, luisa);
    expect(amb.bcbConsultas.length).toBe(antes);
    expect((await amb.req('POST', '/calculos/simular', { ...corpo, dataCalculo: '2024-01-01' }, luisa)).corpo.message).toMatch(/depois da data do cálculo/);
    const g = await amb.req('POST', '/calculos', { ...corpo, titulo: 'Atualização da condenação', processoId: processoSp }, luisa);
    expect(g.status).toBe(201);
    const lista = (await amb.req('GET', `/calculos?processoId=${processoSp}`, undefined, luisa)).corpo as { titulo: string; total: string }[];
    expect(lista[0]).toMatchObject({ titulo: 'Atualização da condenação' });
    expect(Number(lista[0]!.total)).toBeCloseTo(s.resultado.total, 2);
  });

  it('protocolo assistido: PDFs no limite do sistema, imagens viram PDF, outros formatos ficam de fora', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    // ~1,5 MB de conteúdo: passa do limite de 1 MB e precisa ser dividido.
    for (let i = 0; i < 45; i++) doc.addPage().drawText(randomBytes(25_000).toString('base64'), { x: 5, y: 800, size: 4, font: f, maxWidth: 590, lineHeight: 4 });
    const grande = Buffer.from(await doc.save({ useObjectStreams: false }));
    expect(grande.length).toBeGreaterThan(1024 * 1024);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const subir = async (nome: string, mime: string, dados: Buffer) =>
      (await amb.req('POST', '/documentos', { processoId: processoSp, tipo: 'outro', arquivoNome: nome, mime, arquivoBase64: dados.toString('base64') }, luisa)).corpo.id as string;
    const ids = [await subir('Petição inicial.pdf', 'application/pdf', grande), await subir('foto.png', 'image/png', png), await subir('planilha.xlsx', 'application/vnd.ms-excel', Buffer.from('x'))];
    expect((await amb.req('PUT', '/processos/protocolo/perfis', { pje: 1, esaj: 30, eproc: 11, projudi: 10 }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/processos/protocolo/perfis', { pje: 1, esaj: 30, eproc: 11, projudi: 10 }, helena)).corpo.pje.limiteMb).toBe(1);
    const r = await fetch(`${amb.api}/processos/${processoSp}/protocolo`, {
      method: 'POST', headers: { authorization: `Bearer ${luisa}`, 'content-type': 'application/json' }, body: JSON.stringify({ documentos: ids, sistema: 'pje' }),
    });
    expect(r.status).toBe(201);
    const { lerZip } = await import('../src/documentos/texto.js');
    const zip = lerZip(Buffer.from(await r.arrayBuffer()));
    const nomes = [...zip.keys()].sort();
    expect(nomes.filter((n) => n.includes('Peticao-inicial-parte')).length).toBeGreaterThan(1);
    expect(nomes.filter((n) => n.endsWith('.pdf')).every((n) => zip.get(n)!.length <= 1024 * 1024)).toBe(true);
    expect(nomes.some((n) => /foto\.pdf$/.test(n))).toBe(true);
    expect(zip.get('LEIA-ME.txt')!.toString()).toMatch(/planilha\.xlsx: NÃO incluído/);
    await amb.req('PUT', '/processos/protocolo/perfis', { pje: 10, esaj: 30, eproc: 11, projudi: 10 }, helena);
  });
});

describe('documentos e IA (segunda rodada)', () => {
  const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64');
  const enviar = async (nome: string, conteudo: Buffer | string, mime = 'text/plain') => (await amb.req('POST', '/documentos', {
    processoId: DEMO.procHorizonte, tipo: 'contrato', arquivoNome: nome, mime, arquivoBase64: Buffer.isBuffer(conteudo) ? conteudo.toString('base64') : b64(conteudo),
  }, luisa)).corpo.id as string;
  let contrato = '';

  it('pastas e etiquetas: organiza e filtra', async () => {
    contrato = await enviar('contrato-servicos.txt', 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS\nCláusula 1. Objeto: prestação de serviços jurídicos.\nCláusula 2. Multa de 10% por atraso.\nCláusula 3. Foro de Belo Horizonte.');
    expect((await amb.req('PATCH', `/documento/${contrato}`, { pasta: 'Contratos 2026', etiquetas: 'Urgente, cliente , urgente' }, luisa)).status).toBe(200);
    expect((await amb.req('PATCH', `/documento/${contrato}`, { etiquetas: ['x'.repeat(41)] }, luisa)).status).toBe(400);
    const org = (await amb.req('GET', '/acervo/organizacao', undefined, luisa)).corpo;
    expect(org.pastas).toContainEqual({ pasta: 'Contratos 2026', documentos: 1 });
    expect(org.etiquetas.map((e: { etiqueta: string }) => e.etiqueta)).toEqual(expect.arrayContaining(['urgente', 'cliente']));
    const lista = (await amb.req('GET', '/acervo/lista?etiqueta=URGENTE', undefined, luisa)).corpo as { id: string; etiquetas: string[] }[];
    expect(lista.find((d) => d.id === contrato)?.etiquetas).toEqual(['urgente', 'cliente']);
    expect((await amb.req('GET', '/acervo/lista', undefined, luisa)).status).toBe(400);
  });

  it('versões: a anterior fica guardada, baixa e compara', async () => {
    const v2 = 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS\nCláusula 1. Objeto: prestação de serviços jurídicos.\nCláusula 2. Multa de 20% por atraso.\nCláusula 3. Foro de Belo Horizonte.\nCláusula 4. Confidencialidade.';
    const r = await amb.req('POST', `/documento/${contrato}/versoes`, { arquivoNome: 'contrato-servicos-v2.txt', mime: 'text/plain', arquivoBase64: b64(v2), nota: 'Multa revista' }, luisa);
    expect(r.corpo).toEqual({ id: contrato, versao: 2 });
    const ficha = (await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo;
    expect(ficha).toMatchObject({ versao: 2, nome_arquivo: 'contrato-servicos-v2.txt', pasta: 'Contratos 2026' });
    expect(ficha.versoes).toEqual([expect.objectContaining({ versao: 1, nome_arquivo: 'contrato-servicos.txt', nota: 'Multa revista', substituida_por: 'Luísa Martins' })]);
    const antigo = await fetch(`${amb.api}/documento/${contrato}/versoes/1/arquivo`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(antigo.status).toBe(200);
    expect(await antigo.text()).toContain('Multa de 10%');
    const cmp = (await amb.req('GET', `/documento/${contrato}/comparar`, undefined, luisa)).corpo;
    expect(cmp).toMatchObject({ de: 1, para: 2, incluidos: 2, removidos: 1 });
    expect(cmp.trechos.filter((t: { tipo: string }) => t.tipo !== 'igual' && t.tipo !== 'omitido').map((t: { tipo: string; texto: string }) => `${t.tipo}:${t.texto}`))
      .toEqual(['removido:Cláusula 2. Multa de 10% por atraso.', 'incluido:Cláusula 2. Multa de 20% por atraso.', 'incluido:Cláusula 4. Confidencialidade.']);
    expect((await amb.req('GET', `/documento/${contrato}/comparar?de=2&para=2`, undefined, luisa)).status).toBe(400);
  });

  it('Word para PDF e assinatura com certificado A1 (a senha não fica guardada)', async () => {
    const docx = gerarDocx('# PROCURAÇÃO\n\n**OUTORGANTE:** Maria da Silva.\n\nPoderes da cláusula ad judicia.', 'Procuração');
    const word = await enviar('procuracao.docx', docx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect((await amb.req('POST', `/documento/${contrato}/pdf`, {}, luisa)).status).toBe(400);
    const conv = await amb.req('POST', `/documento/${word}/pdf`, {}, luisa);
    expect(conv.status).toBe(201);
    expect(typeof conv.corpo.fiel).toBe('boolean');
    const pdf = (await amb.req('GET', `/documento/${conv.corpo.id}`, undefined, luisa)).corpo;
    expect(pdf).toMatchObject({ nome_arquivo: 'procuracao.pdf', mime_type: 'application/pdf', tipo: 'contrato' });

    const chaves = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = chaves.publicKey;
    cert.serialNumber = '02';
    cert.validity.notBefore = new Date(Date.now() - 86_400_000);
    cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
    const nome = [{ name: 'commonName', value: 'LUISA PRADO:12345678909' }, { name: 'organizationName', value: 'ICP-Brasil' }];
    cert.setSubject(nome);
    cert.setIssuer(nome);
    cert.sign(chaves.privateKey, forge.md.sha256.create());
    const pfx = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], 'senha-a1', { algorithm: '3des' })).getBytes(), 'binary').toString('base64');
    expect((await amb.req('POST', `/documento/${conv.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'errada' }, luisa)).corpo.message).toBe('Senha do certificado incorreta.');
    expect((await amb.req('POST', `/documento/${word}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1' }, luisa)).corpo.message).toMatch(/Só PDF/);
    const ass = await amb.req('POST', `/documento/${conv.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1', motivo: 'Procuração' }, luisa);
    expect(ass.status).toBe(201);
    expect(ass.corpo.certificado).toMatchObject({ titular: 'LUISA PRADO', documento: '12345678909', icpBrasil: true });
    const assinado = (await amb.req('GET', `/documento/${ass.corpo.id}`, undefined, luisa)).corpo;
    expect(assinado).toMatchObject({ nome_arquivo: 'procuracao (assinado).pdf', assinatura_icp: { titular: 'LUISA PRADO', motivo: 'Procuração' } });
    expect(JSON.stringify(assinado)).not.toContain('senha-a1');
    expect((await amb.req('POST', `/documento/${ass.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1' }, luisa)).corpo.message).toMatch(/já tem uma assinatura/);
  }, 60_000);

  it('digitalização pelo celular: fotos viram um PDF no processo', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    expect((await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, imagens: [] }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, imagens: [b64('não é imagem')] }, luisa)).corpo.message).toMatch(/JPG ou PNG/);
    const r = await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, nome: 'RG do cliente', imagens: [png, png] }, luisa);
    expect(r.corpo).toMatchObject({ paginas: 2 });
    expect((await amb.req('GET', `/documento/${r.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ nome_arquivo: 'RG do cliente.pdf', mime_type: 'application/pdf', numero_cnj: expect.any(String) });
  });

  it('modelos: prévia com campos condicionais e erro de bloco aberto', async () => {
    const r = (await amb.req('POST', '/modelos/previa', {
      processoId: DEMO.procHorizonte,
      conteudo: '{{cliente.nome}}{{#se cliente.pessoa_juridica}} (empresa){{#senao}} (pessoa física){{/se}}{{#se processo}}, processo {{processo.numero}}{{/se}}.',
    }, luisa)).corpo;
    expect(r.texto).toMatch(/\((empresa|pessoa física)\), processo \d{7}-/);
    expect(r.erros).toEqual([]);
    expect((await amb.req('POST', '/modelos/previa', { conteudo: '{{#se processo}}sem fim' }, luisa)).corpo.erros).toHaveLength(1);
    expect((await amb.req('GET', '/modelos/condicoes', undefined, luisa)).corpo).toContainEqual(['cliente.pessoa_juridica', 'O cliente é pessoa jurídica']);
  });

  it('IA nos documentos: desligada até o sócio ligar; resume, revisa, responde e rascunha, sempre auditado', async () => {
    const chave = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, helena)).status).toBe(200);
    expect((await amb.req('POST', `/documento/${contrato}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/desligado/);
    expect((await amb.req('PUT', '/ia/config', { ativo: true, enviarDocumentos: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, helena)).corpo).toMatchObject({ enviarDocumentos: true });
    expect((await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo.iaDocumentos).toBe(true);

    const resumo = await amb.req('POST', `/documento/${contrato}/resumo-ia`, {}, luisa);
    expect(resumo.corpo.resumo).toMatch(/^Resumo de teste/);
    // Outras rotinas também falam com a IA: pega o pedido do resumo pelo papel dado ao assistente.
    const pedidoResumo = [...amb.anthropic].reverse().find((a) => String(a.corpo.system ?? '').includes('documentos longos'))!;
    expect(String((pedidoResumo.corpo as { messages: { content: string }[] }).messages[0]!.content)).toContain('Multa de 20%');

    expect((await amb.req('PUT', '/acervo/pontos-revisao', { pontos: 'x' }, luisa)).status).toBe(403);
    const pontos = (await amb.req('GET', '/acervo/pontos-revisao', undefined, luisa)).corpo as string[];
    expect(pontos).toHaveLength(10);
    const rev = (await amb.req('POST', `/documento/${contrato}/revisao-ia`, {}, luisa)).corpo;
    expect(rev.pontos).toHaveLength(10);
    expect(rev.pontos.find((p: { ponto: string }) => p.ponto === 'Objeto claro e delimitado').situacao).toBe('ok');
    expect(rev.pontos.find((p: { ponto: string }) => p.ponto.startsWith('Multa')).situacao).toBe('atencao');
    expect(rev.pontos.filter((p: { comentario: string }) => /não analisou/.test(p.comentario))).toHaveLength(8);
    expect((await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo.revisao_ia.resumo).toBe('Multa alta.');

    const pergunta = (await amb.req('POST', '/acervo/perguntar', { pergunta: 'Quais contratos têm multa acima de 10%?' }, luisa)).corpo;
    expect(pergunta.documentos.length).toBeGreaterThanOrEqual(1);
    expect(pergunta.citados).toEqual([1]);

    const intimacao = ((await amb.req('GET', '/intimacoes?caixa=triadas', undefined, helena)).corpo as { id: string; processo_id: string | null }[]).find((i) => i.processo_id)
      ?? ((await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; processo_id: string | null }[]).find((i) => i.processo_id)!;
    const modelo = ((await amb.req('GET', '/modelos', undefined, luisa)).corpo as { id: string; nome: string }[])[0]!;
    const rasc = await amb.req('POST', `/intimacoes/${intimacao.id}/rascunho-ia`, { modeloId: modelo.id, instrucoes: 'Pedir a improcedência.' }, luisa);
    expect(rasc.status).toBe(201);
    const pedido = [...amb.anthropic].reverse().find((a) => String(a.corpo.system ?? '').includes('RASCUNHOS'))!.corpo as { system: string; messages: { content: string }[] };
    expect(pedido.system).toContain('RASCUNHOS');
    expect(pedido.messages[0]!.content).toContain(`<modelo_do_escritorio nome="${modelo.nome}"`);
    expect(pedido.messages[0]!.content).toContain('Pedir a improcedência.');
    const doc = (await amb.req('GET', `/documento/${rasc.corpo.id}`, undefined, luisa)).corpo;
    expect(doc).toMatchObject({ rascunho_ia: true, tipo: 'peca', nome_arquivo: 'Rascunho IA - CONTESTAÇÃO.docx' });
    await amb.req('POST', `/documento/${rasc.corpo.id}/revisado`, {}, luisa);
    expect((await amb.req('GET', `/documento/${rasc.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ rascunho_ia: false, revisado_por: 'Luísa Martins' });

    const trilha = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string; finalidade?: string } }[];
    expect(trilha.filter((r) => r.detalhe.acao === 'documento_ia').map((r) => r.detalhe.finalidade)).toEqual(expect.arrayContaining(['resumo', 'revisao_contrato', 'pergunta_acervo', 'rascunho_peca']));
    expect((await amb.req('DELETE', '/ia/config', undefined, helena)).status).toBe(200);
  });
});
