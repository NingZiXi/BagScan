//go:build darwin || linux

package main

// macOS、Linux 共用：对话框、结束别的助手、看 EDA 开着没有、自检。
// 这两个系统没有 Windows 那样要单独加的防火墙规则：macOS 开着防火墙时，第一次有手机连过来系统会自己问一次。

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
)

const (
	mbIconError = iota + 1
	mbIconQuest
	mbIconWarning
	mbIconInfo
)

// 对话框文字跟着系统语言：中文系统用中文，其他用英文。BAGSCAN_LANG=zh/en 可以强制（测试用）
var systemZh = func() bool {
	if v := os.Getenv("BAGSCAN_LANG"); v == "zh" || v == "en" {
		return v == "zh"
	}
	return langZh()
}()

func tr(zh, en string) string {
	if systemZh {
		return zh
	}
	return en
}

func msgBox(text string, icon int) { dialog(text, icon, false) }

func askYesNo(text string) bool { return dialog(text, mbIconQuest, true) }

// 结束其他正在运行的助手（升级、卸载前）
func stopOthers() {
	out, _ := exec.Command("pgrep", "-x", exeName).Output()
	for _, f := range strings.Fields(string(out)) {
		if pid, err := strconv.Atoi(f); err == nil && pid != os.Getpid() {
			if p, err := os.FindProcess(pid); err == nil {
				_ = p.Kill()
			}
		}
	}
}

// 嘉立创EDA 专业版（国内版 lceda-pro、海外版 easyeda-pro，macOS 上程序名可能是中文）、KiCad（kicad、单独打开的 pcbnew）
var edaNames = []string{"lceda", "easyeda", "嘉立创eda", "kicad", "pcbnew"}

func edaRunning() bool {
	// macOS 上 comm 是完整路径（含 .app 名），Linux 上是程序名
	out, err := exec.Command("ps", "-axo", "comm=").Output()
	if err != nil {
		return true // 查不了就当开着，别误退出
	}
	for _, line := range strings.Split(strings.ToLower(string(out)), "\n") {
		for _, x := range edaNames {
			if strings.Contains(line, x) {
				return true
			}
		}
	}
	return false
}

// 自检：没有防火墙规则可查（报 ok），也不列网络（面板就不显示“手机要连哪个 Wi-Fi”）
func (d *diagState) refresh() {
	fw := "ok"
	if self, _ := os.Executable(); !isInstalled(self) {
		fw = "dev"
	}
	d.mu.Lock()
	d.Firewall = fw
	d.mu.Unlock()
}
