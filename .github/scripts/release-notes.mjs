// 用法：node release-notes.mjs 1.1.0
// 核对版本号和 extension.json 一致，输出 Release 说明：下载说明 + CHANGELOG.md 里这个版本那一段。
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const ext = JSON.parse(readFileSync('plugins/jlceda/extension.json', 'utf8')).version;
if (version !== ext) {
  console.error(`标签版本 ${version} 和 extension.json 里的 ${ext} 不一致`);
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
- **BagScanHelper.exe**：BagScan 助手（Windows），用手机时需要。扩展面板里也能直接下载。

## 更新内容

${body}`);
