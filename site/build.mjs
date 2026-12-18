#!/usr/bin/env node
// 把网站组装到 _site/：site/ 里的页面 + logo 和分享图，并把最新版本的直接下载链接写进页面。
// 用法：node site/build.mjs（GitHub Pages 流水线也跑这个）
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');
const assets = join(out, 'assets');

rmSync(out, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });
// style.css、main.js、board.js 带上内容指纹，改了之后浏览器不会用旧缓存
let html = readFileSync(join(root, 'site/index.html'), 'utf8');
mkdirSync(join(out, 'board'), { recursive: true });
for (const f of ['style.css', 'main.js', 'scenes.js', 'board/board.js']) {
  const buf = readFileSync(join(root, 'site', f));
  const v = createHash('sha1').update(buf).digest('hex').slice(0, 8);
  html = html.replace(`"${f}"`, `"${f}?v=${v}"`);
  writeFileSync(join(out, f), buf);
}
// 最新版本写进页面：GitHub API 限流时（每个 IP 每小时 60 次）页面也有直接下载链接和版本号
const rel = await fetch('https://api.github.com/repos/NingZiXi/BagScan/releases/latest', {
  headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {},
})
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);
if (rel) {
  const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const ver = rel.tag_name;
  const date = (rel.published_at || '').slice(0, 10);
  const eext = rel.assets.find((a) => a.name.endsWith('.eext'));
  const exe = rel.assets.find((a) => a.name === 'BagScanHelper.exe');
  const desktop = {
    win: rel.assets.find((a) => a.name === 'BagScan-Desktop-Setup.exe'),
    mac: rel.assets.find((a) => a.name === 'BagScan-Desktop-macOS.dmg'),
    linux: rel.assets.find((a) => a.name === 'BagScan-Desktop-Linux.AppImage'),
    deb: rel.assets.find((a) => a.name === 'BagScan-Desktop-Linux.deb'),
  };
  const kicad = rel.assets.find((a) => /^bagscan-kicad_v.*\.zip$/.test(a.name));
  html = html.replaceAll('<span class="ver" data-version></span>', `<span class="ver" data-version>${ver}</span>`);
  if (eext) {
    html = html.replace(/(data-eext href=")[^"]*/g, `$1${eext.browser_download_url}`);
    html = html.replace(/(data-eext-meta>)[^<]*/, `$1${ver} · ${date} · ${mb(eext.size)}`);
  }
  if (exe) {
    html = html.replace(/(data-helper href=")[^"]*/, `$1${exe.browser_download_url}`);
  }
  if (kicad) {
    html = html.replace(/(data-kicad href=")[^"]*/, `$1${kicad.browser_download_url}`);
    html = html.replace(/(data-kicad-meta>)[^<]*/, `$1${ver} · KiCad 10 · Windows`);
  }
  for (const [os, a] of Object.entries(desktop)) {
    if (a) html = html.replace(new RegExp(`(data-desktop="${os}" href=")[^"]*`), `$1${a.browser_download_url}`);
  }
  if (desktop.win) html = html.replace(/(data-desktop-meta>)[^<]*/, `$1${ver} · Altium、PADS、Eagle 等`);
  if (desktop.win) html = html.replace(/(data-hero-desktop href=")[^"]*/, `$1${desktop.win.browser_download_url}`);
  console.log(`最新版本 ${ver}`);
} else {
  console.log('没取到最新版本，页面用“最新版本”链接');
}
// 桌面版还没发布过（最新 Release 里没有安装程序）时不显示下载项，免得点了 404
if (!rel?.assets?.some((a) => a.name === 'BagScan-Desktop-Setup.exe')) html = html.replace(/<!--desktop-->[\s\S]*?<!--\/desktop-->\s*/, '');
// macOS、Linux 版从 1.0.7 开始才有：最新 Release 里还没有时，先只显示 Windows 按钮，不显示这两个系统的说明
else if (!rel.assets.some((a) => a.name === 'BagScan-Desktop-macOS.dmg')) {
  html = html.replace(/\s*<a class="btn btn-light" data-desktop="(mac|linux)"[^>]*>[^<]*<\/a>/g, '').replace(/<span data-desktop-more>[\s\S]*?<\/span><\/p>/, '</p>');
  // 只有一个按钮时还是原来的样子：名字在左，“下载 .exe”在右
  html = html.replace('class="dl-item dl-multi"', 'class="dl-item"').replace(/(data-desktop="win"[^>]*>)Windows</, '$1下载 .exe<');
}
// 助手的 macOS、Linux 版也从 1.0.7 开始才有：还没有时只留 Windows，按钮还是“下载 .exe”
if (!rel?.assets?.some((a) => a.name === 'BagScanHelper-macOS.zip')) {
  html = html.replace(/\s*<a class="btn btn-light" data-helper-os="(mac|linux)"[^>]*>[^<]*<\/a>/g, '').replace(/(data-helper href="[^"]*">)Windows</, '$1下载 .exe<');
  html = html.replace(/(data-helper-meta>)[^<]*/, '$1Windows · 用手机时需要');
} else html = html.replace(/<div class="dl-item">(\s*<div class="dl-name"><b>BagScan 助手)/, '<div class="dl-item dl-multi">$1');
// 介绍和常见问题里两种说法：发布过 macOS、Linux 版的留 <!--mac-->，还没发布的留 <!--nomac-->（“下个版本推出”）
const hasMac = !!rel?.assets?.some((a) => a.name === 'BagScan-Desktop-macOS.dmg');
html = html.replace(hasMac ? /<!--nomac-->[\s\S]*?<!--\/nomac-->/g : /<!--mac-->[\s\S]*?<!--\/mac-->/g, '').replace(/<!--\/?(no)?mac-->/g, '');
writeFileSync(join(out, 'index.html'), html);
cpSync(join(root, 'plugins/jlceda/images/logo.png'), join(assets, 'logo.png'));
cpSync(join(root, 'plugins/jlceda/images/banner.jpg'), join(assets, 'banner.jpg'));
console.log(`已生成 ${out}`);
