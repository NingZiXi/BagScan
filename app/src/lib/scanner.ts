import type { Bag, Box, LcscQr, QrMark } from '@schema/types';
import { t } from './i18n';
import { bagIdFromQr, parseLcscQr } from './lcscQr';
import { packageFromFootprint } from './parts';
import { createScanWorker } from './workers';
import type { FoundCode, PoolMessage, PoolRequest, ScanMessage } from './scan.worker';
import { rescueCandidates } from './scanShared';

export interface ScanOutcome {
  width: number;
  height: number;
  bags: Bag[];
  /** 识别到但不是立创格式的码，留给用户看 */
  others: string[];
  /** 全部二维码及角点（存进 Photo.codes，用于转正和拼接） */
  codes: QrMark[];
  /** 定位到但读不出的标签框 */
  unread: Box[];
  /** 识别到的二维码边长中位数（像素），用来提示照片拍得太远 */
  qrSize?: number;
  /** 识别出错的分块数 / 总块数（出错多说明运行环境内存或兼容性有问题，结果会偏少） */
  failed: number;
  total: number;
  firstError?: string;
}

/**
 * 只识别照片里的一块区域（用户框出来的漏扫标签）。
 * 返回框内识别到的第一个立创码对应的料袋（box 用用户框），没有则 null。
 */
export async function scanRegion(photoId: string, blob: Blob, box: Box): Promise<Bag | null> {
  const res = await scanPhoto(photoId, blob, undefined, box);
  const b = res.bags[0];
  return b ? { ...b, box } : null;
}

/** 手动新建一袋（没有二维码或识别不出时） */
/** 手机实时扫到的二维码原文 → 料袋（放在照片上给定的框里）；不认识的码返回 null */
export function bagFromQrText(text: string, photo: string, box: Box): Bag | null {
  const qr = parseLcscQr(text);
  return qr ? bagFromQr(qr, photo, box) : null;
}

/** 二维码解析结果 → 料袋：立创标签带 pc/pm/qty；自己从料单打的标签还带 val/fp/refs */
export function bagFromQr(qr: LcscQr, photo: string, box: Box): Bag {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const bag: Bag = {
    id: bagIdFromQr(qr),
    photo,
    box,
    source: 'qr',
    qr,
    lcsc: str(qr.pc)?.toUpperCase(),
    mpn: str(qr.pm),
    qty: qr.qty,
  };
  const val = str(qr.val);
  if (val) bag.value = val;
  const fp = str(qr.fp);
  if (fp) bag.package = packageFromFootprint(fp) ?? fp;
  const refs = parseQrRefs(qr.refs);
  if (refs.length) bag.refs = refs;
  return bag;
}

/** 料单标签上的位号（空格分隔） */
export function parseQrRefs(v: unknown): string[] {
  if (typeof v !== 'string') return [];
  return [...new Set(v.split(/[\s,;，、]+/).filter(Boolean))];
}

export function newManualBag(photo: string, box: Box): Bag {
  return { id: `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, photo, box, source: 'manual' };
}

type RawResult = Extract<ScanMessage, { type: 'result' }>;

/**
 * 并行识别用几个 Worker：留一个核给界面，最多 8 个（实测 12MP 照片 1 线程 17s、4 线程 4.9s、8 线程 3.0s，再多收益很小；
 * 每个 Worker 要解一份整图，约 50MB）。内存小的机器少开。
 */
export const scanThreads = () => {
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return Math.max(1, Math.min(mem <= 4 ? 3 : 8, (navigator.hardwareConcurrency || 4) - 1));
};

/** 在后台 Worker 里识别一张照片，返回该照片上的料袋。整张照片拆给几个 Worker 并行；框选的小区域单线程。 */
export async function scanPhoto(
  photoId: string,
  blob: Blob,
  onProgress?: (done: number, total: number, found: number) => void,
  region?: Box,
  upscale?: 'lanczos' | 'canvas',
  threads = scanThreads(),
): Promise<ScanOutcome> {
  let m: RawResult;
  if (!region && threads > 1) {
    try {
      m = await scanPool(photoId, blob, threads, onProgress, upscale);
    } catch (e) {
      // 并行失败（多半是内存不够）：退回单线程再来一遍
      console.warn('[bagscan] 并行识别失败，改单线程', e);
      m = await scanSingle(photoId, blob, onProgress, region, upscale);
    }
  } else m = await scanSingle(photoId, blob, onProgress, region, upscale);
  return { ...toBags(photoId, m.width, m.height, m.codes), codes: m.codes.map(roundMark), unread: m.unread.map((c) => labelBoxFromQr(c, m.width, m.height)), qrSize: medianSide(m.codes), failed: m.failed, total: m.total, firstError: m.firstError };
}

function scanSingle(photoId: string, blob: Blob, onProgress?: (done: number, total: number, found: number) => void, region?: Box, upscale?: 'lanczos' | 'canvas'): Promise<RawResult> {
  const worker = createScanWorker();
  return new Promise((resolve, reject) => {
    worker.onmessage = (ev: MessageEvent<ScanMessage>) => {
      const m = ev.data;
      if (m.type === 'progress') onProgress?.(m.done, m.total, m.found);
      else if (m.type === 'error') {
        worker.terminate();
        reject(new Error(m.message));
      } else {
        worker.terminate();
        resolve(m);
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || t('识别线程出错')));
    };
    worker.postMessage({ id: photoId, blob, region, upscale });
  });
}

/**
 * 线程池识别：分块和参数与单线程一样，几个 Worker 各解一份整图，主线程一块一块派活（谁闲给谁）。
 * 同一个码在几块里都读到时，留编号最小那块的位置，结果和单线程一致、与并行先后无关。
 */
function scanPool(photoId: string, blob: Blob, n: number, onProgress?: (done: number, total: number, found: number) => void, upscale?: 'lanczos' | 'canvas'): Promise<RawResult> {
  const workers = Array.from({ length: n }, () => createScanWorker());
  const stop = () => workers.forEach((w) => w.terminate());
  return new Promise((resolve, reject) => {
    let W = 0;
    let H = 0;
    let jobs = -1;
    let next = 0;
    let done = 0;
    let failed = 0;
    let firstError: string | undefined;
    const found = new Map<string, { code: FoundCode; i: number }>();
    const misses: { i: number; c: [number, number][] }[] = [];
    let cands: ReturnType<typeof rescueCandidates> | null = null;
    let nextC = 0;
    let doneC = 0;
    const unread: [number, number][][] = [];
    const total = () => (jobs < 0 ? 0 : jobs + (cands?.length ?? 0));
    let over = false;
    const fail = (msg: string) => {
      if (over) return;
      over = true;
      clearTimeout(boot);
      stop();
      reject(new Error(msg));
    };
    // 线程起不来（嘉立创里内联 Worker 受限、内存不够）就别干等：20 秒还没一个准备好，退回单线程
    const boot = setTimeout(() => jobs < 0 && fail(t('识别线程启动超时')), 20000);

    const send = (w: Worker, r: PoolRequest) => w.postMessage(r);
    /** 给闲下来的 Worker 派下一件活；没活了返回 false */
    const feed = (w: Worker): boolean => {
      if (next < jobs) {
        send(w, { type: 'job', i: next++ });
        return true;
      }
      if (cands && nextC < cands.length) {
        const c = cands[nextC];
        const half = c.side * 0.9;
        send(w, { type: 'rescue', c: nextC++, rect: [c.cx - half, c.cy - half, c.cx + half, c.cy + half], known: [...found.keys()] });
        return true;
      }
      return false;
    };
    const idle: Worker[] = [];
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(boot);
      stop();
      const codes = [...found.values()].sort((a, b) => a.i - b.i).map((x) => x.code);
      resolve({ type: 'result', id: photoId, width: W, height: H, codes, unread, failed, total: total(), firstError });
    };
    /** 整图都扫完了：算补救候选，开始补救 */
    const startRescue = () => {
      misses.sort((a, b) => a.i - b.i);
      cands = rescueCandidates(
        misses.map((m) => m.c),
        [...found.values()].map((x) => x.code),
      );
      if (!cands.length) return finish();
      while (idle.length && feed(idle[0])) idle.shift();
    };

    workers.forEach((w) => {
      w.onerror = (e) => fail(e.message || t('识别线程出错'));
      w.onmessage = (ev: MessageEvent<PoolMessage>) => {
        const m = ev.data;
        if (m.type === 'error') return fail(m.message);
        if (m.type === 'ready') {
          if (jobs < 0) {
            jobs = m.jobs;
            W = m.width;
            H = m.height;
          }
          if (!feed(w)) idle.push(w);
          return;
        }
        if (m.type === 'jobDone') {
          done++;
          if (m.error) {
            failed++;
            firstError ??= m.error;
          }
          for (const c of m.codes) {
            const old = found.get(c.text);
            if (!old || m.i < old.i) found.set(c.text, { code: c, i: m.i });
          }
          m.misses.forEach((c) => misses.push({ i: m.i, c }));
          if (done % 4 === 0 || done === jobs) onProgress?.(done, total(), found.size);
          if (done === jobs) {
            idle.push(w);
            return startRescue();
          }
        } else {
          doneC++;
          if (m.error && !m.code) {
            failed++;
            firstError ??= m.error;
          }
          if (m.code && !found.has(m.code.text)) found.set(m.code.text, { code: m.code, i: jobs + m.c });
          else unread[m.c] = cands![m.c].corners;
          onProgress?.(done + doneC, total(), found.size);
          if (doneC === cands!.length) {
            // unread 按候选顺序，去掉空位
            unread.splice(0, unread.length, ...unread.filter(Boolean));
            return finish();
          }
        }
        if (!feed(w)) idle.push(w);
      };
      send(w, { type: 'init', blob, upscale });
    });
  });
}

function toBags(photo: string, width: number, height: number, codes: FoundCode[]): Omit<ScanOutcome, 'codes' | 'unread' | 'qrSize' | 'failed' | 'total' | 'firstError'> {
  const bags: Bag[] = [];
  const others: string[] = [];
  for (const c of codes) {
    const qr = parseLcscQr(c.text);
    if (!qr) {
      others.push(c.text);
      continue;
    }
    bags.push(bagFromQr(qr, photo, labelBoxFromQr(c.corners, width, height)));
  }
  return { width, height, bags, others };
}

/**
 * 立创标签上二维码在右下区域、标签大约是码的 3.2 倍宽、2.4 倍高。
 * 方向未知（袋子可能任意旋转），这里取以码为中心、边长约 2.6 倍码宽的正方形，
 * 足够在照片上圈出“这一袋”，用户可再手动调整。
 */
function labelBoxFromQr(corners: [number, number][], W: number, H: number): Box {
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const r = side * 1.3;
  return [clamp(cx - r, 0, W), clamp(cy - r, 0, H), clamp(cx + r, 0, W), clamp(cy + r, 0, H)].map(Math.round) as Box;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function medianSide(codes: FoundCode[]): number | undefined {
  const s = codes.map(({ corners: [a, b] }) => Math.hypot(b[0] - a[0], b[1] - a[1])).sort((x, y) => x - y);
  return s.length ? Math.round(s[s.length >> 1]) : undefined;
}

const roundMark = (c: FoundCode): QrMark => ({ text: c.text, corners: c.corners.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]) });

/**
 * 合并新识别结果到已有料袋。同 id 的保留旧记录（位置、手填的值/封装/备注、数量可能已被人工改过），
 * 但二维码内容和由它得到的型号用新的——旧版本解码有乱码，重扫时借此修好。
 */
export function mergeBags(existing: Bag[], incoming: Bag[]): { bags: Bag[]; added: number; dup: number; updated: number } {
  const index = new Map(existing.map((b, i) => [b.id, i]));
  const out = existing.slice();
  let added = 0;
  let dup = 0;
  let updated = 0;
  for (const b of incoming) {
    const i = index.get(b.id);
    if (i === undefined) {
      index.set(b.id, out.length);
      out.push(b);
      added++;
      continue;
    }
    dup++;
    const old = out[i];
    if (b.qr && old.source === 'qr' && old.qr?.raw !== b.qr.raw) {
      out[i] = {
        ...old,
        qr: b.qr,
        lcsc: b.lcsc,
        mpn: b.mpn,
        ...(b.value !== undefined ? { value: b.value } : {}),
        ...(b.package !== undefined ? { package: b.package } : {}),
        ...(b.refs !== undefined ? { refs: b.refs } : {}),
      };
      updated++;
    }
  }
  return { bags: out, added, dup, updated };
}

/** 二维码文本是否像旧版本的错误解码（GBK 被当成 Latin-1 / Shift-JIS 解出的乱码；× ÷ 除外） */
export function looksGarbled(b: Bag): boolean {
  if (!b.qr) return false;
  for (const ch of b.qr.raw) {
    const c = ch.codePointAt(0)!;
    if (c === 0xfffd) return true; // 替换符
    if (c >= 0xc0 && c <= 0xff && c !== 0xd7 && c !== 0xf7) return true; // Latin-1 高位
    if (c >= 0xff61 && c <= 0xff9f) return true; // 半角片假名（Shift-JIS）
  }
  return false;
}
