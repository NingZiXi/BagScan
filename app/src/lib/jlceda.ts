// 嘉立创EDA 专业版接入（面板跑在扩展的 iframe 里，可以直接用全局 eda 对象）。
// 采集（readEdaBoard，异步调用 API）和转换（jlcedaToBoard，纯函数，可测）分开。
//
// 已在客户端 4.1.126 实测的数据格式：
// - 坐标单位 mil，Y 轴向上；转换为 mm、Y 向下，原点取板框外接框的左上角
// - 层：1 = 顶层，2 = 底层
// - 焊盘 getState_Pad()：["RECT", w, h, 圆角], ["OVAL", w, h], ["ELLIPSE", w, h]；坐标、角度是绝对值
// - 板框：BOARD_OUTLINE(11) 层上的折线，getState_Polygon().polygon = [x0, y0, "L", x, y, …, "ARC", 角度, x, y, …]
import { t } from './i18n';
import { uniqueRefs } from './refs';
import type { Board, Box, Component, Pad } from '@schema/types';

const MIL = 0.0254;

export interface RawPin {
  num?: string;
  x: number;
  y: number;
  rotation?: number;
  pad?: unknown[] | null;
  hole?: unknown[] | null;
}

export interface RawComp {
  id: string;
  designator: string;
  layer: number;
  x: number;
  y: number;
  rotation?: number;
  footprint?: string;
  name?: string;
  props?: Record<string, string>;
  mpn?: string;
  lcsc?: string;
  bom?: boolean;
  bbox?: { minX: number; minY: number; maxX: number; maxY: number } | null;
  pins: RawPin[];
}

export interface RawBoard {
  name?: string;
  toolVersion?: string;
  /** 板框层上各条折线的 polygon 数组 */
  outlines: unknown[][];
  comps: RawComp[];
}

/** 嘉立创折线命令序列 → 点列（mil）。圆弧按角度细分。 */
export function polygonPoints(poly: unknown[]): [number, number][] {
  const pts: [number, number][] = [];
  let i = 0;
  const num = () => Number(poly[i++]);
  const isNum = () => i < poly.length && typeof poly[i] === 'number';
  if (isNum()) pts.push([num(), num()]);
  let cmd = 'L';
  while (i < poly.length) {
    if (typeof poly[i] === 'string') cmd = String(poly[i++]).toUpperCase();
    if (cmd === 'L') {
      while (isNum()) pts.push([num(), num()]);
    } else if (cmd === 'ARC' || cmd === 'CARC') {
      const ang = num();
      const end: [number, number] = [num(), num()];
      const start = pts[pts.length - 1];
      if (start) pts.push(...arcPoints(start, end, ang));
      else pts.push(end);
    } else if (cmd === 'R') {
      // 矩形：x y w h [圆角]
      const x = num();
      const y = num();
      const w = num();
      const h = num();
      if (isNum()) i++;
      pts.push([x, y], [x + w, y], [x + w, y - h], [x, y - h], [x, y]);
    } else if (cmd === 'CIRCLE') {
      const cx = num();
      const cy = num();
      const r = num();
      for (let k = 0; k <= 48; k++) pts.push([cx + r * Math.cos((k / 48) * 2 * Math.PI), cy + r * Math.sin((k / 48) * 2 * Math.PI)]);
    } else {
      i++; // 不认识的命令，跳过
    }
  }
  return pts;
}

/** 从 a 到 b、扫过 ang 度（Y 向上坐标系，正为逆时针）的圆弧上的点（不含起点） */
function arcPoints(a: [number, number], b: [number, number], ang: number): [number, number][] {
  const th = (ang * Math.PI) / 180;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const chord = Math.hypot(dx, dy);
  if (!chord || Math.abs(th) < 1e-9) return [b];
  // 圆心在弦的中垂线上，距离 d = (c/2)/tan(θ/2)；逆时针时圆心在弦的左侧
  const d = chord / 2 / Math.tan(th / 2);
  const cx = (a[0] + b[0]) / 2 - (dy / chord) * d;
  const cy = (a[1] + b[1]) / 2 + (dx / chord) * d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  const a0 = Math.atan2(a[1] - cy, a[0] - cx);
  const n = Math.max(2, Math.ceil(Math.abs(ang) / 10));
  const out: [number, number][] = [];
  for (let k = 1; k < n; k++) {
    const t = a0 + (th * k) / n;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  out.push(b);
  return out;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** 原始数据 → BagScan board.json */
export function jlcedaToBoard(raw: RawBoard): Board {
  const outlineMil = raw.outlines.map(polygonPoints).filter((p) => p.length > 1);
  // 坐标原点：板框外接框（Y 向上时取 minX、maxY）；没有板框就用器件外接框
  const xs: number[] = [];
  const ys: number[] = [];
  if (outlineMil.length) outlineMil.flat().forEach(([x, y]) => (xs.push(x), ys.push(y)));
  else
    raw.comps.forEach((c) => {
      if (c.bbox) xs.push(c.bbox.minX, c.bbox.maxX), ys.push(c.bbox.minY, c.bbox.maxY);
      else xs.push(c.x), ys.push(c.y);
    });
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const X = (x: number) => r3((x - minX) * MIL);
  const Y = (y: number) => r3((maxY - y) * MIL);

  const components: Component[] = uniqueRefs(raw.comps
    .filter((c) => c.designator)
    .map((c) => {
      const props = c.props ?? {};
      const pads = c.pins.map((p) => toPad(p, X, Y));
      const value = composeValue(props, c.name);
      const comp: Component = {
        ref: c.designator,
        value,
        footprint: c.footprint,
        layer: c.layer === 2 ? 'bottom' : 'top',
        x: X(c.x),
        y: Y(c.y),
        rotation: c.rotation ?? 0,
        uid: c.id,
      };
      if (c.lcsc) comp.lcsc = c.lcsc;
      if (c.mpn) comp.mpn = c.mpn;
      if (c.bom === false) comp.dnp = true;
      if (pads.length) {
        comp.pads = pads;
        comp.smd = c.pins.every((p) => !p.hole);
      }
      if (c.bbox) comp.bbox = [X(c.bbox.minX), Y(c.bbox.maxY), X(c.bbox.maxX), Y(c.bbox.minY)] as Box;
      const fields: Record<string, string> = {};
      for (const k of ['Value', 'Tolerance', 'Voltage Rating', 'LCSC Part Name', 'Description']) if (props[k]) fields[k] = props[k];
      if (Object.keys(fields).length) comp.fields = fields;
      return comp;
    }), (c) => c.uid ?? '');

  const outline = outlineMil.map((poly) => poly.map(([x, y]) => [X(x), Y(y)] as [number, number]));
  const all = outline.flat();
  const size = all.length ? { w: r3(Math.max(...all.map((p) => p[0]))), h: r3(Math.max(...all.map((p) => p[1]))) } : undefined;

  return {
    format: 'bagscan.board',
    version: 1,
    name: raw.name,
    source: { tool: 'jlceda', toolVersion: raw.toolVersion, exportedAt: new Date().toISOString(), origin: [r3(minX * MIL), r3(maxY * MIL)] },
    size,
    outline: outline.length ? outline : undefined,
    components,
  };
}

/** 值：Value 属性，再带上耐压、精度，供匹配解析（例如 “100nF / 50V ±10%”）；没有 Value 时用名称（不是 ={…} 引用的话） */
function composeValue(props: Record<string, string>, name?: string): string | undefined {
  const v = props.Value || (name && !name.startsWith('=') ? name : undefined);
  if (!v) return undefined;
  const extra = [props['Voltage Rating'], props.Tolerance].filter(Boolean).join(' ');
  return extra ? `${v} / ${extra}` : v;
}

function toPad(p: RawPin, X: (x: number) => number, Y: (y: number) => number): Pad {
  const s = Array.isArray(p.pad) ? p.pad : [];
  const kind = String(s[0] ?? '').toUpperCase();
  const w = Number(s[1]) || 20;
  const h = Number(s[2]) || w;
  let shape: Pad['shape'] = 'rect';
  if (kind === 'ELLIPSE') shape = Math.abs(w - h) < 0.01 ? 'circle' : 'oval';
  else if (kind === 'OVAL') shape = 'oval';
  else if (kind === 'RECT') shape = Number(s[3]) > 0 ? 'roundrect' : 'rect';
  else if (kind) shape = 'custom';
  return { num: p.num, x: X(p.x), y: Y(p.y), w: r3(w * MIL), h: r3(h * MIL), rotation: p.rotation ?? 0, shape };
}

// ---------------- 运行时：只在嘉立创扩展面板里可用 ----------------

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const eda: any;
// 用裸标识符判断（面板自检确认 `typeof eda === 'object'`），不假设它挂在 globalThis 上
const edaGlobal = (): any => (typeof eda === 'object' && eda ? eda : undefined);

/** 是否运行在嘉立创EDA 扩展面板里 */
export const inEda = () => !!edaGlobal();

/**
 * 让嘉立创用系统默认程序打开链接（如 bagscan://，用来拉起 BagScan 助手）。
 * 面板 iframe 里的链接、window.open 打不开外部程序；这里走客户端内部的 openURL 接口（即 Electron 的 shell.openExternal），
 * 不需要用户点击、也不弹确认。这个接口不在官方文档里，客户端升级后可能失效：失败时返回 false。
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  const eda = edaGlobal();
  if (!eda?.sys_ClientUrl?.request) return false;
  try {
    const r = await eda.sys_ClientUrl.request('app://api/system/openURL', 'POST', JSON.stringify({ url }));
    const body = await r?.json?.().catch(() => null);
    return !!body?.success;
  } catch {
    return false;
  }
}

/** 嘉立创里当前打开的文档：是不是 PCB、属于哪块板（“读取当前 PCB”按钮旁边告诉用户会读哪块） */
export interface EdaDoc {
  /** 当前标签页是不是 PCB（原理图、封装、首页等都不是） */
  isPcb: boolean;
  /** 板名（原理图 + PCB 组成的“板子”） */
  board?: string;
  /** PCB 文档名 */
  pcb?: string;
}

/** 文档类型 3 = PCB（EDMT_EditorDocumentType，运行时没有导出这个枚举，实测得到） */
const DOC_PCB = 3;

export async function currentEdaDoc(): Promise<EdaDoc | null> {
  const eda = edaGlobal();
  if (!eda) return null;
  try {
    const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    const isPcb = d?.documentType === DOC_PCB;
    const b = isPcb ? await eda.dmt_Board.getCurrentBoardInfo().catch(() => undefined) : undefined;
    return { isPcb, board: b?.name || undefined, pcb: b?.pcb?.name || undefined };
  } catch {
    return null;
  }
}

/** 读取当前打开的 PCB */
export async function readEdaBoard(): Promise<Board> {
  const eda = edaGlobal();
  if (!eda) throw new Error(t('不在嘉立创EDA 里'));
  const doc = await currentEdaDoc();
  if (doc && !doc.isPcb) throw new Error(t('嘉立创里当前打开的不是 PCB：先切到要焊的那块板的 PCB 页面，再点读取'));
  const comps: any[] = await eda.pcb_PrimitiveComponent.getAll();
  if (!comps?.length) throw new Error(t('当前 PCB 没有器件，请先打开要焊的 PCB'));
  const ids = comps.map((c) => c.getState_PrimitiveId());
  const [bboxes, pins, polys, info] = await Promise.all([
    Promise.all(ids.map((id) => eda.pcb_Primitive.getPrimitivesBBox([id]).catch(() => null))),
    Promise.all(ids.map((id) => eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id).catch(() => []))),
    eda.pcb_PrimitivePolyline.getAll(undefined, 11).catch(() => []),
    eda.dmt_Board.getCurrentBoardInfo().catch(() => undefined),
  ]);
  const raw: RawBoard = {
    name: info?.name ?? info?.pcb?.name,
    toolVersion: typeof navigator === 'object' ? navigator.userAgent.match(/JLCEDAPro\/([\d.]+)/)?.[1] : undefined,
    outlines: (polys as any[]).map((p) => p.getState_Polygon()?.polygon).filter(Array.isArray),
    comps: comps.map((c, i) => ({
      id: ids[i],
      designator: c.getState_Designator(),
      layer: c.getState_Layer(),
      x: c.getState_X(),
      y: c.getState_Y(),
      rotation: c.getState_Rotation(),
      footprint: c.getState_Footprint()?.name,
      name: c.getState_Name(),
      props: c.getState_OtherProperty() ?? {},
      mpn: c.getState_ManufacturerId() || undefined,
      lcsc: c.getState_SupplierId() || undefined,
      bom: c.getState_AddIntoBom(),
      bbox: bboxes[i],
      pins: (pins[i] as any[]).map((p) => ({
        num: p.getState_PadNumber(),
        x: p.getState_X(),
        y: p.getState_Y(),
        rotation: p.getState_Rotation(),
        pad: p.getState_Pad(),
        hole: p.getState_Hole(),
      })),
    })),
  };
  return jlcedaToBoard(raw);
}

/** 在 EDA 画布上选中这些器件（uid = primitiveId），zoom 时缩放过去 */
export async function selectInEda(uids: string[], zoom = false): Promise<void> {
  const eda = edaGlobal();
  if (!eda || !uids.length) return;
  try {
    await eda.pcb_SelectControl.clearSelected?.();
    await eda.pcb_SelectControl.doSelectPrimitives(uids);
    if (zoom) await eda.dmt_EditorControl.zoomToSelectedPrimitives();
  } catch {
    /* 画布操作失败不影响面板 */
  }
}

/** 导出当前 PCB 的 Gerber（zip，单位 mm），给真实板图用；不弹窗，大板要几秒 */
export async function fetchEdaGerberZip(): Promise<ArrayBuffer> {
  const eda = edaGlobal();
  if (!eda) throw new Error(t('不在嘉立创EDA 里'));
  const f: File | undefined = await eda.pcb_ManufactureData.getGerberFile('bagscan-board', false, 'mm');
  if (!f) throw new Error(t('导出 Gerber 失败'));
  return f.arrayBuffer();
}

/** 导出当前 PCB 的 3D 模型（OBJ 装配体，只含器件模型；没绑模型的按高度自动生成），十几秒 */
export async function fetchEda3dZip(): Promise<ArrayBuffer> {
  const eda = edaGlobal();
  if (!eda) throw new Error(t('不在嘉立创EDA 里'));
  const f: File | undefined = await eda.pcb_ManufactureData.get3DFile('bagscan-3d', 'obj', ['Component Model'], 'Outfit', true);
  if (!f) throw new Error(t('导出 3D 模型失败'));
  return f.arrayBuffer();
}
