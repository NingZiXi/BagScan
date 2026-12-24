// iPhone 等没有自带二维码识别的浏览器用 zxing。识别程序（wasm）约 0.4 MB，官网在国内很慢，
// 所以优先用存下来的，其次让手机页面从局域网传过来，都不行才从官网下。内容按哈希核对，不对的不用。
import { prepareZXingModule, readBarcodes, ZXING_WASM_SHA256 } from 'zxing-wasm/reader';

const URL_ = './zxing_reader.wasm';
export const CACHE = 'bagscan-scan';

async function good(b: ArrayBuffer | null | undefined): Promise<ArrayBuffer | null> {
  if (!(b instanceof ArrayBuffer)) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('') === ZXING_WASM_SHA256 ? b : null;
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
    const res = await readBarcodes(c.getContext('2d')!.getImageData(0, 0, c.width, c.height), { formats: ['QRCode'], maxNumberOfSymbols: 4, tryHarder: true });
    return res.filter((r) => r.isValid && r.text).map((r) => r.text);
  };
}
