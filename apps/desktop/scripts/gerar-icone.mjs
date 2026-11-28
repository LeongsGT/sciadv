// Gera build/icon.png (512x512): "S" branco sobre quadrado arredondado azul.
// Provisório até existir um logotipo definitivo. Sem dependências: escreve o PNG à mão.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const T = 512;
const AZUL = [0x2f, 0x5b, 0xd3];
const raio = 112; // cantos do quadrado
const margem = 16;

// "S" = dois arcos de circunferência; ângulos em graus, eixo y para baixo (0 = direita, 90 = baixo).
const espessura = 30;
const r = 74;
const c1 = [256, 256 - r];
const c2 = [256, 256 + r];
const dentro = (a, ini, fim) => (ini <= fim ? a >= ini && a <= fim : a >= ini || a <= fim);

function distArco([cx, cy], ini, fim, x, y) {
  const a = ((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 360;
  if (dentro(a, ini, fim)) return Math.abs(Math.hypot(x - cx, y - cy) - r);
  const ponta = (g) => [cx + r * Math.cos((g * Math.PI) / 180), cy + r * Math.sin((g * Math.PI) / 180)];
  const [p, q] = [ponta(ini), ponta(fim)];
  return Math.min(Math.hypot(x - p[0], y - p[1]), Math.hypot(x - q[0], y - q[1]));
}

function cobertura(d, meia) {
  return Math.max(0, Math.min(1, meia + 0.5 - d));
}

function fundo(x, y) {
  const a = margem, b = T - margem;
  const cx = Math.min(Math.max(x, a + raio), b - raio);
  const cy = Math.min(Math.max(y, a + raio), b - raio);
  const fora = Math.hypot(x - cx, y - cy) - raio;
  return Math.max(0, Math.min(1, 0.5 - fora));
}

const linhas = [];
for (let y = 0; y < T; y++) {
  const linha = Buffer.alloc(1 + T * 4); // filtro 0 + RGBA
  for (let x = 0; x < T; x++) {
    const px = x + 0.5, py = y + 0.5;
    const alfa = fundo(px, py);
    const d = Math.min(distArco(c1, 90, 340, px, py), distArco(c2, 270, 160, px, py));
    const s = cobertura(d, espessura / 2);
    const o = 1 + x * 4;
    linha[o] = Math.round(AZUL[0] + (255 - AZUL[0]) * s);
    linha[o + 1] = Math.round(AZUL[1] + (255 - AZUL[1]) * s);
    linha[o + 2] = Math.round(AZUL[2] + (255 - AZUL[2]) * s);
    linha[o + 3] = Math.round(255 * alfa);
  }
  linhas.push(linha);
}

const tabela = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = tabela[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const bloco = (tipo, dados) => {
  const t = Buffer.from(tipo, 'ascii');
  const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
  return Buffer.concat([tam, t, dados, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(T, 0); ihdr.writeUInt32BE(T, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  bloco('IHDR', ihdr),
  bloco('IDAT', deflateSync(Buffer.concat(linhas))),
  bloco('IEND', Buffer.alloc(0)),
]);

const destino = join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.png');
mkdirSync(dirname(destino), { recursive: true });
writeFileSync(destino, png);
console.log(`Ícone gerado em ${destino}`);
