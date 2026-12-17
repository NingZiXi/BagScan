// 板框核对：嘉立创里读到的板框和导出的 Gerber 板框对不上时，按 Gerber 改正板子。
// 板框是从 API 读“板框层上的折线”得来的：板框层上画了别的线（比如隔离带），或者板框用的不是折线，
// 读出来的外接框就会偏小 / 偏移，板图被挤进这个框里、和器件对不上（issue #1）。
// Gerber 的板框层只有真正的板框，生成板图时拿它来核对。
import type { Board, Box, Component } from '@schema/types';
import type { BoardArt, GerberGeometry } from './boardArt';

const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;

/** 板子坐标系下板框的外接框 */
function outlineBox(b: Board): Box | null {
  const pts = b.outline?.flat() ?? [];
  if (!pts.length) return b.size ? [0, 0, b.size.w, b.size.h] : null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * 板图的 Gerber 板框和板子的板框不一致、而器件都落在 Gerber 板框里时，返回改正后的板子：
 * 坐标原点挪到 Gerber 板框的左上角，板框和尺寸换成 Gerber 的；器件、焊盘一起平移，位号不变（焊接进度不受影响）。
 * 一致、没有原点信息（旧数据、KiCad、生产文件）、或者对不上器件（不敢乱改）时返回 null。
 */
export function fitBoardToArt(board: Board, art: Pick<BoardArt, 'viewBox'> & { geometry?: Pick<GerberGeometry, 'edges'> }): Board | null {
  const origin = board.source.origin;
  if (!origin || !board.components.length) return null;
  const [ox, oy] = origin;
  const [vx, vy, vw, vh] = art.viewBox;
  if (!(vw > 0 && vh > 0)) return null;
  // Gerber（mm，Y 向上；viewBox 的 y 是 -上边）→ 板子坐标（Y 向下，原点 origin）
  const art0: Box = [vx - ox, oy + vy, vx - ox + vw, oy + vy + vh];
  const cur = outlineBox(board);
  if (cur && cur.every((v, i) => near(v, art0[i]))) return null;
  // 器件中心基本都在 Gerber 板框里，才认为是读板框读错了（留 1mm 余量；允许个别器件放在板外）
  const inside = board.components.filter((c) => c.x >= art0[0] - 1 && c.x <= art0[2] + 1 && c.y >= art0[1] - 1 && c.y <= art0[3] + 1).length;
  if (inside < board.components.length * 0.8) return null;

  const dx = -art0[0];
  const dy = -art0[1];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const mx = (x: number) => r3(x + dx);
  const my = (y: number) => r3(y + dy);
  const box = (b: Box): Box => [mx(b[0]), my(b[1]), mx(b[2]), my(b[3])];
  const components: Component[] = board.components.map((c) => ({
    ...c,
    x: mx(c.x),
    y: my(c.y),
    ...(c.bbox ? { bbox: box(c.bbox) } : {}),
    ...(c.pads ? { pads: c.pads.map((p) => ({ ...p, x: mx(p.x), y: my(p.y) })) } : {}),
  }));
  const ox2 = r3(ox - dx);
  const oy2 = r3(oy + dy);
  const edges = art.geometry?.edges.filter((e) => e.length > 1) ?? [];
  const outline: [number, number][][] = edges.length
    ? edges.map((e) => e.map(([x, y]) => [r3(x - ox2), r3(oy2 - y)] as [number, number]))
    : [
        [
          [0, 0],
          [r3(vw), 0],
          [r3(vw), r3(vh)],
          [0, r3(vh)],
          [0, 0],
        ],
      ];
  return { ...board, source: { ...board.source, origin: [ox2, oy2] }, size: { w: r3(vw), h: r3(vh) }, outline, components };
}
