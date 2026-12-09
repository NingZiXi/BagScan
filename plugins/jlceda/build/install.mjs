// 把打好的 .eext 直接装进正在运行的嘉立创EDA专业版客户端，免去手动“扩展管理器 → 导入”。
//
// 用法：node build/install.mjs [包路径] [--reload]   （默认取 build/dist 里最新的 .eext）
//      --reload  装完刷新所有编辑器窗口立即生效（窗口里未保存的修改会丢）
//      LCEDA_EXE 环境变量可指定客户端路径（默认 D:\lceda-pro\lceda-pro.exe 或 PATH 里的 lceda-pro）
//
// 原理：客户端把扩展存在编辑器页面的 IndexedDB（User_<用户id>_v*）里：
//   extensionsIndex          一条索引（config / fileIndex / 开关）
//   extensionsObjectStorage  整包一条 + 包里每个文件一条（key = uuid|路径）
// 本脚本借客户端自带命令行的 invoke 在编辑器里执行一段代码，按同样格式替换这些记录，
// 原有的开关（启用、外部交互、顶部菜单等）保留。替换后需要刷新编辑器窗口才会加载新代码。
// 这不是官方接口，客户端升级后格式可能变化；脚本会先校验格式，不对就停下。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(here, 'dist');

function pickPackage() {
	const arg = process.argv.slice(2).find(a => !a.startsWith('--'));
	if (arg) return path.resolve(arg);
	const all = fs.readdirSync(distDir).filter(f => f.endsWith('.eext'))
		.map(f => ({ f, t: fs.statSync(path.join(distDir, f)).mtimeMs }))
		.sort((a, b) => b.t - a.t);
	if (!all.length) throw new Error(`build/dist 里没有 .eext，先运行 pnpm build`);
	return path.join(distDir, all[0].f);
}

function findExe() {
	if (process.env.LCEDA_EXE) return process.env.LCEDA_EXE;
	for (const p of ['D:\\lceda-pro\\lceda-pro.exe', 'C:\\Program Files\\lceda-pro\\lceda-pro.exe']) {
		if (fs.existsSync(p)) return p;
	}
	return 'lceda-pro';
}

function cli(exe, args) {
	const out = execFileSync(exe, args, { encoding: 'utf8', maxBuffer: 64 << 20 });
	const line = out.trim().split(/\r?\n/).reverse().find(l => l.startsWith('{'));
	const res = JSON.parse(line);
	if (!res.ok) throw new Error(JSON.stringify(res.error ?? res));
	return res.value;
}

const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.json': 'application/json', '.md': 'text/markdown', '.svg': 'image/svg+xml', '.css': 'text/css' };

const pkgPath = pickPackage();
const buf = fs.readFileSync(pkgPath);
const zip = await JSZip.loadAsync(buf);
const config = JSON.parse(await zip.file('extension.json').async('string'));

// 文件顺序与客户端导入时一致：压缩包顺序，缺的目录项补上
const files = [];
const seen = new Set();
const addDir = (p) => {
	const parts = p.split('/').slice(0, -1);
	for (let i = 1; i <= parts.length; i++) {
		const d = `${parts.slice(0, i).join('/')}/`;
		if (!seen.has(d)) { seen.add(d); files.push({ path: d, mime: 'application/octet-stream', b64: '' }); }
	}
};
for (const e of Object.values(zip.files)) {
	if (e.dir) { addDir(`${e.name}x`); continue; }
	addDir(e.name);
	if (seen.has(e.name)) continue;
	seen.add(e.name);
	files.push({ path: e.name, mime: MIME[path.extname(e.name).toLowerCase()] ?? 'application/octet-stream', b64: (await e.async('nodebuffer')).toString('base64') });
}

const payload = { uuid: config.uuid, config, files, pkg: buf.toString('base64'), size: buf.length };

// invoke 单次代码上限 1 MB：数据分块先存到编辑器页面的全局变量里，最后一次再拼起来安装
const slot = `__bagscanInstall_${process.pid}_${Date.now()}`;
const json = JSON.stringify(payload);
const CHUNK = 900_000;
const chunks = [];
for (let i = 0; i < json.length; i += CHUNK) chunks.push(json.slice(i, i + CHUNK));
const chunkCode = (i, s) => `(globalThis[${JSON.stringify(slot)}] ??= [])[${i}] = ${JSON.stringify(s)}; return ${i};`;

const body = `
const parts = globalThis[${JSON.stringify(slot)}];
delete globalThis[${JSON.stringify(slot)}];
if (!parts || parts.length !== ${chunks.length} || parts.some(p => typeof p !== 'string')) throw new Error('分块数据不完整');
const P = JSON.parse(parts.join(''));
const idb = globalThis.indexedDB;
const open = n => new Promise((res, rej) => { const r = idb.open(n); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const blob = (b64, type) => { const s = atob(b64); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a], type === undefined ? {} : { type }); };

const names = (await idb.databases()).map(d => d.name).filter(n => /^User_.+_v\\d+$/.test(n));
let db = null, old = null;
for (const n of names) {
  const d = await open(n);
  const ok = ['extensionsIndex', 'extensionsObjectStorage'].every(s => d.objectStoreNames.contains(s));
  const o = ok ? await req(d.transaction('extensionsIndex').objectStore('extensionsIndex').get(P.uuid)) : null;
  // 已装过的库优先；都没装过就用第一个合格的库
  if (ok && (o || !db) && !old) { if (db) db.close(); db = d; old = o ?? null; }
  else d.close();
}
if (!db) throw new Error('没找到客户端的扩展库（User_*_v* / extensionsIndex），客户端版本可能变了');
const st0 = db.transaction('extensionsObjectStorage').objectStore('extensionsObjectStorage');
if (st0.keyPath !== 'key' || !st0.indexNames.contains('uuid')) throw new Error('扩展库格式和预期不同，停止安装');

const flags = old ? { isEnable: old.isEnable, isAllowExternalInteractions: old.isAllowExternalInteractions, isAutoUpdate: old.isAutoUpdate, isOnlineSync: old.isOnlineSync, isShowAtHeaderMenu: old.isShowAtHeaderMenu, isInExtensionStore: old.isInExtensionStore }
  : { isEnable: true, isAllowExternalInteractions: false, isAutoUpdate: false, isOnlineSync: false, isShowAtHeaderMenu: true, isInExtensionStore: false };

const tx = db.transaction(['extensionsIndex', 'extensionsObjectStorage'], 'readwrite');
const st = tx.objectStore('extensionsObjectStorage');
const oldKeys = await req(st.index('uuid').getAllKeys(P.uuid));
for (const k of oldKeys) st.delete(k);
st.put({ key: P.uuid, uuid: P.uuid, path: '', source: blob(P.pkg) });
for (const f of P.files) st.put({ key: P.uuid + '|' + f.path, uuid: P.uuid, path: f.path, source: blob(f.b64, f.mime) });
tx.objectStore('extensionsIndex').put({ uuid: P.uuid, config: P.config, fileIndex: P.files.map(f => f.path), fileSize: P.size, installationTime: new Date(), ...flags });
await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
db.close();
return { db: db.name, from: old ? old.config.version : null, to: P.config.version, files: P.files.length, removed: oldKeys.length };
`;

const exe = findExe();
const sessions = cli(exe, ['session', 'list']).filter(s => s.status === 'alive');
if (!sessions.length) throw new Error('嘉立创EDA客户端没开，或没有打开的编辑器窗口');
const session = sessions[0].sessionId;
const tmp = path.join(os.tmpdir(), `bagscan-install-${process.pid}.js`);
try {
	chunks.forEach((c, i) => {
		fs.writeFileSync(tmp, chunkCode(i, c));
		cli(exe, ['invoke', '--session', session, '--code-file', tmp]);
	});
	fs.writeFileSync(tmp, body);
	const r = cli(exe, ['invoke', '--session', session, '--code-file', tmp, '--timeout', '120000']);
	console.log(`已安装 ${config.displayName} ${r.from ? `${r.from} → ` : ''}${r.to}（${r.files} 个文件，库 ${r.db}）`);
	if (process.argv.includes('--reload')) {
		fs.writeFileSync(tmp, 'setTimeout(() => globalThis.location.reload(), 300); return true;');
		for (const s of sessions) cli(exe, ['invoke', '--session', s.sessionId, '--code-file', tmp]);
		console.log(`已刷新 ${sessions.length} 个编辑器窗口，新版本已加载。`);
	}
	else {
		console.log('重启客户端（或加 --reload 让脚本刷新编辑器窗口，未保存的修改会丢）后生效。');
	}
}
finally {
	fs.rmSync(tmp, { force: true });
}
