#!/usr/bin/env node
// BagScan 局域网助手（开发用）：在电脑上托管 BagScan 网页，并让同一 Wi-Fi / 热点下的手机扫码上传照片。
// 用法：node lan/serve.mjs [网页目录，默认 ../dist] [--port 5190]
// 给用户用的是 Go 写的“BagScan 助手”（../helper，pnpm helper 打包进插件），装好后开机自动运行，不用这个脚本。
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lanAddresses } from './relay.mjs';
import { createLanServer } from './server.mjs';

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const port = portArg >= 0 ? Number(args[portArg + 1]) : 5190;
const dirArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');
const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(dirArg ?? join(here, '../dist'));

if (!existsSync(join(root, 'index.html'))) {
  console.error(`找不到网页：${root}\\index.html\n先在 app 目录运行 pnpm build，或用 pnpm lan（会先构建）。`);
  process.exit(1);
}

const server = createLanServer({
  port,
  readFile: (p) => {
    const file = normalize(join(root, p));
    if (!file.startsWith(root + sep)) return null;
    return existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
  },
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 被占用：可能已经开着一个局域网助手（或装好的 BagScan 助手在后台运行），或用 --port 换一个` : e);
  process.exit(1);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`\nBagScan 局域网助手（开发版）已启动\n`);
  console.log(`  电脑上打开：http://localhost:${port}/`);
  for (const ip of lanAddresses()) console.log(`  局域网地址：http://${ip.address}:${port}/   (${ip.name})`);
  console.log(`\n手机扫不开多半是 Windows 防火墙拦了 node.exe。给用户用的“BagScan 助手”安装时会自动放行，开发时请自行处理。`);
  console.log(`按 Ctrl+C 退出。\n`);
});
