// 照片转正 / 旋转 / 拼接：生成新图，并把料袋框和二维码角点换算过去。

import type { Box, Inventory, Photo, QrMark } from '@schema/types';
import { apply, transformBox, uprightTurns, type Mat3 } from './geometry';
import { t } from './i18n';
import { createWarpWorker } from './workers';
import type { WarpMessage } from './warp.worker';

/**
 * 用新照片替换 sources 里的照片：sources 上的料袋改挂到新照片、框按变换换算；
 * 新照片放在第一张原照片的位置；二维码角点合并（同一个码只留一份）。
 */
export function replacePhotos(inv: Inventory, transforms: Record<string, Mat3>, photo: Omit<Photo, 'codes' | 'unread'>): Inventory {
  const ids = Object.keys(transforms);
  const clampBox = ([x0, y0, x1, y1]: Box): Box => [
    Math.max(0, x0),
    Math.max(0, y0),
    Math.min(photo.width, x1),
    Math.min(photo.height, y1),
  ];
  const seen = new Set<string>();
  const codes: QrMark[] = [];
  for (const p of inv.photos)
    if (transforms[p.id])
      for (const c of p.codes ?? []) {
        if (seen.has(c.text)) continue;
        seen.add(c.text);
        codes.push({ text: c.text, corners: c.corners.map((q) => apply(transforms[p.id], q).map((v) => Math.round(v * 10) / 10) as [number, number]) });
      }
  const unread = inv.photos.flatMap((p) => (transforms[p.id] ? (p.unread ?? []).map((b) => clampBox(transformBox(transforms[p.id], b))) : []));
  const first = inv.photos.findIndex((p) => ids.includes(p.id));
  const photos = inv.photos.filter((p) => !ids.includes(p.id));
  photos.splice(first < 0 ? photos.length : first, 0, { ...photo, codes, unread });
  return pruneUnread({
    ...inv,
    photos,
    bags: inv.bags.map((b) => (transforms[b.photo] ? { ...b, photo: photo.id, box: clampBox(transformBox(transforms[b.photo], b.box)) } : b)),
  });
}

/**
 * 去掉已经有料袋的“未读出”框：中心落在同一照片某个料袋框里（补录过了，或拼接后另一张照片读出来了），
 * 以及互相重叠的重复框。
 */
export function pruneUnread(inv: Inventory): Inventory {
  let changed = false;
  const inside = (b: Box, [x0, y0, x1, y1]: Box) => {
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
  };
  const photos = inv.photos.map((p) => {
    if (!p.unread?.length) return p;
    const boxes = inv.bags.filter((b) => b.photo === p.id).map((b) => b.box);
    const keep: Box[] = [];
    for (const u of p.unread) if (!boxes.some((b) => inside(u, b) || inside(b, u)) && !keep.some((k) => inside(u, k))) keep.push(u);
    if (keep.length === p.unread.length) return p;
    changed = true;
    return { ...p, unread: keep };
  });
  return changed ? { ...inv, photos } : inv;
}

const sameBox = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** 照片上这个位置是不是一个“未读出”框（坐标完全一致） */
export function isUnreadBox(inv: Inventory, photo: string, box: Box): boolean {
  return !!inv.photos.find((p) => p.id === photo)?.unread?.some((u) => sameBox(u, box));
}

/** 删掉一个“未读出”框（认错了的位置，比如桌面上的反光）；没有这个框时返回原对象 */
export function dropUnread(inv: Inventory, photo: string, box: Box): Inventory {
  if (!isUnreadBox(inv, photo, box)) return inv;
  return { ...inv, photos: inv.photos.map((p) => (p.id === photo ? { ...p, unread: p.unread!.filter((u) => !sameBox(u, box)) } : p)) };
}

/** 按照片里二维码方向，转正需要的顺时针 90° 次数；没有二维码返回 0 */
export function autoTurns(p: Photo): number {
  return uprightTurns(p.codes ?? []);
}

/** 在 Worker 里按变换重采样生成新图 */
export function warp(
  sources: { blob: Blob; M: Mat3 }[],
  width: number,
  height: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const worker = createWarpWorker();
  return new Promise((resolve, reject) => {
    worker.onmessage = (ev: MessageEvent<WarpMessage>) => {
      const m = ev.data;
      if (m.type === 'progress') return onProgress?.(m.done, m.total);
      worker.terminate();
      if (m.type === 'error') reject(new Error(t(m.message)));
      else resolve(m.blob);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || t('处理线程出错（可能是内存不够）')));
    };
    worker.postMessage({ id: 'warp', sources, width, height });
  });
}

export const newPhotoId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
