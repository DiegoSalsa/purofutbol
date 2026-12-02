Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PuroFutbolNative"
!define WEBVIEW_KEY "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "PuroFútbol"
OutFile "${OUTPUT_PATH}"
InstallDir "$LOCALAPPDATA\Programs\PuroFutbolNative"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails hide
AllowSkipFiles off

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "PuroFútbol"
VIAddVersionKey "FileDescription" "Instalador de PuroFútbol para Windows"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 DiegoSalsa and PuroFutbol contributors"

!define MUI_ICON "${PROJECT_DIR}\build\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\PuroFutbol.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir PuroFútbol"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "PuroFútbol requiere Windows 10 u 11 de 64 bits." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Function WebViewVersion
  ; Microsoft registra el runtime de máquina en la vista de 32 bits.
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW_KEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
FunctionEnd

Section "PuroFútbol"
  SetShellVarContext current

app_retry:
  ${If} ${FileExists} "$INSTDIR\PuroFutbol.exe"
    ClearErrors
    FileOpen $1 "$INSTDIR\PuroFutbol.exe" a
    ${If} ${Errors}
      MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "Antes de actualizar, cierra PuroFútbol y pulsa Reintentar." /SD IDCANCEL IDRETRY app_retry
      SetErrorLevel 1
      Abort
    ${EndIf}
    FileClose $1
  ${EndIf}

  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${RUNTIME_INSTALLER}"
  File "install-ffplay.ps1"

webview_retry:
  Call WebViewVersion
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    DetailPrint "Instalando Microsoft Edge WebView2..."
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install'
    Call WebViewVersion
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "No se pudo preparar la ventana de PuroFútbol. Comprueba tu conexión y pulsa Reintentar." /SD IDCANCEL IDRETRY webview_retry
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}

ffplay_retry:
  DetailPrint "Preparando el reproductor de video..."
  ; Sysnative permite al instalador x86 acceder a PowerShell y curl de 64 bits.
  ClearErrors
  ExecWait '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\install-ffplay.ps1" -InstallDirectory "$INSTDIR" -LogFile "$PLUGINSDIR\ffplay.log"' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    CopyFiles /SILENT "$PLUGINSDIR\ffplay.log" "$TEMP\PuroFutbol-instalacion.log"
    MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "No se pudo preparar el reproductor. Comprueba tu conexión y pulsa Reintentar." /SD IDCANCEL IDRETRY ffplay_retry
    SetErrorLevel 1
    Abort
  ${EndIf}

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /oname=PuroFutbol.exe "${BUILD_DIR}\purofutbol-native.exe"
  File "${BUILD_DIR}\WebView2Loader.dll"
  File "${PROJECT_DIR}\LICENSE"
  File "${PROJECT_DIR}\THIRD-PARTY-NOTICES.md"

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  CreateShortcut "$SMPROGRAMS\PuroFútbol.lnk" "$INSTDIR\PuroFutbol.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "PuroFútbol"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "PuroFutbol contributors"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\PuroFutbol.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\PuroFútbol.lnk"
  Delete "$INSTDIR\PuroFutbol.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\ffplay.exe"
  Delete "$INSTDIR\ffplay.version"
  Delete "$INSTDIR\FFmpeg-LICENSE.txt"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.md"
  Delete "$INSTDIR\Desinstalar.exe"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir "$INSTDIR"
SectionEnd
