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
  /** 没有料袋时的标题（值 · 封装） */
  title?: string;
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
    const pkg = packageFromFootprint(c.footprint) ?? c.footprint?.split(':').pop();
    const key = `u:${m.status}|${c.value ?? ''}|${pkg ?? ''}|${c.lcsc ?? c.mpn ?? ''}`;
    const g = rest.get(key) ?? { key, status: m.status, title: [c.value, pkg].filter(Boolean).join(' · ') || c.ref, comps: [] };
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

export const groupDone = (g: SolderGroup, soldered: Set<string>) => g.comps.every((c) => soldered.has(c.ref));

/** 下一组没焊完的（从 from 之后找，找不到再从头找） */
export function nextUnsoldered(groups: SolderGroup[], soldered: Set<string>, from = -1): number {
  for (let k = 1; k <= groups.length; k++) {
    const i = (from + k) % groups.length;
    if (!groupDone(groups[i], soldered)) return i;
  }
  return -1;
}
