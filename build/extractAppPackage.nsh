; This file shadows electron-builder's include for the workspace installer.
; The old Nsis7z plugin can skip long paths and ARM64-filtered 7z streams.
!macro extractEmbeddedAppPackage
  !define AIMLAB_USED_WORKSPACE_EXTRACTION
  InitPluginsDir
  ClearErrors
  !ifdef COMPRESS
    SetCompress off
  !endif
  File /oname=$PLUGINSDIR\app-64.7z "${APP_64}"
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif
  File /oname=$PLUGINSDIR\workspace-7za.exe "${AIMLAB_7ZA}"
  File /oname=$PLUGINSDIR\workspace-payload.sizes "${AIMLAB_PAYLOAD_SIZES}"
  !delfile "${AIMLAB_PAYLOAD_SIZES}"
  IfErrors 0 +4
    MessageBox MB_OK|MB_ICONSTOP "$(WorkspaceExtractError)" /SD IDOK
    SetErrorLevel 1
    Quit

  ; Extract straight to the validated workspace. Avoid shell CopyFiles and
  ; Nsis7z's temporary directory. Treat even a 7-Zip warning as a failure.
  nsExec::ExecToStack '"$PLUGINSDIR\workspace-7za.exe" x -y -aoa -bd -bso0 -bsp0 "-o$INSTDIR\." -- "$PLUGINSDIR\app-64.7z"'
  Pop $0
  Pop $1
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "$(WorkspaceExtractError) ($0)$\r$\n$1" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}

  DetailPrint "$(WorkspaceVerify)"
  !insertmacro workspaceFiles Verify
  DetailPrint "$(WorkspaceRegister)"
!macroend
