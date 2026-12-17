// 用法：node updater-manifest.mjs 1.0.7 NingZiXi/BagScan out > out/latest.json
// 桌面版自动更新（Tauri 更新插件）读的 latest.json：版本号、更新说明、每个系统的更新包下载地址和签名。
// 签名是 CI 用 TAURI_SIGNING_PRIVATE_KEY 构建时生成的 .sig；缺了哪个系统的就报错——
// 发出去的版本缺了它，那个系统上已经装了桌面版的人就收不到这次更新。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [version, repo, dir] = process.argv.slice(2);
if (!version || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !dir) {
  console.error('用法：node updater-manifest.mjs <版本号> <owner/repo> <产物目录>');
  process.exit(1);
}

// 每个系统更新时下载的文件（Windows 是安装程序；macOS 是压缩过的 .app，通用包，两种芯片同一个；Linux 是 AppImage）
const FILES = {
  'windows-x86_64': 'BagScan-Desktop-Setup.exe',
  'darwin-aarch64': 'BagScan-Desktop-macOS.app.tar.gz',
  'darwin-x86_64': 'BagScan-Desktop-macOS.app.tar.gz',
  'linux-x86_64': 'BagScan-Desktop-Linux.AppImage',
};

const platforms = {};
for (const [platform, file] of Object.entries(FILES)) {
  const sigFile = join(dir, `${file}.sig`);
  if (!existsSync(sigFile)) {
    console.error(`没有 ${sigFile}：仓库 Secrets 里要有 TAURI_SIGNING_PRIVATE_KEY（桌面版自动更新的签名私钥），三个系统的桌面版也都要构建成功`);
    process.exit(1);
  }
  const signature = readFileSync(sigFile, 'utf8').trim();
  if (!signature) {
    console.error(`${sigFile} 是空的`);
    process.exit(1);
  }
  // 带版本号的地址：新版本发布过程中，latest.json 和更新包始终对得上
  platforms[platform] = { signature, url: `https://github.com/${repo}/releases/download/v${version}/${file}` };
}

// 更新说明：CHANGELOG.md 里这个版本那一段（release-notes.mjs 已经核对过存在）
const log = readFileSync('plugins/jlceda/CHANGELOG.md', 'utf8').replace(/\r\n/g, '\n');
const head = `\n## ${version}\n`;
const start = log.indexOf(head);
const rest = start < 0 ? '' : log.slice(start + head.length);
const end = rest.search(/\n## /);
const notes = (end < 0 ? rest : rest.slice(0, end)).trim() || `BagScan ${version}`;

console.log(JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
