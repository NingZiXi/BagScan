// BagScan 助手：让同一 Wi-Fi 下的手机连到电脑上的 BagScan（嘉立创插件运行在沙盒里，不能自己接收连接）；
// KiCad 用户在浏览器里打开的 BagScan 页面也由它托管，并把页面的请求转给 KiCad 里的插件（kicad.go）。
//
// 双击（不在安装目录里运行时）= 安装：
//
//	复制到 %LOCALAPPDATA%\BagScan\BagScanHelper.exe，注册 bagscan:// 链接（插件打开时用它在后台拉起助手，
//	不开机自启），在“设置 → 应用”里登记（可卸载），给它自己加一条防火墙放行规则（只放行这个程序、只限局域网，
//	这一步 Windows 会弹一次“是否允许更改”）。装完立即在后台启动。
//
// --run        在后台运行（bagscan:// 链接拉起的就是这个）：托管手机页面 + 局域网中转，没有窗口，
//
//	日志写到安装目录的 helper.log；嘉立创和 KiCad 都关掉后自动退出
//
// --keep       EDA 都关掉后也不退出（测试用）
// --uninstall  卸载（“设置 → 应用”里点卸载会调用）
// --port N     只给测试用（面板固定按 5190 找助手）；日志改写到 helper-<端口>.log，不覆盖正式的
//
// 编译成 Windows 图形子系统程序（-H=windowsgui），运行时不会弹黑色命令行窗口；提示用系统对话框。
// 构建：app 目录 pnpm helper（先构建网页，复制到 web/，再 go build）。
package main

import (
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

var version = "dev"

var stayAlive bool

//go:embed all:web
var webFS embed.FS

// 对话框和“设置 → 应用”里显示的名字，跟着 Windows 显示语言（windows.go 的 tr）
var appName = tr("BagScan 助手", "BagScan Helper")

const (
	ruleName = "BagScan Helper"
	exeName  = "BagScanHelper.exe"
)

var (
	appDir = filepath.Join(localAppData(), "BagScan")
	exe    = filepath.Join(appDir, exeName)
	logF   = filepath.Join(appDir, "helper.log")
)

func localAppData() string {
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return d
	}
	h, _ := os.UserHomeDir()
	return filepath.Join(h, "AppData", "Local")
}

func samePath(a, b string) bool {
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

var mimeTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json; charset=utf-8",
	".wasm":        "application/wasm",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".ico":         "image/x-icon",
	".txt":         "text/plain; charset=utf-8",
	".webmanifest": "application/manifest+json",
}

// 网页：打包进 exe 的 web/（构建好的 BagScan 网页，不含 OCR 模型）
func serveWeb(w http.ResponseWriter, r *http.Request, web fs.FS) {
	p := path.Clean("/" + r.URL.Path)
	name := strings.TrimPrefix(p, "/")
	data, err := fs.ReadFile(web, name)
	if p == "/" || err != nil {
		// 单页应用：找不到的路径都回首页
		p, name = "/index.html", "index.html"
		data, err = fs.ReadFile(web, name)
		if err != nil {
			http.Error(w, "BagScan 网页没打包进来", 404)
			return
		}
	}
	ct := mimeTypes[strings.ToLower(path.Ext(p))]
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	if strings.HasPrefix(p, "/assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	_, _ = w.Write(data)
}

func main() {
	run := flag.Bool("run", false, "在后台运行")
	uninst := flag.Bool("uninstall", false, "卸载")
	port := flag.Int("port", 5190, "端口（测试用）")
	keep := flag.Bool("keep", false, "嘉立创关掉后也不退出（测试用）")
	flag.Parse()
	stayAlive = *keep

	self, _ := os.Executable()
	switch {
	case *uninst:
		uninstall()
	case *run:
		runServer(*port, false)
	case samePath(self, exe):
		runServer(*port, true)
	default:
		install(self)
	}
}

func openLog(truncate bool, port int) {
	_ = os.MkdirAll(appDir, 0o755)
	logF := logF
	if port != 0 && port != 5190 {
		logF = filepath.Join(appDir, fmt.Sprintf("helper-%d.log", port))
	}
	flags := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	if truncate {
		flags = os.O_CREATE | os.O_WRONLY | os.O_TRUNC
	}
	if f, err := os.OpenFile(logF, flags, 0o644); err == nil {
		log.SetOutput(f)
	}
}

func alreadyRunning(port int) bool {
	c := http.Client{Timeout: 2 * time.Second}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/lan/info", port))
	if err != nil {
		return false
	}
	r.Body.Close()
	return r.StatusCode == 200
}

func runServer(port int, interactive bool) {
	openLog(true, port)
	log.Printf("%s %s starting, pid %d", appName, version, os.Getpid())
	web, _ := fs.Sub(webFS, "web")
	d := newDiag()
	rl := newRelay(port, d.get)
	kh := newKicadHub()
	mux := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !rl.handle(w, r) && !kh.handle(w, r) {
			serveWeb(w, r, web)
		}
	})
	ln, err := net.Listen("tcp4", fmt.Sprintf("0.0.0.0:%d", port))
	if err != nil {
		ours := alreadyRunning(port)
		log.Printf("listen failed: %v (ours=%v)", err, ours)
		if interactive {
			if ours {
				msgBox(appName+tr(" 已经在后台运行了，不用再打开。", " is already running in the background."), mbIconInfo)
			} else {
				msgBox(fmt.Sprintf(tr("端口 %d 被别的程序占用了，%s 启动不了。\n\n如果开着开发用的“pnpm lan”，先关掉它。",
					"Port %d is in use by another program, so %s can't start.\n\nIf the development server \"pnpm lan\" is running, close it first."), port, appName), mbIconWarning)
			}
		}
		return
	}
	log.Printf("listening on %d", port)
	go d.loop()
	if !stayAlive {
		go exitWithEda(kh.active)
	}
	if interactive {
		go msgBox(appName+tr(" 已在后台运行。", " is running in the background."), mbIconInfo)
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 15 * time.Second}
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("server error: %v", err)
	}
}
