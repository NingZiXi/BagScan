// 局域网中转：手机扫码打开电脑上的页面拍照上传，电脑上的 BagScan 页面轮询取走照片去识别。
// 只用 Node 自带模块；开发服务器（vite 插件）和独立脚本（lan/serve.mjs）共用。
// 给用户的 BagScan 助手是 Go 写的（../helper/relay.go），实现同一套接口：改这里的接口时两边一起改。
//
// 接口都在 /api/lan/ 下：
//   GET  info                     （只限本机）{ key, port, ips, phoneAgo, diag }，key 是本次启动随机生成的口令，二维码里带给手机；
//                                 phoneAgo 是手机上次来访距今毫秒数（没来过为 null），diag 是助手自检结果（Wi-Fi 名称、防火墙规则）
//   以下都要带 ?k=<key>：
//   POST upload?task=&name=      （手机）请求体是图片原始字节
//   GET  inbox?after=<seq>       （电脑）新收到的照片列表；带 wait=<ms> 时没有新的就等到有新上传再回
//   GET  changes?after=<ver>&wait=<ms>  等到共享内容有变化再回 { ver }（最多 25 秒），手机靠它一有变化就去取
//   GET  file?seq=<seq>          （电脑）照片字节
//   POST ack?seq=<seq>           （电脑）处理完了再删（电脑页面中途刷新不会丢照片）
//   PUT  tasks                   （电脑）待补拍的标签列表 [{id,title,hint,thumb}]
//   GET  tasks                   （手机）
//   PUT  previews                （电脑）有待补拍标签的整张照片预览 {照片id: {url,w,h,name,bags,unread}}
//   GET  previews                （手机）
//   POST note                    （电脑）{seq?, text, tone?} 识别结果回给手机
//   GET  notes?after=<n>         （手机）
//   GET  ping                    （手机）电脑页面最近是否在线；也用来记下手机来过
//   PUT/GET state?name=          通用的小块共享状态（电脑写，手机读），name 只能是小写字母；没写过时读到 null
//                                扫码焊接用：solder（当前扫到的料和位号）、board（板子和板图）
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { networkInterfaces } from 'node:os';

const MAX_UPLOAD = 40 * 1024 * 1024;
const VIRTUAL = /vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|bluetooth|teredo|isatap/i;

/** 本机的局域网 IPv4，常见热点网段和真实网卡排前面 */
export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      // 169.254 是没拿到地址的网卡，手机连不过来
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      let score = 0;
      if (VIRTUAL.test(name)) score -= 10;
      if (/^192\.168\.137\./.test(a.address)) score += 3; // Windows 移动热点
      if (/^172\.20\.10\./.test(a.address)) score += 3; // iPhone 热点
      if (/^192\.168\./.test(a.address)) score += 2;
      if (/^10\./.test(a.address)) score += 1;
      if (/wi-?fi|wlan|无线/i.test(name)) score += 1;
      out.push({ address: a.address, name, score });
    }
  }
  return out.sort((a, b) => b.score - a.score).map(({ address, name }) => ({ address, name }));
}

const isLoopback = (req) => {
  const a = req.socket.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
};

/**
 * @param {{ port: () => number, diag?: () => Record<string, unknown> }} opts
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next?: () => void) => void}
 */
export function createLanRelay(opts) {
  const key = randomBytes(9).toString('base64url');
  /** @type {Map<number, {seq:number, task:string, name:string, type:string, buf:Buffer, time:number}>} */
  const inbox = new Map();
  let seq = 0;
  /**
   * 手机反复轮询的 JSON（state / tasks / previews）：带内容哈希做 ETag，没变就回 304；
   * 大的用 gzip（板图 2.8MB → 0.5MB）。压缩结果和哈希在写入时算一次。
   */
  const blob = (buf) => ({ raw: buf, gz: buf.length > 1024 ? gzipSync(buf, { level: 1 }) : null, tag: `"${createHash('sha1').update(buf).digest('base64url').slice(0, 16)}"` });
  let tasks = blob(Buffer.from('[]'));
  let previews = blob(Buffer.from('{}'));
  /** @type {Map<string, ReturnType<typeof blob>>} */
  const state = new Map();
  const NULL = blob(Buffer.from('null'));
  /** @type {{n:number, seq?:number, text:string, tone?:string, time:number}[]} */
  const notes = [];
  let noteN = 0;
  let pcSeen = 0;
  let phoneSeen = 0;
  /** 共享内容（state / tasks / previews / notes / 新上传）每变一次加 1，叫醒在等的请求 */
  let ver = 0;
  /** @type {Set<() => void>} */
  const waiters = new Set();
  const bump = () => {
    ver++;
    const ws = [...waiters];
    waiters.clear();
    ws.forEach((w) => w());
  };
  /**
   * 反复检查 ready，没好就等到内容变化、超时或客户端断开；resolve(false) 表示客户端已经走了
   * @param {import('node:http').ServerResponse} res
   * @param {string | null} waitMs
   * @param {() => boolean} ready
   * @returns {Promise<boolean>}
   */
  const waitFor = (res, waitMs, ready) =>
    new Promise((resolve) => {
      const deadline = Date.now() + Math.min(Math.max(Number(waitMs) || 0, 0), 25_000);
      const check = () => {
        const left = deadline - Date.now();
        if (ready() || left <= 0) return resolve(true);
        const done = () => {
          clearTimeout(timer);
          waiters.delete(wake);
          res.off('close', gone);
        };
        const wake = () => (done(), check());
        const gone = () => (done(), resolve(false));
        const timer = setTimeout(wake, left);
        waiters.add(wake);
        res.once('close', gone);
      };
      check();
    });

  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.statusCode = code;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const sendBlob = (req, res, b) => {
    res.setHeader('ETag', b.tag);
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === b.tag) {
      res.statusCode = 304;
      res.setHeader('Cache-Control', 'no-cache');
      return res.end();
    }
    if (b.gz && /gzip/.test(String(req.headers['accept-encoding'] ?? ''))) {
      res.setHeader('Content-Encoding', 'gzip');
      return send(res, 200, b.gz);
    }
    return send(res, 200, b.raw);
  };
  const readBody = (req, limit) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let n = 0;
      req.on('data', (c) => {
        n += c.length;
        if (n > limit) {
          reject(new Error('文件太大'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

  return async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (!url.pathname.startsWith('/api/lan/')) return next ? next() : send(res, 404, { error: 'not found' });
    // 嘉立创面板等其他来源的页面也要能访问本机中转
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const route = url.pathname.slice('/api/lan/'.length);
    try {
      if (route === 'info') {
        if (!isLoopback(req)) return send(res, 403, { error: '只能在电脑本机查询' });
        pcSeen = Date.now();
        const info = {
          key,
          port: opts.port(),
          ips: lanAddresses(),
          phoneAgo: phoneSeen ? Date.now() - phoneSeen : null,
          diag: opts.diag?.() ?? null,
        };
        // 桌面版：另外开了一个 HTTPS 端口给手机（实时扫码要安全环境，带本地证书）
        if (opts.httpsPort) info.httpsPort = typeof opts.httpsPort === 'function' ? opts.httpsPort() : opts.httpsPort;
        return send(res, 200, info);
      }
      if (url.searchParams.get('k') !== key)
        return send(res, 403, {
          error: '口令不对：电脑上的助手重启过，请重新扫电脑上的二维码',
          code: 'bad-key',
        });

      if (route === 'upload' && req.method === 'POST') {
        const buf = await readBody(req, MAX_UPLOAD);
        if (!buf.length) return send(res, 400, { error: '空文件' });
        const item = {
          seq: ++seq,
          task: url.searchParams.get('task') ?? '',
          name: url.searchParams.get('name') || `phone-${seq}.jpg`,
          type: req.headers['content-type'] || 'image/jpeg',
          buf,
          time: Date.now(),
        };
        inbox.set(item.seq, item);
        bump();
        return send(res, 200, {
          seq: item.seq,
          pcOnline: Date.now() - pcSeen < 10_000,
        });
      }
      if (route === 'inbox') {
        const after = Number(url.searchParams.get('after') ?? 0);
        const alive = await waitFor(res, url.searchParams.get('wait'), () => {
          pcSeen = Date.now();
          return [...inbox.keys()].some((s) => s > after);
        });
        if (!alive) return;
        return send(
          res,
          200,
          [...inbox.values()]
            .filter((x) => x.seq > after)
            .map(({ seq, task, name, type, buf, time }) => ({
              seq,
              task,
              name,
              type,
              size: buf.length,
              time,
            })),
        );
      }
      if (route === 'file') {
        const item = inbox.get(Number(url.searchParams.get('seq')));
        if (!item) return send(res, 404, { error: '没有这张照片（可能已被取走）' });
        return send(res, 200, item.buf, item.type);
      }
      if (route === 'ack' && req.method === 'POST') {
        inbox.delete(Number(url.searchParams.get('seq')));
        return send(res, 200, { ok: true });
      }
      if (route === 'tasks') {
        if (req.method === 'PUT') {
          const buf = await readBody(req, 8 * 1024 * 1024);
          const n = JSON.parse(buf.toString('utf8')).length;
          tasks = blob(buf);
          pcSeen = Date.now();
          bump();
          return send(res, 200, { ok: true, n });
        }
        return sendBlob(req, res, tasks);
      }
      if (route === 'previews') {
        if (req.method === 'PUT') {
          const buf = await readBody(req, 32 * 1024 * 1024);
          JSON.parse(buf.toString('utf8'));
          previews = blob(buf);
          bump();
          return send(res, 200, { ok: true });
        }
        return sendBlob(req, res, previews);
      }
      if (route === 'state') {
        const name = url.searchParams.get('name') ?? '';
        if (!/^[a-z]{1,20}$/.test(name)) return send(res, 400, { error: 'name 只能是小写字母' });
        if (req.method === 'PUT') {
          const buf = await readBody(req, 64 * 1024 * 1024);
          JSON.parse(buf.toString('utf8')); // 不是 JSON 就报错
          const nb = blob(buf);
          const changed = state.get(name)?.tag !== nb.tag;
          state.set(name, nb);
          pcSeen = Date.now();
          if (changed) bump();
          return send(res, 200, { ok: true });
        }
        return sendBlob(req, res, state.get(name) ?? NULL);
      }
      if (route === 'note' && req.method === 'POST') {
        const n = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
        notes.push({
          n: ++noteN,
          seq: n.seq,
          text: String(n.text ?? ''),
          tone: n.tone,
          time: Date.now(),
        });
        if (notes.length > 500) notes.splice(0, notes.length - 500);
        bump();
        return send(res, 200, { ok: true });
      }
      if (route === 'notes') {
        const after = Number(url.searchParams.get('after') ?? 0);
        return send(
          res,
          200,
          notes.filter((x) => x.n > after),
        );
      }
      if (route === 'changes') {
        const after = Number(url.searchParams.get('after') ?? 0);
        const alive = await waitFor(res, url.searchParams.get('wait'), () => ver !== after);
        if (!alive) return;
        return send(res, 200, { ver });
      }
      if (route === 'ping') {
        if (!isLoopback(req)) phoneSeen = Date.now();
        return send(res, 200, {
          pcOnline: Date.now() - pcSeen < 10_000,
          pending: inbox.size,
        });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      return send(res, 500, {
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };
}
