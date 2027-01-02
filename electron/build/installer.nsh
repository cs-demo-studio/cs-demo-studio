; Added to the installer by electron-builder. Up to version 3.1 the program and its file had another name.
; The installer's own script does not expect that: it would throw away the old icons and taskbar pin, and
; every shortcut a person made would lead nowhere. So the old file name stays as a second name of the program
; file (a hard link, it takes no room), in every copy that had it once.
; Tried by the job "upgrade" of .github/workflows/ci.yml (tools/upgrade-test.ts).

!define OLD_PRODUCT_NAME "Kill-Zone Demo Studio"

; What a demo file (.dem) is for Windows: a double-click opens it with this program.
; Tried by tools/double-click-windows.ps1 on a machine of GitHub.
!define DEMO_CLASS "CSDemoStudio.dem"
!define CLASSES "Software\Classes"

; (Explorer goes by what it has read before until somebody tells it)
!macro demoFilesChanged
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; the folder is known, nothing has been changed yet
!macro customInit
  ; This setup can keep icons and pins, whatever customInstall left here for the setup of version 3.1, and also
  ; when somebody has deleted the second name since.
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts
  ${if} $0 == "false"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts "true"
  ${endIf}
  Var /GLOBAL hadOldName
  StrCpy $hadOldName "false"
  ${if} ${FileExists} "$INSTDIR\${OLD_PRODUCT_NAME}.exe"
    StrCpy $hadOldName "true"
    ; Icons and pins are kept when the program file is there under its present name: give it that name.
    ${ifNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      System::Call 'kernel32::CreateHardLinkW(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", w "$INSTDIR\${OLD_PRODUCT_NAME}.exe", p 0)'
    ${endIf}
    ; After UPDATE NOW version 3.1 waits to be stopped. The script looks for the program by its folder with
    ; PowerShell, which finds nothing when there is an apostrophe in the user's name.
    ${if} ${isUpdated}
      Sleep 1500
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /IM "${OLD_PRODUCT_NAME}.exe" /FI "USERNAME eq %USERNAME%"`
      Pop $0
    ${endIf}
  ${endIf}
!macroend

; the program is there, and so are the icons, kept or made anew
!macro customInstall
  ; Icons of the old version have the new name now, but still lead to the file with the old one. What is left
  ; under the old name is from a version that could not be removed first (its uninstaller was gone).
  ${if} $oldStartMenuLink != $newStartMenuLink
    ${if} ${FileExists} "$newStartMenuLink"
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${endIf}
    Delete "$oldStartMenuLink"
  ${endIf}
  ${if} $oldDesktopLink != $newDesktopLink
    ${if} ${FileExists} "$newDesktopLink"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${endIf}
    Delete "$oldDesktopLink"
  ${endIf}
  ${if} $hadOldName == "true"
    Delete "$INSTDIR\${OLD_PRODUCT_NAME}.exe"
    System::Call 'kernel32::CreateHardLinkW(w "$INSTDIR\${OLD_PRODUCT_NAME}.exe", w "$appExe", p 0)'
    ; Somebody may go back to version 3.1 with its own setup. It would find that second name, keep the icons, and
    ; they would lead to a file that it takes away. Told that there is nothing to keep, it makes new ones.
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts "false"
  ${endIf}

  ; Demos: the program is always in the "Open with" list of a .dem. A double-click opens it here when no other program is
  ; there for that. "Valve.Source" does not count: the games on Valve's Source engine leave it behind, and they do not play a
  ; demo of Counter-Strike 1.6. Whoever picks a program in Windows itself has that one, whatever is here.
  Push $0
  Push $1
  WriteRegStr SHELL_CONTEXT "${CLASSES}\${DEMO_CLASS}" "" "Counter-Strike demo"
  WriteRegStr SHELL_CONTEXT "${CLASSES}\${DEMO_CLASS}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "${CLASSES}\${DEMO_CLASS}\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone SHELL_CONTEXT "${CLASSES}\.dem\OpenWithProgids" "${DEMO_CLASS}"
  ReadRegStr $0 HKCR ".dem" ""
  ReadRegStr $1 HKCR "$0\shell\open\command" ""
  ${if} $1 == ""
    ReadRegStr $1 HKCR "$0\shell\open\command" "DelegateExecute"
  ${endIf}
  ${if} $0 == ""
  ${orIf} $0 == "Valve.Source"
  ${orIf} $1 == ""
    WriteRegStr SHELL_CONTEXT "${CLASSES}\.dem" "" "${DEMO_CLASS}"
  ${endIf}
  Pop $1
  Pop $0
  !insertmacro demoFilesChanged
  ClearErrors
!macroend

; the program goes for good: so does what the installer has told Windows about demos
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    ReadRegStr $0 SHELL_CONTEXT "${CLASSES}\.dem" ""
    ${if} $0 == "${DEMO_CLASS}"
      DeleteRegValue SHELL_CONTEXT "${CLASSES}\.dem" ""
    ${endIf}
    DeleteRegValue SHELL_CONTEXT "${CLASSES}\.dem\OpenWithProgids" "${DEMO_CLASS}"
    DeleteRegKey SHELL_CONTEXT "${CLASSES}\${DEMO_CLASS}"
    Pop $0
    !insertmacro demoFilesChanged
    ClearErrors
  ${endIf}
!macroend
