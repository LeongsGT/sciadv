// Gancho afterPack do electron-builder: copia banco, API e web (build/desktop) para
// <app>/resources, depois do empacotamento e antes de o instalador ser gerado.
// Usado no lugar de extraResources porque o electron-builder descarta as pastas
// node_modules dos recursos extras, e os serviços precisam delas.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function aposEmpacotar(contexto) {
  const origem = path.join(__dirname, '..', '..', '..', 'build', 'desktop');
  const recursos = path.join(contexto.appOutDir, 'resources');
  // Banco (pasta), API (arquivo único + OCR e PDF), interface (pacote web.asar) e quem a sobe.
  for (const item of ['db', 'api', 'web.asar', 'iniciar-web.cjs']) {
    const de = path.join(origem, item);
    if (!fs.existsSync(de)) {
      throw new Error(`${de} não existe. Rode "node scripts/montar-desktop.mjs" na raiz antes de empacotar.`);
    }
    fs.cpSync(de, path.join(recursos, item), { recursive: true });
  }
  // O script do serviço do Windows vai junto: quem instala só tem o instalador, e não o repositório.
  fs.copyFileSync(path.join(__dirname, '..', 'servico-windows.ps1'), path.join(recursos, 'servico-windows.ps1'));
  console.log(`  • serviços copiados para ${recursos}`);
};
