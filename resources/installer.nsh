; electron-builder's uninstaller leaves the file type pointing at a program that is gone.
!macro customUnInstall
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.ffproj" ""
  ${if} $R0 == "FilmFlora Project"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.ffproj"
  ${endIf}
  ; The updater's copy of the installer. An update also runs this, and still needs it.
  ${ifNot} ${isUpdated}
    ; It is kept for the user even when the app is installed for everyone.
    SetShellVarContext current
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    RMDir /r "$LOCALAPPDATA\filmflora-updater"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend
