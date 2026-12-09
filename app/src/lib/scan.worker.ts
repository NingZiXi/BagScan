/// <reference lib="webworker" />
// 在 Worker 里对一张照片做多尺度分块二维码识别。
// 策略来自 M0 验证：整图一遍 + 1024 块×2 放大 + 768 块×3 放大，块之间重叠一半，
// 这样单个二维码只要 ≥ 约 70px 就有机会被识别。
// 分块放大用自己的 Lanczos（canvas 平滑放大接近双线性，会把模块边缘抹平，召回明显更低）。
// 最后再补一遍 1024 块×2 的 canvas 放大：少数标签反而只有双线性能读出来（实测 C11702）。
// 整图扫完后，对“定位到了但解码失败”的位置逐个用多种预处理补救；仍读不出的报给界面标出来。
import { prepareZXingModule, readBarcodes, type ReadResult } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { autoContrast, grayToImageData, resizeGray, toGray, unsharp } from './resample';
import { rescueCandidates } from './scanShared';

prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
});

export interface ScanRequest {
  id: string;
  blob: Blob;
  /** 只识别这一块 [x0,y0,x1,y1]（原图像素），用于用户框选后的补救识别 */
  region?: [number, number, number, number];
  /** 分块放大方式，默认 lanczos；canvas 仅用于对比测试 */
  upscale?: 'lanczos' | 'canvas';
}

export interface FoundCode {
  text: string;
  /** 原图坐标下的四个角：左上、右上、右下、左下 */
  corners: [number, number][];
}

export type ScanMessage =
  | { type: 'progress'; id: string; done: number; total: number; found: number }
  | {
      type: 'result';
      id: string;
      width: number;
      height: number;
      codes: FoundCode[];
      /** 定位到但补救后仍读不出的二维码的四个角 */
      unread: [number, number][][];
      failed: number;
      total: number;
      firstError?: string;
    }
  | { type: 'error'; id: string; message: string };

/**
 * 线程池模式（整张照片拆给几个 Worker 并行）：主线程先发 init，Worker 回 ready；
 * 之后主线程一块一块派活（job = 第几块），Worker 回这块读到的码和“定位到但读不出”的位置；
 * 整图扫完后主线程把补救位置派下来（rescue），Worker 逐个组合试，读出新码就停。
 * 分块和识别参数与单线程完全一样，只是并行跑。
 */
export type PoolRequest =
  | { type: 'init'; blob: Blob; upscale?: 'lanczos' | 'canvas' }
  | { type: 'job'; i: number }
  | { type: 'rescue'; c: number; rect: [number, number, number, number]; known: string[] };

export type PoolMessage =
  | { type: 'ready'; jobs: number; width: number; height: number }
  | { type: 'jobDone'; i: number; codes: FoundCode[]; misses: [number, number][][]; error?: string }
  | { type: 'rescueDone'; c: number; code?: FoundCode; error?: string }
  | { type: 'error'; message: string };

const PASSES: { tile: number | null; scale: number; canvas?: boolean }[] = [
  { tile: null, scale: 1 },
  { tile: 1024, scale: 2 },
  { tile: 768, scale: 3 },
  { tile: 1024, scale: 2, canvas: true },
];

type Pre = 'none' | 'contrast' | 'usm1' | 'usm2';
type Bin = 'LocalAverage' | 'GlobalHistogram';

/**
 * 定点补救的组合：放大倍数 × 预处理 × 二值化。
 * 来自实测（12MP 照片里约 100px、每模块约 2.5px 的标签）：不同标签各自只对少数组合有效，
 * 对比度拉伸、USM 锐化、全局直方图二值化都各救回过几个，按命中多少排序。
 */
const RESCUE: { s: number; pre: Pre; bin: Bin }[] = [
  { s: 4, pre: 'contrast', bin: 'LocalAverage' },
  { s: 4, pre: 'usm1', bin: 'LocalAverage' },
  { s: 4, pre: 'usm2', bin: 'GlobalHistogram' },
  { s: 2, pre: 'contrast', bin: 'LocalAverage' },
  { s: 3, pre: 'contrast', bin: 'GlobalHistogram' },
  { s: 2, pre: 'usm1', bin: 'GlobalHistogram' },
  { s: 4, pre: 'none', bin: 'GlobalHistogram' },
  { s: 2, pre: 'none', bin: 'GlobalHistogram' },
  { s: 3, pre: 'usm1', bin: 'LocalAverage' },
  { s: 2, pre: 'usm2', bin: 'LocalAverage' },
  { s: 3, pre: 'none', bin: 'LocalAverage' },
  { s: 1.5, pre: 'contrast', bin: 'LocalAverage' },
];

const OPTS = {
  formats: ['QRCode' as const],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  tryDownscale: true,
  maxNumberOfSymbols: 255,
};

/** lanczos: 用自己的 Lanczos 放大（canvas 放大会把模块边缘抹平） */
type Job = { x: number; y: number; w: number; h: number; s: number; lanczos?: boolean; pre?: Pre; bin?: Bin };

type Corners = [number, number][];

/** 一张照片的识别上下文：分块、单块识别、补救组合。单线程和线程池共用。 */
async function openPhoto(blob: Blob, region?: [number, number, number, number], upscale: 'lanczos' | 'canvas' = 'lanczos') {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const W = bmp.width;
  const H = bmp.height;

  const clampRect = (x0: number, y0: number, x1: number, y1: number) => {
    const x = Math.max(0, Math.floor(x0));
    const y = Math.max(0, Math.floor(y0));
    return { x, y, w: Math.min(W, Math.ceil(x1)) - x, h: Math.min(H, Math.ceil(y1)) - y };
  };
  /** 一块区域的全部补救组合（长边放大后不超过 3200px） */
  const rescueJobs = (r: { x: number; y: number; w: number; h: number }, extra: { s: number; pre: Pre; bin: Bin }[] = []): Job[] =>
    [...RESCUE, ...extra].filter((v) => Math.max(r.w, r.h) * v.s <= 3200).map((v) => ({ ...r, s: v.s, lanczos: true, pre: v.pre, bin: v.bin }));

  const jobs: Job[] = [];
  if (region) {
    // 用户框选：补救组合 + 不放大 / 6 倍（框可能很大或很小）
    const r = clampRect(...region);
    jobs.push(...rescueJobs(r, [{ s: 1, pre: 'none', bin: 'LocalAverage' }, { s: 6, pre: 'contrast', bin: 'LocalAverage' }]));
  }
  for (const p of region ? [] : PASSES) {
    if (p.canvas && upscale === 'canvas') continue; // 全 canvas 模式下这一遍是重复的
    if (p.tile === null) {
      jobs.push({ x: 0, y: 0, w: W, h: H, s: p.scale });
      continue;
    }
    const T = p.tile;
    const st = T / 2;
    for (let y = 0; y < H - st || y === 0; y += st)
      for (let x = 0; x < W - st || x === 0; x += st)
        jobs.push({ x, y, w: Math.min(T, W - x), h: Math.min(T, H - y), s: p.scale, lanczos: upscale === 'lanczos' && !p.canvas });
  }

  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';

  /** 识别一块：读出的码（原图坐标）和定位到但读不出的位置 */
  const read = async (j: Job, returnErrors: boolean): Promise<{ codes: FoundCode[]; misses: Corners[] }> => {
    const cw = Math.round(j.w * j.s);
    const ch = Math.round(j.h * j.s);
    const prepare = (): ImageData => {
      if (!j.lanczos) {
        canvas.width = cw;
        canvas.height = ch;
        ctx.drawImage(bmp, j.x, j.y, j.w, j.h, 0, 0, cw, ch);
        return ctx.getImageData(0, 0, cw, ch);
      }
      canvas.width = j.w;
      canvas.height = j.h;
      ctx.drawImage(bmp, j.x, j.y, j.w, j.h, 0, 0, j.w, j.h);
      let g = toGray(ctx.getImageData(0, 0, j.w, j.h).data);
      if (j.s !== 1) g = resizeGray(g, j.w, j.h, cw, ch);
      if (j.pre === 'contrast') g = autoContrast(g);
      else if (j.pre === 'usm1') g = unsharp(g, cw, ch, Math.max(1, Math.round(j.s)), 1);
      else if (j.pre === 'usm2') g = unsharp(g, cw, ch, Math.max(1, Math.round(j.s)), 2.5);
      return grayToImageData(g, cw, ch);
    };
    const res = await readBarcodes(prepare(), { ...OPTS, binarizer: j.bin ?? 'LocalAverage', returnErrors });
    const codes: FoundCode[] = [];
    const misses: Corners[] = [];
    for (const r of res) {
      const p = r.position;
      const map = (q: { x: number; y: number }): [number, number] => [j.x + q.x / j.s, j.y + q.y / j.s];
      const corners: Corners = [map(p.topLeft), map(p.topRight), map(p.bottomRight), map(p.bottomLeft)];
      if (!r.isValid || !r.text) {
        if (r.format === 'QRCode') misses.push(corners);
        continue;
      }
      codes.push({ text: fixEncoding(r), corners });
    }
    return { codes, misses };
  };

  return { W, H, jobs, clampRect, rescueJobs, read, close: () => bmp.close() };
}

type Photo = Awaited<ReturnType<typeof openPhoto>>;
let pool: Photo | null = null;

self.onmessage = async (ev: MessageEvent<ScanRequest | PoolRequest>) => {
  const d = ev.data;
  if ('type' in d) return onPool(d);
  const { id, blob, region, upscale = 'lanczos' } = d;
  try {
    const ph = await openPhoto(blob, region, upscale);
    const { W, H, jobs } = ph;
    const found = new Map<string, FoundCode>();
    /** 定位到了但解码失败的二维码（原图坐标），整图扫完后定点补救 */
    const misses: Corners[] = [];
    // 单块失败（比如内存不够）不中断整体，但要计数报给界面，否则识别少了也看不出原因
    let failed = 0;
    let firstError: string | undefined;
    let total = jobs.length;

    /** 识别一块，返回这一块新找到的码数 */
    const run = async (j: Job): Promise<number> => {
      let n = 0;
      try {
        const r = await ph.read(j, !region);
        misses.push(...r.misses);
        for (const c of r.codes) {
          if (found.has(c.text)) continue;
          found.set(c.text, c);
          n++;
        }
      } catch (e) {
        failed++;
        firstError ??= e instanceof Error ? e.message : String(e);
      }
      return n;
    };

    for (let i = 0; i < jobs.length; i++) {
      const n = await run(jobs[i]);
      if (region && n) break; // 框内找到就够了
      if (i % 4 === 0 || i === jobs.length - 1) post({ type: 'progress', id, done: i + 1, total, found: found.size });
    }

    const unread: Corners[] = [];
    if (!region) {
      const cands = rescueCandidates(misses, [...found.values()]);
      const base = jobs.length;
      total = base + cands.length;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const half = c.side * 0.9;
        const r = ph.clampRect(c.cx - half, c.cy - half, c.cx + half, c.cy + half);
        let ok = false;
        for (const j of ph.rescueJobs(r)) if ((ok = (await run(j)) > 0)) break;
        if (!ok) unread.push(c.corners);
        post({ type: 'progress', id, done: base + i + 1, total, found: found.size });
      }
    }
    ph.close();
    post({ type: 'result', id, width: W, height: H, codes: [...found.values()], unread, failed, total, firstError });
  } catch (e) {
    post({ type: 'error', id, message: e instanceof Error ? e.message : String(e) });
  }
};

async function onPool(d: PoolRequest) {
  try {
    if (d.type === 'init') {
      pool = await openPhoto(d.blob, undefined, d.upscale);
      postPool({ type: 'ready', jobs: pool.jobs.length, width: pool.W, height: pool.H });
    } else if (d.type === 'job') {
      try {
        const r = await pool!.read(pool!.jobs[d.i], true);
        postPool({ type: 'jobDone', i: d.i, codes: r.codes, misses: r.misses });
      } catch (e) {
        postPool({ type: 'jobDone', i: d.i, codes: [], misses: [], error: e instanceof Error ? e.message : String(e) });
      }
    } else {
      const known = new Set(d.known);
      const [x0, y0, x1, y1] = d.rect;
      const r = pool!.clampRect(x0, y0, x1, y1);
      let code: FoundCode | undefined;
      let error: string | undefined;
      for (const j of pool!.rescueJobs(r)) {
        try {
          code = (await pool!.read(j, true)).codes.find((c) => !known.has(c.text));
        } catch (e) {
          error ??= e instanceof Error ? e.message : String(e);
        }
        if (code) break;
      }
      postPool({ type: 'rescueDone', c: d.c, code, error });
    }
  } catch (e) {
    postPool({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

function postPool(m: PoolMessage) {
  (self as unknown as Worker).postMessage(m);
}

/**
 * 立创标签二维码里的中文是 GBK 字节（如“卧贴”），zxing 没有 ECI 时按 Latin-1 解，得到乱码。
 * 有高位字节、且不是合法 UTF-8 时按 GBK 重解。
 */
const utf8 = new TextDecoder('utf-8', { fatal: true });
const gbk = new TextDecoder('gbk');
function fixEncoding(r: ReadResult): string {
  const b = r.bytes;
  if (!b?.length || !b.some((x) => x >= 0x80)) return r.text;
  try {
    return utf8.decode(b);
  } catch {
    return gbk.decode(b);
  }
}

function post(m: ScanMessage) {
  (self as unknown as Worker).postMessage(m);
}
