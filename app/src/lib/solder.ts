// 焊接分组：一袋料一组，顺序与取料单一致（取一袋、焊一袋）。
// 没匹配到料袋的位号（待确认/缺料）按 值+封装 归组放在最后，照样能勾选；不贴（DNP）的不列。
import type { Bag, Component, Photo } from '@schema/types';
import { refKey } from './kicadPcb';
import { pickList, type RefMatch } from './match';
import { packageFromFootprint } from './parts';
import { orderPickLines } from './pick';

export interface SolderGroup {
  key: string;
  bag?: Bag;
  /** 没有料袋时的标题（值 · 封装；没有值就用型号） */
  title?: string;
  /** 没有料袋时的 C 编号 / 型号（标题里没用到的那个） */
  part?: string;
  status: 'matched' | 'review' | 'missing';
  comps: Component[];
}

export function solderGroups(matches: RefMatch[], bags: Bag[], photos: Photo[]): SolderGroup[] {
  const out: SolderGroup[] = orderPickLines(pickList(matches, bags), photos).map((l) => ({
    key: `b:${l.bag.id}`,
    bag: l.bag,
    status: 'matched',
    comps: l.refs.map((r) => r.comp),
  }));
  const rest = new Map<string, SolderGroup>();
  for (const m of matches) {
    if (m.status !== 'review' && m.status !== 'missing') continue;
    const c = m.comp;
    // 封装名太长（SOT-23-3_L2.9-W1.3-P1.90-LS2.4-BR）只留下划线前那段
    const pkg = packageFromFootprint(c.footprint) ?? c.footprint?.split(':').pop()?.split('_')[0];
    // 有 C 编号 / 型号就按它归组：同一个料的封装名可能带 _1 之类的后缀
    const id = c.lcsc ?? c.mpn;
    const key = id ? `u:${m.status}|${id}` : `u:${m.status}|${c.value ?? ''}|${pkg ?? ''}`;
    // 没有值（二极管、IC、LED 常见）就用型号当名字，不然只剩个封装
    const name = c.value || c.mpn;
    const part = [name === c.mpn ? undefined : c.mpn, c.lcsc].filter(Boolean).join(' ') || undefined;
    const g = rest.get(key) ?? { key, status: m.status, title: [name, pkg].filter(Boolean).join(' · ') || c.lcsc || c.ref, part, comps: [] };
    g.comps.push(c);
    rest.set(key, g);
  }
  const tail = [...rest.values()];
  tail.forEach((g) => g.comps.sort(byRef));
  tail.sort((a, b) => byRef(a.comps[0], b.comps[0]));
  return [...out, ...tail];
}

const byRef = (a: Component, b: Component) => refKey(a.ref).localeCompare(refKey(b.ref));

/** 组里还没焊的位号都在哪一面；都焊完则看全部 */
export function groupSide(g: SolderGroup, soldered: Set<string>): 'top' | 'bottom' {
  const todo = g.comps.filter((c) => !soldered.has(c.ref));
  const list = todo.length ? todo : g.comps;
  const top = list.filter((c) => c.layer === 'top').length;
  return top >= list.length - top ? 'top' : 'bottom';
}

/** 先跳过的组排到最后（彼此保持原来的先后）；其他组顺序不变 */
export function deferSkipped<T extends { key: string }>(groups: T[], skipped?: string[]): T[] {
  if (!skipped?.length) return groups;
  const s = new Set(skipped);
  return [...groups.filter((g) => !s.has(g.key)), ...groups.filter((g) => s.has(g.key))];
}

export type SideFilter = 'all' | 'top' | 'bottom';

/**
 * 点“焊好了”勾哪些位号：一组里两面都有时只勾正在看的这一面（另一面翻过来再焊），只有一面就全勾
 */
export function refsOnSide<T extends { layer: 'top' | 'bottom' }>(list: T[], side: 'top' | 'bottom'): T[] {
  const here = list.filter((x) => x.layer === side);
  return here.length && here.length < list.length ? here : list;
}

/**
 * 只看一面：每组只留这一面的位号，这一面没有位号的组整组去掉。
 * 先焊完一面再翻板焊另一面时用；“焊好了”也只勾这一面的位号。
 */
export function filterSide(groups: SolderGroup[], side: SideFilter): SolderGroup[] {
  if (side === 'all') return groups;
  return groups.map((g) => ({ ...g, comps: g.comps.filter((c) => c.layer === side) })).filter((g) => g.comps.length);
}

export const groupDone = (g: SolderGroup, soldered: Set<string>) => g.comps.every((c) => soldered.has(c.ref));

/** 下一组没焊完的（从 from 之后找，找不到再从头找） */
export function nextUnsoldered(groups: SolderGroup[], soldered: Set<string>, from = -1): number {
  for (let k = 1; k <= groups.length; k++) {
    const i = (from + k) % groups.length;
    if (!groupDone(groups[i], soldered)) return i;
  }
  return -1;
}
