// 真实板图：把 Gerber（zip）渲染成顶面/底面 SVG，当 BoardView 的底图。
// 渲染用 @tracespace/core（MIT）。SVG 的 viewBox 就是板框外接框（mm），
// 和 Board 里板框外接框对齐即可，不依赖两边原点是否一致。
import { unzipSync, strFromU8 } from 'fflate';
import type { Box } from '@schema/types';
import { parseMtl, parseObj, prepareModel, type Model3d } from './board3d';
import { t } from './i18n';

export interface BoardArt {
  format: 'bagscan.boardart';
  version: 1;
  /** 生成时对应的板子名，用来提示是否过期 */
  board?: string;
  /** 来源：jlceda / 文件名 */
  source?: string;
  /** 板框外接框，Gerber 坐标（SVG 里 Y 已取反）：[x, y, w, h] mm */
  viewBox: [number, number, number, number];
  top: string;
  /** 底面已经左右镜像（翻过来看） */
  bottom: string;
  /** 3D 器件（嘉立创导出的 OBJ，只留两面器件）；坐标系和 Gerber 相同 */
  model?: Model3d;
}

/** OBJ 压缩包（嘉立创 get3DFile 导出）→ 两面器件网格 */
export function modelFromObjZip(zip: ArrayBuffer | Uint8Array): Model3d {
  const entries = unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip));
  const names = Object.keys(entries);
  const obj = names.find((n) => /\.obj$/i.test(n));
  if (!obj) throw new Error(t('压缩包里没有 OBJ 模型'));
  const mtl = names.find((n) => /\.mtl$/i.test(n));
  const mesh = parseObj(strFromU8(entries[obj]), parseMtl(mtl ? strFromU8(entries[mtl]) : ''));
  if (!mesh.pos.length) throw new Error(t('3D 模型是空的'));
  return prepareModel(mesh);
}

/** 不画的层：钻孔图例、文档层、飞针数据等 */
const SKIP = /drilldrawing|document|flyingprobe|\.(gdd|gdl|json|pdf|csv|xlsx?|md|html?|png|jpe?g|rpt|pos)$/i;

/** 内容像 Gerber（%FS / %MO / G04）或 Excellon 钻孔（M48）；压缩包里常夹着说明 txt，不认识的文件会让渲染整体失败 */
export const looksLikeGerber = (text: string) => /%FS[LT]?[AI]|%MO(MM|IN)|^G04|^M48/m.test(text.slice(0, 4000));

/** zip（Gerber + 钻孔）→ 板图 */
export async function artFromGerberZip(zip: ArrayBuffer | Uint8Array, opts: { board?: string; source?: string; withGeometry?: boolean } = {}): Promise<BoardArt & { geometry?: GerberGeometry }> {
  const entries = unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip));
  const files = Object.entries(entries)
    .filter(([name, data]) => data.length && !name.endsWith('/') && !SKIP.test(name))
    .map(([name, data]) => [name, strFromU8(data)] as const)
    .filter(([, text]) => looksLikeGerber(text))
    .map(([name, text]) => new File([text], name.split('/').pop()!, { type: 'text/plain' }));
  if (!files.length) throw new Error(t('压缩包里没有 Gerber 文件'));
  return artFromGerberFiles(files, opts);
}

/** Gerber 里量出来的几何：给生产文件导入用（对齐坐标、配焊盘）。Gerber 坐标，Y 向上，单位 mm */
export interface GerberPad {
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
}
export interface GerberGeometry {
  /** 焊盘：钢网层的全部图形 + 铜层上的焊盘（闪烁图形，去掉过孔大小的圆） */
  pads: { top: GerberPad[]; bottom: GerberPad[] };
  /** 板框外接框 [x0, y0, x1, y1]（和板图 viewBox 一致） */
  outline: Box | null;
  /** 板框线（每段一条折线） */
  edges: [number, number][][];
}

export async function artFromGerberFiles(files: File[], opts: { board?: string; source?: string; withGeometry?: boolean } = {}): Promise<BoardArt & { geometry?: GerberGeometry }> {
  const { read, plot, renderLayers, renderBoard, stringifySvg } = await import('@tracespace/core');
  const readResult = await read(files);
  // tracespace 按文件名猜层：KiCad 的装配图 F_Fab / B_Fab 会被当成钻孔层（在板图上打出假孔），胶层、用户层等也不是板子本身。
  // 嘉立创的钻孔图（Gerber_DrillDrawingLayer.GDD，画的是钻孔符号表）同理。这些都按“图纸”处理，不画进板图
  for (const l of readResult.layers as { filename?: string; type: string | null; side: string | null }[]) {
    const n = l.filename ?? '';
    if (l.type && l.type !== 'drawing' && (/(^|[-_.\s])(fab|courtyard|crtyd|adhesive|adhes|assembly|user|eco\d|comments?|cmts|drawings?|dwgs|margin)([-_.\s]|$)/i.test(n) || /drill.?drawing|\.gdd$|\.gdl$/i.test(n)))
      ((l.type = 'drawing'), (l.side = null));
  }
  const types = new Set(readResult.layers.map((l) => l.type));
  if (!types.has('outline') && !types.has('copper')) throw new Error(t('没认出板框或铜层，确认是 Gerber 文件'));
  const plotResult = plot(readResult);
  const layers = renderLayers(plotResult);
  const { top, bottom } = renderBoard(layers);
  const vb = layers.boardShapeRender.viewBox;
  // 英制 Gerber：板图 SVG 自己的坐标是英寸，这里的 viewBox 统一换成 mm（BoardView 按 mm 画）
  const outlineLayer = readResult.layers.find((l) => l.type === 'outline') ?? readResult.layers.find((l) => l.type === 'copper');
  const k = outlineLayer && plotResult.plotTreesById[outlineLayer.id]?.units === 'in' ? 25.4 : 1;
  const viewBox: [number, number, number, number] = [vb[0] * k, vb[1] * k, vb[2] * k, vb[3] * k];
  const art: BoardArt & { geometry?: GerberGeometry } = {
    format: 'bagscan.boardart',
    version: 1,
    board: opts.board,
    source: opts.source,
    viewBox,
    top: stringifySvg(top),
    bottom: stringifySvg(bottom),
  };
  if (opts.withGeometry) art.geometry = gerberGeometry(readResult.layers, plotResult.plotTreesById as Record<string, ImageTree>, viewBox);
  return art;
}

// tracespace 绘图树（只用到这些字段）
type Seg = { type: 'line' | 'arc'; start: number[]; end: number[]; center?: number[]; radius?: number };
type Shape = { type: string; erase?: boolean; cx?: number; cy?: number; r?: number; x?: number; y?: number; xSize?: number; ySize?: number; points?: number[][]; segments?: Seg[]; shapes?: Shape[] };
type Graphic = { type: string; shape?: Shape; segments?: Seg[] };
type ImageTree = { units: 'mm' | 'in'; children: Graphic[] };

const segPoints = (s: Seg): number[][] => {
  if (s.type !== 'arc' || !s.center || !s.radius) return [s.start, s.end];
  const [cx, cy] = s.center;
  let a0 = s.start[2] ?? Math.atan2(s.start[1] - cy, s.start[0] - cx);
  let a1 = s.end[2] ?? Math.atan2(s.end[1] - cy, s.end[0] - cx);
  if (Math.abs(a1 - a0) < 1e-9) a1 = a0 + 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 18)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + s.radius! * Math.cos(a), cy + s.radius! * Math.sin(a)];
  });
};

/** 一个图形的外接框 */
function shapeBox(s: Shape): Box | null {
  switch (s.type) {
    case 'circle':
      return [s.cx! - s.r!, s.cy! - s.r!, s.cx! + s.r!, s.cy! + s.r!];
    case 'rectangle':
      return [s.x!, s.y!, s.x! + s.xSize!, s.y! + s.ySize!];
    case 'polygon':
      return ptsBox(s.points ?? []);
    case 'outline':
      return ptsBox((s.segments ?? []).flatMap(segPoints));
    case 'layeredShape': {
      const boxes = (s.shapes ?? [])
        .filter((x) => !x.erase)
        .map(shapeBox)
        .filter((b): b is Box => !!b);
      return boxes.length ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : null;
    }
  }
  return null;
}
const ptsBox = (pts: number[][]): Box | null => (pts.length ? [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))] : null);

function gerberGeometry(layers: { id: string; type: string | null; side: string | null }[], trees: Record<string, ImageTree>, viewBox: [number, number, number, number]): GerberGeometry {
  const padsOf = (side: 'top' | 'bottom'): GerberPad[] => {
    const out: GerberPad[] = [];
    const add = (type: 'solderpaste' | 'copper') => {
      for (const l of layers.filter((x) => x.type === type && x.side === side)) {
        const tree = trees[l.id];
        if (!tree) continue;
        const k = tree.units === 'in' ? 25.4 : 1;
        for (const g of tree.children) {
          let b: Box | null = null;
          let round = false;
          if (g.type === 'imageShape' && g.shape) {
            b = shapeBox(g.shape);
            round = g.shape.type === 'circle';
          } else if (g.type === 'imageRegion' && type === 'solderpaste') b = ptsBox((g.segments ?? []).flatMap(segPoints));
          if (!b) continue;
          const w = (b[2] - b[0]) * k;
          const h = (b[3] - b[1]) * k;
          if (w > 15 || h > 15 || w <= 0 || h <= 0) continue;
          // 铜层上的小圆多半是过孔
          if (type === 'copper' && round && w < 0.7) continue;
          const pad = { x: ((b[0] + b[2]) / 2) * k, y: ((b[1] + b[3]) / 2) * k, w, h, round: round || undefined };
          // 钢网已有的焊盘，铜层上同一个位置的不再重复加
          if (type === 'copper' && out.some((p) => Math.abs(p.x - pad.x) < Math.max(p.w, 0.2) / 2 && Math.abs(p.y - pad.y) < Math.max(p.h, 0.2) / 2)) continue;
          out.push(pad);
        }
      }
    };
    add('solderpaste');
    add('copper');
    return out;
  };
  const edges: [number, number][][] = [];
  for (const l of layers.filter((x) => x.type === 'outline')) {
    const tree = trees[l.id];
    if (!tree) continue;
    const k = tree.units === 'in' ? 25.4 : 1;
    for (const g of tree.children) for (const s of g.segments ?? []) edges.push(segPoints(s).map(([x, y]) => [x * k, y * k] as [number, number]));
  }
  const [x, y, w, h] = viewBox;
  return { pads: { top: padsOf('top'), bottom: padsOf('bottom') }, outline: w > 0 && h > 0 ? [x, -y - h, x + w, -y] : null, edges };
}

/** 板子颜色（阻焊）。tracespace 的配色写死在 SVG 里，显示时替换，换颜色不用重新导出 */
export type MaskColor = 'blue' | 'green' | 'black' | 'red' | 'white';
/** label 是中文原文，显示时用 t(label) */
export const MASK_COLORS: Record<MaskColor, { label: string; mask: string; opacity: number; silk: string; swatch: string }> = {
  blue: { label: '蓝', mask: '#1f63c6', opacity: 0.88, silk: '#ffffff', swatch: '#1f63c6' }, // i18n-ignore
  green: { label: '绿', mask: '#1d7d3c', opacity: 0.88, silk: '#ffffff', swatch: '#1d7d3c' }, // i18n-ignore
  black: { label: '黑', mask: '#1c1d20', opacity: 0.92, silk: '#ffffff', swatch: '#1c1d20' }, // i18n-ignore
  red: { label: '红', mask: '#b8262a', opacity: 0.88, silk: '#ffffff', swatch: '#b8262a' }, // i18n-ignore
  white: { label: '白', mask: '#f2f2ee', opacity: 0.94, silk: '#222222', swatch: '#f2f2ee' }, // i18n-ignore
};

export function recolorArt(svg: string, color: MaskColor): string {
  const c = MASK_COLORS[color];
  return svg
    .replace('fill="#004200" opacity="0.8"', `fill="${c.mask}" opacity="${c.opacity}"`)
    .replace('fill="#666"', 'fill="#8a8578"')
    .replace('color="#c93"', 'color="#d9ad55"')
    .replace(/(opacity="[\d.]+"[^>]*><\/rect><g color=)"#fff"/, `$1"${c.silk}"`)
    .replace('color="#999"', 'color="#d4d4d0"');
}
