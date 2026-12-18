// 用法：node release-notes.mjs 1.1.0
// 核对版本号和 extension.json 一致，输出 Release 说明：下载说明 + CHANGELOG.md 里这个版本那一段。
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const ext = JSON.parse(readFileSync('plugins/jlceda/extension.json', 'utf8')).version;
if (version !== ext) {
  console.error(`标签版本 ${version} 和 extension.json 里的 ${ext} 不一致`);
  process.exit(1);
}
const desktop = JSON.parse(readFileSync('desktop/package.json', 'utf8')).version;
if (version !== desktop) {
  console.error(`标签版本 ${version} 和 desktop/package.json 里的 ${desktop} 不一致`);
  process.exit(1);
}

const log = readFileSync('plugins/jlceda/CHANGELOG.md', 'utf8').replace(/\r\n/g, '\n');
const start = log.indexOf(`\n## ${version}\n`);
if (start < 0) {
  console.error(`CHANGELOG.md 里没有 “## ${version}” 这一段`);
  process.exit(1);
}
const rest = log.slice(start + `\n## ${version}\n`.length);
const end = rest.search(/\n## /);
const body = (end < 0 ? rest : rest.slice(0, end)).trim();

console.log(`## 下载

- **bagscan_v${version}.eext**：嘉立创EDA 专业版扩展。在嘉立创EDA 里点“高级 → 扩展管理器 → 导入”。
- **bagscan-kicad_v${version}.zip**：KiCad 10 插件（Windows）。在 KiCad 里点“工具 → 扩展内容管理器 → 从文件安装…”，再在“设置 → 偏好设置 → 插件”里勾选“启用 KiCad API”（没勾选时工具栏上不会出现按钮）。
- **bagscan-kicad_v${version}.pcm-metadata.json**：提交到 KiCad 官方插件库（gitlab.com/kicad/addons/metadata）用的信息文件，普通用户不用下载。
- **BagScan 桌面版**：给用其他 EDA（Altium、PADS、Eagle、立创EDA 标准版等）的人：导入 Gerber + BOM + 坐标文件就能用，手机照样能连，不用装插件和助手。
  - Windows 10 / 11：**BagScan-Desktop-Setup.exe**
  - macOS 11 及以上（Apple 芯片和 Intel 都能用）：**BagScan-Desktop-macOS.dmg**。没有经过苹果公证，第一次打开如果被拦，到“系统设置 → 隐私与安全性”里点“仍要打开”，见 [macOS 安装说明](https://github.com/NingZiXi/BagScan/blob/main/desktop/MACOS.md)。
  - Linux（x86_64）：**BagScan-Desktop-Linux.AppImage**（加上可执行权限直接运行，能自动更新）或 **BagScan-Desktop-Linux.deb**（Debian、Ubuntu）。
- **latest.json**、**BagScan-Desktop-macOS.app.tar.gz** 和各个 **.sig** 文件：桌面版自动更新用的版本信息、更新包和签名，不用下载。
- **BagScan 助手**：用手机时需要（嘉立创扩展、KiCad 插件）。嘉立创扩展面板里点“连接手机”会给出对应系统的下载。
  - Windows：**BagScanHelper.exe**（KiCad 插件也要它）
  - macOS 12 及以上：**BagScanHelper-macOS.zip**，解压后双击 BagScan Helper 安装；没有经过苹果公证，被拦时到“系统设置 → 隐私与安全性”里点“仍要打开”
  - Linux（x86_64）：**BagScanHelper-Linux**，加上可执行权限后运行

## 更新内容

${body}`);
