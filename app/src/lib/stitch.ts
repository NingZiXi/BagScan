// 多张重叠照片拼成一张全景：用同时出现在两张照片里的二维码（每个码 4 个角点）配准。
// 这里只算变换，像素重采样在 warp.worker 里做。

import type { Photo, QrMark } from '@schema/types';
import { t } from './i18n';
import { apply, fitAffine, fitHomography, mul, rmsError, rotation, uprightTurns, type Mat3, type Pt } from './geometry';

/** 两张照片至少要有几个共同的二维码才拼（1 个码的 4 个角太集中，外推到整张照片误差太大） */
export const MIN_SHARED = 2;
/** 全景最大像素数，超过就整体缩小（浏览器画布和内存都有上限） */
export const MAX_PIXELS = 40e6;

export interface Link {
  a: string;
  b: string;
  shared: number;
  model?: 'homography' | 'affine';
  /** 角点重投影均方根误差，像素 */
  rms?: number;
}

export interface StitchPlan {
  /** 每张照片：原图坐标 → 全景坐标 */
  transforms: Record<string, Mat3>;
  width: number;
  height: number;
  /** 全景相对参考照片转了几个 90°（顺时针） */
  turns: number;
  scale: number;
  links: Link[];
}

type P = Pick<Photo, 'id' | 'width' | 'height' | 'name'> & { codes: QrMark[] };

function sharedPoints(from: P, to: P): { src: Pt[]; dst: Pt[]; n: number } {
  const m = new Map(to.codes.map((c) => [c.text, c]));
  const src: Pt[] = [];
  const dst: Pt[] = [];
  let n = 0;
  const seen = new Set<string>();
  for (const c of from.codes) {
    const k = c.text; // 同一袋料的二维码内容完全相同（含订单号和批次）
    const o = m.get(k);
    if (!o || seen.has(k)) continue;
    seen.add(k);
    n++;
    for (let i = 0; i < 4; i++) {
      src.push(c.corners[i]);
      dst.push(o.corners[i]);
    }
  }
  return { src, dst, n };
}

/** 两两统计共同二维码数 */
export function sharedCounts(photos: P[]): Link[] {
  const out: Link[] = [];
  for (let i = 0; i < photos.length; i++)
    for (let j = i + 1; j < photos.length; j++) {
      const n = sharedPoints(photos[i], photos[j]).n;
      if (n) out.push({ a: photos[i].id, b: photos[j].id, shared: n });
    }
  return out;
}

/**
 * 建议拼接的照片：有足够多相同料袋（二维码）的照片连成一组，两张以上才算。
 * 每组按照片原来的先后排；没记录二维码位置的照片不参与。
 */
export function suggestStitch(photos: Pick<Photo, 'id' | 'width' | 'height' | 'name' | 'codes'>[]): string[][] {
  const ready = photos.filter((p): p is P => !!p.codes?.length);
  const links = sharedCounts(ready).filter((l) => l.shared >= MIN_SHARED);
  const root = new Map(ready.map((p) => [p.id, p.id]));
  const find = (x: string): string => {
    while (root.get(x) !== x) x = root.get(x)!;
    return x;
  };
  for (const l of links) root.set(find(l.a), find(l.b));
  const groups = new Map<string, string[]>();
  for (const p of ready) {
    const r = find(p.id);
    groups.set(r, [...(groups.get(r) ?? []), p.id]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** 多边形面积（有符号） */
function area(ps: Pt[]): number {
  let s = 0;
  for (let i = 0; i < ps.length; i++) {
    const [x0, y0] = ps[i];
    const [x1, y1] = ps[(i + 1) % ps.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/**
 * from → to 的变换。共同码多时用单应（能纠正透视），少或者单应把整张照片扭得离谱时退回仿射。
 */
function fitPair(from: P, to: P): { M: Mat3; model: 'homography' | 'affine'; rms: number } {
  const { src, dst, n } = sharedPoints(from, to);
  const A = fitAffine(src, dst);
  const rmsA = rmsError(A, src, dst);
  if (n >= 4) {
    try {
      const H = fitHomography(src, dst);
      const quad: Pt[] = [[0, 0], [from.width, 0], [from.width, from.height], [0, from.height]];
      const aH = area(quad.map((p) => apply(H, p)));
      const aA = area(quad.map((p) => apply(A, p)));
      const sane = Math.sign(aH) === Math.sign(aA) && aH / aA > 0.8 && aH / aA < 1.25 && convex(quad.map((p) => apply(H, p)));
      if (sane) return { M: H, model: 'homography', rms: rmsError(H, src, dst) };
    } catch {
      /* 退化就用仿射 */
    }
  }
  return { M: A, model: 'affine', rms: rmsA };
}

function convex(ps: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < ps.length; i++) {
    const [ax, ay] = ps[i];
    const [bx, by] = ps[(i + 1) % ps.length];
    const [cx, cy] = ps[(i + 2) % ps.length];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (!z) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/**
 * 规划拼接。参考照片取连接最多的那张；其余照片沿“共同二维码”连成的树逐级变换到参考照片坐标，
 * 再按二维码方向整体转正、平移到正坐标、必要时缩小。
 */
export function planStitch(photos: P[], maxPixels = MAX_PIXELS): StitchPlan {
  if (photos.length < 2) throw new Error(t('至少选 2 张照片'));
  const links = sharedCounts(photos).filter((l) => l.shared >= MIN_SHARED);
  const byId = new Map(photos.map((p) => [p.id, p]));
  const degree = (id: string) => links.filter((l) => l.a === id || l.b === id).reduce((s, l) => s + l.shared, 0);
  const ref = [...photos].sort((x, y) => degree(y.id) - degree(x.id))[0];

  // 广度优先，边按共同码多的优先
  const toRef = new Map<string, Mat3>([[ref.id, [1, 0, 0, 0, 1, 0, 0, 0, 1]]]);
  const used: Link[] = [];
  const queue = [ref.id];
  while (queue.length) {
    const cur = queue.shift()!;
    const edges = links.filter((l) => l.a === cur || l.b === cur).sort((x, y) => y.shared - x.shared);
    for (const l of edges) {
      const other = l.a === cur ? l.b : l.a;
      if (toRef.has(other)) continue;
      const fit = fitPair(byId.get(other)!, byId.get(cur)!);
      toRef.set(other, mul(toRef.get(cur)!, fit.M));
      used.push({ a: other, b: cur, shared: l.shared, model: fit.model, rms: fit.rms });
      queue.push(other);
    }
  }
  const lonely = photos.filter((p) => !toRef.has(p.id));
  if (lonely.length)
    throw new Error(
      t('{names} 和其他照片没有足够的共同二维码（两张照片至少要有 {n} 个相同料袋的标签同时拍到），不能拼接', {
        names: lonely.map((p) => p.name ?? p.id).join(t('、')),
        n: MIN_SHARED,
      }),
    );

  // 整体转正：所有二维码换到参考坐标后投票
  const allMarks = photos.flatMap((p) => p.codes.map((c) => ({ corners: c.corners.map((q) => apply(toRef.get(p.id)!, q)) })));
  const turns = uprightTurns(allMarks);
  const R = rotation(turns, 0, 0).M; // 只要旋转部分，平移下面统一处理

  // 外接范围
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of photos) {
    const M = mul(R, toRef.get(p.id)!);
    for (const q of [[0, 0], [p.width, 0], [p.width, p.height], [0, p.height]] as Pt[]) {
      const [x, y] = apply(M, q);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const w0 = maxX - minX;
  const h0 = maxY - minY;
  if (w0 * h0 > 400e6) throw new Error(t('拼出来的图大得不正常，配准可能出错了（共同二维码太少或分布太集中）'));
  const scale = Math.min(1, Math.sqrt(maxPixels / (w0 * h0)));
  const T: Mat3 = [scale, 0, -minX * scale, 0, scale, -minY * scale, 0, 0, 1];
  const transforms: Record<string, Mat3> = {};
  for (const p of photos) transforms[p.id] = mul(T, mul(R, toRef.get(p.id)!));
  return { transforms, width: Math.ceil(w0 * scale - 1e-6), height: Math.ceil(h0 * scale - 1e-6), turns, scale, links: used };
}

