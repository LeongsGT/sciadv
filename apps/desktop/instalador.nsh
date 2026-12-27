; Ajustes do instalador do SciAdv (incluído pelo electron-builder, nsis.include).
;
; POR QUE ESTE ARQUIVO EXISTE
;
; Instalado, o SciAdv ocupa cerca de 780 MB em quase 18 mil arquivos (a maior parte são as
; bibliotecas da API e da interface). O instalador pronto do electron-builder, ao achar uma versão
; anterior, chama o desinstalador dela com a instrução de "atualização", e esse desinstalador:
;
;   1. renomeia os quase 18 mil arquivos, um a um, para uma pasta temporária;
;   2. se UM único arquivo estiver em uso, desfaz tudo (outros 18 mil renomes) e desiste;
;   3. e o instalador ainda tenta a mesma coisa cinco vezes antes de mostrar
;      "Falha ao desinstalar os arquivos do aplicativo antigo: 2".
;
; Com o antivírus examinando cada arquivo, isso demora demais e basta um arquivo preso para a
; instalação por cima falhar. Por isso aqui a versão anterior é removida pelo próprio instalador
; novo, antes de o electron-builder tentar: apaga a pasta de uma vez e tira a chave do registro,
; de modo que o desinstalador antigo nem chega a ser chamado. Arquivo preso não interrompe mais
; nada — ele é sobrescrito pela instalação nova.
;
; Os dados do escritório (banco, documentos, configuração) ficam em outra pasta e NÃO são tocados
; por nada aqui.

; Apaga uma pasta inteira, inclusive o que o Windows considera "caminho comprido demais".
;
; A versão 0.7.0 gravava arquivos de cache da interface em caminhos como
;   ...\.next\server\route-cache\APP_PAGE\<64 letras>\$\relatorios\indicadores.segments\...
; que chegam aos 260 caracteres, o limite antigo do Windows. Nem o RMDir do NSIS nem o "rd" do
; Prompt de Comando conseguem apagar um arquivo assim: param naquele arquivo e deixam o resto para
; trás. Foi isso que travou a instalação por cima da 0.7.0 — o instalador ficava parado esperando
; resposta de um erro que ninguém via.
;
; O robocopy, que vem no próprio Windows, não tem esse limite: espelhar uma pasta vazia por cima
; da pasta alvo (/MIR) esvazia tudo, caminho comprido incluído, em segundos. Depois o RMDir só
; precisa tirar as pastas já vazias. /R:1 /W:1 impede que ele fique insistindo num arquivo preso.
!macro sciadvApagarPasta PASTA
  DetailPrint "Removendo ${PASTA}"
  CreateDirectory "$TEMP\SciAdv-pasta-vazia"
  nsExec::Exec 'robocopy "$TEMP\SciAdv-pasta-vazia" "${PASTA}" /MIR /NFL /NDL /NJH /NJS /NC /NS /NP /R:1 /W:1'
  Pop $0
  DetailPrint "robocopy terminou com $0 (até 7 é normal)"
  RMDir /r "${PASTA}"
  RMDir "$TEMP\SciAdv-pasta-vazia"
!macroend

; Fecha o SciAdv e tudo o que ele subiu. O banco, a API e a interface rodam como processos
; SciAdv.exe filhos, então basta o nome do executável. Se o SciAdv estiver registrado como serviço
; do Windows (servico-windows.ps1), a tarefa é parada antes, senão ela o levanta de novo na hora.
!macro sciadvFecharTudo
  nsExec::Exec 'cmd /c schtasks /End /TN "SciAdvServidor"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1200
  ; De novo: o vigia do SciAdv pode ter subido um serviço outra vez entre o primeiro taskkill e a
  ; morte do processo principal.
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 600
!macroend

; O electron-builder, antes de mexer nos arquivos, confere se o aplicativo está aberto — e para
; isso chama o PowerShell (Get-CimInstance ...), duas vezes só para saber se o PowerShell existe,
; e mais uma vez por tentativa. Nesta máquina o PowerShell leva mais de TRÊS MINUTOS só para
; iniciar (medido: 200 segundos e ainda não tinha aberto), e o instalador fica parado esperando:
; barra congelada, CPU zerada, nenhum erro na tela. Foi isso que travou a instalação por cima.
;
; Definir este macro faz o electron-builder usar a nossa verificação e não chamar o PowerShell em
; lugar nenhum — nem no instalador, nem no desinstalador. O taskkill faz o mesmo serviço em menos
; de um segundo. Vale para qualquer computador onde o PowerShell esteja lento ou bloqueado por
; política da empresa, não só para este.
!macro customCheckAppRunning
  !insertmacro sciadvFecharTudo
  !ifndef BUILD_UNINSTALLER
    ; No instalador, este é também o momento de tirar a versão anterior: o electron-builder chama
    ; este macro já na tela de progresso, depois do clique em "Instalar" e antes de copiar os
    ; arquivos novos. Ver o comentário de customInit.
    ReadRegStr $4 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayVersion"
    ${If} $4 != ""
      DetailPrint "Substituindo a versão $4 do SciAdv pela ${VERSION} (os dados do escritório ficam)"
      !insertmacro sciadvRemoverAnterior HKCU
    ${EndIf}
  !endif
!macroend

; Remove a instalação anterior registrada em ${HIVE}, sem usar o desinstalador dela.
; A pasta vem do próprio registro do electron-builder (InstallLocation) e só é apagada se contiver
; o executável e o desinstalador do SciAdv — se o registro apontar para outro lugar, nada é
; apagado e o caminho antigo (lento) do electron-builder continua valendo.
!macro sciadvRemoverAnterior HIVE
  ReadRegStr $3 ${HIVE} "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $3 != ""
  ${AndIf} ${FileExists} "$3\${APP_EXECUTABLE_FILENAME}"
  ${AndIf} ${FileExists} "$3\${UNINSTALL_FILENAME}"
    DetailPrint "Removendo a versão anterior em $3"
    !insertmacro sciadvApagarPasta "$3"
    DeleteRegKey ${HIVE} "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
  ${EndIf}
!macroend

!macro customInit
  ; A remoção da versão anterior NÃO acontece aqui. Até a 0.8.5 acontecia, precedida de um aviso
  ; "OK / Cancelar" — e esse aviso, por aparecer antes da janela do instalador, não tem botão na
  ; barra de tarefas e pode abrir escondido atrás das outras janelas. Foi o que aconteceu: o
  ; instalador ficou horas esperando um clique num aviso que a pessoa nunca viu.
  ;
  ; Agora a versão anterior sai em customCheckAppRunning, que o electron-builder chama já na tela
  ; de progresso, depois de a pessoa clicar em "Instalar". Quem desistir antes disso não perde nada,
  ; e não há aviso nenhum a esconder.

  ; Versões antigas (até a 0.3) eram instaladas "para todos os usuários", em Arquivos de Programas.
  ; Essa é removida pelo desinstalador dela mesma, porque apagar a pasta exige administrador.
  SetRegView 64
  ReadRegStr $1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "QuietUninstallString"
  StrCmp $1 "" 0 +3
    SetRegView 32
    ReadRegStr $1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "QuietUninstallString"
  SetRegView lastused
  StrCmp $1 "" fimAntigo 0
    !insertmacro sciadvFecharTudo
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION|MB_TOPMOST|MB_SETFOREGROUND "Há uma versão antiga do SciAdv instalada para todos os usuários deste computador.$\r$\n$\r$\nEla será removida antes de instalar a nova (o Windows vai pedir permissão). Os dados do escritório não são apagados." IDCANCEL fimAntigo
    ExecShellWait "runas" "$SYSDIR\cmd.exe" '/c "$1"' SW_HIDE
    Sleep 1000
  fimAntigo:

!macroend

!macro customUnInit
  !insertmacro sciadvFecharTudo
!macroend

; Desinstalar também vira uma passada só: sem o vai-e-volta de renomear 18 mil arquivos para a
; pasta temporária, e sem empacar em caminho comprido. Um arquivo preso fica para trás em vez de
; interromper tudo.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro sciadvApagarPasta "$INSTDIR"
!macroend
