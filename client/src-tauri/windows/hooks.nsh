; インストーラーに差し込む処理(tauri.conf.json の bundle.windows.nsis.installerHooks)。
;
; 更新のとき「MidnightAuction を終了する権限が不足しています」で止まることがある。
; これは Tauri 標準の確認(CheckIfAppIsRunning)が、Restart Manager で
; 「$INSTDIR\midnight-auction.exe を使っているプロセス」を探し、閉じる権限のないものが
; 見つかったときに出す。build-18 で入れた「閉じるのを待つ→強制終了」だけでは直らなかったので、
; 自分では終了できない何か(管理者として動いているアプリ、ファイルを開いているセキュリティソフトなど)が
; 掴んでいる場合も考え、次の順に対処する。
;
; 1. アプリが閉じるのを最大10秒待ち、残っていれば強制終了する
; 2. 古い exe を「midnight-auction.exe.old」に名前を変えて退ける
;    (Windows は動いている exe でも名前の変更はできる。退ければ標準の確認は何も見つけず、
;     新しい exe をそのまま置ける。.old は次の更新かアンインストールで消す)
; 3. 何が残っていたかを「詳細を表示」に書き出す(次に止まったときの手がかり)

!macro NSIS_HOOK_PREINSTALL
  StrCpy $R8 0
  km_wait_app_exit:
    ; 動いていれば find が 0 を返す
    nsExec::Exec '"$SYSDIR\cmd.exe" /C tasklist /NH /FI "IMAGENAME eq ${MAINBINARYNAME}.exe" | find /I "${MAINBINARYNAME}.exe"'
    Pop $R9
    StrCmp $R9 "0" 0 km_app_closed
    IntOp $R8 $R8 + 1
    IntCmp $R8 20 km_force_close 0 km_force_close
    Sleep 500
    Goto km_wait_app_exit
  km_force_close:
    DetailPrint "${PRODUCTNAME} を終了しています…"
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /T /IM "${MAINBINARYNAME}.exe"'
    Pop $R9
    Sleep 1500
    ; まだ残っているものを記録する
    nsExec::ExecToLog '"$SYSDIR\tasklist.exe" /V /FI "IMAGENAME eq ${MAINBINARYNAME}.exe"'
    Pop $R9
  km_app_closed:

  ; 前回退けた古い exe が残っていれば消す(使用中なら消えないが、そのままでよい)
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old"
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old2"
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 km_moved
    StrCpy $R7 "$INSTDIR\${MAINBINARYNAME}.exe.old"
    IfFileExists $R7 0 +2
      StrCpy $R7 "$INSTDIR\${MAINBINARYNAME}.exe.old2"
    ClearErrors
    Rename "$INSTDIR\${MAINBINARYNAME}.exe" $R7
    IfErrors 0 km_renamed
      DetailPrint "古い ${MAINBINARYNAME}.exe を退けられませんでした"
      Goto km_moved
    km_renamed:
      DetailPrint "古い ${MAINBINARYNAME}.exe を退けました"
      ; 使用中でなければすぐ消える。使用中なら次の更新で消す
      Delete $R7
  km_moved:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old"
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old2"
  RMDir "$INSTDIR"
!macroend
