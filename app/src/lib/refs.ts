// 位号去重：拼板（同一块板子摆几份）或者设计里漏改的重复位号，会让“已焊”“匹配”这些按位号记的东西串在一起。
// 第二个起改名 U1·2、U1·3……（按读取顺序，重新读同一块板结果不变），料号不变，仍和第一个归到同一袋。
import type { Component } from '@schema/types';

export const DUP_SEP = '·';

/**
 * key：重复位号之间按它排先后（比如 EDA 里的器件 id），这样 EDA 每次返回的顺序不一样时，
 * U1 和 U1·2 也不会对调（对调了“已焊”就挂到另一份器件上）。不给 key 就按读取顺序。
 * 返回的数组保持原来的顺序。
 */
export function uniqueRefs<T extends Pick<Component, 'ref'>>(comps: T[], key?: (c: T) => string): T[] {
  const groups = new Map<string, number[]>();
  comps.forEach((c, i) => groups.set(c.ref, [...(groups.get(c.ref) ?? []), i]));
  const taken = new Set(comps.map((c) => c.ref));
  const out = comps.slice();
  for (const [ref, idx] of groups) {
    if (idx.length < 2) continue;
    if (key) idx.sort((a, b) => (key(comps[a]) < key(comps[b]) ? -1 : key(comps[a]) > key(comps[b]) ? 1 : a - b));
    idx.forEach((i, n) => {
      if (n === 0) return;
      let k = n + 1;
      while (taken.has(`${ref}${DUP_SEP}${k}`)) k++;
      const r = `${ref}${DUP_SEP}${k}`;
      taken.add(r);
      out[i] = { ...comps[i], ref: r };
    });
  }
  return out;
}
