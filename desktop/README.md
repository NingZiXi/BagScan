# BagScan 桌面版

给用其他 EDA（Altium Designer、PADS、Eagle / Fusion、立创EDA 标准版、OrCAD 等）的人。不用装插件：在 EDA 里导出生产文件，拖进 BagScan 窗口就能用；手机照样能连。

用嘉立创EDA 专业版或 KiCad 的话，装对应的插件更方便（直接读当前打开的 PCB，能在 EDA 里选中器件），见[项目首页](../README.md)。

## 安装

从 [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载对应系统的安装包。装好后有新版本时，BagScan 会提示更新。

**Windows 10 / 11**：`BagScan-Desktop-Setup.exe`

- 装在当前用户下，不需要管理员权限。
- 安装时 Windows 会问一次“是否允许更改”：这是给 BagScan 加一条防火墙放行规则（只放行 BagScan、只限局域网），手机才能连上电脑。点了“否”也能装完，只是手机连不上；再运行一次安装程序就能补上。
- 安装程序没有数字签名，Windows SmartScreen 可能提示“已保护你的电脑”：点“更多信息 → 仍要运行”。

**macOS 11 及以上**（Apple 芯片和 Intel 都能用）：`BagScan-Desktop-macOS.dmg`

- 打开 dmg，把 BagScan 拖进“应用程序”再打开。
- 没有经过苹果公证，第一次打开可能被拦：到“系统设置 → 隐私与安全性”里点“仍要打开”。详见 [macOS 安装说明](MACOS.md)。
- 第一次连手机时，如果 macOS 问“是否允许 BagScan 接受传入网络连接”，点“允许”。

**Linux**（x86_64）：`BagScan-Desktop-Linux.AppImage` 或 `BagScan-Desktop-Linux.deb`

- AppImage：`chmod +x BagScan-Desktop-Linux.AppImage` 后直接运行，能自动更新。
- deb（Debian、Ubuntu）：`sudo apt install ./BagScan-Desktop-Linux.deb`，更新时下载新的 deb 再装一次。
- 开着防火墙（比如 ufw）的话，要放行 BagScan 的手机连接端口 5191–5199（TCP），手机才能连上。

macOS、Linux 版是 1.0.7 新加的，还没在很多机器上用过，遇到问题请[提 issue](https://github.com/NingZiXi/BagScan/issues)，写上系统版本。

## 导入板子

在 EDA 里导出下单打样、贴片用的生产文件，一起拖进窗口（整个导出文件夹、压缩包都行），或点“导入板子文件”把它们一起选上。不知道怎么导出的，首页点“这三样怎么导出？”看各 EDA 的菜单路径：

| 文件 | 作用 | 必需 |
| --- | --- | --- |
| 坐标文件（Pick and Place / Centroid / CPL） | 每个位号在板子上的位置、正反面 | 坐标文件和 BOM 至少要一个 |
| BOM | 位号对应的料（立创 C 编号、型号、值） | |
| Gerber（含板框） | 真实板图；还用来把坐标文件自动对齐到焊盘 | 建议有 |

- 表格支持 CSV、TSV、空格分隔的文本（KiCad .pos、Eagle .mnt / .mnb）和 Excel .xlsx；UTF-8、UTF-16、GBK 都能读。
- 坐标单位（mm、mil、inch）、Y 轴方向、原点都会按 Gerber 焊盘自动校准；没有 Gerber 时按坐标文件原样画，没有真实板图。
- 认不出哪列是位号、X、Y 时，会弹出表格让你选一次。
- 从文件夹导入后（拖进整个文件夹，或选文件时把文件夹里的文件全选上），BagScan 会盯着这个文件夹：在 EDA 里重新导出，窗口里会提示“有更新”，点一下重新导入，焊接进度保留。

## 开发

需要 Node.js 20+、pnpm、Rust（stable，Windows 上用 MSVC 工具链）。Linux 上还要装 Tauri 需要的系统库（`libwebkit2gtk-4.1-dev` 等，见 [Tauri 文档](https://v2.tauri.app/start/prerequisites/#linux)）。

```bash
pnpm install
pnpm dev        # 窗口加载 app 的 vite 开发服务器（5187 端口），改网页即时生效
pnpm build      # 发布版 + 安装包：target/release/bundle/（Windows 是 nsis/，macOS 是 dmg/，Linux 是 deb/、appimage/）
```

| 目录 | 说明 |
| --- | --- |
| `relay/` | 手机中转（axum）：接口和 BagScan 助手（`helper/relay.go`）一样，见 [docs/phone-protocol.md](../docs/phone-protocol.md)。`cargo run -p bagscan-relay -- --port 5294 --dir <网页目录>` 可以单独跑 |
| `src-tauri/` | 桌面程序：起中转（5191 端口，被占用时往后找），保存文件、选文件、读文件夹、看文件夹有没有变 |
| `src-tauri/windows/hooks.nsh` | 安装 / 卸载时加 / 删防火墙规则 |
| `src-tauri/tauri.macos.conf.json`、`tauri.linux.conf.json` | 各系统和 Windows 不一样的设置：macOS 用系统的红黄绿按钮、打 dmg、临时（ad-hoc）签名；Linux 打 deb 和 AppImage |

窗口里的网页就是 `app/`（`pnpm --dir ../app build:desktop` 构建到 `app/dist-desktop`，含文字识别模型），通过 `app/src/lib/desktop.ts` 调本机功能。
改手机中转的接口后跑一遍 `node ../app/lan/protocol-check.mjs`，三份实现要一起过。
