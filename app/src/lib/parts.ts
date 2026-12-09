// 元件规格归一化：把“值+封装”变成可比较的结构。
// 来源两边：板子上的 Value/Footprint 字符串；料袋上的 MPN（解码常见阻容厂家料号）。

export type Kind = 'R' | 'C' | 'L' | 'FB';

export interface Spec {
  kind: Kind;
  /** 基本单位：Ω / F / H；磁珠为 100MHz 阻抗 Ω */
  value: number;
  package?: string;
  /** 额定电压 V（电容） */
  voltage?: number;
  /** 精度 %，如 1、5 */
  tolerance?: number;
}

const SIZES = ['01005', '0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512'];
const SIZE_RE = new RegExp(`(?<!\\d)(${SIZES.join('|')})(?!\\d)`);

/** 位号前缀 → 元件种类（只认阻容感和磁珠） */
export function kindFromRef(ref: string): Kind | undefined {
  const p = ref.match(/^[A-Za-z]+/)?.[0].toUpperCase();
  if (p === 'R' || p === 'RN') return 'R';
  if (p === 'C') return 'C';
  if (p === 'L') return 'L';
  if (p === 'FB') return 'FB';
  return undefined;
}

/** 从封装名里取英制尺寸：Capacitor_SMD:C_0603_1608Metric → 0603，R0402 → 0402 */
export function packageFromFootprint(fp: string | undefined): string | undefined {
  if (!fp) return undefined;
  const name = fp.includes(':') ? fp.slice(fp.indexOf(':') + 1) : fp;
  return name.match(SIZE_RE)?.[1];
}

const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1, r: 1, '': 1 };

/** 解析单个数值记号：15k、4k7、2.2u、100n、22R、4R7、0R、1µF、600R@100MHz */
export function parseQuantity(tok: string, kind?: Kind): number | undefined {
  let t = tok.trim().replace(/Ω|ohms?|Ohm/gi, '').replace(/[FH]$/i, (m) => (kind === 'C' || kind === 'L' ? '' : m));
  t = t.replace(/(?<=[\d.])F$/i, '').replace(/(?<=[pnuµμm])H$/i, '');
  // 4k7 / 2u2 / 4R7 写法
  let m = t.match(/^(\d+)([pnuµμmkKMGRr])(\d+)$/);
  if (m) return +`${m[1]}.${m[3]}` * PREFIX[m[2]];
  m = t.match(/^(\d+(?:\.\d+)?)([pnuµμmkKMGRr]?)$/);
  if (m) {
    let p = m[2];
    // 电容/电感值习惯省略单位时，"m" 表示毫；电阻里 "M" 是兆。都按表来。
    if (kind === 'R' && p === 'm') p = 'm';
    return +m[1] * PREFIX[p];
  }
  return undefined;
}

/** 解析板子上的 Value 字段，例如 "2.2u / 10V"、"49.9k 1%"、"600R @ 100MHz" */
export function parseBoardValue(value: string | undefined, kind: Kind | undefined): Omit<Spec, 'package'> | undefined {
  if (!value || !kind) return undefined;
  const toks = value.split(/[\s/,@]+/).filter(Boolean);
  if (!toks.length) return undefined;
  const v = parseQuantity(toks[0], kind);
  if (v === undefined) return undefined;
  const out: Omit<Spec, 'package'> = { kind, value: v };
  for (const t of toks.slice(1)) {
    const volt = t.match(/^(\d+(?:\.\d+)?)V$/i);
    if (volt) out.voltage = +volt[1];
    const tol = t.match(/^±?(\d+(?:\.\d+)?)%$/);
    if (tol) out.tolerance = +tol[1];
  }
  return out;
}

/** 三位数字代码：104 → 10×10^4；"4R7" → 4.7；结果再乘以基准（电容基准 pF） */
function code3(c: string): number | undefined {
  if (/^\d{3}$/.test(c)) return +c.slice(0, 2) * 10 ** +c[2];
  if (/^\d?R\d+$/.test(c)) return +c.replace('R', '.');
  return undefined;
}

/** 四位数字代码（1% 电阻）：1002 → 100×10^2；末位 J/K 表示 ×0.1/×0.01 */
function code4(c: string): number | undefined {
  const m = c.match(/^(\d{3})([0-9JK])$/);
  if (m) {
    const mul = m[2] === 'J' ? 0.1 : m[2] === 'K' ? 0.01 : 10 ** +m[2];
    return +m[1] * mul;
  }
  if (/^\d+R\d*$/.test(c)) return +c.replace('R', '.') || 0;
  if (/^R\d+$/.test(c)) return +`0.${c.slice(1)}`;
  return undefined;
}

const TOL: Record<string, number> = { B: 0.1, C: 0.25, D: 0.5, F: 1, G: 2, J: 5, K: 10, M: 20, Z: 80 };
const SAMSUNG_SIZE: Record<string, string> = { '03': '0201', '05': '0402', '10': '0603', '21': '0805', '31': '1206', '32': '1210', '43': '1812' };
const SAMSUNG_V: Record<string, number> = { R: 4, Q: 6.3, P: 10, O: 16, A: 25, L: 35, B: 50, C: 100, D: 200, E: 250 };
const MURATA_SIZE: Record<string, string> = { '03': '0201', '15': '0402', '18': '0603', '21': '0805', '31': '1206', '32': '1210' };
const MURATA_V: Record<string, number> = { '0J': 6.3, '1A': 10, '1C': 16, '1E': 25, '1V': 35, '1H': 50, '2A': 100 };
const METRIC_SIZE: Record<string, string> = { '105': '0402', '107': '0603', '168': '0603', '212': '0805', '316': '1206', '325': '1210' };
const TAIYO_V: Record<string, number> = { A: 4, J: 6.3, L: 10, E: 16, T: 25, G: 35, U: 50, H: 100 };

/** 解码常见阻容/磁珠料号。认不出返回 undefined。 */
export function specFromMpn(mpnRaw: string | undefined): Spec | undefined {
  if (!mpnRaw) return undefined;
  const mpn = mpnRaw.toUpperCase().replace(/\s+/g, '');
  let m: RegExpMatchArray | null;

  // 厚声 UniOhm：0603WAF1002T5E / 0402WGF330JTCE / 0805W8F0000T5E
  if ((m = mpn.match(/^(0201|0402|0603|0805|1206|1210|2010|2512)W[A-Z0-9]{1,2}?([FJDG])([0-9R]{3}[0-9JK]|\d{3})T[A-Z0-9]{2}$/))) {
    const v = m[3].length === 4 ? code4(m[3]) : code3(m[3]);
    if (v !== undefined) return { kind: 'R', value: v, package: m[1], tolerance: TOL[m[2]] };
  }
  // 富捷 FOJAN：FRC0805J472TS / FRC0603F1002TS
  if ((m = mpn.match(/^FRC(0201|0402|0603|0805|1206|1210|2512)([FJDG])(\d{3,4}|\d+R\d*)TS$/))) {
    const v = m[3].length === 4 && !m[3].includes('R') ? code4(m[3]) : code3(m[3]) ?? code4(m[3]);
    if (v !== undefined) return { kind: 'R', value: v, package: m[1], tolerance: TOL[m[2]] };
  }
  // 国巨 Yageo：RC0603FR-0710KL
  if ((m = mpn.match(/^RC(0201|0402|0603|0805|1206|1210|2512)([FJDG])R-\d{2}([0-9.]+[RKM]?[0-9]*)L$/))) {
    const v = parseQuantity(m[3].replace(/R$/, ''), 'R');
    if (v !== undefined) return { kind: 'R', value: v, package: m[1], tolerance: TOL[m[2]] };
  }
  // 三星 Samsung：CL10A106KP8NNNC
  if ((m = mpn.match(/^CL(03|05|10|21|31|32|43)([A-Z])(\d{3}|\dR\d)([A-Z])([A-Z])/))) {
    const pf = code3(m[3]);
    if (pf !== undefined)
      return { kind: 'C', value: pf * 1e-12, package: SAMSUNG_SIZE[m[1]], tolerance: TOL[m[4]], voltage: SAMSUNG_V[m[5]] };
  }
  // 村田 Murata：GRM188R61A106KE69D
  if ((m = mpn.match(/^G[RC]M(03|15|18|21|31|32)[0-9A-Z]([A-Z0-9]{2})(\d[A-Z])(\d{3}|\dR\d)([A-Z])/))) {
    const pf = code3(m[4]);
    if (pf !== undefined)
      return { kind: 'C', value: pf * 1e-12, package: MURATA_SIZE[m[1]], voltage: MURATA_V[m[3]], tolerance: TOL[m[5]] };
  }
  // 村田磁珠：BLM18PG121SN1D（121 = 120Ω @100MHz）
  if ((m = mpn.match(/^BLM(03|15|18|21|31)[A-Z]{2}(\d{3})/))) {
    const z = code3(m[2]);
    if (z !== undefined) return { kind: 'FB', value: z, package: MURATA_SIZE[m[1]] };
  }
  // 太阳诱电 Taiyo Yuden：UMK107AB7105KA-T / MSASE168BB7225KTNA01
  if ((m = mpn.match(/^([A-Z])MK(105|107|212|316|325)[A-Z0-9]{2,3}?(\d{3})([KMJ])/)) || (m = mpn.match(/^MSAS([A-Z])(105|168|212|316|325)[A-Z0-9]{3}(\d{3})([KMJ])/))) {
    const pf = code3(m[3]);
    if (pf !== undefined) return { kind: 'C', value: pf * 1e-12, package: METRIC_SIZE[m[2]], voltage: TAIYO_V[m[1]], tolerance: TOL[m[4]] };
  }
  // 通用 MLCC：风华 0402CG101J500NT、0603B104K500NT；CSA0603X5R105K500JT；HGC0805R5106K500NSLJ
  if ((m = mpn.match(/^[A-Z]{0,4}(0201|0402|0603|0805|1206|1210)([A-Z][A-Z0-9]{0,2}?)(\d{3}|\dR\d)([BCDFGJKMZ])(\d{3}|\dR\d)/))) {
    const pf = code3(m[3]);
    const vv = m[5].includes('R') ? +m[5].replace('R', '.') : +m[5].slice(0, 2) * 10 ** +m[5][2]; // 500=50V, 250=25V, 101=100V
    if (pf !== undefined) return { kind: 'C', value: pf * 1e-12, package: m[1], tolerance: TOL[m[4]], voltage: vv };
  }
  return undefined;
}

/** 给人看的值：10000 Ω → 10k，1e-7 F → 100n */
export function formatValue(s: Pick<Spec, 'kind' | 'value'>): string {
  const unit = s.kind === 'R' || s.kind === 'FB' ? 'Ω' : s.kind === 'C' ? 'F' : 'H';
  const v = s.value;
  if (v === 0) return `0${unit}`;
  const steps: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  for (const [k, p] of steps) {
    if (Math.abs(v) >= k * 0.9999) return `${+(v / k).toPrecision(3)}${p}${unit}`;
  }
  return `${v}${unit}`;
}

/** 两个值在相对误差 0.5% 内视为相等（规避 4.7k vs 4.70k 之类浮点问题） */
export const sameValue = (a: number, b: number) => (a === 0 || b === 0 ? a === b : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) < 0.005);

/** 料号比较用：去空格、横线、大小写 */
export const normMpn = (s: string | undefined) => (s ?? '').toUpperCase().replace(/[\s\-_]/g, '');
