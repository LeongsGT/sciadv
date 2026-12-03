// Porta de acesso de fora do escritório (backlog 14), só no modo servidor.
//
// O túnel (Tailscale "serve" ou Cloudflare Tunnel) roda neste computador e aponta para esta porta,
// que escuta só em 127.0.0.1: ninguém da rede chega nela direto. Todo pedido que passa por aqui é
// marcado como "de fora" (x-sciadv-externo: 1) antes de ir para a interface; o navegador não consegue
// tirar a marca. A API então aplica a política do escritório (desligado, só com 2FA ou liberado).

const http = require('node:http');

const PORTA_EXTERNA_PADRAO = 47801;

function abrirPortaExterna({ portaWeb, porta = PORTA_EXTERNA_PADRAO, registro }) {
  const servidor = http.createServer((req, res) => {
    const cabecalhos = { ...req.headers, 'x-sciadv-externo': '1' };
    // Os túneis entregam https ao navegador e falam http com este computador.
    if (!cabecalhos['x-forwarded-proto']) cabecalhos['x-forwarded-proto'] = 'https';
    if (!cabecalhos['x-forwarded-host'] && req.headers.host) cabecalhos['x-forwarded-host'] = req.headers.host;
    const pedido = http.request({ host: '127.0.0.1', port: portaWeb, method: req.method, path: req.url, headers: cabecalhos }, (resposta) => {
      res.writeHead(resposta.statusCode ?? 502, resposta.headers);
      resposta.pipe(res);
    });
    pedido.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('O SciAdv do escritório não respondeu.');
    });
    req.pipe(pedido);
  });
  servidor.on('error', (erro) => registro.erro(`Porta de acesso externo ${porta}: ${erro.message}`));
  servidor.listen(porta, '127.0.0.1', () => registro.info(`acesso externo: túnel deve apontar para http://localhost:${porta}`));
  return servidor;
}

module.exports = { abrirPortaExterna, PORTA_EXTERNA_PADRAO };
