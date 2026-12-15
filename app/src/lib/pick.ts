// 取料顺序：按照片走，同一张照片里按“行”从上到下、行内从左到右，
// 这样拿料时视线和手按顺序扫过去，不用来回找。
import type { Bag, Photo } from '@schema/types';
import { t } from './i18n';
import { refKey } from './kicadPcb';
import type { PickLine } from './match';

export function orderPickLines(lines: PickLine[], photos: Photo[]): PickLine[] {
  const photoIdx = new Map(photos.map((p, i) => [p.id, i]));
  const byPhoto = new Map<string, PickLine[]>();
  for (const l of lines) byPhoto.set(l.bag.photo, [...(byPhoto.get(l.bag.photo) ?? []), l]);
  const out: PickLine[] = [];
  const keys = [...byPhoto.keys()].sort((a, b) => (photoIdx.get(a) ?? 1e9) - (photoIdx.get(b) ?? 1e9));
  for (const k of keys) out.push(...readingOrder(byPhoto.get(k)!));
  // 位号在每行内也排好序
  return out.map((l) => ({ ...l, refs: [...l.refs].sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref))) }));
}

/** 按阅读顺序排：中心 y 相差不到半个框高的算同一行 */
function readingOrder(lines: PickLine[]): PickLine[] {
  const cy = (b: Bag) => (b.box[1] + b.box[3]) / 2;
  const cx = (b: Bag) => (b.box[0] + b.box[2]) / 2;
  const sorted = [...lines].sort((a, b) => cy(a.bag) - cy(b.bag));
  const heights = sorted.map((l) => l.bag.box[3] - l.bag.box[1]).sort((a, b) => a - b);
  const tol = (heights[heights.length >> 1] ?? 0) / 2;
  const rows: PickLine[][] = [];
  for (const l of sorted) {
    const row = rows[rows.length - 1];
    if (row && cy(l.bag) - cy(row[0].bag) <= tol) row.push(l);
    else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => cx(a.bag) - cx(b.bag)));
}

/** 下一袋未取的（从 from 之后找，找不到再从头找） */
export function nextUnpicked(lines: PickLine[], picked: Set<string>, from = -1): number {
  for (let k = 1; k <= lines.length; k++) {
    const i = (from + k) % lines.length;
    if (!picked.has(lines[i].bag.id)) return i;
  }
  return -1;
}

/** 取料单 CSV（带 BOM，Excel 直接打开不乱码）：按取料顺序，一袋一行 */
export function pickCsv(lines: PickLine[], photos: Photo[]): string {
  const name = new Map(photos.map((p) => [p.id, p.name ?? p.id]));
  const cell = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [[t('序号'), t('照片'), t('C 编号'), t('型号'), t('规格'), t('取数'), t('袋内数量'), t('够不够'), t('位号')]];
  lines.forEach((l, i) =>
    rows.push([
      String(i + 1),
      name.get(l.bag.photo) ?? '',
      l.bag.lcsc ?? '',
      l.bag.mpn ?? '',
      [l.bag.value, l.bag.package].filter(Boolean).join(' '),
      String(l.need),
      l.bag.qty === undefined ? '' : String(l.bag.qty),
      l.short ? t('不够') : '',
      l.refs.map((r) => r.ref).join(' '),
    ]),
  );
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
