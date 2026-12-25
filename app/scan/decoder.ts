// iPhone 等没有自带二维码识别的浏览器用 zxing。识别程序（wasm）约 0.4 MB，官网在国内很慢，
// 所以优先用存下来的，其次让手机页面从局域网传过来，都不行才从官网下。内容按哈希核对，不对的不用。
import { prepareZXingModule, readBarcodes, ZXING_WASM_SHA256 } from 'zxing-wasm/reader';

const URL_ = './zxing_reader.wasm';
const CACHE = 'bagscan-scan';

async function good(b: ArrayBuffer | null | undefined): Promise<ArrayBuffer | null> {
  if (!(b instanceof ArrayBuffer)) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('') === ZXING_WASM_SHA256 ? b : null;
}

export type Found = {
  text: string;
  /** 找到了但读不出来的，text 是空的：太小、太糊 */
  ok: boolean;
  /** 在画布上的中心和边长 */
  x: number;
  y: number;
  size: number;
};

type Pt = { x: number; y: number };
/** 四个角（顺时针）→ 中心和边长 */
export function place([a, b, c, d]: Pt[]) {
  const len = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
  const sides = [len(a, b), len(b, c), len(c, d), len(d, a)];
  // 差得太多的不像二维码，是认错了
  return { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4, size: Math.max(...sides) > 1.6 * Math.min(...sides) ? 0 : Math.max(...sides) };
}

export async function zxingDetector(fromPhone: () => Promise<ArrayBuffer | null>) {
  const cache = await caches.open(CACHE).catch(() => null);
  const saved = await cache?.match(URL_).catch(() => undefined);
  let bin = await good(await saved?.arrayBuffer());
  if (!bin) {
    bin = (await good(await fromPhone())) ?? (await good(await (await fetch(URL_, { cache: 'no-cache' })).arrayBuffer()));
    if (!bin) throw new Error('zxing');
    await cache?.put(URL_, new Response(bin)).catch(() => undefined);
  }
  prepareZXingModule({ overrides: { wasmBinary: bin } });
  return async (c: HTMLCanvasElement) => {
    const res = await readBarcodes(c.getContext('2d')!.getImageData(0, 0, c.width, c.height), { formats: ['QRCode'], maxNumberOfSymbols: 4, tryHarder: true, returnErrors: true });
    return res.map((r): Found => {
      const { topLeft, topRight, bottomRight, bottomLeft } = r.position;
      const ok = r.isValid && !!r.text;
      return { text: ok ? r.text : '', ok, ...place([topLeft, topRight, bottomRight, bottomLeft]) };
    });
  };
}
