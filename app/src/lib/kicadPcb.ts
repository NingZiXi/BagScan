// 直接在浏览器里把 .kicad_pcb 转成 board.json，不需要装插件。
// 坐标：KiCad 文件是毫米、Y 向下；输出以板框左上角为原点。
// 角度：KiCad 文件中角度为逆时针（屏幕上看），局部坐标转世界坐标：
//   x' = x·cosθ + y·sinθ,  y' = −x·sinθ + y·cosθ
import type { Board, Box, Component, Pad } from '@schema/types';
import { child, children, head, num, parseSexpr, str, type SNode } from './sexpr';
import { uniqueRefs } from './refs';
import { t } from './i18n';

const LCSC_KEYS = ['lcsc', 'lcsc part', 'lcsc part #', 'lcsc#', 'jlcpcb part #', 'jlc', 'supplier part', 'c-number'];
const MPN_KEYS = ['mpn', 'manufacturer_part_number', 'manufacturer part number', 'mfr part', 'mfr. part #', 'part number', 'pn'];
const CORE_PROPS = new Set(['Reference', 'Value', 'Footprint', 'Datasheet', 'Description']);

export function kicadPcbToBoard(text: string, fileName?: string): Board {
  const root = parseSexpr(text);
  if (head(root) !== 'kicad_pcb') throw new Error(t('不是 KiCad PCB 文件（.kicad_pcb）'));
  const gen = str(child(root, 'generator_version')?.[1]);

  // 板框
  const segs = edgeSegments(root as SNode[]);
  const pts = segs.flat();
  if (!pts.length) throw new Error(t('板子没有 Edge.Cuts 板框'));
  const ox = Math.min(...pts.map((p) => p[0]));
  const oy = Math.min(...pts.map((p) => p[1]));
  const w = Math.max(...pts.map((p) => p[0])) - ox;
  const h = Math.max(...pts.map((p) => p[1])) - oy;
  const rel = (p: [number, number]): [number, number] => [r3(p[0] - ox), r3(p[1] - oy)];

  const components: Component[] = [];
  for (const fp of children(root, 'footprint')) {
    const layerName = str(child(fp, 'layer')?.[1]) ?? 'F.Cu';
    const layer = layerName.startsWith('B.') ? 'bottom' : 'top';
    const at = child(fp, 'at');
    const fx = num(at?.[1]);
    const fy = num(at?.[2]);
    const rot = num(at?.[3]);
    const toWorld = makeTransform(fx, fy, rot);

    const props: Record<string, string> = {};
    for (const p of children(fp, 'property')) {
      const k = str(p[1]);
      const v = str(p[2]);
      if (k && v !== undefined) props[k] = v;
    }
    // KiCad 6/7 旧格式：fp_text reference/value
    for (const t of children(fp, 'fp_text')) {
      if (t[1] === 'reference' && !props.Reference) props.Reference = str(t[2]) ?? '';
      if (t[1] === 'value' && !props.Value) props.Value = str(t[2]) ?? '';
    }
    const ref = props.Reference;
    if (!ref || ref.startsWith('#') || ref === 'REF**') continue;

    const attr = child(fp, 'attr') ?? [];
    const flags = new Set(attr.slice(1).filter((x): x is string => typeof x === 'string'));
    const dnp = flags.has('dnp') || flags.has('exclude_from_bom') || flags.has('board_only');

    const pads: Pad[] = [];
    for (const p of children(fp, 'pad')) {
      const pat = child(p, 'at');
      const size = child(p, 'size');
      const [px, py] = toWorld(num(pat?.[1]), num(pat?.[2]));
      const shape = str(p[3]);
      pads.push({
        num: str(p[1]) ?? '',
        x: r3(px - ox),
        y: r3(py - oy),
        w: r3(num(size?.[1])),
        h: r3(num(size?.[2])),
        // 文件里焊盘角度已含封装角度
        rotation: num(pat?.[3]),
        shape: shape === 'rect' || shape === 'roundrect' || shape === 'circle' || shape === 'oval' ? shape : 'custom',
      });
    }

    const crt = courtyardPoints(fp, layer === 'top' ? 'F.CrtYd' : 'B.CrtYd').map(([x, y]) => toWorld(x, y));
    const bboxPts = crt.length ? crt : pads.flatMap((p) => padCorners(p, ox, oy));
    const bbox: Box | undefined = bboxPts.length
      ? [
          r3(Math.min(...bboxPts.map((p) => p[0])) - ox),
          r3(Math.min(...bboxPts.map((p) => p[1])) - oy),
          r3(Math.max(...bboxPts.map((p) => p[0])) - ox),
          r3(Math.max(...bboxPts.map((p) => p[1])) - oy),
        ]
      : undefined;

    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(props)) if (!CORE_PROPS.has(k) && v) fields[k] = v;

    // 封装的 KIID：KiCad 插件按它在编辑器里选中（KiCad 6 及更早叫 tstamp）
    const uid = str(child(fp, 'uuid')?.[1]) ?? str(child(fp, 'tstamp')?.[1]);
    components.push({
      ref,
      uid,
      value: props.Value,
      footprint: str(fp[1]),
      layer,
      x: r3(fx - ox),
      y: r3(fy - oy),
      rotation: rot,
      lcsc: pick(props, LCSC_KEYS, /^C\d+$/i)?.toUpperCase(),
      mpn: pick(props, MPN_KEYS),
      dnp: dnp || undefined,
      smd: flags.has('smd') || undefined,
      bbox,
      pads,
      fields: Object.keys(fields).length ? fields : undefined,
    });
  }

  components.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref)));
  return {
    format: 'bagscan.board',
    version: 1,
    name: fileName?.replace(/\.kicad_pcb$/i, ''),
    source: { tool: 'kicad', toolVersion: gen, file: fileName, exportedAt: new Date().toISOString() },
    size: { w: r3(w), h: r3(h) },
    outline: segs.map((s) => s.map(rel)),
    components: uniqueRefs(components),
  };
}

/** 位号自然排序键：C2 < C10 */
export function refKey(ref: string): string {
  const m = ref.match(/^([A-Za-z_]+)(\d+)(.*)$/);
  return m ? `${m[1]}${m[2].padStart(5, '0')}${m[3]}` : ref;
}

function pick(props: Record<string, string>, keys: string[], re?: RegExp): string | undefined {
  for (const [k, v] of Object.entries(props)) {
    if (!v || v === '~') continue;
    if (keys.includes(k.trim().toLowerCase()) && (!re || re.test(v.trim()))) return v.trim();
  }
  return undefined;
}

function makeTransform(fx: number, fy: number, deg: number) {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return (x: number, y: number): [number, number] => [fx + x * c + y * s, fy - x * s + y * c];
}

function courtyardPoints(fp: SNode[], layer: string): [number, number][] {
  const out: [number, number][] = [];
  for (const kind of ['fp_line', 'fp_rect', 'fp_poly', 'fp_circle', 'fp_arc']) {
    for (const g of children(fp, kind)) {
      if (str(child(g, 'layer')?.[1]) !== layer) continue;
      const s = child(g, 'start');
      const e = child(g, 'end');
      if (kind === 'fp_rect' && s && e) {
        out.push([num(s[1]), num(s[2])], [num(e[1]), num(s[2])], [num(e[1]), num(e[2])], [num(s[1]), num(e[2])]);
      } else if (kind === 'fp_circle' && s && e) {
        const r = Math.hypot(num(e[1]) - num(s[1]), num(e[2]) - num(s[2]));
        out.push([num(s[1]) - r, num(s[2]) - r], [num(s[1]) + r, num(s[2]) + r]);
      } else if (kind === 'fp_poly') {
        for (const xy of children(child(g, 'pts') ?? [], 'xy')) out.push([num(xy[1]), num(xy[2])]);
      } else {
        if (s) out.push([num(s[1]), num(s[2])]);
        if (e) out.push([num(e[1]), num(e[2])]);
        const m = child(g, 'mid');
        if (m) out.push([num(m[1]), num(m[2])]);
      }
    }
  }
  return out;
}

function padCorners(p: Pad, ox: number, oy: number): [number, number][] {
  const r = Math.hypot(p.w ?? 0, p.h ?? 0) / 2;
  return [
    [p.x + ox - r, p.y + oy - r],
    [p.x + ox + r, p.y + oy + r],
  ];
}

/** Edge.Cuts 图元转成折线段（圆弧按 12 段近似）。 */
function edgeSegments(root: SNode[]): [number, number][][] {
  const out: [number, number][][] = [];
  const P = (n: SNode[] | undefined): [number, number] => [num(n?.[1]), num(n?.[2])];
  for (const g of root) {
    if (!Array.isArray(g)) continue;
    const kind = head(g);
    if (!kind?.startsWith('gr_') || str(child(g, 'layer')?.[1]) !== 'Edge.Cuts') continue;
    const s = child(g, 'start');
    const e = child(g, 'end');
    if (kind === 'gr_line' && s && e) out.push([P(s), P(e)]);
    else if (kind === 'gr_rect' && s && e) {
      const [x0, y0] = P(s);
      const [x1, y1] = P(e);
      out.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]);
    } else if (kind === 'gr_circle' && s && e) {
      const [cx, cy] = P(s);
      const r = Math.hypot(P(e)[0] - cx, P(e)[1] - cy);
      out.push(Array.from({ length: 33 }, (_, i) => [cx + r * Math.cos((i / 32) * 2 * Math.PI), cy + r * Math.sin((i / 32) * 2 * Math.PI)] as [number, number]));
    } else if (kind === 'gr_arc' && s && e) {
      const m = child(g, 'mid');
      out.push(m ? arcThrough(P(s), P(m), P(e)) : [P(s), P(e)]);
    } else if (kind === 'gr_poly') {
      const pts = children(child(g, 'pts') ?? [], 'xy').map(P);
      if (pts.length) out.push([...pts, pts[0]]);
    }
  }
  return out;
}

function arcThrough(a: [number, number], m: [number, number], b: [number, number]): [number, number][] {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-9) return [a, b];
  const sq = (p: [number, number]) => p[0] * p[0] + p[1] * p[1];
  const cx = (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d;
  const cy = (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  const ang = (p: [number, number]) => Math.atan2(p[1] - cy, p[0] - cx);
  const a0 = ang(a);
  let am = ang(m) - a0;
  let a1 = ang(b) - a0;
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  am = norm(am);
  a1 = norm(a1);
  const sweep = am < a1 ? a1 : a1 - 2 * Math.PI;
  return Array.from({ length: 13 }, (_, i) => {
    const t = a0 + (sweep * i) / 12;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as [number, number];
  });
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
