# Assinatura de código do instalador

Sem assinatura, o Windows mostra "O Windows protegeu o computador / Editor desconhecido" ao abrir o
`SciAdv-Setup-x.y.z.exe`. Com o instalador assinado, o aviso mostra o nome do escritório (ou da empresa
dona do SciAdv) e, com o tempo, deixa de aparecer.

Tudo já está pronto no projeto (`apps/desktop/scripts/assinar.cjs` e `.github/workflows/release.yml`):
falta só o certificado. Sem ele, o instalador continua saindo como hoje, sem assinatura.

## 1. Que certificado comprar

- **Certificado de assinatura de código (code signing) para Windows**, em nome da empresa (OV) ou
  EV. Pessoa física também é aceita por algumas autoridades certificadoras.
- Desde junho de 2023, a chave do certificado precisa ficar em hardware seguro: ou num **token USB**,
  ou num **serviço de assinatura na nuvem**. O arquivo `.pfx` só vale para certificados antigos.
- O token USB não funciona na geração automática do GitHub (ela roda num computador na nuvem). Por
  isso, prefira um certificado com **assinatura na nuvem**. Exemplos:
  - SSL.com, com o eSigner;
  - Certum, com o SimplySign;
  - DigiCert, com o KeyLocker;
  - Sectigo, por meio de revendas com assinatura na nuvem.
- **Azure Trusted Signing** (Microsoft) costuma ser o mais barato, cobrado por mês. Antes, confira se o
  serviço já atende empresas do Brasil.
- Preços e condições mudam: confira no site de cada empresa. Em geral, ficam em algumas centenas de
  dólares por ano.
- Mesmo assinado, o SmartScreen pode avisar nos primeiros downloads, até o instalador ganhar
  reputação. Esse aviso some sozinho com o uso.

## 2. Configurar no GitHub

Os segredos ficam no repositório, em Settings › Secrets and variables › Actions › New repository
secret. O segredo `SCIADV_ASSINATURA` escolhe o modo.

| Modo | `SCIADV_ASSINATURA` | Outros segredos |
|---|---|---|
| Arquivo .pfx (certificado antigo) | `pfx` | `WIN_CSC_LINK` (o .pfx em base64) e `WIN_CSC_KEY_PASSWORD` |
| Azure Trusted Signing | `azure` | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `SCIADV_AZURE_ENDPOINT` (ex.: `https://eus.codesigning.azure.net`), `SCIADV_AZURE_CONTA`, `SCIADV_AZURE_PERFIL` |
| Outro serviço na nuvem | `comando` | `SCIADV_ASSINAR_CMD`: o comando de assinatura do serviço, com `{arquivo}` no lugar do .exe |

Para gerar o base64 do .pfx no PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("certificado.pfx")) | Set-Clipboard
```

Sobre o modo `comando`:

- O programa do serviço (por exemplo, o CodeSignTool da SSL.com) precisa estar instalado no
  computador da geração.
- Quando o serviço for escolhido, falta acrescentar ao `release.yml` o passo que instala esse
  programa, como já existe para o Azure.

## 3. Depois do primeiro instalador assinado

1. Na geração da release, o passo "Conferir a assinatura do instalador" mostra quem assinou.
   Se a assinatura não for válida, nada é publicado.
2. Copie o nome do titular do certificado (o "CN", exatamente como aparece) para
   `apps/desktop/electron-builder.yml`, em `win.signtoolOptions.publisherName`. A partir daí, a
   atualização automática só instala versões assinadas por esse titular.

   **Atenção:** preencha esse campo só depois que as versões estiverem saindo assinadas. Antes
   disso, ele bloqueia a atualização.
