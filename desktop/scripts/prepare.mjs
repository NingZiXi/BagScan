// 准备桌面版要打包的文件：
//   1. 构建网页（../app，pnpm build，输出 dist，含 OCR 模型和 onnxruntime wasm）
//   2. 复制 dist → stage/web
//   3. 复制 app/lan/{server,relay}.mjs → stage/lan（桌面版内置的 HTTP 服务 + 局域网中转，和助手 / pnpm lan 是同一套代码）
//   4. 图标：helper/bagscan.ico → build/icon.ico（打包用）、stage/icon.ico（窗口用）
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, '..');
const root = path.resolve(desktop, '..');
const appDir = path.join(root, 'app');
const stage = path.join(desktop, 'stage');

if (!process.argv.includes('--no-build')) {
  console.log('构建网页应用…');
  execSync('npx pnpm build', { cwd: appDir, stdio: 'inherit' });
}

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'lan'), { recursive: true });
fs.cpSync(path.join(appDir, 'dist'), path.join(stage, 'web'), { recursive: true });
for (const f of ['server.mjs', 'relay.mjs']) fs.copyFileSync(path.join(appDir, 'lan', f), path.join(stage, 'lan', f));
fs.mkdirSync(path.join(desktop, 'build'), { recursive: true });
fs.copyFileSync(path.join(root, 'helper', 'bagscan.ico'), path.join(desktop, 'build', 'icon.ico'));
fs.copyFileSync(path.join(root, 'helper', 'bagscan.ico'), path.join(stage, 'icon.ico'));
console.log('已准备好 stage/（网页 + 局域网中转）');
