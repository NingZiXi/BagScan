# plugins/kicad — KiCad 插件

最低支持 **KiCad 10**，目前只有 Windows（BagScan 助手只有 Windows 版）。

## 安装

1. 在 [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载 `bagscan-kicad_v版本号.zip`，再下载 [BagScanHelper.exe](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper.exe) 双击安装助手。
2. KiCad 里点“工具 → 扩展内容管理器 → 从文件安装…”，选下载的 zip。
3. “首选项 → 插件”里打开 KiCad API（启用 API 服务器）。
4. 打开 PCB 编辑器，工具栏上多一个 BagScan 按钮（第一次 KiCad 要联网装 kicad-python，按钮等装完才出来）。点它，浏览器里打开料袋助手。

---

## 原理

基于 IPC API 和 [kicad-python](https://pypi.org/project/kicad-python/)（kipy ≥ 0.7），不使用将在 KiCad 11 移除的 SWIG `pcbnew`。

KiCad 的插件不能嵌网页面板，所以 BagScan 页面在浏览器里打开，由 BagScan 助手（`helper/`，端口 5190）提供，地址是 `http://127.0.0.1:5190/?host=kicad`。插件只做一件事：在 KiCad 里常驻一个小进程（“桥”），替页面在 KiCad 里做事。

```
浏览器里的 BagScan 页面 ──POST /api/kicad/call──▶ BagScan 助手 ◀──长轮询 /api/kicad/next── 桥（本目录）──IPC API──▶ KiCad
```

协议见 [helper/kicad.go](../../helper/kicad.go)；页面这边见 [app/src/lib/host.ts](../../app/src/lib/host.ts)。

## 文件

| 文件 | 作用 |
|---|---|
| `plugin.json` | KiCad IPC 插件描述：PCB 编辑器工具栏上一个 BagScan 按钮 |
| `bagscan_bridge.py` | 按钮运行的脚本：拉起助手 → 登记成桥 → 打开浏览器 → 常驻处理请求 |
| `glb2obj.py` | 把 `kicad-cli` 导出的 GLB 转成页面认的 OBJ + MTL（只用标准库） |
| `requirements.txt` | KiCad 第一次运行插件时自动建虚拟环境装这些 |
| `icons/` | 工具栏图标；`bagscan-64.png` 是扩展内容管理器里显示的图标 |
| `build.py` | 打 PCM 包 `build/bagscan-kicad_v<版本>.zip`（版本号跟 `plugins/jlceda/extension.json`）；CI 和发版时自动跑 |
| `test_glb2obj.py` | GLB 转换自检，不需要 KiCad |

## 桥能做的事

| op | 作用 |
|---|---|
| `doc` | 当前打开的板子文件名（页面每 2 秒问一次，顺便知道插件还连着） |
| `read` | 当前板子的 `.kicad_pcb` 全文（`Board.get_as_string()`，包括没保存的修改），页面用 `kicadPcbToBoard` 转成 board.json |
| `select` | 按封装 uuid 在编辑器里选中（KiCad 没有“缩放到选中”的接口） |
| `gerber` | 把当前板子写到临时文件，`kicad-cli` 导出 Gerber + 钻孔，打成 zip 给页面生成真实板图 |
| `model3d` | `kicad-cli pcb export glb` 导出 3D（`-D KIPRJMOD` 指回工程目录，工程里的 3D 模型才找得到），`glb2obj.py` 转成 OBJ（毫米、Gerber 坐标），打成 zip |

每个请求一个线程，读 KiCad 的部分排队（kipy 的连接不能并发），`kicad-cli` 导出时不占着连接，页面每 2 秒的 `doc` 不会被几秒的导出卡住。

再点一次按钮会起一个新桥顶掉旧的；KiCad 关掉后桥自己退出，助手在 KiCad 和嘉立创都关掉后退出。日志在 `%LOCALAPPDATA%\BagScan\kicad-bridge.log`。

## 开发时测试

不用装进 KiCad 也能测：KiCad 开着（首选项 → 插件里打开 API 服务）并打开一块板子，用装了 kicad-python 的 Python 直接运行桥。别连正式的 5190，助手用测试端口跑：

```powershell
BagScanHelper.exe --run --keep --port 5191
```

```powershell
$env:BAGSCAN_PORT=5191; $env:BAGSCAN_NO_BROWSER=1; python bagscan_bridge.py
```

然后打开 `http://127.0.0.1:5191/?host=kicad`。

装进 KiCad 测工具栏按钮：`python build.py` 打包后从扩展内容管理器“从文件安装”（装到 `文档\KiCad\10.0\3rdparty\plugins\io_github_ningzixi_bagscan\`），或者把 `plugin.json`、两个 `.py`、`requirements.txt`、`icons/` 复制到 `文档\KiCad\10.0\plugins\bagscan\`，重开 PCB 编辑器（第一次 KiCad 会建虚拟环境、联网装 kicad-python，按钮要等装完才出来）。测试时在同一目录放一个 `dev.json`，让按钮用测试端口和测试用的助手，不碰正式的：

```json
{ "port": 5187, "helper": "D:/somewhere/BagScanHelper.exe" }
```

`dev.json` 不进仓库、不进发布包。端口偶尔会被别的程序的网络连接临时占着，这时插件提示“助手启动不了”，换一个端口就行。

## 进度

- [x] K0 页面里的 EDA 判断收拢成一个接口（嘉立创 / KiCad / 纯网页）
- [x] K1 按钮 → 拉起助手 → 打开浏览器；读当前板子
- [x] K2 页面 → KiCad 选中；`kicad-cli` 出真实板图
- [x] 3D 器件模型（`kicad-cli` 导出 GLB，插件里转成 OBJ）
- [x] 手机连接、手机上让电脑重读板子（提示文字按 KiCad 显示）
- [x] 装进 KiCad 实测工具栏按钮（KiCad 10.0.7，kicad-python 0.9.3）
- [x] PCM 打包（K4）：`python build.py`，从扩展内容管理器“从文件安装”实测通过
- [ ] KiCad → 页面：在 KiCad 里选中器件，页面跟着显示（嘉立创版也没有，以后两边一起做）
- [ ] Linux / macOS（K3：助手目前只有 Windows 版）

现在不装插件也能用：在网页版里直接导入 `.kicad_pcb` 文件（`app/src/lib/kicadPcb.ts`）。
