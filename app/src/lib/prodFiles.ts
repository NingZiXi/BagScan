// 生产文件导入：Gerber + BOM + 坐标文件（贴片坐标 / CPL / Pick and Place）→ BagScan 板子。
// 给用其他 EDA 的人（Altium、PADS、OrCAD / Allegro、立创EDA 标准版、Eagle / Fusion、Proteus、DipTrace……）：
// 这三样在嘉立创打板、做 SMT 时本来就要导出，各家都能导。
//
// 难点在坐标：各家坐标文件的原点、Y 方向、单位都可能不同。有 Gerber 时，用 Gerber 里的焊盘去配器件中心，
// 自动算出单位、Y 是否翻转和平移；没有 Gerber 时假定 Y 向上（绝大多数 EDA 如此），按器件范围定板子大小。
import { unzipSync } from 'fflate';
import type { Board, Box, Component, Pad } from '@schema/types';
import { artFromGerberFiles, looksLikeGerber, type BoardArt, type GerberGeometry, type GerberPad } from './boardArt';
import { refKey } from './kicadPcb';
import { uniqueRefs } from './refs';
import { decodeText, isZip, readTable } from './table';
import { t } from './i18n';

// ---------------- 列识别 ----------------

export type Role = 'ref' | 'x' | 'y' | 'layer' | 'rot' | 'value' | 'footprint' | 'lcsc' | 'mpn' | 'qty' | 'dnp';
export type ColMap = Partial<Record<Role, number>>;
export const ROLES: Role[] = ['ref', 'x', 'y', 'layer', 'rot', 'value', 'footprint', 'lcsc', 'mpn', 'qty', 'dnp'];
export type Unit = 'mm' | 'mil' | 'in';
const UNIT_MM: Record<Unit, number> = { mm: 1, mil: 0.0254, in: 25.4 };

/** 每个角色按优先级排的表头写法（表头先转小写、去掉空格标点和单位） */
const HEADS: Record<Role, RegExp[]> = {
  ref: [/^(designator|designators|refdes|refdesignator|referencedesignators?|ref|refs|reference|references|位号|标号|元件标号|元件位号)$/, /^(part|parts|name|component|components|comp|partname)$/],
  x: [/^(midx|centerx|centrex|posx|locationx|x|xcoord|xcoordinate|xpos|xposition|中心x|坐标x|x坐标)$/, /^(refx|originx|refpointx)$/, /^(padx)$/],
  y: [/^(midy|centery|centrey|posy|locationy|y|ycoord|ycoordinate|ypos|yposition|中心y|坐标y|y坐标)$/, /^(refy|originy|refpointy)$/, /^(pady)$/],
  layer: [/^(layer|side|tb|topbottom|层|面|贴装面|所在层|placement)$/, /^(mirror|mirrored)$/],
  rot: [/^(rotation|rot|angle|rotate|orientation|角度|旋转|旋转角度)$/],
  value: [/^(value|val|values|值|标称值|参数)$/, /^(comment|comments|注释)$/],
  footprint: [/^(footprint|package|pattern|封装|footprintname|packagename|partdecal|decal|case)$/],
  lcsc: [
    /^(lcsc|lcscpart|lcscpartnumber|lcscpn|lcscno|lcscid|jlcpcbpart|jlcpcbpartnumber|jlcpcb|jlcpart|jlcpartnumber|jlc|supplierpart|supplierpartnumber|supplierpn|立创编号|立创商城编号|商品编号|供应商编号|供应商料号|c编号)$/,
  ],
  mpn: [/^(mpn|manufacturerpart|manufacturerpartnumber|manufacturerpn|mfrpart|mfrpartnumber|mfrpn|mfgpart|mfgpartnumber|partnumber|pn|制造商料号|厂家型号|制造商型号|型号|料号)$/],
  qty: [/^(qty|quantity|数量|用量|count)$/],
  dnp: [/^(dnp|dnf|donotplace|donotpopulate|nopopulate|nofit|不贴|不焊|不贴装)$/],
};

const UNIT_RE = /(mm|mils?|inch|in)$/;
/** 表头 → 比较用的键：小写，去掉空格、标点、括号里的单位 */
export function headKey(h: string): string {
  return h
    .toLowerCase()
    .replace(/\((mm|mils?|in|inch|inches)\)|（(mm|mils?|毫米)）/g, '')
    .replace(/[\s_\-.#:：()（）[\]/'"*]+/g, '')
    .replace(/(?<=[xy])(mm|mils?|inch|in)$/, '');
}

/** 某一行当表头时，每列各是什么 */
function matchHeader(row: string[]): { cols: ColMap; score: number } {
  const cols: ColMap = {};
  const rank: Partial<Record<Role, number>> = {};
  row.forEach((cell, i) => {
    const k = headKey(cell);
    if (!k) return;
    for (const role of ROLES) {
      const r = HEADS[role].findIndex((re) => re.test(k));
      if (r >= 0 && (rank[role] === undefined || r < rank[role]!)) {
        rank[role] = r;
        cols[role] = i;
      }
    }
  });
  // 同一列不能既是位号又是别的（“Part”既可能是位号也可能是型号）
  const score = Object.keys(cols).length + (cols.ref !== undefined ? 2 : 0) + (cols.x !== undefined && cols.y !== undefined ? 2 : 0);
  return { cols, score };
}

const REF_RE = /^[A-Za-z][A-Za-z_]{0,5}\d+[A-Za-z]?$/;
const NUM_RE = /^[-+]?\d+(\.\d+)?(e[-+]?\d+)?\s*(mm|mils?|in)?$/i;
export const LCSC_RE = /^C\d{3,9}$/i;

export interface TableInfo {
  name: string;
  rows: string[][];
  /** 表头所在行；-1 = 没有表头（Eagle .mnt 等） */
  header: number;
  cols: ColMap;
  kind: 'cpl' | 'bom' | 'unknown';
  /** 坐标单位：表头或数值里写了的才有 */
  unit?: Unit;
  /** 整个文件都是一面（Eagle 的 .mnt 顶面 / .mnb 底面） */
  side?: 'top' | 'bottom';
}

/** 看一张表：找表头、认列、判断是坐标文件还是 BOM */
export function analyzeTable(name: string, rows: string[][]): TableInfo {
  let header = -1;
  let cols: ColMap = {};
  let best = 0;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const m = matchHeader(rows[i]);
    if (m.cols.ref !== undefined && m.score > best) ((best = m.score), (header = i), (cols = m.cols));
  }
  if (best < 4) {
    // 没有像样的表头：第一列是位号、后面跟着数字（Eagle mountsmd 的 .mnt：位号 x y 角度 值 封装）
    const guess = guessHeaderless(rows);
    if (guess) ((header = -1), (cols = guess));
  }
  const body = rows.slice(header + 1);
  // C 编号列：表头没认出来，就看哪列的值大多是 C 编号
  if (cols.lcsc === undefined) {
    const width = Math.max(0, ...body.slice(0, 200).map((r) => r.length));
    for (let c = 0; c < width; c++) {
      if (Object.values(cols).includes(c)) continue;
      const vals = body
        .slice(0, 200)
        .map((r) => r[c] ?? '')
        .filter(Boolean);
      if (vals.length >= 2 && vals.filter((v) => LCSC_RE.test(v)).length >= vals.length * 0.6) {
        cols.lcsc = c;
        break;
      }
    }
  }
  const kind =
    cols.ref !== undefined && cols.x !== undefined && cols.y !== undefined ? 'cpl' : cols.ref !== undefined && (cols.value ?? cols.footprint ?? cols.lcsc ?? cols.mpn ?? cols.qty) !== undefined ? 'bom' : 'unknown';
  return { name, rows, header, cols, kind, unit: detectUnit(rows, header, cols), side: /\.mnb$/i.test(name) ? 'bottom' : /\.mnt$/i.test(name) ? 'top' : undefined };
}

function guessHeaderless(rows: string[][]): ColMap | null {
  const sample = rows.filter((r) => r.length >= 3 && !/^#/.test(r[0])).slice(0, 50);
  if (sample.length < 2 || sample.filter((r) => REF_RE.test(r[0])).length < sample.length * 0.7) return null;
  const width = Math.min(...sample.map((r) => r.length));
  const numeric = (c: number) => sample.filter((r) => NUM_RE.test(r[c] ?? '')).length >= sample.length * 0.9;
  const nums: number[] = [];
  const texts: number[] = [];
  for (let c = 1; c < width; c++) (numeric(c) ? nums : texts).push(c);
  if (nums.length < 2) return null;
  const cols: ColMap = { ref: 0, x: nums[0], y: nums[1] };
  if (nums.length >= 3 && nums[2] === nums[1] + 1) cols.rot = nums[2];
  const after = texts.filter((c) => c > nums[1]);
  if (after[0] !== undefined) cols.value = after[0];
  if (after[1] !== undefined) cols.footprint = after[1];
  return cols;
}

function detectUnit(rows: string[][], header: number, cols: ColMap): Unit | undefined {
  const fromText = (s: string): Unit | undefined => (/\bmm\b|\(mm\)|毫米|millimet/i.test(s) ? 'mm' : /mil/i.test(s) ? 'mil' : /\binch|\(in\)|\binches\b/i.test(s) ? 'in' : undefined);
  if (header >= 0 && cols.x !== undefined) {
    const u = fromText(rows[header][cols.x] ?? '');
    if (u) return u;
  }
  // 说明行：KiCad .pos “## Unit = inches”，Allegro “UUNITS = MILS”，Altium “Units used: mm”
  for (const r of rows.slice(0, Math.max(header, 0) + 1)) {
    const line = r.join(' ');
    if (/unit/i.test(line)) {
      const u = fromText(line.replace(/^.*units?\w*\s*[:=]?/i, ''));
      if (u) return u;
    }
  }
  if (cols.x !== undefined) {
    const v = rows.slice(header + 1, header + 30).map((r) => r[cols.x!] ?? '');
    const m = v.map((s) => /(mm|mils?|in)\s*$/i.exec(s)?.[1]?.toLowerCase()).find(Boolean);
    if (m) return m === 'mm' ? 'mm' : m === 'in' ? 'in' : 'mil';
  }
  return undefined;
}

// ---------------- 位号、数值 ----------------

/** “R1,R2,R5-R8” / “R1 R2” / “R1~R3” → 一个个位号 */
export function expandRefs(cell: string): string[] {
  const out: string[] = [];
  for (const tok of cell.split(/[,;，；\s]+/).filter(Boolean)) {
    const m = /^([A-Za-z_]+)(\d+)\s*[-~～:]\s*([A-Za-z_]*)(\d+)$/.exec(tok);
    if (m && (!m[3] || m[3] === m[1]) && +m[4] >= +m[2] && +m[4] - +m[2] <= 500) {
      for (let i = +m[2]; i <= +m[4]; i++) out.push(m[1] + i);
    } else out.push(tok);
  }
  return out;
}

const num = (s: string | undefined) => {
  const v = parseFloat((s ?? '').replace(/[^\d.eE+-]/g, ''));
  return Number.isFinite(v) ? v : undefined;
};
const BOTTOM_RE = /^(b|bot|bottom|back|bottomlayer|bottomside|bs|底|底层|底面|反面|背面|m|mirror|mirrored|yes|true|1)$/i;
const DNP_VALUE_RE = /^(dnp|dnf|nc|n\/c|no ?fit|不贴|不焊|未贴|空贴)$/i;
const truthy = (s: string | undefined) => !!s && !/^(no|n|false|0|否|-|fitted|fit)$/i.test(s.trim());

/** 从表里读出来的一个器件 */
export interface Part {
  ref: string;
  x?: number;
  y?: number;
  layer?: 'top' | 'bottom';
  rot?: number;
  value?: string;
  footprint?: string;
  lcsc?: string;
  mpn?: string;
  dnp?: boolean;
}

const cell = (r: string[], c: number | undefined) => (c === undefined ? undefined : (r[c] ?? '').trim() || undefined);

/** 坐标文件 → 器件（坐标还是文件里的单位） */
export function partsFromCpl(info: TableInfo): Part[] {
  const { cols } = info;
  const out: Part[] = [];
  for (const r of info.rows.slice(info.header + 1)) {
    const ref = cell(r, cols.ref);
    const x = num(cell(r, cols.x));
    const y = num(cell(r, cols.y));
    if (!ref || x === undefined || y === undefined || /^#/.test(ref)) continue;
    const layerCell = cell(r, cols.layer);
    out.push({
      ref,
      x,
      y,
      layer: info.side ?? (layerCell && (BOTTOM_RE.test(layerCell) || /^bot/i.test(layerCell)) ? 'bottom' : 'top'),
      rot: num(cell(r, cols.rot)),
      value: cell(r, cols.value),
      footprint: cell(r, cols.footprint),
      lcsc: lcscOf(cell(r, cols.lcsc)),
      mpn: cell(r, cols.mpn),
    });
  }
  return out;
}

const lcscOf = (s: string | undefined) => (s ? /\bC\d{3,9}\b/i.exec(s)?.[0]?.toUpperCase() : undefined);

/** BOM → 每个位号一条 */
export function partsFromBom(info: TableInfo): Part[] {
  const { cols } = info;
  const out: Part[] = [];
  for (const r of info.rows.slice(info.header + 1)) {
    const refs = expandRefs(cell(r, cols.ref) ?? '');
    if (!refs.length) continue;
    const value = cell(r, cols.value);
    const dnp = truthy(cell(r, cols.dnp)) || (!!value && DNP_VALUE_RE.test(value)) || undefined;
    for (const ref of refs) out.push({ ref, value, footprint: cell(r, cols.footprint), lcsc: lcscOf(cell(r, cols.lcsc)), mpn: cell(r, cols.mpn), dnp });
  }
  return out;
}

/** 坐标文件为主，BOM 补上 C 编号、型号、不贴；BOM 里有、坐标文件里没有的位号也留着（没有坐标） */
export function mergeParts(cpl: Part[], bom: Part[]): Part[] {
  const key = (r: string) => r.toUpperCase();
  const map = new Map<string, Part>();
  for (const p of cpl) if (!map.has(key(p.ref))) map.set(key(p.ref), { ...p });
  for (const b of bom) {
    const p = map.get(key(b.ref));
    if (!p) {
      if (!cpl.length) map.set(key(b.ref), { ...b });
      continue;
    }
    p.lcsc = b.lcsc ?? p.lcsc;
    p.mpn = b.mpn ?? p.mpn;
    p.value = p.value ?? b.value;
    p.footprint = p.footprint ?? b.footprint;
    p.dnp = b.dnp || p.dnp;
  }
  return [...map.values()];
}

// ---------------- 和 Gerber 对齐 ----------------

/** 坐标文件 → Gerber 坐标：gx = s·x + dx，gy = fy·s·y + dy（Gerber 坐标 Y 向上，单位 mm） */
export interface Align {
  s: number;
  fy: 1 | -1;
  dx: number;
  dy: number;
  /** 有焊盘能对上的器件占比（0–1）；按板框兜底对齐时没有 */
  score?: number;
  method: 'pads' | 'outline' | 'none';
}

const Q = 0.05; // 投票格子 mm

/** 简单的网格索引：查某点附近的焊盘 */
class PadGrid {
  private cells = new Map<string, GerberPad[]>();
  constructor(
    pads: GerberPad[],
    private size = 2,
  ) {
    for (const p of pads) {
      const k = `${Math.floor(p.x / size)},${Math.floor(p.y / size)}`;
      const a = this.cells.get(k);
      a ? a.push(p) : this.cells.set(k, [p]);
    }
  }
  near(x: number, y: number, r: number): GerberPad[] {
    const out: GerberPad[] = [];
    const n = Math.ceil(r / this.size);
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        const a = this.cells.get(`${cx + i},${cy + j}`);
        if (a) for (const p of a) if (Math.abs(p.x - x) <= r && Math.abs(p.y - y) <= r) out.push(p);
      }
    return out;
  }
}

/** 器件中心落在焊盘上，或者两侧有一对关于中心对称的焊盘：说明这个位置对 */
function explained(grid: PadGrid, x: number, y: number): boolean {
  const near = grid.near(x, y, 8);
  for (const p of near) {
    if (Math.abs(p.x - x) < 0.12 && Math.abs(p.y - y) < 0.12) return true;
  }
  for (let i = 0; i < near.length; i++)
    for (let j = i + 1; j < near.length; j++) {
      const a = near[i];
      const b = near[j];
      if (Math.abs(a.x + b.x - 2 * x) < 0.15 && Math.abs(a.y + b.y - 2 * y) < 0.15 && Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05) return true;
    }
  return false;
}

/** 焊盘的“锚点”：焊盘中心，以及附近同样大小的一对焊盘的中点（两脚器件的中心就在这） */
function anchors(pads: GerberPad[]): [number, number][] {
  const out: [number, number][] = pads.map((p) => [p.x, p.y]);
  const grid = new PadGrid(pads, 3);
  for (const a of pads)
    for (const b of grid.near(a.x, a.y, 3)) {
      if (b === a || b.x < a.x || (b.x === a.x && b.y <= a.y)) continue;
      if (Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05) out.push([(a.x + b.x) / 2, (a.y + b.y) / 2]);
    }
  return out;
}

/** 坐标文件的器件 → 找出到 Gerber 坐标的变换 */
export function alignToGerber(parts: Part[], geo: GerberGeometry, unit?: Unit): Align {
  const placed = parts.filter((p) => p.x !== undefined && p.y !== undefined);
  const scales = unit ? [UNIT_MM[unit]] : [1, UNIT_MM.mil, UNIT_MM.in];
  const grids = { top: new PadGrid(geo.pads.top), bottom: new PadGrid(geo.pads.bottom) };
  const anc = { top: anchors(geo.pads.top), bottom: anchors(geo.pads.bottom) };
  const scoreOf = (s: number, fy: 1 | -1, dx: number, dy: number) => {
    let ok = 0;
    let n = 0;
    for (const p of placed) {
      const g = grids[p.layer ?? 'top'];
      n++;
      if (explained(g, s * p.x! + dx, fy * s * p.y! + dy)) ok++;
    }
    return n ? ok / n : 0;
  };

  let best: Align | null = null;
  if (geo.pads.top.length + geo.pads.bottom.length >= 4 && placed.length >= 2) {
    // 每层挑一些器件来投票（太多太慢）
    const sample = [...placed].sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref))).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 60)) === 0);
    for (const s of scales)
      for (const fy of [1, -1] as const) {
        const votes = new Map<string, number>();
        for (const p of sample) {
          const px = s * p.x!;
          const py = fy * s * p.y!;
          const seen = new Set<string>();
          for (const [ax, ay] of anc[p.layer ?? 'top']) {
            const k = `${Math.round((ax - px) / Q)},${Math.round((ay - py) / Q)}`;
            if (seen.has(k)) continue;
            seen.add(k);
            votes.set(k, (votes.get(k) ?? 0) + 1);
          }
        }
        // 票数最多的几个平移，逐个打分
        const top = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
        for (const [k] of top) {
          const [i, j] = k.split(',').map(Number);
          const dx = i * Q;
          const dy = j * Q;
          const score = scoreOf(s, fy, dx, dy);
          if (!best || score > best.score! + 1e-9) best = { s, fy, dx, dy, score, method: 'pads' };
        }
      }
    if (best && best.score! >= 0.25) return refine(best, placed, grids);
  }
  return alignToOutline(placed, geo.outline, unit);
}

/** 投票的格子是 0.05 mm：用对上的器件把平移再算准一点 */
function refine(a: Align, placed: Part[], grids: Record<'top' | 'bottom', PadGrid>): Align {
  const ex: number[] = [];
  const ey: number[] = [];
  for (const p of placed) {
    const x = a.s * p.x! + a.dx;
    const y = a.fy * a.s * p.y! + a.dy;
    const near = grids[p.layer ?? 'top'].near(x, y, 6);
    // 中心在焊盘上的器件：残差 = 焊盘中心 - 器件中心
    const on = near.find((q) => Math.abs(q.x - x) < 0.12 && Math.abs(q.y - y) < 0.12);
    if (on) {
      ex.push(on.x - x);
      ey.push(on.y - y);
    }
  }
  if (ex.length < 3) return a;
  const med = (v: number[]) => [...v].sort((p, q) => p - q)[v.length >> 1];
  return { ...a, dx: a.dx + med(ex), dy: a.dy + med(ey) };
}

/** 没有焊盘可配时：假设坐标和 Gerber 同一套（最常见），不行就把器件范围放进板框里 */
function alignToOutline(placed: Part[], outline: Box | null, unit?: Unit): Align {
  const s = UNIT_MM[unit ?? guessUnit(placed)];
  if (!outline) return { s, fy: 1, dx: 0, dy: 0, method: 'none' };
  const inside = (dx: number, dy: number) =>
    placed.filter((p) => {
      const x = s * p.x! + dx;
      const y = s * p.y! + dy;
      return x >= outline[0] - 0.5 && x <= outline[2] + 0.5 && y >= outline[1] - 0.5 && y <= outline[3] + 0.5;
    }).length;
  // 候选：原样；原点在板框左下角；原点在板框左上角（Y 向下的坐标文件，翻转后再放）
  const cands: Align[] = [
    { s, fy: 1, dx: 0, dy: 0, method: 'outline' },
    { s, fy: 1, dx: outline[0], dy: outline[1], method: 'outline' },
    { s, fy: -1, dx: outline[0], dy: outline[3], method: 'outline' },
  ];
  let best = cands[0];
  let bestN = -1;
  for (const c of cands) {
    const n =
      c.fy === 1
        ? inside(c.dx, c.dy)
        : placed.filter((p) => {
            const x = s * p.x! + c.dx;
            const y = -s * p.y! + c.dy;
            return x >= outline[0] - 0.5 && x <= outline[2] + 0.5 && y >= outline[1] - 0.5 && y <= outline[3] + 0.5;
          }).length;
    if (n > bestN) ((bestN = n), (best = c));
  }
  return best;
}

/**
 * 没写单位时猜：相邻器件的典型间距按 mm 算一般是 1–10，按 mil 算是 40–400；
 * 数值上千、间距又大，多半是 mil；英寸的间距在 0.04–0.4 之间
 */
function guessUnit(placed: Part[]): Unit {
  if (placed.length < 3) return 'mm';
  const pts = placed.slice(0, 400);
  const nn: number[] = [];
  for (const p of pts) {
    let d = Infinity;
    for (const q of pts) if (q !== p) d = Math.min(d, Math.hypot(q.x! - p.x!, q.y! - p.y!));
    if (d > 0 && Number.isFinite(d)) nn.push(d);
  }
  if (!nn.length) return 'mm';
  const med = nn.sort((a, b) => a - b)[nn.length >> 1];
  return med > 25 ? 'mil' : med < 0.4 ? 'in' : 'mm';
}

// ---------------- 组装成板子 ----------------

export interface ImportReport {
  /** 用到的坐标文件、BOM 文件名 */
  cpl: string[];
  bom: string[];
  gerber: number;
  align?: Align;
  /** 有坐标的位号 / 全部位号 */
  placed: number;
  total: number;
  /** 从 Gerber 配上焊盘的位号数 */
  withPads: number;
  /** 有立创 C 编号的位号数（扫码要靠它对上料袋） */
  lcsc: number;
  slots: FileSlots;
  warnings: string[];
}

export interface ProdResult {
  board: Board;
  art: BoardArt | null;
  report: ImportReport;
}

/** 器件 + （可选）Gerber → 板子；坐标原点在板框左上角，Y 向下，单位 mm（和其他来源一致） */
export function buildBoard(parts: Part[], opts: { name?: string; unit?: Unit; geo?: GerberGeometry | null; files?: string }): { board: Board; align?: Align; withPads: number } {
  const placed = parts.filter((p) => p.x !== undefined && p.y !== undefined);
  const geo = opts.geo ?? null;
  let align: Align | undefined;
  let toBoard: (x: number, y: number) => [number, number];
  let size: { w: number; h: number };
  let outline: [number, number][][] | undefined;
  if (geo?.outline) {
    align = alignToGerber(placed, geo, opts.unit);
    const [x0, , , y1] = geo.outline;
    const a = align;
    toBoard = (x, y) => [r3(a.s * x + a.dx - x0), r3(y1 - (a.fy * a.s * y + a.dy))];
    size = { w: r3(geo.outline[2] - geo.outline[0]), h: r3(geo.outline[3] - geo.outline[1]) };
    outline = geo.edges.length ? geo.edges.map((seg) => seg.map(([x, y]) => [r3(x - x0), r3(y1 - y)] as [number, number])) : undefined;
  } else {
    // 没有 Gerber：Y 向上，按器件范围留 3 mm 边
    const s = UNIT_MM[opts.unit ?? guessUnit(placed)];
    const xs = placed.map((p) => s * p.x!);
    const ys = placed.map((p) => s * p.y!);
    const M = 3;
    const x0 = (xs.length ? Math.min(...xs) : 0) - M;
    const y1 = (ys.length ? Math.max(...ys) : 0) + M;
    toBoard = (x, y) => [r3(s * x - x0), r3(y1 - s * y)];
    size = { w: r3((xs.length ? Math.max(...xs) - Math.min(...xs) : 0) + 2 * M), h: r3((ys.length ? Math.max(...ys) - Math.min(...ys) : 0) + 2 * M) };
  }

  const components: Component[] = placed.map((p) => {
    const [x, y] = toBoard(p.x!, p.y!);
    return {
      ref: p.ref,
      value: p.value,
      footprint: p.footprint,
      layer: p.layer ?? 'top',
      x,
      y,
      rotation: p.rot,
      lcsc: p.lcsc,
      mpn: p.mpn,
      dnp: p.dnp || undefined,
    };
  });
  // 没有坐标的位号（只有 BOM）：排在板子下方一行行放，至少能扫码列出、勾选
  const unplaced = parts.filter((p) => p.x === undefined || p.y === undefined).sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref)));
  const COLS = 12;
  const GAP = 6;
  const baseY = placed.length ? size.h + GAP : GAP;
  unplaced.forEach((p, i) => {
    components.push({ ref: p.ref, value: p.value, footprint: p.footprint, layer: 'top', x: GAP + (i % COLS) * GAP, y: baseY + Math.floor(i / COLS) * GAP, lcsc: p.lcsc, mpn: p.mpn, dnp: p.dnp || undefined });
  });
  if (unplaced.length) size = { w: Math.max(size.w, GAP * (COLS + 1)), h: baseY + Math.ceil(unplaced.length / COLS) * GAP };

  // 从 Gerber 给器件配焊盘
  let withPads = 0;
  if (geo?.outline && align) {
    const [x0, , , y1] = geo.outline;
    const placedRefs = new Set(placed.map((p) => p.ref));
    for (const layer of ['top', 'bottom'] as const) {
      const comps = components.filter((c) => c.layer === layer && placedRefs.has(c.ref));
      const pads = geo.pads[layer].map((p) => ({ ...p, x: p.x - x0, y: y1 - p.y }));
      if (!comps.length || !pads.length) continue;
      const owner = assignPads(comps, pads);
      const byComp = new Map<Component, Pad[]>();
      pads.forEach((p, i) => {
        const c = owner[i];
        if (!c) return;
        const arr = byComp.get(c) ?? [];
        arr.push({ x: r3(p.x), y: r3(p.y), w: r3(p.w), h: r3(p.h), shape: p.round ? 'circle' : 'rect' });
        byComp.set(c, arr);
      });
      for (const [c, cp] of byComp) {
        const bb = padsBox(cp);
        // 中心离焊盘群太远的不算（多半是分错了），器件框按焊盘外扩一点
        if (c.x < bb[0] - 2 || c.x > bb[2] + 2 || c.y < bb[1] - 2 || c.y > bb[3] + 2) continue;
        const m = 0.25;
        c.pads = cp;
        c.bbox = [r3(bb[0] - m), r3(bb[1] - m), r3(bb[2] + m), r3(bb[3] + m)];
        withPads++;
      }
    }
  }

  components.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref)));
  const board: Board = {
    format: 'bagscan.board',
    version: 1,
    name: opts.name,
    source: { tool: 'csv', file: opts.files, exportedAt: new Date().toISOString() },
    size,
    outline,
    components: uniqueRefs(components),
  };
  return { board, align, withPads };
}

/**
 * 焊盘归哪个器件（板子坐标）。先按对称认：关于器件中心对称的一对焊盘、或正好在中心的焊盘，就是它的
 * （电阻电容、绝大多数 IC 都是中心对称的）；剩下的归最近的器件（8 mm 以内）。大 IC 旁边挨着小电容时，
 * 只按“最近”会把 IC 边上的脚分给电容。
 */
function assignPads(comps: Component[], pads: GerberPad[]): (Component | undefined)[] {
  const grid = new PadGrid(pads);
  const index = new Map(pads.map((p, i) => [p, i]));
  // 每个焊盘能和谁组成“关于某器件中心对称”的一对；一对越紧（两焊盘越近）越可信：
  // 电阻电容的一对只隔 1–2 mm，IC 对边的脚隔得远，两个不相干的邻居凑成的一对一般也比它们各自真正的一对远
  type Pair = { c: Component; d: number; partner: number };
  // 焊盘离哪个器件中心最近。短的一对（< 3 mm，阻容管子大小）至少有一个焊盘得离这个器件最近：
  // 两个不在坐标文件里的器件的焊盘，可能刚好关于某个电容的中心对称。IC 对边的脚隔得远，常常离旁边的去耦电容更近，不按这条
  const nearest = pads.map((p) => {
    let bc: Component | undefined;
    let bd = Infinity;
    for (const c of comps) {
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      if (d < bd) ((bd = d), (bc = c));
    }
    return bc;
  });
  const best: (Pair | undefined)[] = new Array(pads.length);
  const offer = (i: number, pr: Pair) => {
    if (!best[i] || pr.d < best[i]!.d) best[i] = pr;
  };
  for (const c of comps) {
    const near = grid.near(c.x, c.y, 12);
    for (const p of near) if (Math.abs(p.x - c.x) < 0.12 && Math.abs(p.y - c.y) < 0.12) offer(index.get(p)!, { c, d: 0, partner: index.get(p)! });
    const pairs: [number, number, number, boolean][] = [];
    for (let i = 0; i < near.length; i++)
      for (let j = i + 1; j < near.length; j++) {
        const a = near[i];
        const b = near[j];
        if (Math.abs(a.x + b.x - 2 * c.x) < 0.15 && Math.abs(a.y + b.y - 2 * c.y) < 0.15 && Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05) {
          const ia = index.get(a)!;
          const ib = index.get(b)!;
          pairs.push([ia, ib, Math.hypot(a.x - b.x, a.y - b.y), nearest[ia] === c || nearest[ib] === c]);
        }
      }
    // 两个焊盘都离别的器件更近的一对，只有这个器件本身有很多对（IC 的一排排脚）时才算；
    // 电阻电容旁边偶然对称的一对（多半是坐标文件里没有的器件的焊盘）不算
    const many = pairs.length >= 10 || pairs.filter((x) => x[3]).length >= 3;
    for (const [ia, ib, d, mine] of pairs) {
      if (!mine && !many) continue;
      offer(ia, { c, d, partner: ib });
      offer(ib, { c, d, partner: ia });
    }
  }
  // 一对里另一个焊盘被别的器件拿走了：这一对不成立
  const owner: (Component | undefined)[] = best.map((pr) => (pr && best[pr.partner]?.c === pr.c ? pr.c : undefined));
  // 按对称认出来的焊盘范围：剩下的焊盘落在这个范围旁边（1 mm 内）也归它
  const symBox = new Map<Component, Box>();
  pads.forEach((p, i) => {
    const c = owner[i];
    if (!c) return;
    const b = symBox.get(c);
    const e: Box = [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2];
    symBox.set(c, b ? [Math.min(b[0], e[0]), Math.min(b[1], e[1]), Math.max(b[2], e[2]), Math.max(b[3], e[3])] : e);
  });
  // 剩下的焊盘：已经按对称认出焊盘的器件，只收落在自己焊盘范围里的（0.3 mm 内，比如中间的散热焊盘）；
  // 一个焊盘都没认出的器件（原点不在中心的封装、三脚管子等），收 2.5 mm 内最近的。
  // 都不沾的不要：多半是坐标文件里没有的器件（插件件、排除了的器件），硬分给旁边的电阻电容反而画错
  pads.forEach((p, i) => {
    if (owner[i]) return;
    let best: Component | undefined;
    let bd = Infinity;
    for (const c of comps) {
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      const b = symBox.get(c);
      const ok = b ? p.x >= b[0] - 0.3 && p.x <= b[2] + 0.3 && p.y >= b[1] - 0.3 && p.y <= b[3] + 0.3 : d <= 2.5 * 2.5;
      if (ok && d < bd) ((bd = d), (best = c));
    }
    owner[i] = best;
  });
  return owner;
}

const padsBox = (pads: Pad[]): Box => [
  Math.min(...pads.map((p) => p.x - (p.w ?? 0) / 2)),
  Math.min(...pads.map((p) => p.y - (p.h ?? 0) / 2)),
  Math.max(...pads.map((p) => p.x + (p.w ?? 0) / 2)),
  Math.max(...pads.map((p) => p.y + (p.h ?? 0) / 2)),
];

const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------------- 一堆文件 → 板子 ----------------

export interface InFile {
  name: string;
  bytes: Uint8Array;
}

/** 认不出列的表：界面上让用户指定列，再调 importProduction 时通过 mapping 传回 */
export class NeedMapping extends Error {
  constructor(public tables: TableInfo[]) {
    super(t('有表格认不出哪列是位号、坐标，需要手动指定'));
  }
}

/** 压缩包展开（一层），去掉目录和系统文件 */
export function expandFiles(files: InFile[]): InFile[] {
  const out: InFile[] = [];
  for (const f of files) {
    if (isZip(f.bytes) && !/\.xls[xm]?$/i.test(f.name)) {
      const z = unzipSync(f.bytes);
      for (const [n, b] of Object.entries(z)) {
        if (n.endsWith('/') || !b.length || /(^|\/)(__MACOSX|\.DS_Store)/.test(n)) continue;
        out.push(...(isZip(b) && !/\.xls[xm]?$/i.test(n) ? expandFiles([{ name: n, bytes: b }]) : [{ name: n, bytes: b }]));
      }
    } else out.push(f);
  }
  return out;
}

const TABLE_EXT = /\.(csv|tsv|txt|xlsx|xlsm|xls|pos|mnt|mnb|rep|lst|pnp|cpl|bom|dat)$/i;
const NOT_TABLE = /\.(gbr|ger|gtl|gbl|gto|gbo|gts|gbs|gtp|gbp|gko|gm\d*|g\d+|gd\d*|gg\d*|drl|xln|exc|ncd|gbrjob|pdf|png|jpe?g|svg|step|stp|wrl|zip|html?|json|kicad_\w+)$/i;

/** 一堆文件里认出 Gerber 和表格（坐标文件、BOM、认不出的表） */
function scanFiles(files: InFile[], mapping?: Mapping) {
  const gerbers: InFile[] = [];
  const tables: TableInfo[] = [];
  const warnings: string[] = [];
  for (const f of expandFiles(files)) {
    const base = f.name.split('/').pop()!;
    const small = f.bytes.length < 40 * 1024 * 1024;
    // Gerber / 钻孔（Altium 的钻孔文件也叫 .txt，按内容认）
    const head = small && !isZip(f.bytes) ? decodeText(f.bytes.subarray(0, 8000)) : '';
    if (head && looksLikeGerber(head) && !/\.(csv|xlsx?)$/i.test(base)) {
      gerbers.push({ name: base, bytes: f.bytes });
      continue;
    }
    if (NOT_TABLE.test(base) || !(TABLE_EXT.test(base) || !/\.\w+$/.test(base))) continue;
    try {
      const rows = readTable(base, f.bytes);
      const info = analyzeTable(base, rows);
      const m = mapping?.[base];
      if (m) Object.assign(info, { cols: m.cols, unit: m.unit ?? info.unit, kind: m.kind, header: m.header ?? info.header });
      // 认不出列、又不分列的 .txt（压缩包里的“下单必读.txt”之类说明文字）：不是生产文件，别让用户去指定列
      else if (info.kind === 'unknown' && /\.txt$/i.test(base) && rows.filter((r) => r.filter((c) => c.trim()).length >= 2).length < 2) continue;
      tables.push(info);
    } catch (e) {
      warnings.push(`${base}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { gerbers, tables, warnings };
}

type Mapping = Record<string, { cols: ColMap; unit?: Unit; kind: 'cpl' | 'bom'; header?: number }>;

/** 三样生产文件各有没有：拖进来时、导入后给用户看 */
export interface FileSlots {
  /** Gerber / 钻孔文件个数，和装着它们的压缩包名 */
  gerber: number;
  gerberFrom: string[];
  cpl: string[];
  bom: string[];
  /** 认不出是坐标文件还是 BOM 的表格 */
  unknown: string[];
}
export type FileKind = 'gerber' | 'cpl' | 'bom' | 'unknown';

/** 只认文件、不导入：每个文件（压缩包算一个）是哪种，加起来有哪几样 */
/** 只有 Gerber 时出板图（给已有的板子换板图用）；压缩包会展开 */
export async function artFromProduction(files: InFile[], board?: string): Promise<BoardArt> {
  const { gerbers } = scanFiles(files);
  if (!gerbers.length) throw new Error(t('没认出 Gerber 文件'));
  return artFromGerberFiles(
    gerbers.map((g) => new File([g.bytes as BlobPart], g.name, { type: 'text/plain' })),
    { board, source: t('生产文件') },
  );
}

export function inspectProduction(files: InFile[]): { slots: FileSlots; kinds: Map<string, FileKind[]> } {
  const slots: FileSlots = { gerber: 0, gerberFrom: [], cpl: [], bom: [], unknown: [] };
  const kinds = new Map<string, FileKind[]>();
  for (const f of files) {
    const { gerbers, tables } = scanFiles([f]);
    const k: FileKind[] = [];
    const base = f.name.split('/').pop()!;
    if (gerbers.length) {
      k.push('gerber');
      slots.gerber += gerbers.length;
      if (/\.zip$/i.test(base)) slots.gerberFrom.push(base);
    }
    for (const tb of tables) {
      if (tb.kind === 'unknown' && tb.rows.length < 2) continue;
      const kind: FileKind = tb.kind;
      k.push(kind);
      slots[kind].push(tb.name);
    }
    kinds.set(f.name, k);
  }
  return { slots, kinds };
}

/** 只看文件名猜是哪种（拖着还没松手时预览用；松手后按内容认） */
export function kindByName(name: string): FileKind | 'zip' | null {
  const n = name.split(/[\\/]/).pop()!.toLowerCase();
  if (/\.zip$/.test(n)) return 'zip';
  if (/\.(gbr|ger|gtl|gbl|gto|gbo|gts|gbs|gtp|gbp|gko|gm\d*|g\d+|drl|xln)$/.test(n)) return 'gerber';
  if (!TABLE_EXT.test(n)) return null;
  if (/pick|place|pnp|cpl|centroid|坐标|贴片|(^|[-_ .])(pos|xy|top|bottom)([-_ .]|$)/.test(n)) return 'cpl';
  if (/bom|物料|清单/.test(n)) return 'bom';
  return 'unknown';
}

/** 生产文件（可以是散文件、文件夹里的全部文件、或压缩包）→ 板子 + 板图 */
export async function importProduction(files: InFile[], opts: { name?: string; /** 文件所在的文件夹（猜板名用） */ folder?: string; mapping?: Mapping } = {}): Promise<ProdResult> {
  const { gerbers, tables, warnings } = scanFiles(files, opts.mapping);
  const cplT = tables.filter((x) => x.kind === 'cpl');
  const bomT = tables.filter((x) => x.kind === 'bom');
  if (!cplT.length && !bomT.length) {
    const unknown = tables.filter((x) => x.rows.length >= 2);
    if (unknown.length) throw new NeedMapping(unknown);
    throw new Error(gerbers.length ? t('只有 Gerber，还需要坐标文件（贴片坐标）或 BOM') : t('没找到坐标文件（贴片坐标）或 BOM'));
  }

  let geo: GerberGeometry | null = null;
  let art: BoardArt | null = null;
  if (gerbers.length) {
    try {
      const r = await artFromGerberFiles(
        gerbers.map((g) => new File([g.bytes as BlobPart], g.name, { type: 'text/plain' })),
        { board: opts.name, source: t('生产文件'), withGeometry: true },
      );
      art = r;
      geo = r.geometry ?? null;
      delete (art as BoardArt & { geometry?: unknown }).geometry;
    } catch (e) {
      warnings.push(t('Gerber 没能生成板图：{error}', { error: e instanceof Error ? e.message : String(e) }));
    }
  }

  const cplParts = cplT.flatMap(partsFromCpl);
  const bomParts = bomT.flatMap(partsFromBom);
  const parts = mergeParts(cplParts, bomParts);
  if (!parts.length) throw new Error(t('表格里没有读出位号'));
  const units = [...new Set(cplT.map((x) => x.unit).filter(Boolean))] as Unit[];
  const containers = [...(opts.folder ? [opts.folder] : []), ...files.filter((f) => /\.zip$/i.test(f.name)).map((f) => f.name)];
  const name =
    opts.name ??
    guessName(
      [...cplT, ...bomT].map((x) => x.name),
      gerbers.map((g) => g.name),
      containers,
    ) ??
    t('生产文件导入的板子');
  const { board, align, withPads } = buildBoard(parts, { name, unit: units[0], geo, files: [...cplT, ...bomT].map((x) => x.name).join(', ') });
  if (art) art.board = board.name;
  const gerberFrom = files.filter((f) => /\.zip$/i.test(f.name) && gerbers.length).map((f) => f.name.split('/').pop()!);
  board.source.files = { gerber: gerbers.length, gerberFrom, cpl: cplT.map((x) => x.name), bom: bomT.map((x) => x.name) };

  const placed = parts.filter((p) => p.x !== undefined).length;
  if (cplT.length && bomT.length) {
    const inCpl = new Set(cplParts.map((p) => p.ref.toUpperCase()));
    const miss = bomParts.filter((p) => !inCpl.has(p.ref.toUpperCase()) && !p.dnp).length;
    if (miss) warnings.push(t('BOM 里有 {n} 个位号坐标文件里没有，没放到板子上', { n: miss }));
  }
  if (align?.method === 'pads' && align.score! < 0.6) warnings.push(t('只有 {p}% 的器件和 Gerber 焊盘对上，位置可能有偏差', { p: Math.round(align.score! * 100) }));
  // 没有 Gerber 不在这里提示：导入结果的三格文件里 Gerber 那格会标出缺了什么
  if (geo && align && align.method !== 'pads') warnings.push(t('没能用焊盘对齐坐标，按板框估计的位置，可能有偏差'));
  return {
    board,
    art,
    report: {
      cpl: cplT.map((x) => x.name),
      bom: bomT.map((x) => x.name),
      gerber: gerbers.length,
      align,
      placed,
      total: parts.length,
      withPads,
      lcsc: board.components.filter((c) => c.lcsc).length,
      slots: {
        gerber: gerbers.length,
        gerberFrom,
        cpl: cplT.map((x) => x.name),
        bom: bomT.map((x) => x.name),
        unknown: [],
      },
      warnings,
    },
  };
}

/** 板名：Gerber 文件名的共同前缀（它们都带工程名），没有 Gerber 才看表格文件名；去掉 -F_Cu、_BOM、-pos 之类的后缀 */
function guessName(tables: string[], gerbers: string[], containers: string[] = []): string | undefined {
  const strip = (n: string) =>
    n
      .replace(/\.[^.]+$/, '')
      // 嘉立创导出的默认名字是 BOM_板名、PickAndPlace_板名、Gerber_层名：去掉前缀
      .replace(/^(bom|pick.?and.?place|gerber|drill|cpl|pnp)[-_ .]+/i, '')
      .replace(/[-_ .]*(bom|cpl|pos|top|bottom|both|all|pick.?and.?place|pick.?place|pnp|centroid|坐标|物料清单|物料|贴片|f_\w+|b_\w+|edge_cuts|job|in\d*_cu|drill|npth|pth)+$/i, '')
      .replace(/[-_ .]+$/, '');
  const prefix = (names: string[]) => {
    const stems = names.map(strip).filter(Boolean);
    if (!stems.length) return '';
    let p = stems[0];
    for (const s of stems) while (p && !s.startsWith(p)) p = p.slice(0, -1);
    return p.replace(/[-_ .]+$/, '');
  };
  // 嘉立创等导出的文件名是通用的（Gerber_TopLayer、PickAndPlace、BOM），前缀不是板名
  const ok = (n: string) => n.length >= 2 && !GENERIC_NAME.test(n);
  const g = prefix(gerbers);
  if (ok(g)) return g;
  const tb = prefix(tables);
  if (ok(tb)) return tb;
  // 再试装着它们的压缩包、文件夹的名字
  for (const c of containers) {
    const n = strip(c.split('/').pop() ?? c);
    if (ok(n)) return n;
  }
  return undefined;
}

const GENERIC_NAME =
  /^(gerbers?|drill|bom|pick.?and.?place|pnp|cpl|centroid|production|manufactur\w*|fab\w*|outputs?|export\w*|制造文件|生产文件|坐标文件|desktop|downloads?|documents?|temp|tmp|桌面|下载|文档)([-_ .].*)?$/i;
