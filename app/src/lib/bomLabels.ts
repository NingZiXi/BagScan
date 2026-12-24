// 料单标签：自己分装的料袋没有立创标签，按 BOM（或当前板子）打一批二维码贴上去，扫它和扫立创标签一样能找到位号。
// 想法和最初的实现来自 qoleeqi 的 PR（NingZiXi/BagScan#2）。
//
// 二维码沿用立创标签的 {k:v,...} 外形，靠 bs:1 区分：
//   {bs:1,k:C,val:100nF 50V,fp:0402,pc:C1525,pm:CL05B104KO5NNNC}
// - k   种类 R / C / L / FB（板子上的值常不带单位，“100n” 单看分不出是电容）；别的器件没有这项
// - val / fp / pm 里的 , : { } % 和非 ASCII 字符用 %XX 编码（扫码枪按键盘输入时中文会乱）
// 不写位号：同一个位号在别的板子上是别的料，写进去换块板就会认错。位号只印在标签的文字里给人看。
import type { Component } from '@schema/types';
import { t } from './i18n';
import { kindFromRef, normMpn, type Kind } from './parts';
import { analyzeTable, LCSC_RE, partsFromBom, type InFile } from './prodFiles';
import { labelPackage, normRaw } from './match';
import { readTable } from './table';
import { refKey } from './kicadPcb';

export interface BomLabel {
  /** 二维码内容；同一种料在哪块板上生成都一样，所以也拿它当 key */
  text: string;
  /** 用这种料的位号（只印出来给人看） */
  refs: string[];
  kind?: Kind;
  value?: string;
  package?: string;
  lcsc?: string;
  mpn?: string;
}

type LabelPart = Pick<Component, 'ref' | 'value' | 'footprint' | 'lcsc' | 'mpn' | 'dnp'>;

const enc = (s: string) => s.replace(/[%,:{}]|[^\x20-\x7e]+/g, encodeURIComponent);

export function labelText(l: Omit<BomLabel, 'text' | 'refs'>): string {
  const parts = ['bs:1'];
  if (l.kind) parts.push(`k:${l.kind}`);
  if (l.value) parts.push(`val:${enc(l.value)}`);
  if (l.package) parts.push(`fp:${enc(l.package)}`);
  if (l.lcsc) parts.push(`pc:${l.lcsc}`);
  if (l.mpn) parts.push(`pm:${enc(l.mpn)}`);
  return `{${parts.join(',')}}`;
}

/** 器件 → 标签：同一种料（种类、值、封装、C 编号、型号都一样）合成一张；不贴的、说不出是什么料的跳过 */
export function partsToLabels(parts: LabelPart[]): BomLabel[] {
  const map = new Map<string, BomLabel>();
  for (const p of parts) {
    if (p.dnp) continue;
    const lcsc = p.lcsc && LCSC_RE.test(p.lcsc.trim()) ? p.lcsc.trim().toUpperCase() : undefined;
    const value = p.value?.trim().replace(/\s+/g, ' ') || undefined;
    const mpn = p.mpn?.trim() || undefined;
    if (!value && !mpn && !lcsc) continue;
    const l = { kind: kindFromRef(p.ref), value, package: labelPackage(p.footprint), lcsc, mpn };
    const key = [l.kind, normRaw(value), normRaw(l.package), lcsc, normMpn(mpn)].join('|');
    const old = map.get(key);
    if (!old) map.set(key, { ...l, refs: [p.ref], text: labelText(l) });
    else if (!old.refs.includes(p.ref)) old.refs.push(p.ref);
  }
  const out = [...map.values()];
  for (const l of out) l.refs.sort((a, b) => refKey(a).localeCompare(refKey(b)));
  return out.sort((a, b) => refKey(a.refs[0]).localeCompare(refKey(b.refs[0])));
}

/** 料单文件（CSV / TSV / Excel，列名认法和导入板子一样）→ 标签 */
export function labelsFromFile(file: InFile): BomLabel[] {
  const info = analyzeTable(file.name, readTable(file.name, file.bytes));
  if (info.cols.ref === undefined || (info.cols.value ?? info.cols.mpn ?? info.cols.lcsc) === undefined) throw new Error(t('{name} 不像料单：要有位号列，还要有值、型号或 C 编号列', { name: file.name }));
  const labels = partsToLabels(partsFromBom(info));
  if (!labels.length) throw new Error(t('{name} 里没有能做标签的器件', { name: file.name }));
  return labels;
}

/** 标签上最醒目的那行字 */
export const labelTitle = (l: Pick<BomLabel, 'value' | 'mpn' | 'lcsc'>) => l.value ?? l.mpn ?? l.lcsc ?? '';
/** 第二行：封装、型号 */
export const labelSub = (l: BomLabel) => [l.package, l.value ? l.mpn : undefined].filter(Boolean).join(' · ');

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A4 标签页：一行 5 张，自带样式，不依赖应用的页面。直接打印，或存成网页再用浏览器打印 */
export function labelSheetHtml(labels: BomLabel[], qrSvg: (text: string) => string): string {
  const cards = labels
    .map(
      (l) =>
        `<div class="l"><div class="q">${qrSvg(l.text)}</div><b>${esc(labelTitle(l))}</b>` +
        [labelSub(l), l.value || l.mpn ? l.lcsc : '']
          .filter(Boolean)
          .map((s) => `<span>${esc(s!)}</span>`)
          .join('') +
        `<i>${esc(l.refs.join(' '))}</i></div>`,
    )
    .join('');
  const title = esc(t('BagScan 料袋标签'));
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>` +
    `@page{size:A4;margin:10mm}*{box-sizing:border-box}` +
    `body{margin:0;font-family:system-ui,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;color:#000;background:#fff}` +
    `.g{display:grid;grid-template-columns:repeat(5,36mm);gap:2mm;justify-content:center}` +
    `.l{display:flex;flex-direction:column;align-items:center;padding:1mm 1.5mm 1.5mm;border:.2mm dashed #999;text-align:center;font-size:6.5pt;line-height:1.3;break-inside:avoid;overflow-wrap:anywhere}` +
    `.q{width:22mm;height:22mm}.q svg{display:block;width:100%;height:100%}` +
    `b{font-size:9pt;font-weight:600}` +
    `i{font:5.5pt/1.3 Consolas,Menlo,monospace;color:#333;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}` +
    `</style></head><body><div class="g">${cards}</div></body></html>`
  );
}
