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
    RMDir /r "$3"
    DeleteRegKey ${HIVE} "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
  ${EndIf}
!macroend

!macro customInit
  ; A instalação deste usuário (o caso normal): removida aqui mesmo, sem o desinstalador antigo.
  ; Como isso acontece antes das telas do instalador, quem for seguir é avisado primeiro: se
  ; cancelar agora, nada é removido. Numa atualização automática (instalação silenciosa) não há
  ; ninguém para avisar, e ela segue direto.
  ReadRegStr $4 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayVersion"
  ${If} $4 != ""
    ${IfNot} ${Silent}
      MessageBox MB_OKCANCEL|MB_ICONINFORMATION "A versão $4 do SciAdv já está instalada neste computador e será substituída pela ${VERSION}.$\r$\n$\r$\nOs dados do escritório (processos, prazos, documentos) não são apagados.$\r$\n$\r$\nA remoção da versão anterior começa agora: se quiser desistir, cancele antes de continuar." IDOK +2
      Quit
    ${EndIf}
    !insertmacro sciadvFecharTudo
    !insertmacro sciadvRemoverAnterior HKCU
  ${EndIf}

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
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Há uma versão antiga do SciAdv instalada para todos os usuários deste computador.$\r$\n$\r$\nEla será removida antes de instalar a nova (o Windows vai pedir permissão). Os dados do escritório não são apagados." IDCANCEL fimAntigo
    ExecShellWait "runas" "$SYSDIR\cmd.exe" '/c "$1"' SW_HIDE
    Sleep 1000
  fimAntigo:

  ; Fecha de novo: entre o aviso e aqui o usuário pode ter reaberto o SciAdv.
  !insertmacro sciadvFecharTudo
!macroend

!macro customUnInit
  !insertmacro sciadvFecharTudo
!macroend

; Desinstalar também vira uma passada só: sem o vai-e-volta de renomear 18 mil arquivos para a
; pasta temporária. Um arquivo preso fica para trás em vez de interromper tudo.
!macro customRemoveFiles
  SetOutPath $TEMP
  RMDir /r $INSTDIR
!macroend
