!macro customInstall
  WriteRegStr SHCTX "Software\Classes\gamevault" "" "URL:GameVault"
  WriteRegStr SHCTX "Software\Classes\gamevault" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\gamevault\shell\open\command" "" '"$appExe" -- "%1"'

  CreateDirectory "$APPDATA\game-vault\fps-runtime"
  CopyFiles /SILENT "$INSTDIR\resources\resources\fps-helper.ps1" "$APPDATA\game-vault\fps-runtime\fps-helper.ps1"
  CopyFiles /SILENT "$INSTDIR\resources\resources\fps-launcher.vbs" "$APPDATA\game-vault\fps-runtime\fps-launcher.vbs"

  UserInfo::GetAccountType
  Pop $0
  StrCmp $0 "Admin" 0 +3
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\resources\register-fps-task.ps1" -RuntimeDir "$APPDATA\game-vault\fps-runtime"'
    Pop $1
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      DetailPrint "Restoring Path of Exile 2 files patched by GameVault..."
      retryPoe2Cleanup:
      ClearErrors
      StrCpy $0 1
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --gamevault-uninstall-poe2' $0
      ${If} ${Errors}
      ${OrIf} $0 != 0
        MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "GameVault chưa thể gỡ hết Việt hóa Path of Exile 2. Hãy đóng game và GameVault rồi chọn Retry. Chọn Cancel để tiếp tục gỡ GameVault và giữ các tệp chưa khôi phục được." /SD IDCANCEL IDRETRY retryPoe2Cleanup
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ReadRegStr $0 SHCTX "Software\Classes\gamevault\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"' 0 +2
    DeleteRegKey SHCTX "Software\Classes\gamevault"
!macroend
