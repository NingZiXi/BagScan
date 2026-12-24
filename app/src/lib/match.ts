// 板子位号 ↔ 料袋 自动匹配。
import type { Bag, Board, Component, Match, MatchMethod } from '@schema/types';
import { t } from './i18n';
import { formatValue, kindFromRef, normMpn, packageFromFootprint, parseBoardValue, sameValue, specFromMpn, type Kind, type Spec } from './parts';

export type Status = 'matched' | 'review' | 'missing' | 'dnp';

export interface Candidate {
  bag: string;
  reason: string;
  /** 越大越好 */
  score: number;
  substitute: boolean;
}

export interface RefMatch {
  ref: string;
  comp: Component;
  status: Status;
  bag?: string;
  method?: MatchMethod;
  reason?: string;
  substitute?: boolean;
  /** 自动匹配不确定时的候选，按 score 降序 */
  candidates: Candidate[];
  spec?: Spec;
}

/** 料袋规格：人工填写的值/封装优先，否则从 MPN 解码 */
export function bagSpec(b: Bag): Spec | undefined {
  const dec = specFromMpn(b.mpn);
  const manual = b.value ? parseBagValue(b.value, `${b.desc ?? ''} ${b.note ?? ''}`, dec?.kind) : undefined;
  const base = manual ? { ...dec, ...manual } : dec;
  if (!base) return undefined;
  return { ...base, package: b.package || base.package } as Spec;
}

/**
 * 解析人工填写的料袋规格，例如 "100nF 50V"、"10k 1%"、"120Ω"、"2.2uH"。
 * 种类：带 F → 电容，带 H → 电感，描述里有“磁珠” → 磁珠，其余按电阻。
 */
export function parseBagValue(value: string, hint = '', fallback?: Kind): Omit<Spec, 'package'> | undefined {
  const first = value.trim().split(/[\s/,@]+/)[0] ?? '';
  let kind: Kind;
  if (/F$/i.test(first)) kind = 'C';
  else if (/H$/i.test(first) && !/MHz$/i.test(first)) kind = 'L';
  else if (/磁珠|ferrite|\bFB\b/i.test(hint) || fallback === 'FB') kind = 'FB';
  else if (fallback && !/Ω|ohm|R|k|M/i.test(first)) kind = fallback;
  else kind = 'R';
  return parseBoardValue(value, kind);
}

export function compSpec(c: Component): Spec | undefined {
  const kind = kindFromRef(c.ref);
  const v = parseBoardValue(c.value, kind);
  if (!v) return undefined;
  return { ...v, package: packageFromFootprint(c.footprint) };
}

/**
 * @param overrides 用户的人工决定（session.matches 里 method=manual 或 confirmed=true 的项）
 */
export function matchBoard(board: Board, bags: Bag[], overrides: Match[] = []): RefMatch[] {
  const byId = new Map(bags.map((b) => [b.id, b]));
  const byLcsc = new Map<string, Bag>();
  const byMpn = new Map<string, Bag>();
  /** 自己从料单打的标签：上面写明的位号 → 那袋 */
  const byRef = new Map<string, Bag>();
  for (const b of bags) {
    if (b.lcsc && !byLcsc.has(b.lcsc)) byLcsc.set(b.lcsc, b);
    const k = normMpn(b.mpn);
    if (k && !byMpn.has(k)) byMpn.set(k, b);
    for (const r of b.refs ?? []) if (!byRef.has(r)) byRef.set(r, b);
  }
  const specs = new Map(bags.map((b) => [b.id, bagSpec(b)]));
  const ov = new Map(overrides.map((o) => [o.ref, o]));

  return board.components.map((comp): RefMatch => {
    const spec = compSpec(comp);
    const base = { ref: comp.ref, comp, spec, candidates: [] as Candidate[] };
    const o = ov.get(comp.ref);
    if (o && (o.method === 'manual' || o.confirmed)) {
      if (o.bag === '' ) return { ...base, status: 'missing', method: 'manual', reason: t('已标记为缺料') };
      if (byId.has(o.bag))
        return { ...base, status: 'matched', bag: o.bag, method: o.method, substitute: o.substitute, reason: o.note ?? t('人工指定') };
    }
    if (comp.dnp) return { ...base, status: 'dnp', reason: t('不贴（DNP）') };

    // 自己从料单打的标签：料单上这袋对应的位号直接算对上
    const rb = byRef.get(comp.ref);
    if (rb) return { ...base, status: 'matched', bag: rb.id, method: 'bom', reason: t('料单上的位号') };

    if (comp.lcsc) {
      const b = byLcsc.get(comp.lcsc.toUpperCase());
      if (b) return { ...base, status: 'matched', bag: b.id, method: 'lcsc', reason: t('C 编号相同 {c}', { c: comp.lcsc }) };
    }
    const km = normMpn(comp.mpn);
    if (km) {
      const b = byMpn.get(km);
      if (b) return { ...base, status: 'matched', bag: b.id, method: 'mpn', reason: t('型号相同 {mpn}', { mpn: b.mpn ?? '' }) };
    }

    // 自己打的料单标签（不带位号，换项目也能用）：Value 和封装直接一样就算对上（Altium 里 Comment 写法解析不出规格时靠这个）
    const raw = normRaw(comp.value);
    if (raw) {
      const cp = normPkg(comp);
      for (const b of bags) {
        if (b.refs?.length) continue; // 带了位号的标签只认上面写的那些位号
        if (normRaw(b.value) !== raw) continue;
        const bp = normRaw(b.package);
        if (cp && bp && cp !== bp && normPkg(b.package) !== cp) continue;
        return { ...base, status: 'matched', bag: b.id, method: 'value', reason: t('值和封装相同 {desc}', { desc: [b.value, b.package].filter(Boolean).join(' ') }) };
      }
    }

    const cands: Candidate[] = [];
    if (spec) {
      for (const b of bags) {
        const bs = specs.get(b.id);
        if (!bs || bs.kind !== spec.kind) continue;
        const valOk = sameValue(bs.value, spec.value);
        const pkgOk = !spec.package || !bs.package || bs.package === spec.package;
        const voltOk = spec.voltage === undefined || bs.voltage === undefined || bs.voltage >= spec.voltage;
        const tolOk = spec.tolerance === undefined || bs.tolerance === undefined || bs.tolerance <= spec.tolerance;
        const desc = `${formatValue(bs)}${bs.package ? ' ' + bs.package : ''}${bs.voltage ? ' ' + bs.voltage + 'V' : ''}`;
        if (valOk && pkgOk && voltOk && tolOk) {
          cands.push({ bag: b.id, reason: t('规格相同 {desc}', { desc }), score: 100 + (bs.package ? 5 : 0) + (b.qty ?? 0) / 1000, substitute: false });
        } else if (valOk) {
          const why = [
            !pkgOk && t('封装 {a}≠{b}', { a: bs.package ?? '', b: spec.package ?? '' }),
            !voltOk && t('耐压 {a}V<{b}V', { a: bs.voltage ?? '', b: spec.voltage ?? '' }),
            !tolOk && t('精度 {a}%>{b}%', { a: bs.tolerance ?? '', b: spec.tolerance ?? '' }),
          ]
            .filter(Boolean)
            .join(t('，'));
          cands.push({ bag: b.id, reason: t('值相同但{why}', { why }), score: 60 - (pkgOk ? 0 : 20) - (voltOk ? 0 : 30), substitute: true });
        } else if (spec.kind === 'FB' && (!spec.package || bs.package === spec.package)) {
          cands.push({ bag: b.id, reason: t('同封装磁珠 {desc}（阻抗不同）', { desc }), score: 40, substitute: true });
        }
      }
    }
    // 型号相近（如 ESP32-S3-WROOM-1-N16 ↔ -N8R2）
    if (km.length >= 6) {
      for (const b of bags) {
        const bm = normMpn(b.mpn);
        const n = commonPrefix(km, bm);
        if (bm && n >= 6 && n / Math.max(km.length, bm.length) >= 0.6)
          cands.push({ bag: b.id, reason: t('型号相近 {mpn}', { mpn: b.mpn ?? '' }), score: 30 + n, substitute: true });
      }
    }
    cands.sort((a, b) => b.score - a.score);
    const exact = cands.filter((c) => !c.substitute);
    if (exact.length) {
      return { ...base, status: 'matched', bag: exact[0].bag, method: 'value', reason: exact[0].reason, candidates: cands.slice(1) };
    }
    if (cands.length) return { ...base, status: 'review', candidates: cands, reason: cands[0].reason };
    return { ...base, status: 'missing', reason: spec ? t('没有 {spec}', { spec: `${formatValue(spec)}${spec.package ? ' ' + spec.package : ''}` }) : t('没有对应料袋') };
  });
}

/** 原始写法归一：去首尾空格、小写、连续空格并成一个 */
const normRaw = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
/** 封装归一：能认出英制尺寸码（R0402 / C_0402 → 0402）就用尺寸码，否则用原字符串 */
const normPkg = (x?: Component | string) => {
  if (!x) return '';
  if (typeof x === 'string') return (packageFromFootprint(x) ?? x).trim().toLowerCase();
  return (packageFromFootprint(x.footprint) ?? (x.footprint ?? '')).trim().toLowerCase();
};

function commonPrefix(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export interface PickLine {
  bag: Bag;
  refs: RefMatch[];
  /** 板上需要几颗 */
  need: number;
  short: boolean;
}

/** 按料袋汇总：这一袋要焊到哪些位号 */
export function pickList(matches: RefMatch[], bags: Bag[]): PickLine[] {
  const byId = new Map(bags.map((b) => [b.id, b]));
  const groups = new Map<string, RefMatch[]>();
  for (const m of matches) if (m.status === 'matched' && m.bag) groups.set(m.bag, [...(groups.get(m.bag) ?? []), m]);
  return [...groups.entries()]
    .map(([id, refs]) => ({ bag: byId.get(id)!, refs, need: refs.length, short: (byId.get(id)!.qty ?? Infinity) < refs.length }))
    .filter((l) => l.bag);
}
