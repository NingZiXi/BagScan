<p align="center">
  <img src="docs/readme/banner.svg" width="100%" alt="BagScan 料袋助手：随手拿一袋料，扫一下就知道焊在哪">
</p>

<h1 align="center">
  <img src="plugins/jlceda/images/logo.png" width="40" align="top" alt="">&nbsp;料袋助手
</h1>

<p align="center">
  <b>开源的立创料袋焊接助手：扫一下料袋，照片里圈出它在哪，板子上亮出它要焊的每一个位号</b><br>
  <i>二维码识别 · 自动匹配位号 · 真实板图 + 3D · 手机扫码焊接 · 数据全在本机</i>
</p>

<p align="center">
  🏠 <a href="https://ningzixi.github.io/BagScan/">官网</a>
  &nbsp;·&nbsp; 📖 <a href="plugins/jlceda/README.md">使用说明</a>
  &nbsp;·&nbsp; 🌐 <a href="plugins/jlceda/README.md#english">English</a>
  &nbsp;·&nbsp; 📝 <a href="plugins/jlceda/CHANGELOG.md">更新记录</a>
  &nbsp;·&nbsp; 🐛 <a href="https://github.com/NingZiXi/BagScan/issues">报告问题</a>
  &nbsp;·&nbsp; 👤 <a href="https://github.com/NingZiXi">作者</a>
</p>

<p align="center">
  <a href="https://github.com/NingZiXi/BagScan/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/NingZiXi/BagScan/ci.yml?branch=main&event=push&label=%E6%A3%80%E6%9F%A5" alt="检查"></a>
  <a href="https://github.com/NingZiXi/BagScan/releases/latest"><img src="https://img.shields.io/github/v/release/NingZiXi/BagScan?label=%E7%89%88%E6%9C%AC&color=e8772e" alt="版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/NingZiXi/BagScan?label=%E8%AE%B8%E5%8F%AF%E8%AF%81&color=4d5057" alt="许可证"></a>
  <a href="https://pro.lceda.cn/"><img src="https://img.shields.io/badge/%E5%98%89%E7%AB%8B%E5%88%9BEDA%20%E4%B8%93%E4%B8%9A%E7%89%88-%E5%B7%B2%E5%9C%A8%204.1%20%E6%B5%8B%E8%AF%95-1b1c1f" alt="已在嘉立创EDA 专业版 4.1 上测试"></a>
  <a href="plugins/kicad/README.md"><img src="https://img.shields.io/badge/KiCad-%E5%B7%B2%E5%9C%A8%2010.0%20%E6%B5%8B%E8%AF%95-314cb0?logo=kicad&logoColor=white" alt="已在 KiCad 10.0 上测试"></a>
  <a href="https://preactjs.com/"><img src="https://img.shields.io/badge/Preact-10-673ab8?logo=preact&logoColor=white" alt="Preact 10"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white" alt="TypeScript 5"></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.27-00add8?logo=go&logoColor=white" alt="Go 1.27"></a>
</p>

<h3 align="center">⬇️ 下载</h3>

<p align="center">
  <a href="https://jlc-ext.com/item/nzxhj/bagscan"><img src="https://img.shields.io/badge/%E5%98%89%E7%AB%8B%E5%88%9BEDA%20%E6%89%A9%E5%B1%95%20%C2%B7%20%E4%B8%8B%E8%BD%BD-e8772e?style=for-the-badge&logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0id2hpdGUiIGQ9Ik0xMSAzaDJ2MTAuMmwzLjYtMy42IDEuNCAxLjRMMTIgMTdsLTYtNiAxLjQtMS40TDExIDEzLjJ6TTQgMTloMTZ2Mkg0eiIvPjwvc3ZnPg==" alt="下载嘉立创EDA 扩展"></a>
  <a href="https://github.com/NingZiXi/BagScan/releases/latest"><img src="https://img.shields.io/badge/KiCad%20%E6%8F%92%E4%BB%B6%20%C2%B7%20%E4%B8%8B%E8%BD%BD-314cb0?style=for-the-badge&logo=kicad&logoColor=white" alt="下载 KiCad 插件"></a>
  <a href="https://github.com/NingZiXi/BagScan/releases/latest"><img src="https://img.shields.io/badge/%E6%A1%8C%E9%9D%A2%E7%89%88%20%C2%B7%20%E5%85%B6%E4%BB%96%20EDA-3a3a3a?style=for-the-badge" alt="下载桌面版（其他 EDA，Windows / macOS / Linux）"></a>
</p>

> **嘉立创EDA 扩展**：已上架[嘉立创扩展广场](https://jlc-ext.com/item/nzxhj/bagscan)（搜索 BagScan）。在页面上点“下载”，再到嘉立创EDA 专业版里点“高级 → 扩展 → 扩展管理器 → 导入”安装；[GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 里也是同一个扩展包。用手机时还需要 BagScan 助手，可在扩展面板里下载，也可以直接下载：[Windows](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper.exe)、[macOS](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper-macOS.zip)、[Linux](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper-Linux)（安装方法见[使用说明](plugins/jlceda/README.md)）。<br>
> **KiCad 插件**（KiCad 10 及以上，目前只有 Windows）：在 [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载 `bagscan-kicad_v版本号.zip`，KiCad 里点“工具 → 扩展内容管理器 → 从文件安装…”选它，再在“设置 → 偏好设置 → 插件”里勾选“启用 KiCad API”（没勾选时工具栏上不会出现按钮）。装好后 PCB 编辑器工具栏上多一个 BagScan 按钮，点它打开料袋助手窗口。KiCad 版要用 [BagScan 助手](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper.exe)，没装时插件会提示。详见 [plugins/kicad](plugins/kicad/README.md)。<br>
> **桌面版**（Windows、macOS、Linux，给用 Altium、PADS、Eagle、立创EDA 标准版等其他 EDA 的人）：下载 [Windows 安装程序](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScan-Desktop-Setup.exe)、[macOS 版](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScan-Desktop-macOS.dmg)（[安装说明](desktop/MACOS.md)）或 [Linux AppImage](https://github.com/NingZiXi/BagScan/releases/latest/download/BagScan-Desktop-Linux.AppImage)。把 EDA 导出的 Gerber、BOM、坐标文件（贴片坐标）拖进窗口，或者点“导入板子文件”选上，就能用；手机照样能连，不用另装助手。详见 [desktop](desktop/README.md)。

<br>

## 为什么做它

手工焊一块板，真正花时间的不是焊，是找：这个位号用哪袋？这袋又该焊到哪？BagScan 读出立创料袋标签上的二维码，和嘉立创EDA 或 KiCad 里的 PCB 对上，把“找”这件事省掉。

<table>
<tr>
<th width="50%" align="left">以前</th>
<th width="50%" align="left">用 BagScan</th>
</tr>
<tr>
<td>对着 BOM 查 C 编号，一袋一袋翻</td>
<td>扫一下标签就知道是哪袋</td>
</tr>
<tr>
<td>在板子上一个个找 C27、C28、C29…</td>
<td>这袋要焊的位号一次全亮出来，自动翻到对应那一面</td>
</tr>
<tr>
<td>一桌子料袋，记不清哪袋在哪</td>
<td>拍一张照片，要用的那袋直接圈出来</td>
</tr>
<tr>
<td>焊到哪了全靠记</td>
<td>焊好一袋勾一袋，每块板子各存一份进度</td>
</tr>
</table>

## 三步上手

拿起一袋料扫一下：照片里圈出这袋在桌上哪，板子上亮出它要焊的每一个位号，焊好一个变绿一个。

<p align="center">
  <img src="docs/readme/hero.svg" width="100%" alt="扫一袋标签，照片里圈出这袋，板子上亮出要焊的位号">
</p>

## 两种用法

<table>
<tr>
<td width="50%" valign="top">

### 扫码焊接
**料已经收进料盒**

从料盒随手拿一袋，用手机、USB 扫码枪扫标签，或者直接输入 C 编号。板子图上标出这袋要焊的位号，嘉立创画布上同时选中。

反过来也行：点板子上的器件，跳到它用的那袋。

</td>
<td width="50%" valign="top">

### 照片找料
**新到一整单料**

把料袋摊在桌上拍几张，自动读出每一袋，几张还能拼成全景。按 C 编号、型号、值 + 封装自动对上位号，拿不准的留给你确认。

然后照片和板子并排，按桌上的顺序一袋一袋取、一袋一袋焊。

</td>
</tr>
</table>

## 手机也能焊

<p align="center">
  <img src="docs/readme/phone.svg" width="100%" alt="手机扫码焊接：拍标签，板子图上亮出位置，点焊好了">
</p>

手机和电脑连同一个 Wi-Fi，点“连接手机”扫一下二维码就连上，不用装 App。

- **电脑在旁边**：手机当相机和扫码枪，结果在电脑大屏上看。
- **手机独立**：电脑开着就行，和电脑上一样分扫码焊接、照片找料两个工具，在手机上做完，进度和电脑同步。
- **意外情况也有路可走**：二维码糊了就手输 C 编号或位号；没有立创标签的袋子可以按板子或料单打印二维码标签贴上，也可以直接建成手动料袋；缺料的位号手头有料也能照样焊、照样勾。

## 还有这些

<table>
<tr>
<td width="50%" valign="top"><b>真实板图</b><br>读取 PCB 后自动导出 Gerber 生成板图，器件按 3D 模型画在板子上，正反面一键切换。</td>
<td width="50%" valign="top"><b>拼板和重复位号</b><br>拼板上重复的位号分开记进度，仍归到同一袋料；每块板子各存一份进度，换板不串。</td>
</tr>
<tr>
<td width="50%" valign="top"><b>全部在本机</b><br>识别、照片、料袋和进度都只存在你的电脑上，不上传任何服务器。</td>
<td width="50%" valign="top"><b>完整备份</b><br>照片原图、料袋、板子和所有进度打成一个 zip，换电脑时一键恢复。</td>
</tr>
</table>

## 开始使用

1. 到[嘉立创扩展广场的 BagScan 页面](https://jlc-ext.com/item/nzxhj/bagscan)点“下载”（或在扩展广场搜索 BagScan），拿到 `bagscan_v<版本>.eext`；也可以从 [Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载。
2. 在嘉立创EDA 专业版里点 **高级 → 扩展 → 扩展管理器 → 导入**，选这个文件。
3. 打开 PCB，顶部菜单 **BagScan → 打开料袋助手**。
4. 要用手机：点“连接手机”，按提示下载安装 **BagScan 助手**（只需装一次），再用手机扫屏幕上的二维码。

> [!NOTE]
> BagScan 助手有 Windows、macOS、Linux 版，嘉立创扩展在这三个系统上都能用手机。KiCad 插件目前只支持 Windows。

**用其他 EDA**：装[桌面版](https://github.com/NingZiXi/BagScan/releases/latest)（Windows、macOS、Linux），在 EDA 里导出生产文件（Gerber、BOM、坐标文件，下单打样贴片时导出的那些），拖进 BagScan 窗口或点“导入板子文件”。认不出哪列是位号、坐标时，会让你在表格上指定一次。

拍照建议、常见问题等更多说明见 [使用说明](plugins/jlceda/README.md)。

## 开发

<details>
<summary><b>从源码构建</b></summary>

<br>

需要 Node.js 20+、pnpm，助手还需要 Go 1.27+（Windows 上编图标要 windres，没有就沿用仓库里的 `rsrc_windows_amd64.syso`）。

```bash
cd app && pnpm install && pnpm test        # 网页应用：单元测试
pnpm helper                                # 构建手机页面并编译 BagScan 助手（输出到 plugins/jlceda/helper/）
cd ../plugins/jlceda && npm install
npm run build:all                          # 构建面板并打包扩展，输出 build/dist/bagscan_v*.eext
cd ../../desktop && pnpm install
pnpm build                                 # 桌面版（要装 Rust），输出 target/release/bundle/nsis/BagScan_*_x64-setup.exe
cd ../app && node lan/protocol-check.mjs    # 手机中转接口测试：Node / Go / Rust 三份实现跑同一套检查
```

更多见 [plugins/jlceda/DEVELOPMENT.md](plugins/jlceda/DEVELOPMENT.md)。README 里的两张动画由 [docs/readme/make_svgs.py](docs/readme/make_svgs.py) 生成。

</details>

<details>
<summary><b>发布新版本</b></summary>

<br>

GitHub Actions 会自动检查和发布（见 `.github/workflows/`）：

- **检查**：每次推到 `main`、每个 PR 都跑类型检查、单元测试，并完整构建一次扩展包、助手和桌面版安装程序。构建结果可以在这次运行的页面下载。
- **发布**：推一个 `v*` 标签就构建并建 GitHub Release，附上扩展包、助手和桌面版安装程序。
- **网站**：改了 `site/` 推到 `main`，或者发了新版本，都会重新发布[官网](https://ningzixi.github.io/BagScan/)。

发版步骤：

1. 改 `plugins/jlceda/extension.json` 和 `desktop/package.json` 的版本号（两个要一样）；如果手机页面有改动，同时改 `app/src/lib/lan.ts` 里的 `HELPER_MIN`。
2. 把 `plugins/jlceda/CHANGELOG.md` 里的 `## 未发布` 改成 `## 新版本号`（没有就新加一段），Release 说明就取这一段。平时改了东西先记在 `## 未发布` 下面。
3. 提交、推送，再打标签推送：`git tag v1.1.0 && git push origin v1.1.0`。标签和版本号不一致时，发布会停下。
4. 发布流水线跑完后，从 Release 下载 `bagscan_v<版本>.eext`，到[嘉立创扩展广场](https://ext.lceda.cn/)右上角“扩展管理 → 扩展上传”手动上传，等审核通过后上架。扩展广场没有公开的上传接口，这一步没法自动化；每个新版本都要重新上传、重新审核。商城上的介绍和更新记录取自扩展包里的 `README.md` 和 `CHANGELOG.md`，不用在网页上另填。

</details>

<details>
<summary><b>项目结构</b></summary>

<br>

| 目录 | 说明 |
|---|---|
| `app/` | 核心网页应用（Preact + Vite），电脑和手机共用，离线可用 |
| `plugins/jlceda/` | 嘉立创EDA 扩展：嵌入面板，读取当前 PCB、生成真实板图和 3D 器件，在画布上选中器件 |
| `helper/` | BagScan 助手（Go）：在局域网里转发手机的连接、提供手机页面 |
| `desktop/` | 桌面版（Tauri 2 + Rust）：给用其他 EDA 的人，窗口里是同一套网页，自带手机中转（[接口说明](docs/phone-protocol.md)） |
| `plugins/kicad/` | KiCad 插件：PCB 编辑器工具栏按钮，在单独的窗口里打开 BagScan，读取当前板子、生成真实板图和 3D 器件，在 KiCad 里选中器件 |
| `site/` | [官网](https://ningzixi.github.io/BagScan/)（纯静态页面，`node site/build.mjs` 生成到 `_site/`；推到 main 或发新版本后自动发布到 GitHub Pages） |
| `shared/schema/` | 共用的数据格式（inventory / board / session） |
| `docs/` | [项目规划](docs/plan.md)、[桌面版规划](docs/desktop-plan.md)、[手机中转接口](docs/phone-protocol.md)、[技术验证结论](docs/m0-spike.md) |
| `spikes/` | 技术验证脚本 |

</details>

## 贡献者

- [宁子希](https://github.com/NingZiXi)：发起和维护
- [qoleeqi](https://github.com/qoleeqi)：料袋标签打印、手机实时扫码的想法和最初实现（[#2](https://github.com/NingZiXi/BagScan/pull/2)）

欢迎提 PR，最好一个功能一个。

## 许可证

[Apache-2.0](LICENSE) · 作者 宁子希
