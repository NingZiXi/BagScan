# BagScan

[![检查](https://github.com/NingZiXi/BagScan/actions/workflows/ci.yml/badge.svg)](https://github.com/NingZiXi/BagScan/actions/workflows/ci.yml)

扫一下立创料袋，就能知道这袋料在桌上的哪个位置、要焊到板子上的哪些位号。

> 状态：**1.0.0**。嘉立创EDA 扩展已完成（扫码焊接、照片找料、真实板图 + 3D、手机两种用法、完整备份），见 [plugins/jlceda](plugins/jlceda/README.md)。KiCad 插件排在后续，现在可以在网页版里直接导入 `.kicad_pcb`。

## 下载

到 [Releases](https://github.com/NingZiXi/BagScan/releases) 下载：

- `bagscan_v1.0.0.eext`：嘉立创EDA 专业版扩展。在嘉立创EDA 里打开“扩展管理器 → 导入”。
- `BagScanHelper.exe`：BagScan 助手（Windows），用手机时需要。扩展面板里也能直接下载。

## 它解决什么问题

手工焊一块板时，实际流程是：先从一堆料袋里找到对的那袋，再在板子上找到它该焊的位置。

- 现有工具（InteractiveHtmlBom、嘉立创内置的“焊接辅助”）只管后半段。
- BagScan 把整个流程串起来：

1. **建库**：拍下摊开的料袋，自动识别每张立创标签上的二维码（C 编号、型号、数量），并记下每袋料在照片里的位置。
2. **匹配**：导入 KiCad 或嘉立创EDA 的板子，按 C 编号、MPN、值加封装，自动对上料袋和位号。
3. **取料**：在照片上直接定位要取的那袋料，取完勾掉。
4. **焊接**：在板子视图上高亮这袋料对应的全部位号，焊完勾掉。

## 组成

| 部分 | 说明 |
|---|---|
| 核心网页应用 | 离线可用，电脑和手机都能打开 |
| KiCad 插件 | KiCad 10 起，基于 IPC API（kicad-python）；网页在浏览器里打开，在 PCB 编辑器里双向选中（后续规划） |
| 嘉立创EDA 扩展 | 嵌入面板，一键读取当前 PCB、生成真实板图和 3D 器件，在画布上选中器件 |
| BagScan 助手 | Windows 小程序（`helper/`，Go），在局域网里转发手机的连接、提供手机页面 |

## 目录

```
app/              核心网页应用（M1）
plugins/
  kicad/          KiCad 插件（M2，后续）
  jlceda/         嘉立创EDA 扩展（M3）
helper/           BagScan 助手（Go，手机连接中转）
shared/schema/    三方共用的数据格式（inventory / board / session）
examples/         可公开的示例数据
docs/             规划与技术验证文档
spikes/           技术验证脚本
_local/           仅本地，不进仓库（原型、私人订单照片、验证数据）
```

## 从源码构建

需要 Node.js 20+、pnpm，助手还需要 Go 1.27+（Windows 上编图标要 windres，没有就沿用仓库里的 rsrc_windows_amd64.syso）。

```bash
cd app && pnpm install && pnpm test        # 网页应用：单元测试
pnpm helper                                # 构建手机页面并编译 BagScan 助手（输出到 plugins/jlceda/helper/）
cd ../plugins/jlceda && npm install
npm run build:all                          # 构建面板并打包扩展，输出 build/dist/bagscan_v*.eext
```

更多见 [plugins/jlceda/DEVELOPMENT.md](plugins/jlceda/DEVELOPMENT.md)。

## 发布新版本

GitHub Actions 会自动检查和发布（见 `.github/workflows/`）：

- **检查**：每次推到 `main`、每个 PR 都跑类型检查、单元测试，并完整构建一次扩展包和助手。构建结果可以在这次运行的页面下载。
- **发布**：推一个 `v*` 标签就构建并建 GitHub Release，附上扩展包和助手。

发版步骤：

1. 改 `plugins/jlceda/extension.json` 的版本号；如果手机页面有改动，同时改 `app/src/lib/lan.ts` 里的 `HELPER_MIN`。
2. 在 `plugins/jlceda/CHANGELOG.md` 里加 `## 新版本号` 一段，Release 说明就取这一段。
3. 提交、推送，再打标签推送：`git tag v1.1.0 && git push origin v1.1.0`。标签和版本号不一致时，发布会停下。

## 文档

- [项目规划](docs/plan.md)
- [M0 技术验证结论](docs/m0-spike.md)

## 开源协议

[Apache-2.0](LICENSE)
