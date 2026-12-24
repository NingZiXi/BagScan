// 局域网助手的 HTTP 服务：托管 BagScan 网页 + 局域网中转。
// 开发脚本 lan/serve.mjs 用（vite 开发服务器只用 relay.mjs）。给用户的 BagScan 助手是 Go 写的（../helper），接口与 relay.mjs 一致。
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { createLanRelay } from './relay.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

/**
 * 请求处理函数（不绑端口）：桌面版要同时挂 HTTP（电脑窗口）和 HTTPS（手机实时扫码）两个服务，
 * 共用同一个中转（同一个口令、同一份状态），所以拆出 handler、传进共享的 relay。
 * @param {{
 *   port: number | (() => number),
 *   readFile: (path: string) => Buffer | Uint8Array | null,
 *   diag?: () => Record<string, unknown>,
 *   extra?: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean,
 *   relay?: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next?: () => void) => void,
 *   httpsPort?: number | (() => number),
 * }} opts  readFile 收到以 / 开头的网页路径（如 /assets/x.js），没有就返回 null；extra 返回 true 表示已处理
 */
export function createLanHandler(opts) {
  const relay = opts.relay ?? createLanRelay({ port: typeof opts.port === 'function' ? opts.port : () => opts.port, diag: opts.diag, httpsPort: opts.httpsPort });
  return (req, res) => {
    if (opts.extra && opts.extra(req, res)) return;
    relay(req, res, () => {
      let path;
      try {
        path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      } catch {
        res.statusCode = 400;
        return res.end();
      }
      if (path.includes('..')) {
        res.statusCode = 403;
        return res.end();
      }
      let file = path === '/' ? null : opts.readFile(path);
      // 单页应用：找不到的路径都回首页
      if (!file) {
        path = '/index.html';
        file = opts.readFile(path);
      }
      if (!file) {
        res.statusCode = 404;
        return res.end('BagScan 网页没打包进来');
      }
      res.setHeader('Content-Type', MIME[extname(path).toLowerCase()] ?? 'application/octet-stream');
      // 带 hash 的资源长缓存；页面本身不缓存
      res.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.end(file);
    });
  };
}

/**
 * @param {Parameters<typeof createLanHandler>[0]} opts
 * @returns {import('node:http').Server}
 */
export function createLanServer(opts) {
  const server = createServer(createLanHandler(opts));
  server.on('clientError', (_e, socket) => socket.destroy());
  return server;
}
