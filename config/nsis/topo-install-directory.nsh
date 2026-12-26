; Assisted installer pages: folder choice on a manual install, unattended on an update.
; electron-builder's own page (allowToChangeInstallationDirectory) accepts any folder whose path
; contains "topo", and updates/uninstalls RMDir /r the install folder. So a folder that holds
; anything other than a Topo install gets an "Topo" subfolder instead.

!ifndef BUILD_UNINSTALLER
  ; MAX_PATH less the longest packaged file (179 characters in v1.4.321).
  !define TOPO_MAX_INSTALL_DIR_LENGTH 79
  Var /GLOBAL topoTargetDir
  Var /GLOBAL topoTargetDirProblem
  Var /GLOBAL topoIsTopoDir
  Var /GLOBAL topoTrustedDir
  Var /GLOBAL topoPreviousInstallDir
!endif

; Per-user only, as before: updates run unelevated. The one-click installer ignored /allusers, and
; the wizard would otherwise act on it before it looks at $isForceCurrentInstall.
!macro customInstallMode
  !define /redef isForAllUsers `"0" == "1"`
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro TOPO_INIT_INSTALL_DIRECTORY
  ; A leftover per-machine registration must not turn a silent update into a UAC prompt.
  ${ifNot} ${UAC_IsInnerInstance}
    StrCpy $hasPerMachineInstallation "0"
    !insertmacro setInstallModePerUser
  ${endIf}
  ReadRegStr $topoPreviousInstallDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCpy $topoTrustedDir $topoPreviousInstallDir
  Push $R0
  !insertmacro GetDParameter $R0
  ${if} $R0 == ""
    ; The registered or default folder: reinstalling over a damaged install must stay in place.
    StrCpy $topoTrustedDir $INSTDIR
  ${elseIfNot} ${isUpdated}
    StrCpy $topoTargetDir $INSTDIR
    Call topoResolveTargetDir
    StrCpy $INSTDIR $topoTargetDir
    ${if} ${Silent}
      Call topoProbeTargetDir
      ${if} $topoTargetDirProblem != ""
        SetErrorLevel 2
        Quit
      ${endIf}
    ${endIf}
  ${endIf}
  Pop $R0
  ClearErrors
!macroend

!macro TOPO_INSTALL_DIRECTORY_FUNCTIONS
  ; $topoIsTopoDir = "1" if $topoTargetDir is missing, empty, or holds only a Topo install.
  ; Sync the names with windows-update-install-directory.ts.
  Function topoInspectTargetDir
    Push $0
    Push $1
    Push $2
    StrCpy $topoIsTopoDir "1"
    ${if} ${FileExists} $topoTargetDir
      FindFirst $0 $1 "$topoTargetDir\*.*"
      ; Every readable folder lists ".", so nothing at all means its contents are unknown.
      ${if} $1 == ""
        StrCpy $topoIsTopoDir "0"
      ${endIf}
      ${Do}
        ${if} $1 == ""
          ${ExitDo}
        ${endIf}
        ${if} $1 != "."
        ${andIf} $1 != ".."
          StrCpy $2 $1 "" -4
          ${if} ${FileExists} "$topoTargetDir\$1\*.*"
            ${if} $1 != "locales"
            ${andIf} $1 != "resources"
              StrCpy $topoIsTopoDir "0"
            ${endIf}
          ${elseIf} $2 != ".dll"
          ${andIf} $2 != ".pak"
          ${andIf} $1 != "${APP_EXECUTABLE_FILENAME}"
          ${andIf} $1 != "${UNINSTALL_FILENAME}"
          ${andIf} $1 != "icudtl.dat"
          ${andIf} $1 != "LICENSE.electron.txt"
          ${andIf} $1 != "LICENSES.chromium.html"
          ${andIf} $1 != "snapshot_blob.bin"
          ${andIf} $1 != "v8_context_snapshot.bin"
          ${andIf} $1 != "vk_swiftshader_icd.json"
            StrCpy $topoIsTopoDir "0"
          ${endIf}
          ; Without its uninstaller this is not an install, only similar files.
          ${ifNot} ${FileExists} "$topoTargetDir\${UNINSTALL_FILENAME}"
            StrCpy $topoIsTopoDir "0"
          ${endIf}
        ${endIf}
        FindNext $0 $1
      ${Loop}
      FindClose $0
    ${endIf}
    ClearErrors
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  ; Rewrites $topoTargetDir to a folder that is safe to delete recursively later.
  Function topoResolveTargetDir
    Push $0
    Push $1
    ${Do}
      StrCpy $0 $topoTargetDir 1 -1
      ${if} $0 != "\"
        ${ExitDo}
      ${endIf}
      StrCpy $topoTargetDir $topoTargetDir -1
    ${Loop}
    StrLen $0 $topoTargetDir
    ${if} $0 <= 2
      StrCpy $topoTargetDir "$topoTargetDir\${PRODUCT_FILENAME}"
    ${endIf}
    ${Do}
      ${if} $topoTargetDir == $topoTrustedDir
        ${ExitDo}
      ${endIf}
      Call topoInspectTargetDir
      ${if} $topoIsTopoDir == "1"
        ${ExitDo}
      ${endIf}
      StrCpy $topoTargetDir "$topoTargetDir\${PRODUCT_FILENAME}"
    ${Loop}
    ClearErrors
    Pop $1
    Pop $0
  FunctionEnd

  ; Sets $topoTargetDirProblem, "" if usable: the old install is removed before the new files are
  ; extracted, so finding a problem later would leave no Topo at all.
  Function topoProbeTargetDir
    Push $0
    Push $1
    StrCpy $topoTargetDirProblem ""
    StrLen $0 $topoTargetDir
    ${if} $0 > ${TOPO_MAX_INSTALL_DIR_LENGTH}
      StrCpy $topoTargetDirProblem "This folder's path is too long for ${PRODUCT_NAME}."
    ${endIf}
    ; A ";" would split the PATH entry of the topo command.
    StrCpy $0 0
    ${Do}
      StrCpy $1 $topoTargetDir 1 $0
      ${if} $1 == ";"
        StrCpy $topoTargetDirProblem "${PRODUCT_NAME} cannot use a folder with a semicolon in its path."
      ${endIf}
      IntOp $0 $0 + 1
    ${LoopUntil} $1 == ""
    ${if} $topoTargetDirProblem == ""
      StrCpy $1 "0"
      ${if} ${FileExists} $topoTargetDir
        StrCpy $1 "1"
      ${endIf}
      ClearErrors
      CreateDirectory $topoTargetDir
      GetTempFileName $0 $topoTargetDir
      ${if} ${Errors}
      ${orIf} $0 == ""
        StrCpy $topoTargetDirProblem "${PRODUCT_NAME} cannot write to this folder."
      ${else}
        Delete $0
      ${endIf}
      ${if} $1 == "0"
        RMDir $topoTargetDir
      ${else}
        ; Updates delete and recreate the install folder, so its parent must allow new folders too.
        ClearErrors
        CreateDirectory "$topoTargetDir.topo-probe"
        ${if} ${Errors}
          StrCpy $topoTargetDirProblem "${PRODUCT_NAME} cannot write to this folder."
        ${endIf}
        RMDir "$topoTargetDir.topo-probe"
      ${endIf}
    ${endIf}
    ClearErrors
    Pop $1
    Pop $0
  FunctionEnd
!macroend

!macro customPageAfterChangeDir
  !insertmacro TOPO_INSTALL_DIRECTORY_FUNCTIONS

  Function topoDirectoryLeave
    StrCpy $topoTargetDir $INSTDIR
    Call topoResolveTargetDir
    Call topoProbeTargetDir
    ${if} $topoTargetDirProblem != ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "$topoTargetDirProblem Choose another one.$\r$\n$\r$\n$topoTargetDir"
      Abort
    ${endIf}
    ; On a move the old uninstaller closes a running Topo without asking, so ask here.
    ${if} $topoPreviousInstallDir != ""
    ${andIf} $topoPreviousInstallDir != $topoTargetDir
      StrCpy $0 "$topoPreviousInstallDir\${APP_EXECUTABLE_FILENAME}"
      ; Same busy-file probe as topo-process-check.nsh: 32 is ERROR_SHARING_VIOLATION.
      System::Call "kernel32::CreateFileW(w r0, i 0x10002, i 0, p 0, i 3, i 0x80, p 0) p .r1 ?e"
      Pop $2
      ${if} $1 <> -1
        System::Call "kernel32::CloseHandle(p r1)"
      ${elseIf} $2 == 32
        ${if} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" IDCANCEL`
          Abort
        ${endIf}
      ${endIf}
    ${endIf}
  FunctionEnd

  ; The skipped install-mode page precedes this one, so Back would lead nowhere.
  Function topoDirectoryShow
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 ${SW_HIDE}
  FunctionEnd

  ; $INSTDIR set in a directory page's leave function is overwritten, so apply it here.
  Function topoInstFilesPre
    ${ifNot} ${isUpdated}
      StrCpy $INSTDIR $topoTargetDir
    ${endIf}
  FunctionEnd

  ; One-click did this too: Windows names the running install when asked to shut down.
  Function topoInstFilesShow
    System::Call 'user32::ShutdownBlockReasonCreate(p $HWNDPARENT, w "$(installing)")'
  FunctionEnd

  !insertmacro skipPageIfUpdated
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW topoDirectoryShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE topoDirectoryLeave
  !insertmacro MUI_PAGE_DIRECTORY
  !define MUI_PAGE_CUSTOMFUNCTION_PRE topoInstFilesPre
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW topoInstFilesShow
!macroend

!macro customFinishPage
  Function topoStartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  ; An update relaunches Topo by itself instead of waiting for a click on Finish.
  Function topoFinishPre
    ${if} ${isUpdated}
      HideWindow
      Call topoStartApp
      !insertmacro quitSuccess
    ${endIf}
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION topoStartApp
  !define MUI_PAGE_CUSTOMFUNCTION_PRE topoFinishPre
  !insertmacro MUI_PAGE_FINISH
!macroend

; After a move, point the `topo` command's PATH entry at the new folder.
!macro TOPO_FOLLOW_MOVED_INSTALL
  ${if} $topoPreviousInstallDir != ""
  ${andIf} $topoPreviousInstallDir != $INSTDIR
    !insertmacro TOPO_REPLACE_USER_PATH_ENTRY "$topoPreviousInstallDir\resources\bin" "$INSTDIR\resources\bin"
  ${endIf}
!macroend
