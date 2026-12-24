// 手机页面 ↔ 实时扫码页 之间的约定。
//
// 浏览器只让 HTTPS 网页开摄像头预览，而手机页面由电脑在局域网里用 http 提供。所以扫码页（app/scan/）放在官网上，
// 手机页面用 window.open 打开它，扫到的内容用 postMessage 传回来：不用装证书，内容也不经过任何服务器。
//   扫码页 → 手机页面：ready（打开了）、need（要识别程序）、code（扫到的原文）
//   手机页面 → 扫码页：wasm（识别程序）、ack（收到了）、result（电脑查完了，焊在哪）
// 后台的手机页面没有回 ack（系统把它停住了），或者根本没有 opener（微信里新窗口会顶掉原页面）：
// 扫码页带着 #scan=原文 跳回手机页面。
//
// 扫码页的参数放在 # 后面，浏览器不会把它发给官网的服务器（里面有手机页面的口令）。

export type ScanToPhone = { bagscan: 'ready' } | { bagscan: 'need' } | { bagscan: 'code'; id: number; text: string };
export type PhoneToScan = { bagscan: 'wasm'; bytes: ArrayBuffer } | { bagscan: 'ack'; id: number } | ({ bagscan: 'result'; id: number } & ScanResult);

export interface ScanResult {
  /** ok 有位号能焊；maybe 只有可能代用的；none 用不到；err 出错 */
  tone: 'ok' | 'maybe' | 'none' | 'err';
  /** 这袋是什么 */
  title: string;
  /** 一句话结论 */
  text: string;
  /** 位号，按面分好：[['顶面', 'C1 C2'], …] */
  refs: [string, string][];
}

export interface ScanParams {
  /** 手机页面的地址（不带 #） */
  back: string;
  lang: 'zh' | 'en';
  /** 不用新窗口，扫到就跳回去 */
  nav: boolean;
}

/** 只认局域网里的 http 地址：扫码页在公网上，不能被拿来跳去别的网站 */
export function isLanUrl(s: string): boolean {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' || u.username || u.password) return false;
  const h = u.hostname;
  if (h === 'localhost') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

export const scanPageUrl = (page: string, p: ScanParams) => `${page}#${new URLSearchParams({ b: p.back.split('#')[0], l: p.lang, ...(p.nav ? { n: '1' } : {}) })}`;

export function readScanParams(hash: string): ScanParams | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const back = q.get('b') ?? '';
  return isLanUrl(back) ? { back, lang: q.get('l') === 'en' ? 'en' : 'zh', nav: q.get('n') === '1' } : null;
}

export const backWithScan = (back: string, text: string) => `${back.split('#')[0]}#scan=${encodeURIComponent(text)}`;

export function readBackScan(hash: string): string | null {
  const m = /^#scan=(.+)$/.exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
