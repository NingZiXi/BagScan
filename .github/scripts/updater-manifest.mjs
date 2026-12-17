// 用法：node updater-manifest.mjs 1.0.7 NingZiXi/BagScan out > out/latest.json
// 桌面版自动更新（Tauri 更新插件）读的 latest.json：版本号、更新说明、安装包下载地址和签名。
// 签名是 CI 用 TAURI_SIGNING_PRIVATE_KEY 构建时生成的 BagScan-Desktop-Setup.exe.sig；没有就报错——
// 发出去的版本缺了它，已经装了桌面版的人就收不到这次更新。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [version, repo, dir] = process.argv.slice(2);
if (!version || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !dir) {
  console.error('用法：node updater-manifest.mjs <版本号> <owner/repo> <产物目录>');
  process.exit(1);
}
const sigFile = join(dir, 'BagScan-Desktop-Setup.exe.sig');
if (!existsSync(sigFile)) {
  console.error(`没有 ${sigFile}：仓库 Secrets 里要有 TAURI_SIGNING_PRIVATE_KEY（桌面版自动更新的签名私钥）`);
  process.exit(1);
}
const signature = readFileSync(sigFile, 'utf8').trim();
if (!signature) {
  console.error('签名文件是空的');
  process.exit(1);
}

// 更新说明：CHANGELOG.md 里这个版本那一段（release-notes.mjs 已经核对过存在）
const log = readFileSync('plugins/jlceda/CHANGELOG.md', 'utf8').replace(/\r\n/g, '\n');
const head = `\n## ${version}\n`;
const start = log.indexOf(head);
const rest = start < 0 ? '' : log.slice(start + head.length);
const end = rest.search(/\n## /);
const notes = (end < 0 ? rest : rest.slice(0, end)).trim() || `BagScan ${version}`;

const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    // 带版本号的地址：新版本发布过程中，latest.json 和安装包始终对得上
    'windows-x86_64': { signature, url: `https://github.com/${repo}/releases/download/v${version}/BagScan-Desktop-Setup.exe` },
  },
};
console.log(JSON.stringify(manifest, null, 2));
