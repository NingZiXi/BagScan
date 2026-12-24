// 料单（References / Value / Footprint / Quantity）→ 料袋二维码标签。
// 自己买料、分装袋子没有立创标签时，按料单打一批二维码贴到袋子上；手机扫它就和扫立创标签一样能关联板子。
//
// 二维码沿用立创标签的 {k:v,...} 外形，靠 bs:1 和自己的标签区分：
//   {bs:1,pdi:bs-xxxx,val:100nF,fp:0402,qty:5,refs:C1%20C2,C3,pc:C1525,pm:CL05B104KO5NNNC}
// - pdi：每张标签唯一（由内容算出的短哈希，重打同一份料单结果不变，扫同一张不会变成两袋）
// - val / fp / refs / pc / pm 可能含逗号、冒号，用 URL 编码（lcscQr.ts 解析时解码）
// - pc（C 编号）/ pm（型号）只有料单里带了对应列才写
// - refs 可以写进二维码（扫码只认料单上这些位号），也可以不写（includeRefs: false）：
//   不写时这袋料换到别的项目也能用，按 Value + 封装（或 C 编号 / 型号）匹配，不绑当前板子的位号
import { t } from './i18n';
import { normHeader, parseCsv, toNumber } from './altium';

export interface BomLabel {
  /** 标签唯一 id（二维码里的 pdi） */
  id: string;
  /** 料单 References：这袋对应的位号 */
  refs: string[];
  value?: string;
  footprint?: string;
  qty?: number;
  lcsc?: string;
  mpn?: string;
  /** 二维码内容 */
  text: string;
}

const COLS = {
  refs: ['references', 'reference', 'designators', 'designator', 'refs', 'ref', 'reference designators'],
  value: ['value', 'comment', 'part value'],
  footprint: ['footprint', 'package', 'pattern'],
  qty: ['quantity', 'qty', 'count'],
  lcsc: ['lcsc', 'lcsc part', 'lcsc part number', 'lcsc part no', 'lcsc part #', 'lcsc number', 'supplier part', 'supplier part number', 'supplier part no', 'bom supplier part', 'bom supplier', 'jlcpcb part', 'jlc part', 'jlc'],
  mpn: ['mpn', 'manufacturer part number', 'manufacturer part', 'mfr part', 'mfr part number', 'mfr part no', 'bom manufacturer part', 'bom manufacturer', 'part number'],
} as const;

type ColKey = keyof typeof COLS;

function hash36(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 料袋二维码内容（parseLcscQr 认的 bs:1 格式）；includeRefs=false 时不带位号，标签以后换项目还能用 */
export function bomLabelQr(l: Omit<BomLabel, 'text'>, includeRefs = true): string {
  const enc = encodeURIComponent;
  const parts = ['bs:1', `pdi:${l.id}`];
  if (l.value) parts.push(`val:${enc(l.value)}`);
  if (l.footprint) parts.push(`fp:${enc(l.footprint)}`);
  if (l.qty !== undefined) parts.push(`qty:${l.qty}`);
  if (includeRefs && l.refs.length) parts.push(`refs:${enc(l.refs.join(' '))}`);
  if (l.lcsc) parts.push(`pc:${l.lcsc}`);
  if (l.mpn) parts.push(`pm:${enc(l.mpn)}`);
  return `{${parts.join(',')}}`;
}

/** 料单文本（CSV / TSV，UTF-8 或 GBK 先解码好）→ 每行一张标签。一行一袋。includeRefs 默认 true（写上）；false 时二维码里不带位号 */
export function bomToLabels(text: string, opts: { includeRefs?: boolean } = {}): BomLabel[] {
  const includeRefs = opts.includeRefs !== false;
  const clean = text.replace(/^﻿/, '');
  const lines = clean.split(/\r?\n/);
  const head = lines.slice(0, 15).join('\n');

  // 分隔符按前 15 行里出现次数试（逗号 / Tab / 分号）；BOM 导出常在前面带几行说明
  let hr = -1;
  let col: Partial<Record<ColKey, number>> = {};
  let rows: string[][] = [];
  const delims = ['\t', ',', ';'].map((d) => ({ d, n: head.split(d).length })).sort((a, b) => b.n - a.n);
  for (const { d } of delims) {
    const rs = parseCsv(clean, d);
    // 表头行：有 References 和 Value / Footprint 的第一行
    for (let i = 0; i < Math.min(rs.length, 15) && hr < 0; i++) {
      const heads = rs[i].map(normHeader);
      const found: Partial<Record<ColKey, number>> = {};
      for (const k of Object.keys(COLS) as ColKey[]) {
        const idx = heads.findIndex((h) => (COLS[k] as readonly string[]).includes(h));
        if (idx >= 0) found[k] = idx;
      }
      if (found.refs !== undefined && (found.value !== undefined || found.footprint !== undefined)) hr = i, (col = found), (rows = rs);
    }
    if (hr >= 0) break;
  }
  if (hr < 0) throw new Error(t('不是料单（CSV）：缺少 References，或 Value / Footprint 列'));

  const out: BomLabel[] = [];
  const used = new Set<string>();
  for (let i = hr + 1; i < rows.length; i++) {
    const r = rows[i];
    const get = (k: ColKey) => (col[k] !== undefined ? (r[col[k]!] ?? '').trim() : '');
    const refs = [...new Set(get('refs').split(/[\s,;，、]+/).filter(Boolean))];
    // 没有位号的行（机械件、说明行等）不生成标签
    if (!refs.length) continue;
    const value = get('value') || undefined;
    const footprint = get('footprint') || undefined;
    const lcscRaw = get('lcsc').toUpperCase();
    const lcsc = /^C\d+$/.test(lcscRaw) ? lcscRaw : undefined;
    const mpn = get('mpn') || undefined;
    const qtyNum = col.qty !== undefined ? toNumber(get('qty')) : undefined;
    const qty = qtyNum !== undefined && qtyNum >= 0 ? Math.round(qtyNum) : undefined;

    // 内容相同也给出不同的 id（极少数情况：同名同值的两行）；不带位号时哈希也不含位号，同一袋料在不同项目里生成的码一样
    const base = `bs-${hash36([...(includeRefs ? [refs.join(' ')] : []), value ?? '', footprint ?? '', qty ?? '', lcsc ?? '', mpn ?? ''].join('|'))}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);

    const label: BomLabel = { id, refs, value, footprint, qty, lcsc, mpn, text: '' };
    label.text = bomLabelQr(label, includeRefs);
    out.push(label);
  }
  if (!out.length) throw new Error(t('料单里没有可用的行（References / Value / Footprint 都是空的）'));
  return out;
}
