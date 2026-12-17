// 读表格文件：BOM、坐标文件（贴片坐标 / CPL / Pick and Place）。
// 各家 EDA 导出的格式五花八门：CSV、制表符分隔（嘉立创标准版是 UTF-16）、空格对齐（KiCad .pos、Eagle .mnt）、
// Excel（Altium 的 BOM 常是 xlsx）。这里统一读成“行 × 列”的字符串表，列是什么由 prodFiles.ts 判断。
import { strFromU8, unzipSync } from 'fflate';
import { t } from './i18n';

/** 字节 → 文本：认 UTF-8 / UTF-16（有无 BOM）/ GBK */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  // 没有 BOM 的 UTF-16：ASCII 字符的另一半是 0
  const n = Math.min(bytes.length, 400);
  let odd = 0;
  let even = 0;
  for (let i = 0; i < n; i++) if (!bytes[i]) i % 2 ? odd++ : even++;
  if (odd > n / 4 && even < n / 20) return new TextDecoder('utf-16le').decode(bytes);
  if (even > n / 4 && odd < n / 20) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gbk').decode(bytes);
  }
}

export const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** 文件 → 表格（每行一个字符串数组，已去掉首尾空白；空行去掉） */
export function readTable(name: string, bytes: Uint8Array): string[][] {
  if (isZip(bytes)) {
    if (/\.xls[xm]?$/i.test(name) || unzipSync(bytes, { filter: (f) => f.name === 'xl/workbook.xml' })['xl/workbook.xml']) return xlsxRows(bytes);
    throw new Error(t('{name} 是压缩包，不是表格', { name }));
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error(t('{name} 是旧版 Excel（.xls），请另存为 .xlsx 或 .csv 再导入', { name }));
  return textRows(decodeText(bytes));
}

/** 文本表格：自动判断逗号 / 制表符 / 分号 / 空格对齐 */
export function textRows(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const sample = lines.filter((l) => l.trim() && !/^\s*#/.test(l)).slice(0, 60);
  const sampleText = sample.join('\n');
  // 按完整解析后的行数列数（引号里可能有换行）
  const count = (ch: string) => parseDelimited(sampleText, ch).map((r) => r.length);
  let best: string | null = null;
  let bestScore = 0;
  for (const ch of ['\t', ',', ';']) {
    const c = count(ch);
    const multi = c.filter((x) => x > 2);
    if (!multi.length) continue;
    // 同一个列数出现得最多 = 这个分隔符（表头前的说明行只有一列，不算）
    const freq = new Map<number, number>();
    for (const x of multi) freq.set(x, (freq.get(x) ?? 0) + 1);
    const modal = Math.max(...freq.values());
    if (modal < Math.min(2, sample.length) || modal < sample.length * 0.3) continue;
    const score = modal * Math.log2(1 + Math.max(...multi));
    if (score > bestScore) (bestScore = score), (best = ch);
  }
  const rows = best ? parseDelimited(text, best) : lines.map(splitSpaces);
  return rows
    .map((r) => r.map((c) => c.trim()))
    .map((r) => (r.length === 1 && /^#[^#]/.test(r[0]) ? splitSpaces(r[0]) : r))
    .filter((r) => r.some((c) => c));
}

/** 完整的分隔符解析：引号里可以有分隔符、换行，"" 表示一个引号 */
function parseDelimited(text: string, ch: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else q = false;
      } else cell += c;
    } else if (c === '"' && !cell.trim()) {
      q = true;
      cell = '';
    } else if (c === ch) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  return rows;
}

/** 空格对齐的行：连续空白分列，引号里的空格不分；KiCad .pos 的表头行以 “# ” 开头 */
function splitSpaces(line: string): string[] {
  const s = line.trim();
  if (/^#{2,}/.test(s)) return [s];
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  const body = s.replace(/^#\s*/, '');
  while ((m = re.exec(body))) out.push(m[1] ?? m[2]);
  return out;
}

// ---------------- xlsx ----------------

const XML_ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (XML_ENT[e] ?? m),
  );
/** 一段 XML 里所有 <t> 的文字连起来（富文本单元格会分成好几段） */
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('');

/** 列字母 → 序号（A=0） */
const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+$/, '');
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** xlsx 的第一个工作表 → 表格 */
export function xlsxRows(bytes: Uint8Array): string[][] {
  const z = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') });
  const s = (n: string) => (z[n] ? strFromU8(z[n]) : '');
  const shared = [...s('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  // 第一个工作表：workbook.xml 里第一个 sheet 的 r:id → rels 里的文件
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(s('xl/workbook.xml'))?.[1];
  const target = rid ? new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(s('xl/_rels/workbook.xml.rels'))?.[1] : undefined;
  const sheetName = target ? (target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '')) : Object.keys(z).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  const sheet = sheetName ? s(sheetName) : '';
  if (!sheet) throw new Error(t('Excel 文件里没有工作表'));
  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    let next = 0;
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const inner = cm[2] ?? '';
      const r = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const i = r ? colIndex(r) : next;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = '';
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = texts(inner);
      else if (v !== undefined) val = unxml(v);
      while (row.length < i) row.push('');
      row[i] = val.trim();
      next = i + 1;
    }
    if (row.some((c) => c)) rows.push(row);
  }
  return rows;
}
