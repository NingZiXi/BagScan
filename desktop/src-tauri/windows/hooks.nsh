; BagScan 桌面版安装 / 卸载时的额外步骤（tauri.conf.json → bundle.windows.nsis.installerHooks）
;
; 手机连电脑要让手机能访问本机的中转端口：给 BagScan.exe 加一条入站放行规则，只放行这个程序、只限局域网。
; 加规则要管理员权限，Windows 会弹一次“是否允许更改”；规则已经在（覆盖安装、升级）就不再弹。
; 用户点了“否”也照常装完，手机连不上时 BagScan 里会提示（diag.firewall = missing）。

!define BAGSCAN_FW_RULE "BagScan Desktop"
!define BAGSCAN_PS "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"

!macro BAGSCAN_FW_EXISTS
  nsExec::ExecToStack `"${BAGSCAN_PS}" -NoProfile -NonInteractive -Command "if (Get-NetFirewallRule -DisplayName '${BAGSCAN_FW_RULE}' -ErrorAction SilentlyContinue | Where-Object Enabled -eq 'True' | Get-NetFirewallApplicationFilter | Where-Object Program -eq '$INSTDIR\BagScan.exe') { 'ok' }"`
  Pop $0
  Pop $1
  StrCpy $1 $1 2
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro BAGSCAN_FW_EXISTS
  StrCmp $1 "ok" bagscan_fw_done
  ExecShellWait "runas" "${BAGSCAN_PS}" `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Remove-NetFirewallRule -DisplayName '${BAGSCAN_FW_RULE}' -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName '${BAGSCAN_FW_RULE}' -Description 'BagScan: phone on the same Wi-Fi connects to this PC (LAN only)' -Direction Inbound -Action Allow -Program '$INSTDIR\BagScan.exe' -Protocol TCP -RemoteAddress LocalSubnet -Profile Any | Out-Null"` SW_HIDE
  bagscan_fw_done:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro BAGSCAN_FW_EXISTS
  StrCmp $1 "ok" 0 bagscan_fw_gone
  ExecShellWait "runas" "${BAGSCAN_PS}" `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Remove-NetFirewallRule -DisplayName '${BAGSCAN_FW_RULE}' -ErrorAction SilentlyContinue"` SW_HIDE
  bagscan_fw_gone:
!macroend
