// 真实板图：把 Gerber（zip）渲染成顶面/底面 SVG，当 BoardView 的底图。
// 渲染用 @tracespace/core（MIT）。SVG 的 viewBox 就是板框外接框（mm），
// 和 Board 里板框外接框对齐即可，不依赖两边原点是否一致。
import { unzipSync, strFromU8 } from 'fflate';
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
export async function artFromGerberZip(zip: ArrayBuffer | Uint8Array, opts: { board?: string; source?: string } = {}): Promise<BoardArt> {
  const entries = unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip));
  const files = Object.entries(entries)
    .filter(([name, data]) => data.length && !name.endsWith('/') && !SKIP.test(name))
    .map(([name, data]) => [name, strFromU8(data)] as const)
    .filter(([, text]) => looksLikeGerber(text))
    .map(([name, text]) => new File([text], name.split('/').pop()!, { type: 'text/plain' }));
  if (!files.length) throw new Error(t('压缩包里没有 Gerber 文件'));
  return artFromGerberFiles(files, opts);
}

export async function artFromGerberFiles(files: File[], opts: { board?: string; source?: string } = {}): Promise<BoardArt> {
  const { read, plot, renderLayers, renderBoard, stringifySvg } = await import('@tracespace/core');
  const readResult = await read(files);
  const types = new Set(readResult.layers.map((l) => l.type));
  if (!types.has('outline') && !types.has('copper')) throw new Error(t('没认出板框或铜层，确认是 Gerber 文件'));
  const layers = renderLayers(plot(readResult));
  const { top, bottom } = renderBoard(layers);
  const vb = layers.boardShapeRender.viewBox;
  return {
    format: 'bagscan.boardart',
    version: 1,
    board: opts.board,
    source: opts.source,
    viewBox: [vb[0], vb[1], vb[2], vb[3]],
    top: stringifySvg(top),
    bottom: stringifySvg(bottom),
  };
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
