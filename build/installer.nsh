; Uninstall leftovers found on a real Windows run (docs/V1.md): the .adlproj key electron-builder leaves with only its default value, and the copy of the installer kept for updates (about 130 MB).
; Skipped while the uninstaller runs as part of an update (the new version needs both).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.adlproj" ""
    ${if} $R0 == "Archos DataLabs project"
    ${orIf} $R0 == ""
      DeleteRegKey SHELL_CONTEXT "Software\Classes\.adlproj"
    ${endIf}
    !ifdef APP_PACKAGE_NAME
      RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    !endif
  ${endIf}
!macroend
