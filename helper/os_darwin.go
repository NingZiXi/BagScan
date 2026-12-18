package main

// macOS：助手是一个 .app（BagScan Helper.app，不在程序坞里显示），Info.plist 里登记了 bagscan:// 链接（见 app/lan/build-helper.mjs）。
// 双击下载的 BagScan Helper.app = 安装：复制到 ~/Applications，向系统登记 bagscan:// 链接，在后台启动。
// 已经放在“应用程序”文件夹（/Applications 或 ~/Applications）里的也算装好了，直接运行。

import (
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const (
	exeName    = "BagScanHelper"
	bundleName = "BagScan Helper.app"
	lsregister = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
)

var (
	home, _ = os.UserHomeDir()
	// 日志
	appDir = filepath.Join(home, "Library", "Application Support", "BagScan")
	bundle = filepath.Join(home, "Applications", bundleName)
	exe    = filepath.Join(bundle, "Contents", "MacOS", exeName)
)

// bagscan:// 拉起助手时 macOS 不带任何参数，分不清是插件拉起的还是用户双击的：装好的助手打开时一律安静地在后台运行
const installedRunIsInteractive = false

// self 所在的 .app（…/X.app/Contents/MacOS/程序）；不在 .app 里返回空
func bundleOf(self string) string {
	b := filepath.Dir(filepath.Dir(filepath.Dir(self)))
	if strings.HasSuffix(b, ".app") && filepath.Base(filepath.Dir(self)) == "MacOS" {
		return b
	}
	return ""
}

func isInstalled(self string) bool {
	if samePath(self, exe) {
		return true
	}
	b := bundleOf(self)
	return b != "" && (samePath(filepath.Dir(b), "/Applications") || samePath(filepath.Dir(b), filepath.Join(home, "Applications")))
}

// 系统首选语言是不是中文（defaults 输出形如 ( "zh-Hans-CN", "en-CN" )）
func langZh() bool {
	if out, err := exec.Command("defaults", "read", "-g", "AppleLanguages").Output(); err == nil {
		for _, f := range strings.FieldsFunc(string(out), func(r rune) bool { return strings.ContainsRune("()\", \n\t", r) }) {
			return strings.HasPrefix(strings.ToLower(f), "zh")
		}
	}
	return strings.HasPrefix(strings.ToLower(os.Getenv("LANG")), "zh")
}

// 系统对话框（osascript）。文字从参数传进去，不用转义引号
func dialog(text string, icon int, ask bool) bool {
	ic := "note"
	switch icon {
	case mbIconError:
		ic = "stop"
	case mbIconWarning:
		ic = "caution"
	}
	yes, no := tr("好", "OK"), ""
	buttons := "{item 3 of argv}"
	if ask {
		yes, no = tr("是", "Yes"), tr("否", "No")
		buttons = "{item 4 of argv, item 3 of argv}"
	}
	script := "on run argv\n" +
		"set r to display dialog (item 1 of argv) with title (item 2 of argv) buttons " + buttons + " default button (item 3 of argv) with icon " + ic + "\n" +
		"return button returned of r\nend run"
	out, err := exec.Command("osascript", "-e", script, text, appName, yes, no).Output()
	if err != nil {
		log.Printf("dialog failed: %v", err)
		return false
	}
	return ask && strings.TrimSpace(string(out)) == yes
}

func startDetached() {
	c := exec.Command(exe, "--run")
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := c.Start(); err != nil {
		log.Printf("start failed: %v", err)
	}
}

func install(self string) {
	src := bundleOf(self)
	if src == "" {
		msgBox(tr("请双击 BagScan Helper.app 安装。", "Double-click BagScan Helper.app to install."), mbIconWarning)
		return
	}
	if !askYesNo(appName + " " + version + tr("：安装吗？\n\n它让手机连到电脑：手机拍照、补标签都靠它。\n装好后不用管它：打开嘉立创里的 BagScan 插件时自动在后台启动（没有窗口），关掉嘉立创后自动退出，不会开机自启。会装到你的“应用程序”文件夹（~/Applications），不想要时把它拖到废纸篓就行。",
		": install it?\n\nIt lets your phone connect to this Mac.\nNothing to manage after installing: it starts in the background (no window) when you open BagScan in JLCEDA, quits when JLCEDA closes, and does not start at login. It goes into your Applications folder (~/Applications); drag it to the Trash to remove it.")) {
		return
	}
	openLog(false, 0)
	stopOthers()
	_ = os.MkdirAll(filepath.Dir(bundle), 0o755)
	tmp := bundle + ".new"
	_ = os.RemoveAll(tmp)
	// ditto 原样复制 .app（含签名）；--noqtn 不带“从网上下载的”隔离标记，装好的副本打开时不再被拦
	if out, err := exec.Command("ditto", "--noqtn", src, tmp).CombinedOutput(); err != nil {
		log.Printf("install copy failed: %v %s", err, out)
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	_ = os.RemoveAll(bundle)
	if err := os.Rename(tmp, bundle); err != nil {
		msgBox(tr("安装失败：", "Install failed: ")+err.Error(), mbIconError)
		return
	}
	if err := exec.Command(lsregister, "-f", bundle).Run(); err != nil {
		log.Printf("lsregister failed: %v", err)
	}
	startDetached()
	log.Printf("installed %s to %s", version, bundle)
	msgBox(appName+tr(" 已装好，正在后台运行。以后打开 BagScan 插件时会自动启动它，关掉嘉立创后它自动退出。\n\n回到嘉立创 EDA，在 BagScan 面板右上角点“连接手机”，用手机扫二维码就行。如果 macOS 问是否允许“BagScan Helper”接受传入的网络连接，请点“允许”，不然手机连不上。",
		" is installed and running in the background. It starts automatically when you open BagScan and quits when JLCEDA closes.\n\nGo back to BagScan, click Connect phone at the top right and scan the QR code with your phone. If macOS asks whether BagScan Helper may accept incoming network connections, click Allow, or your phone can't connect."), mbIconInfo)
}

func uninstall() {
	if !askYesNo(appName + tr("：卸载吗？\n\n卸载后手机就连不上电脑了；嘉立创里的 BagScan 其他功能不受影响。",
		": uninstall it?\n\nYour phone will no longer be able to connect. BagScan in JLCEDA keeps working without the phone.")) {
		return
	}
	stopOthers()
	_ = exec.Command(lsregister, "-u", bundle).Run()
	_ = os.RemoveAll(bundle)
	_ = os.RemoveAll(appDir)
	msgBox(appName+tr(" 已卸载。", " has been uninstalled."), mbIconInfo)
}
