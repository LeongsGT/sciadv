// Modo offline do app de desktop (backlog 13), nos computadores conectados ao servidor do escritório.
//
// Com o servidor no ar, o app guarda de 15 em 15 minutos um pacote com o essencial da pessoa
// (prazos, agenda, tarefas e contatos dos clientes), cifrado pelo Windows (safeStorage: só esta
// conta do Windows abre). Sem servidor, mostra o pacote e deixa anotar tarefas; elas vão para o
// servidor quando ele volta, uma vez só (cada uma tem um id gerado aqui).

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function criarOffline({ pastaDados, registro, safeStorage, session }) {
  const pasta = path.join(pastaDados, 'offline');
  const arquivo = (nome) => path.join(pasta, `${nome}.bin`);
  const cifra = () => safeStorage.isEncryptionAvailable();

  function gravar(nome, dados) {
    fs.mkdirSync(pasta, { recursive: true });
    const texto = JSON.stringify(dados);
    // Sem cifra do Windows disponível, o pacote (com dados de clientes) não é guardado.
    if (!cifra()) { if (nome === 'pacote') return false; }
    fs.writeFileSync(arquivo(nome), cifra() ? safeStorage.encryptString(texto) : Buffer.from(texto, 'utf8'));
    return true;
  }

  function ler(nome, padrao) {
    try {
      const bruto = fs.readFileSync(arquivo(nome));
      return JSON.parse(cifra() ? safeStorage.decryptString(bruto) : bruto.toString('utf8'));
    } catch {
      return padrao;
    }
  }

  const ehJson = (r) => (r.headers.get('content-type') ?? '').includes('application/json');

  return {
    temPacote: () => fs.existsSync(arquivo('pacote')),
    dados: () => ({ pacote: ler('pacote', null), pendentes: ler('pendentes', []) }),

    /** Atualiza o pacote guardado (com a sessão da janela). Sem sessão, não faz nada. */
    async atualizar(base) {
      try {
        const r = await session.defaultSession.fetch(new URL('/offline/pacote', base).toString(), { credentials: 'include', cache: 'no-store' });
        if (!r.ok || !ehJson(r)) return false;
        return gravar('pacote', await r.json());
      } catch (erro) {
        registro.info(`pacote offline não atualizado: ${erro.message}`);
        return false;
      }
    },

    anotar(item) {
      const titulo = String(item?.titulo ?? '').trim().slice(0, 300);
      if (!titulo) return { erro: 'Escreva o que precisa ser feito.' };
      const data = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.data ?? '')) ? item.data : null;
      const pendentes = ler('pendentes', []);
      pendentes.push({ id: randomUUID(), tipo: 'tarefa', titulo, descricao: String(item?.descricao ?? '').trim().slice(0, 5000) || null, data, criadoEm: new Date().toISOString() });
      gravar('pendentes', pendentes);
      return { ok: true, pendentes: pendentes.length };
    },

    /** Envia as tarefas anotadas. Repetir não duplica (o servidor guarda os ids). */
    async sincronizar(base) {
      const pendentes = ler('pendentes', []);
      if (!pendentes.length) return 0;
      try {
        const r = await session.defaultSession.fetch(new URL('/offline/sincronizar', base).toString(), {
          method: 'POST', credentials: 'include', cache: 'no-store',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itens: pendentes }),
        });
        if (!r.ok || !ehJson(r)) return null; // sem sessão: tenta de novo depois do login
        const restantes = ler('pendentes', []).filter((p) => !pendentes.some((x) => x.id === p.id));
        gravar('pendentes', restantes);
        registro.info(`offline: ${pendentes.length} tarefa(s) enviada(s) ao servidor`);
        return pendentes.length;
      } catch {
        return null;
      }
    },
  };
}

module.exports = { criarOffline };
