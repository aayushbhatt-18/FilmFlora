; electron-builder's uninstaller leaves the file type pointing at a program that is gone.
!macro customUnInstall
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.ffproj" ""
  ${if} $R0 == "FilmFlora Project"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.ffproj"
  ${endIf}
!macroend

; The installer keeps a copy of itself for small updates. FilmFlora has no updater, so free the space.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\filmflora-updater"
!macroend
