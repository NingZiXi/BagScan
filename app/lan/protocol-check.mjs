#!/usr/bin/env node
// 手机中转接口的黑盒测试：同一套检查跑三份实现，保证它们行为一致（接口说明见 docs/phone-protocol.md）。
//   node  —— app/lan/relay.mjs（开发服务器、pnpm lan 用）
//   go    —— helper/（嘉立创、KiCad 插件用的 BagScan 助手）
//   rust  —— desktop/relay（桌面版）
// 用法：node lan/protocol-check.mjs [node] [go] [rust]，不写就三个都跑；没装 Go / Rust 的跳过。
// 用测试端口 5294 / 5297 / 5298，不碰正式助手的 5190 和桌面版的 5191。
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createLanServer } from './server.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const exe = process.platform === 'win32' ? '.exe' : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 测试用的网页：首页和一个带 hash 的资源
const webDir = mkdtempSync(join(tmpdir(), 'bagscan-proto-'));
mkdirSync(join(webDir, 'assets'));
writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>t</title>');
writeFileSync(join(webDir, 'assets', 'a.js'), 'export{}');

function have(cmd, args = ['--version']) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** 启动一份实现，返回 { base, stop }；装不了返回 null */
const impls = {
  async node() {
    const port = 5297;
    const { readFileSync } = await import('node:fs');
    const server = createLanServer({
      port,
      readFile: (p) => {
        try {
          return readFileSync(join(webDir, p));
        } catch {
          return null;
        }
      },
    });
    await new Promise((r) => server.listen(port, '0.0.0.0', r));
    return { port, web: true, stop: () => new Promise((r) => server.close(r)) };
  },
  async go() {
    const cargo = 'go';
    if (!have(cargo, ['version'])) return null;
    if (!existsSync(join(root, 'helper/web/index.html'))) return null; // 助手要把网页编进去：先 pnpm helper 或手动复制 dist
    const bin = join(webDir, `helper${exe}`);
    execFileSync('go', ['build', '-o', bin, '.'], { cwd: join(root, 'helper'), stdio: 'inherit' });
    return startProc(5298, bin, ['--run', '--keep', '--port', '5298'], false);
  },
  async rust() {
    const cargo = process.env.CARGO ?? 'cargo';
    if (!have(cargo)) return null;
    execFileSync(cargo, ['build', '-p', 'bagscan-relay'], { cwd: join(root, 'desktop'), stdio: 'inherit' });
    return startProc(5294, join(root, `desktop/target/debug/bagscan-relay${exe}`), ['--port', '5294', '--dir', webDir], true);
  },
};

async function startProc(port, bin, args, web) {
  const p = spawn(bin, args, { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/lan/info`);
      if (r.ok) return { port, web, stop: async () => p.kill() };
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  p.kill();
  throw new Error(`${bin} 没在 ${port} 上启动`);
}

async function suite(name, { port, web }) {
  const base = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${base}/api/lan/info`)).json();
  const k = info.key;
  const u = (route, q = {}) => `${base}/api/lan/${route}?${new URLSearchParams({ k, ...q })}`;
  const j = async (r) => {
    const body = await r.json();
    return { status: r.status, body, headers: r.headers };
  };
  const cases = [];
  const it = (title, fn) => cases.push([title, fn]);

  it('OPTIONS 预检：204 + 允许跨域、私有网络', async () => {
    const r = await fetch(`${base}/api/lan/upload`, { method: 'OPTIONS' });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(r.headers.get('access-control-allow-private-network'), 'true');
    assert.match(r.headers.get('access-control-allow-methods') ?? '', /PUT/);
  });

  it('info：本机可查，返回口令、端口、网卡；手机没来过 phoneAgo 为 null', async () => {
    assert.equal(typeof k, 'string');
    assert.ok(k.length >= 12);
    assert.equal(info.port, port);
    assert.ok(Array.isArray(info.ips));
    for (const ip of info.ips) assert.match(ip.address, /^\d+\.\d+\.\d+\.\d+$/);
    assert.equal(info.phoneAgo, null);
    assert.ok('diag' in info);
  });

  it('口令不对：403 + code bad-key', async () => {
    const r = await j(await fetch(`${base}/api/lan/ping?k=nope`));
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'bad-key');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
  });

  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5]);
  it('upload → inbox → file：字节、类型、任务、文件名原样回来', async () => {
    const up = await j(await fetch(u('upload', { task: 't1', name: 'a.png' }), { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } }));
    assert.equal(up.status, 200);
    assert.equal(up.body.seq, 1);
    assert.equal(up.body.pcOnline, true);
    const list = (await j(await fetch(u('inbox', { after: '0' })))).body;
    assert.equal(list.length, 1);
    assert.deepEqual({ ...list[0], time: 0 }, { seq: 1, task: 't1', name: 'a.png', type: 'image/png', size: png.length, time: 0 });
    assert.ok(Math.abs(list[0].time - Date.now()) < 60_000);
    const f = await fetch(u('file', { seq: '1' }));
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'image/png');
    assert.deepEqual(new Uint8Array(await f.arrayBuffer()), png);
  });

  it('upload：没给文件名、类型时用默认值；空文件 400', async () => {
    const up = await j(await fetch(u('upload'), { method: 'POST', body: png }));
    assert.equal(up.body.seq, 2);
    const list = (await j(await fetch(u('inbox', { after: '1' })))).body;
    assert.equal(list[0].name, 'phone-2.jpg');
    assert.equal(list[0].task, '');
    const empty = await fetch(u('upload'), { method: 'POST', body: new Uint8Array() });
    assert.equal(empty.status, 400);
  });

  it('inbox 带 wait：有新上传立刻回', async () => {
    const t0 = Date.now();
    const pending = fetch(u('inbox', { after: '2', wait: '5000' })).then(j);
    await sleep(300);
    await fetch(u('upload', { name: 'b.jpg' }), { method: 'POST', body: png, headers: { 'Content-Type': 'image/jpeg' } });
    const r = await pending;
    assert.equal(r.body.length, 1);
    assert.equal(r.body[0].seq, 3);
    assert.ok(Date.now() - t0 < 3000, `等了 ${Date.now() - t0}ms`);
  });

  it('inbox 带 wait：没有新的就等到超时，回空列表', async () => {
    const t0 = Date.now();
    const r = await j(await fetch(u('inbox', { after: '3', wait: '400' })));
    assert.deepEqual(r.body, []);
    assert.ok(Date.now() - t0 >= 350, `只等了 ${Date.now() - t0}ms`);
  });

  it('ack 之后照片没了：file 404，inbox 里也没有', async () => {
    assert.equal((await j(await fetch(u('ack', { seq: '1' }), { method: 'POST' }))).body.ok, true);
    assert.equal((await fetch(u('file', { seq: '1' }))).status, 404);
    const list = (await j(await fetch(u('inbox', { after: '0' })))).body;
    assert.deepEqual(
      list.map((x) => x.seq),
      [2, 3],
    );
  });

  it('tasks：默认 []，写了能读回；ETag 没变回 304；不是 JSON 400', async () => {
    const a = await fetch(u('tasks'));
    assert.deepEqual(await a.json(), []);
    const tag = a.headers.get('etag');
    assert.ok(tag);
    assert.equal((await fetch(u('tasks'), { headers: { 'If-None-Match': tag } })).status, 304);
    const tasks = [{ id: 'x', title: 'C1' }, { id: 'y', title: 'C2' }];
    const put = await j(await fetch(u('tasks'), { method: 'PUT', body: JSON.stringify(tasks) }));
    assert.equal(put.body.ok, true);
    const b = await fetch(u('tasks'), { headers: { 'If-None-Match': tag } });
    assert.equal(b.status, 200);
    assert.deepEqual(await b.json(), tasks);
    assert.notEqual(b.headers.get('etag'), tag);
    assert.equal((await fetch(u('tasks'), { method: 'PUT', body: '{oops' })).status, 400);
  });

  it('previews：默认 {}，写了能读回', async () => {
    assert.deepEqual(await (await fetch(u('previews'))).json(), {});
    const p = { a: { name: 'x.jpg', url: 'data:,', w: 1, h: 1, bags: [] } };
    assert.equal((await fetch(u('previews'), { method: 'PUT', body: JSON.stringify(p) })).status, 200);
    assert.deepEqual(await (await fetch(u('previews'))).json(), p);
  });

  it('state：没写过读到 null；写了能读回；大的 gzip；名字只能小写字母', async () => {
    assert.equal(await (await fetch(u('state', { name: 'solder' }))).json(), null);
    const big = { list: Array.from({ length: 300 }, (_, i) => ({ ref: `R${i}`, x: i })) };
    assert.equal((await fetch(u('state', { name: 'board' }), { method: 'PUT', body: JSON.stringify(big) })).status, 200);
    const r = await fetch(u('state', { name: 'board' }), { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(r.headers.get('content-encoding'), 'gzip');
    assert.deepEqual(await r.json(), big);
    assert.equal((await fetch(u('state', { name: 'Bad1' }))).status, 400);
    assert.equal((await fetch(u('state', { name: '' }))).status, 400);
    assert.equal((await fetch(u('state', { name: 'board' }), { method: 'PUT', body: 'nope' })).status, 400);
  });

  it('changes：内容一变就回新的 ver；写入一样的内容不算变化', async () => {
    const v0 = (await j(await fetch(u('changes', { after: '-1' })))).body.ver;
    assert.equal(typeof v0, 'number');
    const t0 = Date.now();
    const pending = fetch(u('changes', { after: String(v0), wait: '5000' })).then(j);
    await sleep(300);
    await fetch(u('state', { name: 'solder' }), { method: 'PUT', body: '{"ref":"C1"}' });
    const v1 = (await pending).body.ver;
    assert.ok(v1 > v0);
    assert.ok(Date.now() - t0 < 3000);
    await fetch(u('state', { name: 'solder' }), { method: 'PUT', body: '{"ref":"C1"}' });
    const t1 = Date.now();
    const same = (await j(await fetch(u('changes', { after: String(v1), wait: '400' })))).body.ver;
    assert.equal(same, v1);
    assert.ok(Date.now() - t1 >= 350);
  });

  it('note → notes：按序号取新的，没给的字段不出现', async () => {
    await fetch(u('note'), { method: 'POST', body: JSON.stringify({ seq: 2, text: '认出 C1525', tone: 'ok' }) });
    await fetch(u('note'), { method: 'POST', body: JSON.stringify({ text: '没认出' }) });
    const all = (await j(await fetch(u('notes', { after: '0' })))).body;
    assert.equal(all.length, 2);
    assert.deepEqual({ ...all[0], time: 0 }, { n: 1, seq: 2, text: '认出 C1525', tone: 'ok', time: 0 });
    assert.ok(!('seq' in all[1]) && !('tone' in all[1]));
    assert.deepEqual(
      (await j(await fetch(u('notes', { after: '1' })))).body.map((x) => x.n),
      [2],
    );
  });

  it('ping：电脑在线、待取照片数；手机（非本机地址）来过之后 info 里有 phoneAgo', async () => {
    const p = (await j(await fetch(u('ping')))).body;
    assert.deepEqual(p, { pcOnline: true, pending: 2 });
    const lan = info.ips.find((x) => !/^127\./.test(x.address));
    if (!lan) return; // 没有局域网地址（没联网的 CI）就不测这条
    const r = await fetch(`http://${lan.address}:${port}/api/lan/ping?k=${k}`).catch(() => null);
    if (!r?.ok) return; // 本机访问自己的局域网地址被拦了
    const again = await (await fetch(`${base}/api/lan/info`)).json();
    assert.equal(typeof again.phoneAgo, 'number');
    assert.ok(again.phoneAgo >= 0 && again.phoneAgo < 10_000);
    // 局域网地址不能查口令
    assert.equal((await fetch(`http://${lan.address}:${port}/api/lan/info`)).status, 403);
  });

  it('不认识的接口 404（不会落到网页上）', async () => {
    const r = await fetch(u('nope'));
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type') ?? '', /json/);
  });

  if (web)
    it('网页：首页、资源长缓存、找不到的路径回首页', async () => {
      const home = await fetch(`${base}/`);
      assert.match(home.headers.get('content-type') ?? '', /text\/html/);
      assert.equal(home.headers.get('cache-control'), 'no-cache');
      const js = await fetch(`${base}/assets/a.js`);
      assert.match(js.headers.get('content-type') ?? '', /javascript/);
      assert.match(js.headers.get('cache-control') ?? '', /immutable/);
      const spa = await fetch(`${base}/phone/whatever`);
      assert.match(await spa.text(), /<title>t<\/title>/);
    });

  let fail = 0;
  for (const [title, fn] of cases) {
    try {
      await fn();
      console.log(`  ✓ ${title}`);
    } catch (e) {
      fail++;
      console.log(`  ✗ ${title}\n    ${String(e?.message ?? e).split('\n').join('\n    ')}`);
    }
  }
  console.log(`${name}: ${cases.length - fail}/${cases.length} 通过\n`);
  return fail;
}

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(impls);
let failed = 0;
for (const name of want) {
  console.log(`[${name}]`);
  const h = await impls[name]().catch((e) => {
    console.log(`  启动失败：${e.message}`);
    failed++;
    return undefined;
  });
  if (h === null) {
    console.log('  跳过：没装对应工具链\n');
    continue;
  }
  if (!h) continue;
  try {
    failed += await suite(name, h);
  } finally {
    await h.stop();
  }
}
process.exit(failed ? 1 : 0);
