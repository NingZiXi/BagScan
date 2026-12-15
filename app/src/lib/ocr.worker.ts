/// <reference lib="webworker" />
// 标签文字识别（PP-OCRv4 检测 + 识别，onnxruntime-web 单线程 wasm）。
// 只用来在二维码读不出时，从标签上读 C 编号：对同一块区域跑几个变体（原图 / 2 倍 / 3 倍 / 锐化），
// 投票一致才采用（见 ocrCore.consensus），挡住“读错但看着像”的编号。

import * as ort from 'onnxruntime-web/wasm';
import { consensus, ctcDecode, detBoxes, pickCnum } from './ocrCore';
import { unsharp } from './resample';

export interface OcrRequest {
  id: string;
  /** 模型目录的绝对 URL（以 / 结尾） */
  base: string;
  blob: Blob;
  /** 原图像素 [x0,y0,x1,y1] */
  region: [number, number, number, number];
}

export type OcrMessage =
  /** stage 是中文原文（Worker 看不到界面语言，主线程 ocr.ts 再翻译）；variant 有值时 stage 里的 {name} 换成它（数字是放大倍数） */
  | { type: 'progress'; id: string; stage: string; variant?: string | number }
  | { type: 'result'; id: string; value?: string; candidates: string[]; lines: string[]; ms: number }
  | { type: 'error'; id: string; message: string };

let models: Promise<{ det: ort.InferenceSession; rec: ort.InferenceSession; chars: string[] }> | null = null;

function load(base: string) {
  models ??= (async () => {
    ort.env.wasm.wasmPaths = base + 'ort/';
    ort.env.wasm.numThreads = 1; // 没有跨源隔离就用不了多线程
    const opt: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const [det, rec, keys] = await Promise.all([
      ort.InferenceSession.create(base + 'ch_PP-OCRv4_det_infer.onnx', opt),
      ort.InferenceSession.create(base + 'ch_PP-OCRv4_rec_infer.onnx', opt),
      fetch(base + 'ch_PP-OCRv4_rec_keys.txt').then((r) => r.text()),
    ]);
    return { det, rec, chars: ['', ...keys.split('\n'), ' '] };
  })();
  models.catch(() => (models = null));
  return models;
}

/** RGBA → [1,3,h,w] BGR，归一化到 [-1,1]（模型按 OpenCV 的 BGR 训练） */
function toTensor(img: ImageData, outW = img.width): ort.Tensor {
  const { width: w, height: h, data } = img;
  const t = new Float32Array(3 * h * outW); // 右侧补 0（归一化后的 0 即中灰），与 PaddleOCR 一致
  const plane = h * outW;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const o = y * outW + x;
      t[o] = data[i + 2] / 127.5 - 1;
      t[plane + o] = data[i + 1] / 127.5 - 1;
      t[2 * plane + o] = data[i] / 127.5 - 1;
    }
  return new ort.Tensor('float32', t, [1, 3, h, outW]);
}

function draw(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): ImageData {
  const c = new OffscreenCanvas(dw, dh);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  return g.getImageData(0, 0, dw, dh);
}

/** 一张图：检测文字行 → 逐行识别，返回从上到下的行文字 */
async function readLines(img: ImageData, m: Awaited<ReturnType<typeof load>>) {
  const { width: w, height: h } = img;
  const src = new OffscreenCanvas(w, h);
  src.getContext('2d')!.putImageData(img, 0, 0);
  // 检测：短边放大到 736，两边取 32 的倍数（RapidOCR 默认）
  const r = Math.max(1, 736 / Math.min(w, h));
  const dw = Math.max(32, Math.round((w * r) / 32) * 32);
  const dh = Math.max(32, Math.round((h * r) / 32) * 32);
  const detIn = draw(src, 0, 0, w, h, dw, dh);
  const detOut = await m.det.run({ [m.det.inputNames[0]]: toTensor(detIn) });
  const prob = detOut[m.det.outputNames[0]].data as Float32Array;
  const boxes = detBoxes(prob, dw, dh);
  const lines: { text: string; score: number }[] = [];
  for (const b of boxes) {
    const x0 = (b.box[0] * w) / dw;
    const y0 = (b.box[1] * h) / dh;
    const bw = ((b.box[2] - b.box[0]) * w) / dw;
    const bh = ((b.box[3] - b.box[1]) * h) / dh;
    if (bw < 4 || bh < 4) continue;
    const rw = Math.max(1, Math.ceil((48 * bw) / bh));
    const line = draw(src, x0, y0, bw, bh, rw, 48);
    const out = await m.rec.run({ [m.rec.inputNames[0]]: toTensor(line, Math.max(320, rw)) });
    const t = out[m.rec.outputNames[0]];
    lines.push(ctcDecode(t.data as Float32Array, t.dims[1], t.dims[2], m.chars));
  }
  return lines;
}

self.onmessage = async (ev: MessageEvent<OcrRequest>) => {
  const { id, base, blob, region } = ev.data;
  const t0 = performance.now();
  try {
    post({ type: 'progress', id, stage: '加载文字识别模型…' }); // i18n-ignore：主线程翻译
    const m = await load(base);
    const [x0, y0, x1, y1] = region.map(Math.round);
    const bmp = await createImageBitmap(blob, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0), { imageOrientation: 'from-image' });
    // 手机近拍的整张照片很大：先缩到长边 2000 以内；放大变体也封顶，放不大就换成缩小变体（仍是独立的一次读数）
    const b = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * b);
    const h = Math.round(bmp.height * b);
    const L = Math.max(w, h);
    const f2 = Math.min(2, 2400 / L) >= 1.2 ? Math.min(2, 2400 / L) : 0.7;
    const f3 = Math.min(3, 3200 / L) >= 1.4 ? Math.min(3, 3200 / L) : 0.5;
    const name = (f: number) => +f.toFixed(1);
    const base1 = draw(bmp, 0, 0, bmp.width, bmp.height, w, h);
    const sharp = (() => {
      const gray = new Uint8ClampedArray(w * h);
      for (let i = 0; i < gray.length; i++) gray[i] = (base1.data[i * 4] * 299 + base1.data[i * 4 + 1] * 587 + base1.data[i * 4 + 2] * 114) / 1000;
      const u = unsharp(gray, w, h, 1, 0.8);
      const out = new ImageData(w, h);
      for (let i = 0; i < u.length; i++) {
        out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = u[i];
        out.data[i * 4 + 3] = 255;
      }
      return out;
    })();
    const variants: [string | number, ImageData][] = [
      ['原图', base1], // i18n-ignore：主线程翻译
      [name(f2), draw(bmp, 0, 0, bmp.width, bmp.height, Math.round(w * f2), Math.round(h * f2))],
      [name(f3), draw(bmp, 0, 0, bmp.width, bmp.height, Math.round(w * f3), Math.round(h * f3))],
      ['锐化', sharp], // i18n-ignore
    ];
    bmp.close();
    const values: (string | undefined)[] = [];
    let lines: string[] = [];
    for (const [name, img] of variants) {
      post({ type: 'progress', id, stage: '识别文字（{name}）…', variant: name }); // i18n-ignore：主线程翻译
      const ls = await readLines(img, m);
      if (!lines.length) lines = ls.map((l) => l.text);
      values.push(pickCnum(ls));
    }
    const c = consensus(values);
    post({ type: 'result', id, value: c.value, candidates: c.candidates, lines, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    post({ type: 'error', id, message: e instanceof Error ? e.message : String(e) });
  }
};

function post(m: OcrMessage) {
  (self as unknown as Worker).postMessage(m);
}
