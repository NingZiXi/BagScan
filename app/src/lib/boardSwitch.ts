// 换板子时的进度：每块板子（按板名区分）各自一份人工匹配、已取、已焊。
// 同一块板重新读取 → 保留进度，只去掉新板子里已经没有的位号；
// 换成另一块板 → 旧板的进度存起来，新板用它自己存过的进度（没有就从零开始），读回旧板时恢复。
import type { Board, Session } from '@schema/types';

export type BoardProgress = Pick<Session, 'matches' | 'picked' | 'soldered' | 'skipped'>;

/** 简单的字符串哈希（FNV-1a），给没有名字的板子做存档键 */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 存进度用的键：有板名用板名；没有板名（工程没起名、旧 JSON）用全部位号算一个指纹，免得所有无名板共用一份进度 */
export const boardKey = (b: Board): string => (b.name ? b.name : `#${hash(b.components.map((c) => c.ref).sort().join(','))}`);

/** 两块板的位号有多少重合（交集 / 并集） */
function refOverlap(a: Board, b: Board): number {
  const A = new Set(a.components.map((c) => c.ref));
  const B = new Set(b.components.map((c) => c.ref));
  let both = 0;
  for (const r of A) if (B.has(r)) both++;
  const all = A.size + B.size - both;
  return all ? both / all : 1;
}

/**
 * 是不是同一块板：之前没有板子也算（沿用当前进度）。
 * 两块都有板名就比板名；有一块没名字时看位号，八成以上相同才算同一块（改了几个器件重新读取仍算同一块）。
 */
export const sameBoard = (prev: Board | null | undefined, next: Board) => {
  if (!prev) return true;
  if (prev.name && next.name) return prev.name === next.name;
  return refOverlap(prev, next) >= 0.8;
};

export function switchSession(cur: Session, prev: Board | null | undefined, next: Board, saved?: BoardProgress | null): { session: Session; archive?: BoardProgress } {
  const refs = new Set(next.components.map((c) => c.ref));
  const keep = (p: BoardProgress): BoardProgress => ({
    matches: p.matches.filter((m) => refs.has(m.ref)),
    // 已取存的是料袋 id，和位号无关
    picked: p.picked,
    soldered: p.soldered.filter((r) => refs.has(r)),
    skipped: p.skipped ?? [],
  });
  if (sameBoard(prev, next)) return { session: { ...cur, board: next.name, ...keep(cur) } };
  const old: BoardProgress = { matches: cur.matches, picked: cur.picked, soldered: cur.soldered, skipped: cur.skipped ?? [] };
  return {
    session: { ...cur, board: next.name, ...keep(saved ?? { matches: [], picked: [], soldered: [] }) },
    // 旧板的进度总是存一份，哪怕是空的：在旧板上清空过进度，换走再换回来不能把更早的“已焊”读回来
    archive: old,
  };
}
