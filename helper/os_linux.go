package main

// Linux：助手是一个程序文件。在下载的位置运行它 = 安装：复制到 ~/.local/share/bagscan/BagScanHelper，
// 写一个不在菜单里显示的 .desktop 文件登记 bagscan:// 链接（插件打开时用它在后台拉起助手），在后台启动。
// 对话框用 zenity 或 kdialog（桌面环境一般自带）；都没有时在终端里问。

import (
	"bufio"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const exeName = "BagScanHelper"

var (
	dataHome    = xdgDataHome()
	appDir      = filepath.Join(dataHome, "bagscan")
	exe         = filepath.Join(appDir, exeName)
	desktopFile = filepath.Join(dataHome, "applications", "bagscan-helper.desktop")
)

// 装好的助手被双击（bagscan:// 拉起的带 --run）：弹“已在后台运行”
const installedRunIsInteractive = true

func xdgDataHome() string {
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		return d
	}
	h, _ := os.UserHomeDir()
	return filepath.Join(h, ".local", "share")
}

func isInstalled(self string) bool { return samePath(self, exe) }

func langZh() bool {
	for _, k := range []string{"LC_ALL", "LC_MESSAGES", "LANG", "LANGUAGE"} {
		if v := os.Getenv(k); v != "" {
			return strings.HasPrefix(strings.ToLower(v), "zh")
		}
	}
	return false
}

func dialog(text string, icon int, ask bool) bool {
	if p, err := exec.LookPath("zenity"); err == nil {
		kind := map[int]string{mbIconError: "--error", mbIconWarning: "--warning", mbIconInfo: "--info", mbIconQuest: "--question"}[icon]
		if ask {
			kind = "--question"
		}
		err := exec.Command(p, kind, "--title", appName, "--text", text, "--no-markup").Run()
		return ask && err == nil
	}
	if p, err := exec.LookPath("kdialog"); err == nil {
		kind := map[int]string{mbIconError: "--error", mbIconWarning: "--sorry", mbIconInfo: "--msgbox", mbIconQuest: "--yesno"}[icon]
		if ask {
			kind = "--yesno"
		}
		err := exec.Command(p, "--title", appName, kind, text).Run()
		return ask && err == nil
	}
	// 没有图形对话框工具：在终端里显示、问
	fmt.Fprintln(os.Stderr, "\n"+text)
	if !ask {
		return false
	}
	fmt.Fprint(os.Stderr, tr("[y/N] ", "[y/N] "))
	line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(line)), "y")
}

func startDetached() {
	c := exec.Command(exe, "--run")
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := c.Start(); err != nil {
		log.Printf("start failed: %v", err)
	}
}

// .desktop 文件 Exec 里的路径：用双引号括起来，里面的 " ` $ \ 要转义
func desktopQuote(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "`", "\\`", `$`, `\$`)
	return `"` + r.Replace(s) + `"`
}

func install(self string) {
	if !askYesNo(appName + " " + version + tr("：安装吗？\n\n它让手机连到电脑：手机拍照、补标签都靠它。\n装好后不用管它：打开嘉立创里的 BagScan 插件时自动在后台启动（没有窗口），关掉嘉立创后自动退出，不会开机自启。装在 ~/.local/share/bagscan，卸载时运行一次 ~/.local/share/bagscan/BagScanHelper --uninstall。",
		": install it?\n\nIt lets your phone connect to this computer.\nNothing to manage after installing: it starts in the background (no window) when you open BagScan in JLCEDA, quits when JLCEDA closes, and does not start at login. It goes into ~/.local/share/bagscan; to remove it, run ~/.local/share/bagscan/BagScanHelper --uninstall.")) {
		return
	}
	openLog(false, 0)
	stopOthers()
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	if err := copyFile(self, exe); err != nil {
		log.Printf("install copy failed: %v", err)
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	_ = os.Chmod(exe, 0o755)
	_ = os.MkdirAll(filepath.Dir(desktopFile), 0o755)
	entry := "[Desktop Entry]\nType=Application\nName=" + appName + "\nExec=" + desktopQuote(exe) + " --run %u\nNoDisplay=true\nTerminal=false\nMimeType=x-scheme-handler/bagscan;\n"
	if err := os.WriteFile(desktopFile, []byte(entry), 0o644); err != nil {
		log.Printf("desktop file failed: %v", err)
	}
	_ = exec.Command("xdg-mime", "default", filepath.Base(desktopFile), "x-scheme-handler/bagscan").Run()
	_ = exec.Command("update-desktop-database", filepath.Dir(desktopFile)).Run()
	startDetached()
	log.Printf("installed %s", version)
	msgBox(appName+tr(" 已装好，正在后台运行。以后打开 BagScan 插件时会自动启动它，关掉嘉立创后它自动退出。\n\n回到嘉立创 EDA，在 BagScan 面板右上角点“连接手机”，用手机扫二维码就行。开着防火墙（比如 ufw）的话，要放行 5190 端口（TCP），手机才能连上。",
		" is installed and running in the background. It starts automatically when you open BagScan and quits when JLCEDA closes.\n\nGo back to BagScan, click Connect phone at the top right and scan the QR code with your phone. If a firewall (such as ufw) is on, allow TCP port 5190 so your phone can connect."), mbIconInfo)
}

func uninstall() {
	if !askYesNo(appName + tr("：卸载吗？\n\n卸载后手机就连不上电脑了；嘉立创里的 BagScan 其他功能不受影响。",
		": uninstall it?\n\nYour phone will no longer be able to connect. BagScan in JLCEDA keeps working without the phone.")) {
		return
	}
	stopOthers()
	_ = os.Remove(desktopFile)
	_ = exec.Command("update-desktop-database", filepath.Dir(desktopFile)).Run()
	_ = os.RemoveAll(appDir)
	msgBox(appName+tr(" 已卸载。", " has been uninstalled."), mbIconInfo)
}
