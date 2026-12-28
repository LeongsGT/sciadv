import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ipPrivado } from './integracoes/integracoes3.js';

/** Endereço que aponta para a rede interna (ou não é http/https): o servidor não busca. */
export class ErroEnderecoInterno extends Error {}

const MAX_REDIRECIONAMENTOS = 5;

async function conferir(url: URL): Promise<void> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ErroEnderecoInterno('Endereço inválido.');
  const h = url.hostname.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) throw new ErroEnderecoInterno('O endereço aponta para a rede interna.');
  let ips: string[];
  if (isIP(h)) ips = [h];
  else {
    try {
      ips = (await lookup(h, { all: true })).map((x) => x.address);
    } catch {
      // Nome que não existe: o próprio fetch falha com a mensagem de sempre.
      return;
    }
  }
  if (ips.some(ipPrivado)) throw new ErroEnderecoInterno('O endereço aponta para a rede interna.');
}

/**
 * fetch para endereços que vêm de fora (link de publicação, agenda colada pela pessoa). Confere o
 * endereço e cada redirecionamento: antes, um link público que redirecionava para 10.x ou um nome
 * que resolvia para a rede interna era buscado pelo servidor, que respondia com o código de erro.
 * `permitirInterno` vale para a instalação no escritório, onde o servidor de agenda pode estar na rede.
 */
export async function buscarPublico(endereco: string, init: RequestInit = {}, o: { permitirInterno?: boolean } = {}): Promise<Response> {
  let url = new URL(endereco);
  for (let i = 0; ; i++) {
    if (!o.permitirInterno) await conferir(url);
    const r = await fetch(url, { ...init, redirect: 'manual' });
    const destino = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
    if (!destino) return r;
    if (i >= MAX_REDIRECIONAMENTOS) throw new ErroEnderecoInterno('O endereço redireciona vezes demais.');
    await r.body?.cancel().catch(() => undefined);
    url = new URL(destino, url);
  }
}
