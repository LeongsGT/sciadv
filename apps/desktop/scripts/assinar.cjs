// Assinatura de código do instalador (backlog 6): tira o aviso "Editor desconhecido" do SmartScreen.
// O electron-builder chama esta função para cada .exe (o app, o desinstalador e o instalador).
//
// Sem configuração, não assina (o instalador sai como hoje). Com SCIADV_ASSINATURA:
//   pfx      certificado em arquivo .pfx: CSC_LINK (caminho ou base64) e CSC_KEY_PASSWORD
//            (certificados emitidos antes de jun/2023; os novos vêm em token ou na nuvem)
//   azure    Azure Trusted Signing (Artifact Signing): AZURE_TENANT_ID, AZURE_CLIENT_ID,
//            AZURE_CLIENT_SECRET, SCIADV_AZURE_ENDPOINT, SCIADV_AZURE_CONTA, SCIADV_AZURE_PERFIL e
//            SCIADV_AZURE_DLIB (Azure.CodeSigning.Dlib.dll)
//   comando  qualquer serviço de assinatura na nuvem (SSL.com eSigner, Certum SimplySign, DigiCert
//            KeyLocker...): SCIADV_ASSINAR_CMD com {arquivo} no lugar do caminho do .exe
// Ver docs/ASSINATURA-DE-CODIGO.md.

const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CARIMBO = process.env.SCIADV_CARIMBO_TEMPO || 'http://timestamp.digicert.com';

/** signtool.exe do Windows SDK (SIGNTOOL_PATH, se estiver em outro lugar). */
function signtool() {
  if (process.env.SIGNTOOL_PATH && fs.existsSync(process.env.SIGNTOOL_PATH)) return process.env.SIGNTOOL_PATH;
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const versoes = fs.existsSync(kits) ? fs.readdirSync(kits).filter((v) => /^10\./.test(v)).sort().reverse() : [];
  for (const v of versoes) {
    const p = path.join(kits, v, 'x64', 'signtool.exe');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('signtool.exe não encontrado: instale o Windows SDK ou defina SIGNTOOL_PATH.');
}

const exigir = (nomes) => {
  const faltam = nomes.filter((n) => !process.env[n]);
  if (faltam.length) throw new Error(`Assinatura (${process.env.SCIADV_ASSINATURA}): faltam as variáveis ${faltam.join(', ')}.`);
};

module.exports = async function assinar(configuracao) {
  const arquivo = configuracao.path;
  const modo = (process.env.SCIADV_ASSINATURA || '').trim().toLowerCase();
  if (!modo) {
    console.log(`  • sem assinatura de código (SCIADV_ASSINATURA não definida): ${path.basename(arquivo)}`);
    return;
  }
  console.log(`  • assinando (${modo}): ${path.basename(arquivo)}`);

  if (modo === 'pfx') {
    if (!configuracao.cscInfo) throw new Error('Assinatura (pfx): defina CSC_LINK e CSC_KEY_PASSWORD.');
    // Argumentos montados pelo próprio electron-builder (certificado, senha, sha256, carimbo de tempo).
    execFileSync(signtool(), configuracao.computeSignToolArgs(true), { stdio: 'inherit' });
    return;
  }

  if (modo === 'azure') {
    exigir(['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'SCIADV_AZURE_ENDPOINT', 'SCIADV_AZURE_CONTA', 'SCIADV_AZURE_PERFIL', 'SCIADV_AZURE_DLIB']);
    const metadados = path.join(os.tmpdir(), `sciadv-azure-${process.pid}.json`);
    fs.writeFileSync(metadados, JSON.stringify({
      Endpoint: process.env.SCIADV_AZURE_ENDPOINT,
      CodeSigningAccountName: process.env.SCIADV_AZURE_CONTA,
      CertificateProfileName: process.env.SCIADV_AZURE_PERFIL,
    }));
    try {
      execFileSync(signtool(), ['sign', '/v', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256',
        '/dlib', process.env.SCIADV_AZURE_DLIB, '/dmdf', metadados, arquivo], { stdio: 'inherit' });
    } finally {
      fs.rmSync(metadados, { force: true });
    }
    return;
  }

  if (modo === 'comando') {
    exigir(['SCIADV_ASSINAR_CMD']);
    const cmd = process.env.SCIADV_ASSINAR_CMD;
    if (!cmd.includes('{arquivo}')) throw new Error('SCIADV_ASSINAR_CMD precisa ter {arquivo} no lugar do caminho do .exe.');
    execSync(cmd.replaceAll('{arquivo}', `"${arquivo}"`), { stdio: 'inherit', shell: true });
    return;
  }

  throw new Error(`SCIADV_ASSINATURA desconhecida: "${modo}" (use pfx, azure ou comando).`);
};
