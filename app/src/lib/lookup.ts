// 扫码焊接：随手拿一袋料扫二维码（或输入 C 编号），找出它要焊到板子上的哪些位号。
// 不需要先建料袋库：直接拿这一袋和板子比对（C 编号 → 型号 → 规格），料袋库里人工指定过的匹配也算上。
import type { Bag, Board, Component, Match } from '@schema/types';
import { t } from './i18n';
import { refKey } from './kicadPcb';
import { bagSpec, compSpec, matchBoard } from './match';
import { formatValue, normMpn } from './parts';
import { bagFromQrText } from './scanner';

export interface LookupRef {
  comp: Component;
  /** 为什么认为这袋能焊在这里 */
  reason: string;
}

export interface LookupResult {
  /** 扫到的料袋（C 编号、型号、数量） */
  bag: Bag;
  /** 用这袋料的位号（C 编号/型号/规格都对得上，或人工指定过） */
  refs: LookupRef[];
  /** 可能可以用的位号（替代料：值相同但封装/耐压不同、型号相近），要人确认 */
  maybe: LookupRef[];
  /** 这袋料的规格描述（如 "10kΩ 0402"），没有则 undefined */
  spec?: string;
}

/** 扫码枪/手机读到的原文或手输的 C 编号 → 料袋；都不是返回 null */
/** 输入法可能把半角标点打成全角（：，｛｝ 等）或夹了空白：统一转成半角再解析 */
export function normalizeScanText(raw: string): string {
  let out = '';
  for (const ch of String(raw ?? '')) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xff01 && c <= 0xff5e) out += String.fromCharCode(c - 0xfee0); // 全角 ASCII → 半角
    else if (c === 0x3000) out += ' ';
    else if (c === 0x3001) out += ','; // 、
    else if (c === 0x3002) out += '.';
    else if (c === 0xfeff || c === 0x200b) continue;
    else out += ch;
  }
  return out.trim();
}

export function bagFromInput(text: string, inventory: Bag[] = []): Bag | null {
  const t = normalizeScanText(text);
  const fromQr = bagFromQrText(t, '', [0, 0, 0, 0]);
  if (fromQr) return fromQr;
  const m = /^C?(\d{3,9})$/i.exec(t.replace(/\s+/g, ''));
  if (!m) return null;
  const lcsc = `C${m[1]}`;
  // 手输的编号：料袋库里有同编号的就借用它的型号、规格（好按规格匹配）
  const known = inventory.find((b) => b.lcsc === lcsc);
  return known ? { ...known } : { id: `in-${lcsc}`, photo: '', box: [0, 0, 0, 0], source: 'manual', lcsc };
}

export function lookupBag(bag: Bag, board: Board, inventory: Bag[] = [], overrides: Match[] = []): LookupResult {
  // 只知道 C 编号（手输、型号解不出规格）：板上有同编号的器件就借它的值和封装，这样同规格、不同编号的位号也能找出来
  if (!bagSpec(bag) && bag.lcsc) {
    const twin = board.components.find((c) => c.lcsc?.toUpperCase() === bag.lcsc && compSpec(c));
    const ts = twin && compSpec(twin);
    if (ts) {
      // 板上的值常不带单位（"100n"），按位号前缀判断种类后写成带单位的规格（"100nF 50V 10%"）
      const value = [formatValue(ts), ts.voltage && `${ts.voltage}V`, ts.tolerance && `${ts.tolerance}%`].filter(Boolean).join(' ');
      bag = { ...bag, value, package: ts.package, desc: ts.kind === 'FB' ? '磁珠' : bag.desc }; // i18n-ignore：料袋描述（数据，按它判断种类）
    }
  }
  const refs: LookupRef[] = [];
  const maybe: LookupRef[] = [];
  const seen = new Set<string>();
  const viaLib = t('料袋库里指定过');
  const add = (list: LookupRef[], comp: Component, reason: string) => {
    if (seen.has(comp.ref)) return;
    seen.add(comp.ref);
    list.push({ comp, reason });
  };

  // 料袋库里人工指定（或确认过）用同一种料的位号
  const same = (b: Bag) => b.id === bag.id || (bag.lcsc && b.lcsc === bag.lcsc) || (!!bag.mpn && normMpn(b.mpn) === normMpn(bag.mpn));
  const sameIds = new Set(inventory.filter(same).map((b) => b.id));
  const byRef = new Map(board.components.map((c) => [c.ref, c]));
  for (const o of overrides) {
    if ((o.method === 'manual' || o.confirmed) && sameIds.has(o.bag)) {
      const c = byRef.get(o.ref);
      if (c && !c.dnp) add(refs, c, o.note ?? viaLib);
    }
  }

  for (const m of matchBoard(board, [bag])) {
    if (m.comp.dnp) continue;
    if (m.status === 'matched') add(refs, m.comp, m.reason ?? '');
    else if (m.status === 'review' && m.candidates[0]) add(maybe, m.comp, m.candidates[0].reason);
  }
  // 人工把这个位号指定给了别的料：不算这袋的
  const taken = new Set(overrides.filter((o) => (o.method === 'manual' || o.confirmed) && !sameIds.has(o.bag)).map((o) => o.ref));
  const keep = (r: LookupRef) => !taken.has(r.comp.ref) || r.reason === viaLib;

  const s = bagSpec(bag);
  return {
    bag,
    refs: refs.filter(keep).sort(byRef_),
    maybe: maybe.filter(keep).sort(byRef_),
    spec: s ? `${formatValue(s)}${s.package ? ' ' + s.package : ''}` : undefined,
  };
}

const byRef_ = (a: LookupRef, b: LookupRef) => refKey(a.comp.ref).localeCompare(refKey(b.comp.ref));
