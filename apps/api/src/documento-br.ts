// CPF e CNPJ: só o cálculo do dígito verificador, sem banco e sem Nest.
//
// Mora em arquivo próprio porque é usado tanto pelo cadastro de clientes quanto pela verificação de
// dados pessoais antes de publicar na comunidade. Importar isso de um controlador arrastaria o
// serviço do banco, que exige DATABASE_URL no momento em que é carregado.

/** Dígitos verificadores do CPF (11) e do CNPJ (14). Rejeita sequências repetidas (111.111.111-11). */
export function documentoValido(n: string): boolean {
  if (!/^(\d{11}|\d{14})$/.test(n) || /^(\d)\1+$/.test(n)) return false;
  const dv = (base: string, pesos: number[]) => {
    const r = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  if (n.length === 11) {
    const p1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
    const d1 = dv(n.slice(0, 9), p1);
    return d1 === Number(n[9]) && dv(n.slice(0, 10), [11, ...p1]) === Number(n[10]);
  }
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = dv(n.slice(0, 12), p1);
  return d1 === Number(n[12]) && dv(n.slice(0, 13), [6, ...p1]) === Number(n[13]);
}
