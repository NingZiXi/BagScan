import { describe, expect, it } from 'vitest';
import type { Bag, Component, Photo } from '@schema/types';
import type { RefMatch } from './match';
import { groupDone, groupSide, nextUnsoldered, solderGroups } from './solder';

const photos: Photo[] = [{ id: 'p1', width: 100, height: 100 }];
const bag = (id: string, x: number): Bag => ({ id, photo: 'p1', box: [x, 0, x + 10, 10], source: 'qr', lcsc: id, qty: 100 });
const comp = (ref: string, layer: 'top' | 'bottom' = 'top', value = '100n', footprint = 'C_0402_1005Metric'): Component => ({ ref, layer, x: 0, y: 0, value, footprint });
const m = (c: Component, status: RefMatch['status'], bagId?: string): RefMatch => ({ ref: c.ref, comp: c, status, bag: bagId, candidates: [] });

describe('solderGroups', () => {
  const bags = [bag('A', 50), bag('B', 0)];
  const matches = [
    m(comp('C2'), 'matched', 'A'),
    m(comp('C10'), 'matched', 'A'),
    m(comp('R1', 'top', '10k'), 'matched', 'B'),
    m(comp('U3', 'top', 'LM339', 'SOIC-14'), 'missing'),
    m(comp('C5', 'top', '2.2u', 'C_1206'), 'review'),
    m(comp('C6', 'top', '2.2u', 'C_1206'), 'review'),
    m(comp('J1'), 'dnp'),
  ];
  const gs = solderGroups(matches, bags, photos);

  it('料袋组按取料顺序在前，未匹配的按值归组在后，DNP 不列', () => {
    expect(gs.map((g) => g.key)).toEqual(['b:B', 'b:A', expect.stringMatching(/^u:review/), expect.stringMatching(/^u:missing/)]);
    expect(gs.flatMap((g) => g.comps.map((c) => c.ref))).not.toContain('J1');
  });
  it('组内位号自然排序；同值同封装的待确认位号归一组', () => {
    expect(gs[1].comps.map((c) => c.ref)).toEqual(['C2', 'C10']);
    expect(gs[2].comps.map((c) => c.ref)).toEqual(['C5', 'C6']);
    expect(gs[2].title).toBe('2.2u · 1206');
  });
});

describe('面和进度', () => {
  const g = { key: 'x', status: 'matched' as const, comps: [comp('C1', 'top'), comp('C2', 'bottom'), comp('C3', 'bottom')] };
  it('按还没焊的位号决定看哪一面', () => {
    expect(groupSide(g, new Set())).toBe('bottom');
    expect(groupSide(g, new Set(['C2', 'C3']))).toBe('top');
  });
  it('nextUnsoldered 跳过焊完的组并回绕', () => {
    const gs = [
      { ...g, key: 'a', comps: [comp('A1')] },
      { ...g, key: 'b', comps: [comp('B1')] },
    ];
    expect(groupDone(gs[0], new Set(['A1']))).toBe(true);
    expect(nextUnsoldered(gs, new Set(['A1']), -1)).toBe(1);
    expect(nextUnsoldered(gs, new Set(['B1']), 0)).toBe(0);
    expect(nextUnsoldered(gs, new Set(['A1', 'B1']), 0)).toBe(-1);
  });
});
