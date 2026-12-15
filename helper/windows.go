package main

// Windows 相关：对话框、隐藏窗口运行命令、PowerShell、注册表（reg.exe）、防火墙、安装和卸载、自检。

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

const (
	mbOK          = 0x0
	mbYesNo       = 0x4
	mbIconError   = 0x10
	mbIconQuest   = 0x20
	mbIconWarning = 0x30
	mbIconInfo    = 0x40
	mbTopmost     = 0x40000
	mbSetFg       = 0x10000
	idYes         = 6
	createNoWin   = 0x08000000
	detached      = 0x00000008
)

var procMessageBox = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")

// 对话框文字跟着 Windows 显示语言：中文系统用中文，其他用英文。BAGSCAN_LANG=zh/en 可以强制（测试用）
var systemZh = func() bool {
	if v := os.Getenv("BAGSCAN_LANG"); v == "zh" || v == "en" {
		return v == "zh"
	}
	r, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetUserDefaultUILanguage").Call()
	return r&0x3ff == 0x04 // LANG_CHINESE
}()

func tr(zh, en string) string {
	if systemZh {
		return zh
	}
	return en
}

func msgBoxFlags(text string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(appName)
	r, _, _ := procMessageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags|mbTopmost|mbSetFg)
	return int(r)
}

func msgBox(text string, icon uintptr) { msgBoxFlags(text, mbOK|icon) }

func askYesNo(text string) bool { return msgBoxFlags(text, mbYesNo|mbIconQuest) == idYes }

func hidden(name string, args ...string) *exec.Cmd {
	c := exec.Command(name, args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWin}
	return c
}

func encodePS(s string) string {
	u := utf16.Encode([]rune(s))
	b := make([]byte, len(u)*2)
	for i, v := range u {
		b[i*2] = byte(v)
		b[i*2+1] = byte(v >> 8)
	}
	return base64.StdEncoding.EncodeToString(b)
}

// ps 跑 PowerShell 脚本（-EncodedCommand，中文和引号都不用转义）；elevated 时以管理员身份跑（Windows 会弹确认）
func ps(script string, elevated bool) (string, error) {
	body := "$ErrorActionPreference='Stop'; " + script
	var cmd string
	if elevated {
		cmd = "$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','" + encodePS(body) + "'; exit $p.ExitCode"
	} else {
		// 没有控制台时 PowerShell 的输出编码设置不生效，中文会乱码：输出改成 UTF-8 的 Base64
		cmd = "$ErrorActionPreference='Stop'; $__o = (& { " + script + " } | Out-String); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($__o))"
	}
	c := hidden("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePS(cmd))
	out, err := c.Output()
	if elevated || err != nil {
		return strings.TrimSpace(string(out)), err
	}
	dec, derr := base64.StdEncoding.DecodeString(strings.TrimSpace(string(out)))
	if derr != nil {
		return "", derr
	}
	return strings.TrimSpace(string(dec)), nil
}

func psQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

func reg(args ...string) bool { return hidden("reg.exe", args...).Run() == nil }

const (
	runKey       = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` // 旧版用来开机自启，现在只用来清理
	protoKey     = `HKCU\Software\Classes\bagscan`                      // bagscan:// 链接：插件打开时用它拉起助手
	uninstallKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\BagScanHelper`
)

var fwScript = "$r = Get-NetFirewallRule -DisplayName " + psQuote(ruleName) + " -ErrorAction SilentlyContinue | Where-Object Enabled -eq 'True' | Get-NetFirewallApplicationFilter; ($r | ForEach-Object Program) -join '|'"

func fwMatches(out string) bool {
	for _, p := range strings.Split(out, "|") {
		if p != "" && samePath(p, exe) {
			return true
		}
	}
	return false
}

func firewallOk() bool {
	out, err := ps(fwScript, false)
	return err == nil && fwMatches(out)
}

func addFirewall() bool {
	_, err := ps("Remove-NetFirewallRule -DisplayName "+psQuote(ruleName)+" -ErrorAction SilentlyContinue; "+
		"New-NetFirewallRule -DisplayName "+psQuote(ruleName)+" -Description "+psQuote("BagScan 助手：让同一 Wi-Fi 下的手机连到电脑（只放行局域网）")+
		" -Direction Inbound -Action Allow -Program "+psQuote(exe)+" -Protocol TCP -LocalPort 5190 -RemoteAddress LocalSubnet -Profile Any | Out-Null", true)
	if err != nil {
		log.Printf("firewall add failed: %v", err)
	}
	return firewallOk()
}

func removeFirewall() bool {
	_, err := ps("Remove-NetFirewallRule -DisplayName "+psQuote(ruleName)+" -ErrorAction SilentlyContinue", true)
	return err == nil
}

// 结束其他正在运行的助手（升级、卸载前）
func stopOthers() {
	_ = hidden("taskkill.exe", "/F", "/IM", exeName, "/FI", fmt.Sprintf("PID ne %d", os.Getpid())).Run()
}

func copySelf(src string) error {
	var last error
	for i := 0; i < 12; i++ {
		if last = copyFile(src, exe); last == nil {
			return nil
		}
		time.Sleep(400 * time.Millisecond) // 刚结束的进程可能还占着文件
	}
	return last
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".new"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

func install(self string) {
	if !askYesNo(fmt.Sprintf(tr("安装 %s %s？\n\n它让手机连到电脑：手机拍照、补标签都靠它。\n装好后不用管它：打开嘉立创里的 BagScan 插件时自动在后台启动（没有窗口），关掉嘉立创后自动退出，不会开机自启。可以在“设置 → 应用”里卸载。",
		"Install %s %s?\n\nIt lets your phone connect to this PC, and runs the BagScan window for KiCad.\nNothing to manage after installing: it starts in the background (no window) when you open BagScan in JLCEDA or KiCad, quits when the EDA closes, and does not start with Windows. Uninstall it in Settings > Apps."), appName, version)) {
		return
	}
	openLog(false, 0)
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	stopOthers()
	if err := copySelf(self); err != nil {
		log.Printf("install copy failed: %v", err)
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	reg("delete", runKey, "/v", "BagScanHelper", "/f") // 旧版的开机自启
	reg("add", protoKey, "/ve", "/d", "URL:"+appName, "/f")
	reg("add", protoKey, "/v", "URL Protocol", "/d", "", "/f")
	reg("add", protoKey+`\shell\open\command`, "/ve", "/d", `"`+exe+`" --run`, "/f")
	size := int64(0)
	if st, err := os.Stat(exe); err == nil {
		size = st.Size() / 1024
	}
	u := func(name, typ, val string) { reg("add", uninstallKey, "/v", name, "/t", typ, "/d", val, "/f") }
	u("DisplayName", "REG_SZ", appName)
	u("DisplayVersion", "REG_SZ", version)
	u("Publisher", "REG_SZ", "宁子希")
	u("DisplayIcon", "REG_SZ", exe)
	u("InstallLocation", "REG_SZ", appDir)
	u("UninstallString", "REG_SZ", `"`+exe+`" --uninstall`)
	u("EstimatedSize", "REG_DWORD", fmt.Sprint(size))
	u("NoModify", "REG_DWORD", "1")
	u("NoRepair", "REG_DWORD", "1")

	fw := firewallOk()
	if !fw {
		msgBox(tr("接下来 Windows 会问“是否允许此应用对你的设备进行更改”，请点“是”。\n\n这一步只是让手机能连到这台电脑上的 BagScan 助手（只放行局域网），不改别的设置。",
			"Windows will now ask \"Do you want to allow this app to make changes to your device?\". Click Yes.\n\nThis only lets your phone reach BagScan Helper on this PC (local network only). Nothing else is changed."), mbIconInfo)
		fw = addFirewall()
	}
	c := exec.Command(exe, "--run")
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: detached}
	if err := c.Start(); err != nil {
		log.Printf("start failed: %v", err)
	}
	log.Printf("installed %s firewall=%v", version, fw)
	if fw {
		msgBox(appName+tr(" 已装好，正在后台运行。以后打开 BagScan 插件时会自动启动它，关掉嘉立创后它自动退出。\n\n回到嘉立创 EDA，在 BagScan 面板右上角点“连接手机”，用手机扫二维码就行。",
			" is installed and running in the background. It starts automatically when you open BagScan and quits when the EDA closes.\n\nGo back to BagScan, click Connect phone at the top right and scan the QR code with your phone."), mbIconInfo)
	} else {
		msgBox(appName+tr(" 已装好并在后台运行，但防火墙放行没有加上（刚才可能点了“否”）。\n\n手机可能连不上这台电脑。再双击一次安装程序，Windows 询问时点“是”即可。",
			" is installed and running, but the firewall rule was not added (No may have been clicked).\n\nYour phone may not be able to connect. Run the installer again and click Yes when Windows asks."), mbIconWarning)
	}
}

func uninstall() {
	if !askYesNo(fmt.Sprintf(tr("卸载 %s？\n\n卸载后手机就连不上电脑了，KiCad 里的 BagScan 也用不了；嘉立创里的 BagScan 其他功能不受影响。",
		"Uninstall %s?\n\nYour phone will no longer be able to connect, and BagScan in KiCad will stop working. BagScan in JLCEDA keeps working without the phone."), appName)) {
		return
	}
	stopOthers()
	reg("delete", runKey, "/v", "BagScanHelper", "/f")
	reg("delete", protoKey, "/f")
	reg("delete", uninstallKey, "/f")
	fw := removeFirewall()
	// 自己还在运行，exe 删不掉：退出后由 cmd 删除安装目录
	c := hidden("cmd.exe", "/c", `ping -n 3 127.0.0.1 >nul & rmdir /s /q "`+appDir+`"`)
	c.SysProcAttr.CreationFlags |= detached
	_ = c.Start()
	if fw {
		msgBox(appName+tr(" 已卸载。", " has been uninstalled."), mbIconInfo)
	} else {
		msgBox(appName+tr(" 已卸载。防火墙里的“"+ruleName+"”规则没删掉（刚才可能点了“否”），留着也没有影响。",
			" has been uninstalled. The firewall rule \""+ruleName+"\" was not removed (No may have been clicked); leaving it is harmless."), mbIconInfo)
	}
}

// 自检：防火墙规则、电脑连着的网络（给面板显示“手机要连哪个 Wi-Fi”）。起 PowerShell 很慢，后台定时刷新。
type network struct {
	Name     string `json:"name"`
	Alias    string `json:"alias"`
	Category string `json:"category"`
}

type diagState struct {
	mu       sync.Mutex
	Version  string    `json:"version"`
	Firewall string    `json:"firewall"`
	Networks []network `json:"networks"`
}

func newDiag() *diagState {
	return &diagState{Version: version, Firewall: "unknown", Networks: []network{}}
}

func (d *diagState) get() any {
	d.mu.Lock()
	defer d.mu.Unlock()
	return map[string]any{"version": d.Version, "firewall": d.Firewall, "networks": d.Networks}
}

func (d *diagState) refresh() {
	var nets []network
	out, err := ps(`$n = @(Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' } | ForEach-Object { @{ name = $_.Name; alias = $_.InterfaceAlias; category = [string]$_.NetworkCategory } }); ConvertTo-Json -Compress -InputObject $n`, false)
	if err == nil && out != "" {
		_ = json.Unmarshal([]byte(out), &nets)
	}
	fw := "missing"
	if self, _ := os.Executable(); !samePath(self, exe) {
		fw = "dev" // 没从安装目录运行（测试），规则本来就不指向它
	} else if firewallOk() {
		fw = "ok"
	}
	d.mu.Lock()
	if nets != nil {
		d.Networks = nets
	}
	d.Firewall = fw
	d.mu.Unlock()
}

func (d *diagState) loop() {
	for {
		d.refresh()
		time.Sleep(2 * time.Minute)
	}
}

// 嘉立创 EDA 还开着没有（专业版国内版 lceda-pro.exe、海外版 easyeda-pro.exe）
// 嘉立创EDA 专业版；KiCad（项目管理器 kicad.exe，或单独打开的 PCB 编辑器 pcbnew.exe）
var edaExes = []string{"lceda-pro.exe", "easyeda-pro.exe", "kicad.exe", "pcbnew.exe"}

func edaRunning() bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return true // 查不了就当开着，别误退出
	}
	defer syscall.CloseHandle(snap)
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		name := syscall.UTF16ToString(e.ExeFile[:])
		for _, x := range edaExes {
			if strings.EqualFold(name, x) {
				return true
			}
		}
	}
	return false
}

// EDA 都关掉后自动退出：连续两次（约 40 秒）没看到嘉立创 / KiCad、KiCad 插件也没连着才退，避免重启 EDA 的间隙误退
func exitWithEda(busy func() bool) {
	miss := 0
	for {
		time.Sleep(20 * time.Second)
		if edaRunning() || busy() {
			miss = 0
			continue
		}
		if miss++; miss >= 2 {
			log.Printf("EDA closed, exiting")
			os.Exit(0)
		}
	}
}
