// Altium Designer 导入（不装插件）：用 Altium 导出的 Pick and Place 文件（CSV / Text）。
//   Altium 里：文件 → 装配输出 → Generates pick and place files，选 CSV（或 Text），单位毫米。
//   表头一般是 Designator, Comment, Footprint, Layer, Mid X (mm), Mid Y (mm), Rotation, Description，
//   Layer 是 T / B；坐标是 Altium 原始坐标（毫米、Y 向上）。
// BagScan 的板子坐标统一为毫米、原点在板框左上角、Y 向下。
// 只有 CSV 时不知道板框：原点先取器件外接框左上角，并在 source.rawOrigin 里记下它对应的原始坐标；
// 之后导入 Gerber 板图，用板框图（art.viewBox）重新定原点（alignBoardToOutline），器件就和板图对齐了。
import type { Board, Box, Component } from '@schema/types';
import { uniqueRefs } from './refs';
import { refKey } from './kicadPcb';
import { t } from './i18n';

/** 板框外接框（Gerber / Altium 原始坐标，毫米，Y 向上） */
export interface OutlineBox {
  x0: number;
  yMin: number;
  x1: number;
  yMax: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------------- CSV 解析 ----------------

const TO_MM: Record<string, number> = { mm: 1, mil: 0.0254, mils: 0.0254, inch: 25.4, in: 25.4, cm: 10 };

/** 表头归一：小写、去掉括号里的单位、符号换成空格。例："Mid X (mm)" → "mid x" */
export const normHeader = (h: string) =>
  h
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase()
    .replace(/[（(][^)）]*[)）]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** 表头括号里的单位，例："Mid X (mil)" → "mil" */
function headerUnit(h: string): string | undefined {
  return h.match(/[（(]\s*(mm|mils?|inch|in|cm)\s*[)）]/i)?.[1].toLowerCase();
}

/** 各列可能的名字（归一后的表头）；不区分 Altium 版本和导出选项 */
const COLS = {
  ref: ['designator', 'ref', 'refdes', 'reference', 'reference designator', 'part designator'],
  comment: ['comment', 'value', 'comment value'],
  footprint: ['footprint', 'package', 'footprint name', 'pattern'],
  layer: ['layer', 'side', 'board side'],
  x: ['mid x', 'midx', 'x', 'pos x', 'posx', 'center x', 'centerx', 'location x'],
  y: ['mid y', 'midy', 'y', 'pos y', 'posy', 'center y', 'centery', 'location y'],
  rotation: ['rotation', 'rot', 'angle', 'orientation'],
  description: ['description', 'desc'],
  lcsc: ['lcsc', 'lcsc part', 'lcsc part number', 'lcsc part no', 'lcsc number', 'supplier part', 'supplier part number', 'supplier part no', 'bom supplier part', 'bom supplier', 'jlcpcb part', 'jlc part', 'jlc'],
  mpn: ['mpn', 'manufacturer part number', 'manufacturer part', 'mfr part', 'mfr part number', 'mfr part no', 'bom manufacturer part', 'bom manufacturer', 'part number'],
  dnp: ['dnp', 'do not populate', 'not fitted', 'exclude from bom'],
  fitted: ['fitted', 'fit', 'populate', 'populated'],
} as const;

type ColKey = keyof typeof COLS;

export function detectDelimiter(line: string): string {
  let best = ',';
  let bestCount = 0;
  for (const d of [',', '\t', ';']) {
    let n = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') {
        const j = line.indexOf('"', i + 1);
        i = j < 0 ? line.length : j;
      } else if (line[i] === d) n++;
    }
    if (n > bestCount) best = d, (bestCount = n);
  }
  return best;
}

/** 解析 CSV / TSV：支持双引号包裹的字段（里面可以有分隔符、逗号、换行，"" 表示一个引号） */
export function parseCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') field += '"', i++;
        else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * 解码导出的文本文件：Altium 在中文 Windows 上导出的是 GBK（ANSI），不是 UTF-8。
 * 先按 UTF-8 严格解码，解不了就按 GB18030（GBK 的超集）。
 */
export function decodeText(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/** 数字：兼容用逗号当小数点的系统区域设置（Altium 会导出 "-4,6319"）；1,234.5 这种千分位也认 */
export function toNumber(v: string): number | undefined {
  const s = v.trim().replace(/\s+/g, '');
  if (!/^[+-]?[\d.,]+$/.test(s)) return undefined;
  const norm = s.includes(',') && s.includes('.') ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(norm);
  return Number.isFinite(n) ? n : undefined;
}

/** 长度：带单位后缀（12.5mm / 493mil）或按表头单位；返回毫米 */
function parseLength(v: string | undefined, defaultUnit: string): number | undefined {
  if (v == null) return undefined;
  const m = v.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+|\d+,\d+))\s*(mm|mils?|inch|in|cm)?$/i);
  if (!m) return undefined;
  const n = toNumber(m[1]);
  if (n === undefined) return undefined;
  return n * (TO_MM[(m[2] ?? defaultUnit).toLowerCase()] ?? 1);
}

/** Layer 列：Altium 用 T / B（也兼容 Top / Bottom / Top Layer / TopLayer / F.Cu 和 1 / 2） */
function layerOf(v: string): Component['layer'] | undefined {
  const s = v.trim().toUpperCase().replace(/[\s_-]+/g, ' ');
  if (s === 'T' || s === 'TOP' || s === 'TOP LAYER' || s === 'TOPLAYER' || s === 'F.CU' || s === '1') return 'top';
  if (s === 'B' || s === 'BOTTOM' || s === 'BOTTOM LAYER' || s === 'BOTTOMLAYER' || s === 'B.CU' || s === '2') return 'bottom';
  return undefined;
}

const TRUE_RE = /^(1|y|yes|true|x|dnp|do not populate|not fitted|no fit|nf)$/i;
const FALSE_RE = /^(0|n|no|false|fitted|fit|populate|populated)$/i;

interface RawRow {
  ref: string;
  comment?: string;
  footprint?: string;
  layer: Component['layer'];
  x: number;
  y: number;
  rotation?: number;
  description?: string;
  lcsc?: string;
  mpn?: string;
  dnp?: boolean;
}

function parsePos(text: string): RawRow[] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const rows = parseCsv(clean, detectDelimiter(firstLine));

  // 找表头行（前 15 行里第一行同时有 Designator 和 X / Y 的）
  let hr = -1;
  let col: Partial<Record<ColKey, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15) && hr < 0; i++) {
    const heads = rows[i].map(normHeader);
    const found: Partial<Record<ColKey, number>> = {};
    for (const k of Object.keys(COLS) as ColKey[]) {
      const idx = heads.findIndex((h) => (COLS[k] as readonly string[]).includes(h));
      if (idx >= 0) found[k] = idx;
    }
    if (found.ref !== undefined && found.x !== undefined && found.y !== undefined) hr = i, (col = found);
  }
  if (hr < 0) throw new Error(t('不是 Altium 的拣料文件（CSV）：缺少 Designator 或 Mid X / Mid Y 列'));

  const headRow = rows[hr];
  const cx = col.x!;
  const cy = col.y!;
  const unitX = headerUnit(headRow[cx]) ?? 'mm';
  const unitY = headerUnit(headRow[cy]) ?? 'mm';

  const out: RawRow[] = [];
  for (let i = hr + 1; i < rows.length; i++) {
    const r = rows[i];
    const get = (k: ColKey) => (col[k] !== undefined ? (r[col[k]!] ?? '').trim() : '');
    const ref = get('ref');
    if (!ref) continue;
    // 有 Layer 列时，不认识的层（Mechanical 等）不要
    let layer: Component['layer'] = 'top';
    if (col.layer !== undefined) {
      const l = layerOf(get('layer'));
      if (!l) continue;
      layer = l;
    }
    const x = parseLength(get('x'), unitX);
    const y = parseLength(get('y'), unitY);
    if (x === undefined || y === undefined) continue;

    const comment = get('comment') || undefined;
    const footprint = get('footprint') || undefined;
    const description = get('description') || undefined;
    const rot = toNumber(get('rotation'));
    let lcsc = get('lcsc').toUpperCase() || undefined;
    // 很多立创/BOM 文件把 C 编号写在 Comment 里
    if (!lcsc && comment && /^C\d+$/i.test(comment)) lcsc = comment.toUpperCase();
    const mpn = get('mpn') || undefined;
    const dnp = (col.dnp !== undefined && TRUE_RE.test(get('dnp'))) || (col.fitted !== undefined && FALSE_RE.test(get('fitted'))) || undefined;

    out.push({ ref, comment, footprint, layer, x, y, rotation: rot, description, lcsc, mpn, dnp });
  }
  if (!out.length) throw new Error(t('拣料文件里没有器件'));
  return out;
}

// ---------------- 器件外形估计（CSV 里没有焊盘，只有封装名） ----------------

const CHIP: Record<string, [number, number]> = {
  '01005': [0.4, 0.2],
  '0201': [0.6, 0.3],
  '0402': [1.0, 0.5],
  '0603': [1.6, 0.8],
  '0805': [2.0, 1.25],
  '1206': [3.2, 1.6],
  '1210': [3.2, 2.5],
  '1812': [4.5, 3.2],
  '2010': [5.0, 2.5],
  '2512': [6.3, 3.2],
};
/** 公制尺寸（Altium 封装名里常见，如 CAPC1005X55N、RESC1608X55N）→ 英制 */
const METRIC: Record<string, string> = { '1005': '0402', '1608': '0603', '2012': '0805', '3216': '1206', '3225': '1210', '4532': '1812', '5025': '2010', '6332': '2512' };

/** 常见封装的大致外形（长 × 宽，毫米，含引脚；只用来在板图上画高亮框，够用即可）。先具体后笼统 */
const PACKAGES: [RegExp, number, number][] = [
  [/SOT[-_ ]?23[-_ ]?[56]|SOT[-_ ]?25|SOT[-_ ]?26|SOT[-_ ]?363|SC[-_ ]?70|SC[-_ ]?88/, 2.9, 1.6],
  [/SOT[-_ ]?23|SC[-_ ]?59/, 2.9, 1.3],
  [/SOT[-_ ]?89/, 4.5, 2.5],
  [/SOT[-_ ]?223/, 6.5, 3.5],
  [/SOT[-_ ]?323|SC[-_ ]?75/, 2.0, 1.25],
  [/SOD[-_ ]?123/, 2.7, 1.6],
  [/SOD[-_ ]?323/, 1.7, 1.25],
  [/SOD[-_ ]?523/, 1.2, 0.8],
  [/SOD[-_ ]?80|MINI[-_ ]?MELF/, 3.5, 1.5],
  [/DO[-_ ]?214[-_ ]?AC|(^|[^A-Z])SMA([^A-Z]|$)/, 4.3, 2.6],
  [/DO[-_ ]?214[-_ ]?AA|(^|[^A-Z])SMB([^A-Z]|$)/, 4.5, 3.6],
  [/DO[-_ ]?214[-_ ]?AB|(^|[^A-Z])SMC([^A-Z]|$)/, 6.0, 4.5],
  [/SOIC[-_ ]?8|(^|[^A-Z])SO[-_ ]?8([^A-Z0-9]|$)/, 4.9, 3.9],
  [/SOIC[-_ ]?14/, 8.65, 3.9],
  [/SOIC[-_ ]?16/, 9.9, 3.9],
  [/MSOP[-_ ]?(8|10)/, 3.0, 3.0],
  [/TSSOP[-_ ]?8|SSOP[-_ ]?8/, 3.0, 4.4],
  [/TSSOP[-_ ]?(14|16)|SSOP[-_ ]?(14|16)/, 5.0, 4.4],
  [/TSSOP[-_ ]?20/, 6.5, 4.4],
  [/TSSOP[-_ ]?24/, 7.8, 4.4],
  [/TSSOP[-_ ]?28/, 9.7, 4.4],
  [/TO[-_ ]?252|DPAK/, 6.6, 6.1],
  [/TO[-_ ]?263|D2PAK/, 10.2, 9.0],
  [/DIP[-_ ]?8/, 9.4, 6.4],
  [/DIP[-_ ]?(14|16)/, 19.3, 6.4],
  [/DIP[-_ ]?20/, 25.4, 6.4],
];

/** 从封装名猜外形；认不出返回 undefined（界面里用默认的小方框） */
export function footprintSize(fp: string | undefined): { w: number; h: number } | undefined {
  if (!fp) return undefined;
  const s = fp.toUpperCase();
  const imp = s.match(/(?<!\d)(01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)(?!\d)/);
  if (imp) {
    const [w, h] = CHIP[imp[1]];
    return { w, h };
  }
  const met = s.match(/(?<!\d)(1005|1608|2012|3216|3225|4532|5025|6332)(?!\d)/);
  if (met) {
    const [w, h] = CHIP[METRIC[met[1]]];
    return { w, h };
  }
  for (const [re, w, h] of PACKAGES) if (re.test(s)) return { w, h };
  return undefined;
}

// ---------------- CSV → board.json ----------------

/**
 * Altium Pick and Place 文本 → BagScan 板子。
 * outline：已知的板框外接框（Altium 原始坐标，毫米、Y 向上）；给了就以板框左上角为原点，
 *          否则以器件外接框左上角为原点（之后导入板图时会用 alignBoardToOutline 重新定原点）。
 */
export function altiumPosToBoard(text: string, fileName?: string, outline?: OutlineBox): Board {
  const rows = parsePos(text);
  const xs = rows.map((r) => r.x);
  const ys = rows.map((r) => r.y);
  const originX = outline ? outline.x0 : Math.min(...xs);
  const originY = outline ? outline.yMax : Math.max(...ys);
  const X = (x: number) => r3(x - originX);
  const Y = (y: number) => r3(originY - y);

  const components = rows.map((r): Component => {
    const x = X(r.x);
    const y = Y(r.y);
    const comp: Component = { ref: r.ref, layer: r.layer, x, y };
    if (r.comment) comp.value = r.comment;
    if (r.footprint) comp.footprint = r.footprint;
    if (r.rotation !== undefined) comp.rotation = r.rotation;
    if (r.lcsc) comp.lcsc = r.lcsc;
    if (r.mpn) comp.mpn = r.mpn;
    if (r.dnp) comp.dnp = true;
    if (r.description) comp.fields = { Description: r.description };
    const sz = footprintSize(r.footprint);
    if (sz) {
      const rad = ((r.rotation ?? 0) * Math.PI) / 180;
      const swap = Math.abs(Math.sin(rad)) > Math.abs(Math.cos(rad));
      const w = swap ? sz.h : sz.w;
      const h = swap ? sz.w : sz.h;
      comp.bbox = [r3(x - w / 2), r3(y - h / 2), r3(x + w / 2), r3(y + h / 2)];
    }
    return comp;
  });
  components.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref)));

  return {
    format: 'bagscan.board',
    version: 1,
    name: fileName?.replace(/\.[^.]+$/, '').trim() || undefined,
    source: { tool: 'csv', file: fileName, exportedAt: new Date().toISOString(), rawOrigin: [r3(originX), r3(originY)] },
    ...(outline ? { size: { w: r3(outline.x1 - outline.x0), h: r3(outline.yMax - outline.yMin) } } : {}),
    components: uniqueRefs(components),
  };
}

// ---------------- 板图对齐 ----------------

/**
 * 板图（Gerber 渲染）的 viewBox → 板框外接框（Gerber 坐标，Y 向上）。
 * tracespace 的 viewBox 是 [minX, -maxY, w, h]（SVG 里 Y 已取反）。
 */
export function outlineFromViewBox(vb: readonly [number, number, number, number]): OutlineBox {
  const [x, y, w, h] = vb;
  return { x0: x, yMin: -y - h, x1: x + w, yMax: -y };
}

const scaleBox = (o: OutlineBox, s: number): OutlineBox => ({ x0: o.x0 * s, yMin: o.yMin * s, x1: o.x1 * s, yMax: o.yMax * s });

/** 器件按 rawOrigin 还原到原始坐标后，是否基本都落在板框里（以及是否铺满板子，避免把单位弄错也“装得下”） */
function fits(board: Board, rawOrigin: [number, number], o: OutlineBox, minSpread: number): boolean {
  const w = o.x1 - o.x0;
  const h = o.yMax - o.yMin;
  if (!(w > 0 && h > 0) || !board.components.length) return false;
  const tol = Math.max(2, Math.min(w, h) * 0.05);
  let inside = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of board.components) {
    const rx = c.x + rawOrigin[0];
    const ry = rawOrigin[1] - c.y;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
    if (rx >= o.x0 - tol && rx <= o.x1 + tol && ry >= o.yMin - tol && ry <= o.yMax + tol) inside++;
  }
  if (inside < board.components.length * 0.9) return false;
  return minSpread <= 0 || Math.max(maxX - minX, maxY - minY) >= Math.max(w, h) * minSpread;
}

/**
 * 用板图外框重新定板子的原点，让 CSV 板子和 Gerber 板图对齐（返回新板子）。
 * 前提：板图坐标和 CSV 坐标是同一套（Altium 默认：毫米、Y 向上、同一原点）。
 * 先按毫米对，对不上再按英寸（×25.4，Altium 的 Gerber 可以选英寸）。
 * 对不上（不是同一套坐标、不是同一块板）返回 null，板子和板图都不动。
 */
export function alignBoardToOutline(board: Board, viewBox: readonly [number, number, number, number]): Board | null {
  const raw = board.source.tool === 'csv' ? board.source.rawOrigin : undefined;
  if (!raw) return null;
  const base = outlineFromViewBox(viewBox);
  for (const [scale, minSpread] of [
    [1, 0],
    [25.4, 0.2],
  ] as const) {
    const o = scale === 1 ? base : scaleBox(base, scale);
    if (!fits(board, raw, o, minSpread)) continue;
    const dx = raw[0] - o.x0;
    const dy = o.yMax - raw[1];
    const shift = (b: Box): Box => [r3(b[0] + dx), r3(b[1] + dy), r3(b[2] + dx), r3(b[3] + dy)];
    return {
      ...board,
      size: { w: r3(o.x1 - o.x0), h: r3(o.yMax - o.yMin) },
      components: board.components.map((c) => {
        const next: Component = { ...c, x: r3(c.x + dx), y: r3(c.y + dy) };
        if (c.bbox) next.bbox = shift(c.bbox);
        return next;
      }),
      source: { ...board.source, rawOrigin: [r3(o.x0), r3(o.yMax)] },
    };
  }
  return null;
}
