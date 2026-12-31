// Chave PÚBLICA do SciAdv que confere as chaves de ativação offline (SCIA2, Ed25519).
//
// Ela vai dentro do executável, então cada instalação já sabe conferir uma chave sem configurar
// nada. Não é segredo: com ela dá para conferir, não para emitir. Quem grava este arquivo é
// `pnpm licenca gerar-par` (ou `pnpm licenca publica --gravar`); depois é só fazer o commit.
// Vazio: a instalação usa a variável SCIADV_LICENCA_CHAVE_PUBLICA, se houver.
export const CHAVE_PUBLICA_DO_SCIADV = '';
