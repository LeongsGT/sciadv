// Confiabilidade do servidor do escritório (backlog 221 e 222), sem depender do Electron:
//   - registro dos serviços com rodízio por tamanho (nunca enche o disco);
//   - vigia: serviço que parou ou não responde é reiniciado sozinho, com limite por hora;
//   - histórico dos reinícios (logs/reinicios.jsonl), que a tela Servidor e dados mostra.

const fs = require('node:fs');
const path = require('node:path');

/** Registro com rodízio: passou do limite, vira .1.log (e .2.log...), e só os mais recentes ficam. */
function criarRegistroRotativo(arquivo, { limite = 5 * 1024 * 1024, manter = 3 } = {}) {
  const nome = (i) => (i ? arquivo.replace(/\.log$/, `.${i}.log`) : arquivo);
  let tamanho = 0;
  try { tamanho = fs.statSync(arquivo).size; } catch { /* ainda não existe */ }
  const rodar = () => {
    try {
      fs.rmSync(nome(manter), { force: true });
      for (let i = manter - 1; i >= 1; i--) if (fs.existsSync(nome(i))) fs.renameSync(nome(i), nome(i + 1));
      if (fs.existsSync(arquivo)) fs.renameSync(arquivo, nome(1));
    } catch { /* em uso: segue no mesmo arquivo */ }
    try { tamanho = fs.statSync(arquivo).size; } catch { tamanho = 0; }
  };
  return {
    escrever(dados) {
      const b = Buffer.isBuffer(dados) ? dados : Buffer.from(String(dados));
      if (tamanho + b.length > limite) rodar();
      try {
        fs.appendFileSync(arquivo, b);
        tamanho += b.length;
      } catch { /* disco cheio: não há o que fazer */ }
    },
    /** Começo de uma nova execução: a anterior vira .1.log. */
    novaExecucao() { if (fs.existsSync(arquivo)) rodar(); },
  };
}

function registrarReinicio(pastaLogs, { servico, motivo, agora = new Date() }) {
  try {
    fs.mkdirSync(pastaLogs, { recursive: true });
    fs.appendFileSync(path.join(pastaLogs, 'reinicios.jsonl'), `${JSON.stringify({ em: agora.toISOString(), servico, motivo })}\n`);
  } catch { /* sem disco: o aviso na tela ainda sai */ }
}

/**
 * Vigia dos serviços. `verificar(nome)` diz se o serviço responde; `reiniciar(nome, motivo)` sobe
 * de novo. Parou de vez (ou reiniciou demais na última hora): `falhar(mensagem)`, como antes.
 */
function criarVigia({ servicos, verificar, reiniciar, falhar, aoReiniciar = () => {}, intervaloMs = 30_000, falhasParaReiniciar = 3, maxPorHora = 5, agora = Date.now }) {
  const falhas = new Map(servicos.map((s) => [s, 0]));
  const reinicios = [];
  const ocupados = new Set();
  let timer = null;

  const podeReiniciar = () => {
    const limite = agora() - 60 * 60 * 1000;
    while (reinicios.length && reinicios[0] < limite) reinicios.shift();
    return reinicios.length < maxPorHora;
  };

  async function fazerReinicio(nome, motivo) {
    if (ocupados.has(nome)) return false;
    if (!podeReiniciar()) {
      falhar(`O serviço "${nome}" ${motivo} e já foi reiniciado ${maxPorHora} vezes na última hora.`);
      return false;
    }
    ocupados.add(nome);
    reinicios.push(agora());
    try {
      await reiniciar(nome, motivo);
      falhas.set(nome, 0);
      aoReiniciar(nome, motivo);
      return true;
    } catch (e) {
      falhar(`O serviço "${nome}" ${motivo} e não voltou: ${e?.message ?? e}`);
      return false;
    } finally {
      ocupados.delete(nome);
    }
  }

  async function tique() {
    for (const nome of servicos) {
      if (ocupados.has(nome)) continue;
      let ok = false;
      try { ok = await verificar(nome); } catch { ok = false; }
      if (ok) { falhas.set(nome, 0); continue; }
      const n = (falhas.get(nome) ?? 0) + 1;
      falhas.set(nome, n);
      if (n >= falhasParaReiniciar) await fazerReinicio(nome, `não respondeu ${n} vezes seguidas`);
    }
  }

  return {
    /** O processo do serviço saiu sozinho. */
    servicoParou: (nome, codigo) => fazerReinicio(nome, `parou (código ${codigo ?? 'desconhecido'})`),
    tique,
    iniciar() { if (!timer) { timer = setInterval(() => void tique(), intervaloMs); timer.unref?.(); } },
    parar() { if (timer) clearInterval(timer); timer = null; },
    reiniciando: (nome) => ocupados.has(nome),
  };
}

module.exports = { criarRegistroRotativo, registrarReinicio, criarVigia };
