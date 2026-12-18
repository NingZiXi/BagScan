package main

// 各系统共用：复制文件、自检状态、EDA 都关掉后自动退出。和系统有关的部分在 os_windows.go、os_darwin.go、os_linux.go

import (
	"io"
	"log"
	"os"
	"sync"
	"time"
)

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

func (d *diagState) loop() {
	for {
		d.refresh()
		time.Sleep(2 * time.Minute)
	}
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
