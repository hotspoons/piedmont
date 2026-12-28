; Piedmont's installer. app.py runs it, and writes put.nsh and take.nsh: the files that go in, and the same ones to take away.
; It is for one user and asks for no administrator's rights. It touches its own folder, one Start menu entry and one key of the registry.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Piedmont"
Name "Piedmont"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Piedmont"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
SetCompressor /SOLID lzma
SetCompressorDictSize 32
SetDateSave off
ManifestDPIAware true
BrandingText "Piedmont ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Piedmont"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Piedmont, installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "The Piedmont authors. Apache License 2.0"

!define MUI_ICON "${WORK}/piedmont.ico"
!define MUI_UNICON "${WORK}/piedmont.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${WORK}/side.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${WORK}/side.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This puts the game Piedmont on this computer, for you alone. It needs no administrator's rights.$\r$\n$\r$\nIt plays without a network: the maps are in here, and it asks no service for anything.$\r$\n$\r$\nMap data (c) OpenStreetMap contributors, and others: sites\CREDITS.txt in the game's folder."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Piedmont.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Play now"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Show the keys and what to do if it does not start"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; a program that runs cannot be written over
!macro CLOSED un
Function ${un}Closed
  again:
    IfFileExists "$INSTDIR\Piedmont.exe" 0 done
    ClearErrors
    FileOpen $0 "$INSTDIR\Piedmont.exe" a
    IfErrors 0 free
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Piedmont is running. Close it, and press Retry." /SD IDCANCEL IDRETRY again
    SetErrorLevel 3
    Quit
  free:
    FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro CLOSED ""
!insertmacro CLOSED "un."

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Piedmont needs Windows 10 or 11, of 64 bits." /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
FunctionEnd

Section
  Call Closed
  ; the version that is there takes its own files away first; settings stay
  ReadRegStr $1 HKCU "${KEY}" "InstallLocation"
  ${If} $1 != ""
  ${AndIf} ${FileExists} "$1\uninstall.exe"
    ExecWait '"$1\uninstall.exe" /S /KEEP _?=$1'
    Delete "$1\uninstall.exe"
    RMDir "$1"
  ${EndIf}
  ClearErrors
  !include "${WORK}/put.nsh"
  SetOutPath "$INSTDIR"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "Not all of it could be written. Is the disk full?" /SD IDOK
    SetErrorLevel 5
    Abort
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Piedmont.lnk" "$INSTDIR\Piedmont.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Piedmont"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Piedmont.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "The Piedmont authors"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${KB}
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Call un.Closed
  !include "${WORK}/take.nsh"
  Delete "$SMPROGRAMS\Piedmont.lnk"
  DeleteRegKey HKCU "${KEY}"
  ${GetParameters} $0
  ${GetOptions} $0 "/KEEP" $1
  ${If} ${Errors}
    ; the log and what was fetched. The settings and a player's own maps, in %APPDATA%\Piedmont, stay
    Delete "$LOCALAPPDATA\Piedmont\piedmont.log"
    Delete "$LOCALAPPDATA\Piedmont\piedmont.old.log"
    RMDir /r "$LOCALAPPDATA\Piedmont\maps"
    RMDir "$LOCALAPPDATA\Piedmont"
  ${EndIf}
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
