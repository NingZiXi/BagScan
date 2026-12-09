#!/usr/bin/env node
// 打包“BagScan 助手”（Go 写的，源码在 ../helper）：
//   1. 把构建好的网页（dist，不含 OCR 模型）复制到 helper/web，编进 exe
//   2. go build 成 Windows 图形子系统程序（运行时没有命令行窗口）
//   3. 用 windres 把图标（helper/bagscan.ico）和版本信息编成 rsrc_windows_amd64.syso，go build 会自动带上；没装 windres 就沿用上次生成的
//   4. 输出到 ../plugins/jlceda/helper/BagScanHelper.exe —— 随插件一起打包，面板里“下载 BagScan 助手”就是保存这个文件
// 用法：pnpm helper（会先 vite build）。需要装 Go（https://go.dev/dl/）。
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const app = resolve(here, '..');
const dist = join(app, 'dist');
const src = resolve(app, '../helper');
const web = join(src, 'web');
const outDir = resolve(app, '../plugins/jlceda/helper');
const out = join(outDir, 'BagScanHelper.exe');
const version = JSON.parse(readFileSync(resolve(app, '../plugins/jlceda/extension.json'), 'utf8')).version;

if (!existsSync(join(dist, 'index.html'))) throw new Error('dist 里没有 index.html，先 pnpm build');

rmSync(web, { recursive: true, force: true });
cpSync(dist, web, {
  recursive: true,
  filter: (f) => !f.startsWith(join(dist, 'ocr') + sep) && f !== join(dist, 'ocr'),
});

const goCandidates = ['go', 'C:\\Program Files\\Go\\bin\\go.exe'];
const go = goCandidates.find((g) => {
  try {
    execFileSync(g, ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});
if (!go) throw new Error('没找到 Go，先安装：https://go.dev/dl/');

// 图标 + 文件属性里的版本信息（产品名、作者、版本号）
const syso = join(src, 'rsrc_windows_amd64.syso');
const windres = ['windres', 'D:/MinGW/mingw64/bin/windres.exe'].find((w) => {
  try {
    execFileSync(w, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});
if (windres) {
  const v = [...version.split('.').map(Number), 0, 0, 0].slice(0, 4);
  const rc = join(src, 'rsrc.rc');
  writeFileSync(
    rc,
    `#pragma code_page(65001)
1 ICON "bagscan.ico"
1 VERSIONINFO
FILEVERSION ${v.join(',')}
PRODUCTVERSION ${v.join(',')}
FILEOS 0x40004
FILETYPE 0x1
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "080404B0"
    BEGIN
      VALUE "CompanyName", "宁子希"
      VALUE "FileDescription", "BagScan 助手"
      VALUE "FileVersion", "${version}"
      VALUE "InternalName", "BagScanHelper"
      VALUE "LegalCopyright", "Apache-2.0 · 宁子希"
      VALUE "OriginalFilename", "BagScanHelper.exe"
      VALUE "ProductName", "BagScan 料袋助手"
      VALUE "ProductVersion", "${version}"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x804, 1200
  END
END
`,
  );
  // 不走 gcc 预处理（有的 MinGW 里 gcc 是坏的，rc 里也没用到宏）；cat 用 Git 自带的
  execFileSync(windres, ['--preprocessor=cat', '-c', '65001', '-O', 'coff', '-F', 'pe-x86-64', '-i', 'rsrc.rc', '-o', syso], {
    cwd: src,
    stdio: 'inherit',
    env: { ...process.env, PATH: `${process.env.PATH};C:/Program Files/Git/usr/bin` },
  });
  rmSync(rc);
} else if (existsSync(syso)) console.warn('没找到 windres，沿用上次生成的图标和版本信息（版本号可能是旧的）');
else console.warn('没找到 windres（MinGW），助手 exe 将没有图标');

mkdirSync(outDir, { recursive: true });
execFileSync(go, ['build', '-trimpath', '-ldflags', `-H=windowsgui -s -w -X main.version=${version}`, '-o', out, '.'], {
  cwd: src,
  stdio: 'inherit',
  env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' },
});

console.log(`\n已生成 ${out}（${(statSync(out).size / 1024 / 1024).toFixed(1)} MB，版本 ${version}）`);
