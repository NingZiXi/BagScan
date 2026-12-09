/// <reference lib="webworker" />
// 照片重采样：把一张或多张照片按给定变换画到新图上（旋转、拼接共用），输出 JPEG。
// 多张照片重叠处取“离自己边缘最远”的那张，接缝落在重叠区中间，透视畸变也最小。

import { invert, type Mat3 } from './geometry';

export interface WarpRequest {
  id: string;
  /** M：原图坐标 → 输出坐标 */
  sources: { blob: Blob; M: Mat3 }[];
  width: number;
  height: number;
  quality?: number;
}

export type WarpMessage =
  | { type: 'progress'; id: string; done: number; total: number }
  | { type: 'result'; id: string; blob: Blob }
  | { type: 'error'; id: string; message: string };

self.onmessage = async (ev: MessageEvent<WarpRequest>) => {
  const { id, sources, width, height, quality = 0.92 } = ev.data;
  try {
    const srcs = [];
    for (const s of sources) {
      const bmp = await createImageBitmap(s.blob, { imageOrientation: 'from-image' });
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      srcs.push({ data, w: bmp.width, h: bmp.height, Mi: invert(s.M) });
      bmp.close();
    }
    const out = new ImageData(width, height);
    const o = out.data;
    for (let y = 0; y < height; y++) {
      const py = y + 0.5;
      for (let x = 0; x < width; x++) {
        const px = x + 0.5;
        let best = -1;
        let bu = 0;
        let bv = 0;
        let bs = 0;
        for (let k = 0; k < srcs.length; k++) {
          const { Mi, w, h } = srcs[k];
          const d = Mi[6] * px + Mi[7] * py + Mi[8];
          const u = (Mi[0] * px + Mi[1] * py + Mi[2]) / d;
          const v = (Mi[3] * px + Mi[4] * py + Mi[5]) / d;
          if (u < 0 || v < 0 || u >= w || v >= h) continue;
          const score = Math.min(u, w - u, v, h - v);
          if (score > bs || best < 0) {
            best = k;
            bs = score;
            bu = u;
            bv = v;
          }
        }
        const i = (y * width + x) * 4;
        if (best < 0) {
          o[i] = o[i + 1] = o[i + 2] = 255; // 没有照片覆盖的地方填白
          o[i + 3] = 255;
          continue;
        }
        // 双线性：像素中心在 +0.5
        const { data, w, h } = srcs[best];
        const fx = Math.min(Math.max(bu - 0.5, 0), w - 1);
        const fy = Math.min(Math.max(bv - 0.5, 0), h - 1);
        const x0 = fx | 0;
        const y0 = fy | 0;
        const x1 = Math.min(x0 + 1, w - 1);
        const y1 = Math.min(y0 + 1, h - 1);
        const ax = fx - x0;
        const ay = fy - y0;
        const i00 = (y0 * w + x0) * 4;
        const i10 = (y0 * w + x1) * 4;
        const i01 = (y1 * w + x0) * 4;
        const i11 = (y1 * w + x1) * 4;
        for (let c = 0; c < 3; c++) {
          const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * ax;
          const bot = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * ax;
          o[i + c] = top + (bot - top) * ay;
        }
        o[i + 3] = 255;
      }
      if (y % 64 === 0) post({ type: 'progress', id, done: y, total: height });
    }
    srcs.length = 0;
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(out, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    post({ type: 'result', id, blob });
  } catch (e) {
    post({ type: 'error', id, message: e instanceof Error ? e.message : String(e) });
  }
};

function post(m: WarpMessage) {
  (self as unknown as Worker).postMessage(m);
}
