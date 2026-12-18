#!/usr/bin/env node
// 打包“BagScan 助手”（Go 写的，源码在 ../helper）：
//   1. 把构建好的网页（dist，不含 OCR 模型）复制到 helper/web，编进 exe
//   2. go build 成 Windows 图形子系统程序（运行时没有命令行窗口）
//   3. 用 windres 把图标（helper/bagscan.ico）和版本信息编成 rsrc_windows_amd64.syso，go build 会自动带上；没装 windres 就沿用上次生成的
//   4. 输出到 ../plugins/jlceda/helper/BagScanHelper.exe —— 随插件一起打包，面板里“下载 BagScan 助手”就是保存这个文件
// 用法：pnpm helper（会先 vite build）。需要装 Go（https://go.dev/dl/）。
//
// macOS、Linux 版（不随插件打包，发布时单独上传，插件里给下载链接）：先 vite build，再
//   node lan/build-helper.mjs --os linux  --out <目录>   → <目录>/BagScanHelper-Linux（x86_64 程序文件）
//   node lan/build-helper.mjs --os darwin --out <目录>   → <目录>/BagScanHelper-macOS.zip（BagScan Helper.app，通用包，临时签名）
//     macOS 版要在 Mac 上打（合并两种芯片要 lipo，签名要 codesign）
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const targetOs = arg('--os') ?? 'windows';
if (!['windows', 'darwin', 'linux'].includes(targetOs)) throw new Error(`--os 只能是 windows、darwin、linux：${targetOs}`);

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

if (targetOs !== 'windows') {
  const outDir = resolve(arg('--out') ?? join(app, 'dist-helper'));
  mkdirSync(outDir, { recursive: true });
  const build = (goarch, out) =>
    execFileSync(go, ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${version}`, '-o', out, '.'], {
      cwd: src,
      stdio: 'inherit',
      env: { ...process.env, GOOS: targetOs, GOARCH: goarch, CGO_ENABLED: '0' },
    });
  let out;
  if (targetOs === 'linux') {
    out = join(outDir, 'BagScanHelper-Linux');
    build('amd64', out);
    chmodSync(out, 0o755);
  } else {
    // BagScan Helper.app：两种芯片合成一个程序；Info.plist 登记 bagscan:// 链接，不在程序坞显示（LSUIElement）
    const work = join(outDir, 'helper-macos');
    const bundle = join(work, 'BagScan Helper.app');
    rmSync(work, { recursive: true, force: true });
    mkdirSync(join(bundle, 'Contents/MacOS'), { recursive: true });
    mkdirSync(join(bundle, 'Contents/Resources'), { recursive: true });
    build('arm64', join(work, 'arm64'));
    build('amd64', join(work, 'amd64'));
    execFileSync('lipo', ['-create', '-output', join(bundle, 'Contents/MacOS/BagScanHelper'), join(work, 'arm64'), join(work, 'amd64')], { stdio: 'inherit' });
    cpSync(resolve(app, '../desktop/src-tauri/icons/icon.icns'), join(bundle, 'Contents/Resources/icon.icns'));
    writeFileSync(
      join(bundle, 'Contents/Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.ningzixi.bagscan.helper</string>
  <key>CFBundleName</key><string>BagScan Helper</string>
  <key>CFBundleDisplayName</key><string>BagScan Helper</string>
  <key>CFBundleExecutable</key><string>BagScanHelper</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHumanReadableCopyright</key><string>Apache-2.0 · 宁子希</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>com.ningzixi.bagscan</string>
      <key>CFBundleURLSchemes</key><array><string>bagscan</string></array>
    </dict>
  </array>
</dict>
</plist>
`,
    );
    // 临时（ad-hoc）签名：没有它 Apple 芯片上打不开、下载后提示“已损坏”
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
    execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', bundle], { stdio: 'inherit' });
    out = join(outDir, 'BagScanHelper-macOS.zip');
    rmSync(out, { force: true });
    execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, out], { stdio: 'inherit' });
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`
已生成 ${out}（${(statSync(out).size / 1024 / 1024).toFixed(1)} MB，版本 ${version}）`);
  process.exit(0);
}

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
