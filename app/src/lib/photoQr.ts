// 手机上“拍一张就识别”：用系统相机拍的近照，在手机上直接读出立创标签二维码。
// 普通 http 页面也能用（不需要摄像头权限，WebAssembly 也不要求 HTTPS）。
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { LcscQr } from '@schema/types';
import { parseLcscQr } from './lcscQr';

type Reader = typeof import('zxing-wasm/reader');
let reader: Promise<Reader> | null = null;

function loadReader(): Promise<Reader> {
  reader ??= import('zxing-wasm/reader').then((m) => {
    m.prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
      },
    });
    return m;
  });
  return reader;
}

/** 提前加载解码器（打开补标签页时调用，拍完就不用等下载） */
export const warmUpPhotoQr = () => loadReader().catch(() => undefined);

export interface PhotoQr {
  text: string;
  qr: LcscQr;
}

export interface PhotoQrResult {
  /** 画面里最靠中间的那个立创标签 */
  hit: PhotoQr | null;
  /** 读到了二维码但不是立创标签 */
  other: boolean;
}

/**
 * 依次试：整张缩到 1600 → 缩到 2600 → 中间一半原图。读到立创标签就停。
 * 近拍时可能连旁边那袋也拍进去，取离画面中心最近的那个。
 */
export async function decodePhotoQr(file: Blob): Promise<PhotoQrResult> {
  const [m, bmp] = await Promise.all([loadReader(), createImageBitmap(file)]);
  const W = bmp.width;
  const H = bmp.height;
  const tries: { crop: number; max: number }[] = [
    { crop: 1, max: 1600 },
    { crop: 1, max: 2600 },
    { crop: 0.5, max: 2600 },
  ];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  let other = false;
  try {
    for (const t of tries) {
      const sw = W * t.crop;
      const sh = H * t.crop;
      const k = Math.min(1, t.max / Math.max(sw, sh));
      canvas.width = Math.round(sw * k);
      canvas.height = Math.round(sh * k);
      ctx.drawImage(bmp, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      const res = await m.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], maxNumberOfSymbols: 8, tryHarder: true });
      let best: (PhotoQr & { d: number }) | null = null;
      for (const r of res) {
        if (!r.isValid || !r.text) continue;
        const qr = parseLcscQr(r.text);
        if (!qr) {
          other = true;
          continue;
        }
        const p = r.position;
        const cx = (p.topLeft.x + p.topRight.x + p.bottomRight.x + p.bottomLeft.x) / 4 / canvas.width - 0.5;
        const cy = (p.topLeft.y + p.topRight.y + p.bottomRight.y + p.bottomLeft.y) / 4 / canvas.height - 0.5;
        const d = cx * cx + cy * cy;
        if (!best || d < best.d) best = { text: qr.raw, qr, d };
      }
      if (best) return { hit: { text: best.text, qr: best.qr }, other };
    }
    return { hit: null, other };
  } finally {
    bmp.close();
  }
}

export const qrLabel = (q: LcscQr) => {
  const head = (typeof q.pc === 'string' && q.pc) || (typeof q.val === 'string' && q.val) || '';
  const tail = typeof q.pm === 'string' && q.pm && q.pm !== head ? ` · ${q.pm}` : '';
  return `${head}${tail}${q.qty != null ? ` ×${q.qty}` : ''}`;
};

/** 实时扫码用：一帧画面（已画进 canvas）里读到的第一个料袋二维码 */
export async function decodeQrCanvas(canvas: HTMLCanvasElement): Promise<PhotoQr | null> {
  const m = await loadReader();
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const res = await m.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], maxNumberOfSymbols: 4, tryHarder: true });
  for (const r of res) {
    if (!r.isValid || !r.text) continue;
    const qr = parseLcscQr(r.text);
    if (qr) return { text: qr.raw, qr };
  }
  return null;
}
