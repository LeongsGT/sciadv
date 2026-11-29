// Rede do escritório: o computador servidor anuncia o SciAdv na rede local e os outros
// computadores o encontram com uma pergunta por broadcast UDP (sem configurar nada).

const dgram = require('node:dgram');
const os = require('node:os');

const PORTA_DESCOBERTA = 47801;
const PERGUNTA = 'SCIADV?';

/** Endereços IPv4 desta máquina na rede local (para mostrar e para os broadcasts). */
function enderecosLocais() {
  const lista = [];
  for (const [nome, ifs] of Object.entries(os.networkInterfaces())) {
    for (const i of ifs ?? []) {
      // 169.254.x.x é o endereço automático do Windows sem rede configurada: não serve à equipe.
      if (i.family !== 'IPv4' || i.internal || i.address.startsWith('169.254.')) continue;
      // Broadcast da sub-rede: endereço com os bits de host todos em 1.
      const ip = i.address.split('.').map(Number);
      const mascara = i.netmask.split('.').map(Number);
      const broadcast = ip.map((b, k) => (b & mascara[k]) | (~mascara[k] & 255)).join('.');
      lista.push({ interface: nome, endereco: i.address, broadcast });
    }
  }
  return lista;
}

/** No servidor: responde às perguntas com o endereço da interface do SciAdv. */
function anunciar(porta, nomeEscritorio) {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg, origem) => {
    if (msg.toString() !== PERGUNTA) return;
    // Responde com o endereço que está na mesma sub-rede de quem perguntou.
    const meu = enderecosLocais().find((e) => mesmaRede(e, origem.address)) ?? enderecosLocais()[0];
    if (!meu) return;
    const resposta = JSON.stringify({ sciadv: 1, nome: nomeEscritorio(), computador: os.hostname(), url: `http://${meu.endereco}:${porta}` });
    sock.send(resposta, origem.port, origem.address);
  });
  sock.on('error', () => sock.close());
  sock.bind(PORTA_DESCOBERTA);
  return sock;
}

function mesmaRede(e, ip) {
  const a = e.endereco.split('.').slice(0, 3).join('.');
  return ip.startsWith(`${a}.`);
}

/** No cliente: pergunta na rede e junta as respostas por alguns segundos. */
function procurar(esperaMs = 2500) {
  return new Promise((resolve) => {
    const achados = new Map();
    const sock = dgram.createSocket('udp4');
    sock.on('message', (msg) => {
      try {
        const r = JSON.parse(msg.toString());
        if (r.sciadv === 1 && typeof r.url === 'string') achados.set(r.url, r);
      } catch { /* resposta estranha: ignora */ }
    });
    sock.on('error', () => {});
    sock.bind(0, () => {
      sock.setBroadcast(true);
      const alvos = new Set(['255.255.255.255', ...enderecosLocais().map((e) => e.broadcast)]);
      for (const alvo of alvos) sock.send(PERGUNTA, PORTA_DESCOBERTA, alvo, () => {});
    });
    setTimeout(() => {
      try { sock.close(); } catch { /* já fechado */ }
      resolve([...achados.values()]);
    }, esperaMs);
  });
}

module.exports = { PORTA_DESCOBERTA, anunciar, procurar, enderecosLocais };
