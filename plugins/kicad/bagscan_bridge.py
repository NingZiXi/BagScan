"""BagScan 的 KiCad 插件（KiCad 10 IPC API，用 kicad-python / kipy）。

PCB 编辑器工具栏上的 BagScan 按钮运行这个脚本：
  1. 确认 BagScan 助手在跑（没跑就在后台拉起来）；
  2. 在助手那里登记成“桥”，在自己的窗口里打开 BagScan 页面（127.0.0.1:5190/?host=kicad，见下面“窗口”一节；
     用不了窗口时用浏览器打开）；
  3. 常驻下来，替页面在 KiCad 里做事：读当前板子、选中器件、导出 Gerber 生成真实板图。

页面和桥之间的协议见 helper/kicad.go。再点一次按钮会起一个新桥顶掉旧的；KiCad 关掉后桥自己退出。

测试：KiCad 开着（“设置 → 偏好设置 → 插件”里勾选“启用 KiCad API”）并打开一块板子，直接运行
  python bagscan_bridge.py            （BAGSCAN_PORT 可以改端口，测试时别连正式的 5190；
                                      BAGSCAN_NO_BROWSER=1 不打开页面；BAGSCAN_BROWSER=1 或
                                      dev.json 里 "browser": true 用浏览器打开，不开窗口）
"""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.request
import webbrowser
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
# 发布包里带了 kicad-python 和它的依赖（Windows、KiCad 自带的 Python 3.11），装插件时不用联网 pip 装。
# 别的 Python 版本用不了里面的二进制模块，就退回 KiCad 按 requirements.txt 装的虚拟环境。
_VENDOR = Path(__file__).resolve().parent / "vendor"
if _VENDOR.is_dir() and sys.platform == "win32" and sys.version_info[:2] == (3, 11):
    sys.path.insert(0, str(_VENDOR))

VERSION = "1.0.5"
HELPER_MIN = "1.0.4"  # 第一个带 KiCad 接口的助手；助手太旧时提示里写这个版本
HERE = Path(__file__).resolve().parent


def _dev() -> dict:
    """开发测试用：插件目录里放 dev.json（{"port": 5191, "helper": "测试用助手 exe 的路径"}），
    装进 KiCad 点按钮测试时不碰正式的助手。发布的包里没有这个文件。"""
    try:
        return json.loads((HERE / "dev.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


DEV = _dev()
PORT = int(os.environ.get("BAGSCAN_PORT") or DEV.get("port") or 5190)
BASE = f"http://127.0.0.1:{PORT}"
SITE = "https://ningzixi.github.io/BagScan/#download"

# Gerber 只导出板图要用的层
GERBER_LAYERS = "F.Cu,B.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts"


def _log_path() -> Path:
    base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
    d = Path(base) / "BagScan"
    d.mkdir(parents=True, exist_ok=True)
    return d / ("kicad-bridge.log" if PORT == 5190 else f"kicad-bridge-{PORT}.log")


_log_file = None
_log_lock = threading.Lock()


def log(*parts: object) -> None:
    with _log_lock:
        _log(*parts)


def _log(*parts: object) -> None:
    global _log_file
    line = time.strftime("%H:%M:%S ") + " ".join(str(p) for p in parts)
    try:
        if _log_file is None:
            _log_file = open(_log_path(), "w", encoding="utf-8")
        _log_file.write(line + "\n")
        _log_file.flush()
    except OSError:
        pass
    if sys.stdout:
        try:
            print(line, flush=True)
        except Exception:
            pass


def _system_zh() -> bool:
    """Windows 显示语言是不是中文。插件自己的对话框跟着它（页面里切换的语言这里拿不到）"""
    if os.environ.get("BAGSCAN_LANG") in ("zh", "en"):
        return os.environ["BAGSCAN_LANG"] == "zh"
    if sys.platform == "win32":
        try:
            import ctypes

            return ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x04  # LANG_CHINESE
        except Exception:  # noqa: BLE001
            pass
    import locale

    return (locale.getlocale()[0] or "").lower().startswith(("zh", "chinese"))


ZH = _system_zh()


def tr(zh: str, en: str) -> str:
    return zh if ZH else en


def message(text: str, error: bool = False) -> None:
    """告诉用户出了什么事。插件没有窗口（pythonw），Windows 上弹系统对话框。"""
    log("message:", text)
    if sys.platform == "win32":
        import ctypes

        flags = 0x10 if error else 0x40  # MB_ICONERROR / MB_ICONINFORMATION
        ctypes.windll.user32.MessageBoxW(None, text, "BagScan", flags | 0x40000)  # MB_TOPMOST
    else:
        print(text, file=sys.stderr)


# ---------------------------------------------------------------- 助手


# 连本机助手不走系统代理（Clash 之类的代理开着时，本机请求也可能被转出去）
_direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http(method: str, path: str, body: bytes | None = None, ctype: str = "application/json", timeout: float = 10):
    """请求助手；返回 (状态码, Content-Type, 内容)。连不上抛 OSError。"""
    req = urllib.request.Request(BASE + path, data=body, method=method)
    if body is not None:
        req.add_header("Content-Type", ctype)
    try:
        with _direct.open(req, timeout=timeout) as r:
            return r.status, r.headers.get("Content-Type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()


def helper_running(timeout: float = 2) -> bool:
    try:
        code, _, _ = http("GET", "/api/lan/info", timeout=timeout)
        return code == 200
    except OSError:
        return False


def helper_version() -> str:
    try:
        code, _, body = http("GET", "/api/lan/info", timeout=2)
        return str(json.loads(body).get("diag", {}).get("version") or "") if code == 200 else ""
    except (OSError, ValueError, AttributeError):
        return ""


def kicad_instances() -> int:
    """现在开着几个 KiCad 程序（主程序 + 单独打开的编辑器）。数不出来时返回 0。"""
    if sys.platform != "win32":
        return 0
    try:
        out = subprocess.run(
            ["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return 0
    names = {"kicad.exe", "pcbnew.exe", "eeschema.exe"}
    return sum(1 for line in out.splitlines() if line.split(",")[0].strip('"').lower() in names)


def connect_failed_text(instances: int, err: object) -> str:
    # 按钮能点出来，说明 KiCad API 是开着的。Windows 上同时开两个 KiCad 时，后开的那个起不来插件接口
    # （先开的占着同一个地址），先开的关掉后也不会恢复，插件就连不上：这是最常见的原因。
    if instances > 1:
        return tr(
            f"连不上 KiCad：现在同时开着 {instances} 个 KiCad 程序。\n\n"
            "Windows 上只有最先打开的那个 KiCad 能用插件。请把 KiCad 全部关掉，只打开一个，再点 BagScan 按钮。",
            f"Can't connect to KiCad: {instances} KiCad programs are open at the same time.\n\n"
            "On Windows only the KiCad opened first can run plugins. Close all KiCad windows, open just one, "
            "then click the BagScan button again.",
        )
    return tr(
        f"连不上 KiCad（{err}）。\n\n"
        "多半是之前同时开过两个 KiCad：Windows 上后打开的那个用不了插件，先打开的关掉后也不会恢复。"
        "请把 KiCad 全部关掉再重新打开，然后点 BagScan 按钮。\n\n"
        "还不行的话，确认“设置 → 偏好设置 → 插件”里勾选了“启用 KiCad API”。",
        f"Can't connect to KiCad ({err}).\n\n"
        "This usually happens after two KiCad programs were open at once: on Windows the second one can't run "
        "plugins, and closing the first doesn't fix it. Close all KiCad windows, reopen KiCad, then click the "
        "BagScan button.\n\n"
        "If it still fails, check that Preferences > Plugins > Enable KiCad API is ticked.",
    )


def helper_candidates() -> list[Path]:
    if DEV.get("helper"):
        return [p for p in [Path(DEV["helper"])] if p.is_file()]
    out = []
    la = os.environ.get("LOCALAPPDATA")
    if la:
        out.append(Path(la) / "BagScan" / "BagScanHelper.exe")  # 装过的
    out.append(HERE / "helper" / "BagScanHelper.exe")  # 插件包里带的
    return [p for p in out if p.is_file()]


class HelperFailed(Exception):
    """找到了助手但启动不起来（多半是端口被占用）"""


def ensure_helper() -> bool:
    if helper_running():
        return True
    if sys.platform != "win32":
        return False
    failed = False
    for exe in helper_candidates():
        log("starting helper", exe)
        args = [str(exe), "--run"]
        if PORT != 5190:
            args += ["--port", str(PORT)]
        # 脱离插件进程：桥退出后助手照常跑（KiCad 关掉后它自己退）
        flags = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        try:
            proc = subprocess.Popen(args, creationflags=flags, close_fds=True)
        except OSError as e:
            log("start failed", e)
            failed = True
            continue
        # Windows 上连没人监听的本机端口要等约 2 秒才失败，所以同时看助手进程是不是已经退出了（端口被占时它马上退）
        for _ in range(40):
            if helper_running(timeout=0.5):
                return True
            if proc.poll() is not None:
                log("helper exited with", proc.returncode)
                break
            time.sleep(0.2)
        failed = True
    if failed:
        raise HelperFailed()
    return False


# ---------------------------------------------------------------- KiCad


def kicad_pipe_alive() -> bool:
    """KiCad 的插件接口在 Windows 上是一个命名管道（…\\Temp\\kicad\\api.sock），KiCad 退出后就没了。
    不用碰 kipy 的连接（那要排队拿锁），KiCad 关掉后几秒内就能发现。"""
    if sys.platform != "win32":
        return False
    sock = os.environ.get("KICAD_API_SOCKET") or f"ipc://{tempfile.gettempdir()}\\kicad\\api.sock"
    if not sock.startswith("ipc://"):
        return False
    name = sock[len("ipc://"):].lower()
    try:
        return any(p.lower() == name for p in os.listdir("//./pipe/"))
    except OSError:
        return False


class Bridge:
    def __init__(self) -> None:
        from kipy import KiCad

        self.kicad = KiCad(client_name=f"bagscan-{os.getpid()}", timeout_ms=20000)
        self.kicad_version = str(self.kicad.get_version())
        self.token = ""
        self.tmp = Path(tempfile.mkdtemp(prefix="bagscan-kicad-"))
        # 每个请求一个线程（导出 3D 要几十秒，期间页面每 2 秒的 doc 不能卡住）；
        # 和 KiCad 的连接不能并发用，访问 KiCad 时都拿这把锁，kicad-cli 不用
        self.lock = threading.RLock()
        self.cli_path = self.kicad.get_kicad_binary_path("kicad-cli")
        # 连上时看得到 KiCad 的接口管道，之后它没了就是 KiCad 关了（看不到就不用这个判断，免得误退）
        self.pipe_seen = kicad_pipe_alive()
        log("kicad api pipe seen:", self.pipe_seen)

    def board(self):
        return self.kicad.get_board()

    # 每个 op 返回 (状态码, Content-Type, 内容)
    def op_doc(self, args):
        b = self.board()
        return 200, "application/json", json.dumps({"file": b.name}).encode()

    def op_read(self, args):
        b = self.board()
        pcb = b.get_as_string()
        body = {"pcb": pcb, "file": b.name, "version": self.kicad_version}
        return 200, "application/json", json.dumps(body, ensure_ascii=False).encode("utf-8")

    def op_select(self, args):
        from kipy.proto.common.types import KIID

        uids = [u for u in (args.get("uids") or []) if isinstance(u, str)]
        b = self.board()
        items = b.get_items_by_id([KIID(value=u) for u in uids]) if uids else []
        b.clear_selection()
        if items:
            b.add_to_selection(items)
        return 200, "application/json", json.dumps({"selected": len(items)}).encode()

    def _snapshot(self):
        """把编辑器里的板子（包括还没保存的修改）写到临时文件，给 kicad-cli 用；返回 (工作目录, 文件, 项目目录)"""
        with self.lock:
            b = self.board()
            text = b.get_as_string()
            proj = ""
            try:
                proj = b.get_project().path or ""
            except Exception:  # noqa: BLE001
                pass
        work = self.tmp / f"w{time.time_ns()}"
        work.mkdir()
        src = work / "board.kicad_pcb"
        src.write_text(text, encoding="utf-8")
        return work, src, proj

    def _cli(self, *args: str, timeout: float = 180):
        return subprocess.run(
            [self.cli_path, *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            creationflags=0x08000000 if sys.platform == "win32" else 0,  # CREATE_NO_WINDOW
        )

    def op_model3d(self, args):
        """3D 器件：kicad-cli 导出 GLB，转成页面认的 OBJ + MTL 压缩包"""
        from glb2obj import glb_to_obj

        work, src, proj = self._snapshot()
        try:
            glb = work / "board.glb"
            extra = ["-D", f"KIPRJMOD={proj}"] if proj else []  # 临时文件不在项目目录里，项目里的 3D 模型要靠它找到
            r = self._cli("pcb", "export", "glb", "--subst-models", "--user-origin", "0x0mm", *extra, "-f", "-o", str(glb), str(src), timeout=300)
            if r.returncode != 0 or not glb.is_file():
                raise RuntimeError(tr("kicad-cli 导出 3D 失败：", "kicad-cli 3D export failed: ") + (r.stderr or r.stdout).strip()[-400:])
            obj, mtl = glb_to_obj(glb.read_bytes())
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("model.obj", obj)
                z.writestr("model.mtl", mtl)
            return 200, "application/zip", buf.getvalue()
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def op_gerber(self, args):
        work, src, _ = self._snapshot()
        try:
            out = work / "out"
            out.mkdir()
            run = self._cli
            r = run("pcb", "export", "gerbers", "--layers", GERBER_LAYERS, "--no-protel-ext", "-o", str(out) + os.sep, str(src))
            if r.returncode != 0:
                raise RuntimeError(tr("kicad-cli 导出 Gerber 失败：", "kicad-cli Gerber export failed: ") + (r.stderr or r.stdout).strip()[-400:])
            r = run("pcb", "export", "drill", "--format", "excellon", "-o", str(out) + os.sep, str(src))
            if r.returncode != 0:
                log("drill export failed", r.stderr)
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                for f in sorted(out.iterdir()):
                    if f.is_file():
                        z.write(f, f.name)
            return 200, "application/zip", buf.getvalue()
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def handle(self, call: dict):
        op = call.get("op")
        fn = getattr(self, f"op_{op}", None) if isinstance(op, str) and op.isidentifier() else None
        if fn is None:
            return 400, "application/json", json.dumps({"error": tr(f"不认识的操作：{op}", f"Unknown operation: {op}")}, ensure_ascii=False).encode()
        try:
            if op in ("model3d", "gerber"):
                return fn(call.get("args") or {})  # 自己只在读板子时拿锁
            with self.lock:
                return fn(call.get("args") or {})
        except Exception as e:  # noqa: BLE001
            log("op failed", op, traceback.format_exc())
            msg = str(e) or e.__class__.__name__
            if "connect" in msg.lower() or "timed out" in msg.lower():
                msg = tr(f"KiCad 没响应（{msg}）", f"KiCad is not responding ({msg})")
            return 500, "application/json", json.dumps({"error": msg}, ensure_ascii=False).encode()

    def run_call(self, call: dict) -> None:
        t = time.time()
        status, ctype, out = self.handle(call)
        log("op", call.get("op"), "->", status, len(out), "bytes", f"{time.time() - t:.1f}s")
        try:
            http("POST", f"/api/kicad/reply?token={self.token}&id={call['id']}&status={status}", out, ctype, timeout=60)
        except OSError as e:
            log("reply failed", e)

    def hello(self) -> bool:
        info = {"bridge": VERSION, "kicad": self.kicad_version, "pid": os.getpid()}
        code, ctype, body = http("POST", "/api/kicad/hello", json.dumps(info).encode())
        if code != 200 or "json" not in ctype:
            return False
        self.token = json.loads(body).get("token", "")
        return bool(self.token)

    def page_open(self) -> bool:
        try:
            code, _, body = http("GET", f"/api/kicad/page?token={self.token}", timeout=3)
            return code == 200 and json.loads(body).get("open") is True
        except (OSError, ValueError):
            return False

    def serve(self) -> str:
        """长轮询助手，直到被新桥顶掉（返回 "replaced"）、KiCad 关掉（"kicad"）、或者助手一直连不上（"helper"）。"""
        helper_fail = 0
        last_ping = last_pipe = time.time()
        while True:
            try:
                code, _, body = http("GET", f"/api/kicad/next?token={self.token}&wait=25000", timeout=40)
                helper_fail = 0
            except OSError as e:
                helper_fail += 1
                log("helper unreachable", e)
                if helper_fail >= 6:
                    log("helper gone, exiting")
                    return "helper"
                time.sleep(2)
                continue
            if code == 409:
                log("replaced by a newer bridge, exiting")
                return "replaced"
            if code != 200:
                log("next ->", code, body[:200])
                time.sleep(2)
                continue
            # KiCad 关掉了就退出：先看接口管道还在不在（快，不用锁）
            if self.pipe_seen and time.time() - last_pipe > 3:
                last_pipe = time.time()
                if not kicad_pipe_alive():
                    log("KiCad gone (api pipe closed), exiting")
                    return "kicad"
            for call in json.loads(body):
                threading.Thread(target=self.run_call, args=(call,), daemon=True).start()
            # 再每 30 秒用 kipy 确认一次（看不到管道时靠这个）
            if time.time() - last_ping > 30:
                last_ping = time.time()
                # 要排队等锁：KiCad 关掉后页面的请求一个个超时，锁一直有人占，不等就永远确认不了
                try:
                    with self.lock:
                        self.kicad.ping()
                except Exception as e:  # noqa: BLE001
                    log("KiCad gone, exiting", e)
                    return "kicad"


# ---------------------------------------------------------------- 窗口
#
# 页面在插件自己的窗口里打开，不用浏览器：KiCad 10 的 Windows 版自带 wxPython，里面能用 WebView2
# （Edge 的内核，Windows 10/11 自带）显示网页。KiCad 的新式插件没法往编辑器里加面板，所以是一个单独的窗口。
# 用不了（别的系统、KiCad 换了 Python、没有 WebView2）时退回浏览器。
# 页面数据存在窗口自己的目录里（%LOCALAPPDATA%\BagScan\kicad-webview），和浏览器里的不通。

WINDOW_TITLE = tr("BagScan 料袋助手", "BagScan")
_window = None  # 开着的窗口（wx.Frame），KiCad 关掉时用来关窗口


def window_available() -> bool:
    if sys.platform != "win32" or os.environ.get("BAGSCAN_BROWSER") or DEV.get("browser"):
        return False
    try:
        import wx.html2

        return bool(wx.html2.WebView.IsBackendAvailable(wx.html2.WebViewBackendEdge))
    except Exception as e:  # noqa: BLE001
        log("no window, using browser:", e)
        return False


def front_window() -> bool:
    """已经开着 BagScan 窗口（上一个桥开的）就把它提到前面。"""
    import ctypes

    u = ctypes.windll.user32
    h = u.FindWindowW(None, WINDOW_TITLE)
    if not h:
        return False
    u.ShowWindow(h, 9 if u.IsIconic(h) else 5)  # SW_RESTORE / SW_SHOW
    u.SetForegroundWindow(h)
    return True


def _internal(url: str) -> bool:
    return url == BASE or url.startswith((BASE + "/", "blob:", "data:", "about:", "javascript:"))


def run_window(url: str) -> bool:
    """在主线程里开窗口，关掉窗口才返回。开不了返回 False（调用方改用浏览器）。"""
    global _window
    import ctypes

    try:
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # 高分屏下不发虚
    except Exception:  # noqa: BLE001
        pass
    import wx
    import wx.html2 as html2

    base = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "BagScan"
    data = base / ("kicad-webview" if PORT == 5190 else f"kicad-webview-{PORT}")
    data.mkdir(parents=True, exist_ok=True)
    os.environ["WEBVIEW2_USER_DATA_FOLDER"] = str(data)

    app = wx.App(False)
    frame = wx.Frame(None, title=WINDOW_TITLE)
    icons = wx.IconBundle()
    for n in (24, 48, 64):
        p = HERE / "icons" / f"bagscan-{n}.png"
        if p.is_file():
            icons.AddIcon(wx.Icon(str(p), wx.BITMAP_TYPE_PNG))
    frame.SetIcons(icons)
    try:
        view = html2.WebView.New(frame, backend=html2.WebViewBackendEdge)
    except Exception as e:  # noqa: BLE001
        log("webview failed:", e)
        view = None
    if not view:
        frame.Destroy()
        return False
    view.EnableAccessToDevTools(bool(DEV))

    def navigating(evt):  # 页面里的外部链接（下载页、GitHub…）用浏览器打开，窗口里只放 BagScan
        u = evt.GetURL()
        if not _internal(u):
            evt.Veto()
            log("open in browser:", u)
            webbrowser.open(u)

    def new_window(evt):  # target=_blank / window.open
        u = evt.GetURL()
        if u and not _internal(u):
            webbrowser.open(u)
        elif u:
            view.LoadURL(u)

    view.Bind(html2.EVT_WEBVIEW_NAVIGATING, navigating)
    view.Bind(html2.EVT_WEBVIEW_NEWWINDOW, new_window)
    view.Bind(html2.EVT_WEBVIEW_ERROR, lambda e: log("page error:", e.GetURL(), e.GetString()))

    # 放在 KiCad 所在的屏幕上，占工作区的大部分
    disp = wx.Display(max(wx.Display.GetFromPoint(wx.GetMousePosition()), 0))
    area = disp.GetClientArea()
    w, h = int(area.width * 0.84), int(area.height * 0.88)  # 物理像素，高分屏下不能用固定上限
    frame.SetSize(area.x + (area.width - w) // 2, area.y + (area.height - h) // 2, w, h)
    frame.SetMinSize(frame.FromDIP(wx.Size(900, 600)))

    view.LoadURL(url)
    frame.Show()
    frame.Raise()
    _window = frame
    log("window opened", data)
    app.MainLoop()
    _window = None
    log("window closed")
    return True


def close_window() -> None:
    """KiCad 关掉时把 BagScan 窗口也关掉（窗口可能是这个桥开的，也可能是被顶掉的上一个桥开的）。"""
    if _window is not None:
        import wx

        wx.CallAfter(_window.Close)
    elif sys.platform == "win32":
        import ctypes

        h = ctypes.windll.user32.FindWindowW(None, WINDOW_TITLE)
        if h:
            ctypes.windll.user32.PostMessageW(h, 0x0010, 0, 0)  # WM_CLOSE


def main() -> int:
    log(f"BagScan KiCad bridge {VERSION}, port {PORT}, python {sys.version.split()[0]}" + (" (dev.json)" if DEV else ""))
    try:
        ok = ensure_helper()
    except HelperFailed:
        message(
            tr(
                f"BagScan 助手启动不了：端口 {PORT} 可能被别的程序占用了。\n\n"
                "可以过一会儿再点一次 BagScan 按钮；还不行的话，把这个文件夹里的日志发给开发者：\n",
                f"BagScan Helper could not start: port {PORT} may be in use by another program.\n\n"
                "Wait a moment and click the BagScan button again. If it still fails, send the logs in this folder "
                "to the developer:\n",
            )
            + str(_log_path().parent),
            error=True,
        )
        return 1
    if not ok:
        if sys.platform == "win32":
            message(
                tr(
                    "没找到 BagScan 助手。\n\n"
                    "KiCad 版的 BagScan 页面由助手提供，请先下载安装 BagScan 助手（只需要装一次），再点一次 BagScan 按钮。\n\n"
                    "点“确定”打开下载页面。",
                    "BagScan Helper is not installed.\n\n"
                    "The BagScan window in KiCad is served by the Helper. Download and install BagScan Helper "
                    "(one time only), then click the BagScan button again.\n\n"
                    "Click OK to open the download page.",
                ),
                error=True,
            )
            webbrowser.open(SITE)
        else:
            message(tr("BagScan 助手目前只有 Windows 版，Linux / macOS 版还在做。", "BagScan Helper is Windows-only for now. Linux and macOS versions are in progress."))
        return 1
    try:
        bridge = Bridge()
    except ImportError as e:
        log(traceback.format_exc())
        message(
            tr(
                f"BagScan 插件缺少运行需要的 kicad-python（{e}）。\n\n"
                "请在 KiCad 的“扩展内容管理器”里卸载 BagScan 后重新安装；还不行的话，把这个文件夹里的日志发给开发者：\n",
                f"The BagScan plugin is missing kicad-python ({e}).\n\n"
                "Uninstall BagScan in KiCad's Plugin and Content Manager and install it again. If it still fails, "
                "send the logs in this folder to the developer:\n",
            )
            + str(_log_path().parent),
            error=True,
        )
        return 1
    except Exception as e:  # noqa: BLE001
        log(traceback.format_exc())
        n = kicad_instances()
        log("kicad instances:", n)
        message(connect_failed_text(n, e), error=True)
        return 1
    if not bridge.hello():
        message(
            tr(
                f"BagScan 助手版本太旧（现在装的是 {helper_version() or '旧版'}），KiCad 版需要 {HELPER_MIN} 或更新的助手。\n\n"
                "请下载安装最新版的 BagScan 助手，再点一次 BagScan 按钮。\n\n点“确定”打开下载页面。",
                f"BagScan Helper is too old (installed: {helper_version() or 'old version'}). The KiCad plugin needs "
                f"Helper {HELPER_MIN} or newer.\n\n"
                "Download and install the latest BagScan Helper, then click the BagScan button again.\n\n"
                "Click OK to open the download page.",
            ),
            error=True,
        )
        webbrowser.open(SITE)
        return 1
    log("connected, KiCad", bridge.kicad_version, "kipy from", sys.modules["kipy"].__file__)
    url = f"{BASE}/?host=kicad"
    try:
        if os.environ.get("BAGSCAN_NO_BROWSER"):
            bridge.serve()
        elif window_available():
            # 窗口已经开着就提到前面；页面开在浏览器里或者刚关掉（助手还没察觉）时照样开窗口
            if front_window():
                if bridge.serve() == "kicad":
                    close_window()
                return 0

            def serve() -> None:
                if bridge.serve() == "kicad":
                    close_window()  # KiCad 关了，窗口跟着关；被新桥顶掉时窗口留着

            t = threading.Thread(target=serve, daemon=True)
            t.start()
            try:
                shown = run_window(url)
            except Exception:  # noqa: BLE001
                log("window failed:", traceback.format_exc())
                shown = False
            if not shown:
                webbrowser.open(url)
            t.join()  # 窗口关了桥接着跑：手机上还能读 KiCad 的板子；KiCad 关掉才退出
        else:
            # 页面还开着就不再开新标签页（两个标签页会互相覆盖进度）
            if not bridge.page_open():
                webbrowser.open(url)
            bridge.serve()
    finally:
        shutil.rmtree(bridge.tmp, ignore_errors=True)
    return 0


if __name__ == "__main__":
    code = main()
    log("exit", code)
    # 直接结束进程：kipy 的连接、还卡在 KiCad 请求里的线程都不等。
    # 实测被顶掉的旧桥有时一直不退出，每点一次按钮就多留一个进程。
    os._exit(code)
