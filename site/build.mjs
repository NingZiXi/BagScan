#!/usr/bin/env node
// 把推广页组装到 _site/：site/ 里的页面 + README 的动画 SVG + logo 和分享图。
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
// style.css、main.js 带上内容指纹，改了之后浏览器不会用旧缓存
let html = readFileSync(join(root, 'site/index.html'), 'utf8');
for (const f of ['style.css', 'main.js']) {
  const buf = readFileSync(join(root, 'site', f));
  const v = createHash('sha1').update(buf).digest('hex').slice(0, 8);
  html = html.replace(`"${f}"`, `"${f}?v=${v}"`);
  writeFileSync(join(out, f), buf);
}
writeFileSync(join(out, 'index.html'), html);
for (const f of ['hero.svg', 'phone.svg', 'banner.svg']) cpSync(join(root, 'docs/readme', f), join(assets, f));
cpSync(join(root, 'plugins/jlceda/images/logo.png'), join(assets, 'logo.png'));
cpSync(join(root, 'plugins/jlceda/images/banner.jpg'), join(assets, 'banner.jpg'));
console.log(`已生成 ${out}`);
