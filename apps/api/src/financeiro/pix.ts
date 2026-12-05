// PIX "copia e cola" (BR Code estático, padrão EMV do Banco Central) a partir da chave PIX do
// escritório (backlog 87). Não depende de banco nem de integração: o cliente paga pelo app do
// banco dele e o escritório dá baixa ao ver o crédito.

/** Identificador (txid) do PIX de um lançamento: vai no BR Code e volta na descrição de alguns extratos (backlog 255). */
export const txidDoLancamento = (id: string) => `SCIADV${id.replace(/-/g, '').slice(0, 19)}`;

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

/** Texto sem acentos e só com caracteres aceitos no BR Code. */
export function limparPix(t: string, max: number): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .,\-/@]/g, '').trim().slice(0, max).toUpperCase();
}

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido no fim do BR Code. */
export function crc16(t: string): string {
  let crc = 0xffff;
  for (const b of Buffer.from(t, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Chave PIX normalizada: CPF/CNPJ só dígitos, telefone com +55, e-mail minúsculo, aleatória como está. */
export function normalizarChavePix(chave: string): string | null {
  const t = chave.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return t.toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return t.toLowerCase().slice(0, 77);
  const digitos = t.replace(/\D/g, '');
  if (t.startsWith('+')) return digitos.length >= 12 && digitos.length <= 13 ? `+${digitos}` : null;
  if (digitos.length === 11 || digitos.length === 14) return digitos; // CPF ou CNPJ
  if (digitos.length === 10 || digitos.length === 11) return `+55${digitos}`;
  return null;
}

export function brCodePix(o: { chave: string; nome: string; cidade: string; valor: number; txid?: string; descricao?: string }): string {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', o.chave)
    + (o.descricao ? campo('02', limparPix(o.descricao, 40)) : '');
  const txid = (o.txid ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const semCrc = campo('00', '01')
    + campo('26', conta)
    + campo('52', '0000')
    + campo('53', '986')
    + campo('54', o.valor.toFixed(2))
    + campo('58', 'BR')
    + campo('59', limparPix(o.nome, 25))
    + campo('60', limparPix(o.cidade, 15))
    + campo('62', campo('05', txid))
    + '6304';
  return semCrc + crc16(semCrc);
}
