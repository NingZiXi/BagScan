import { describe, expect, it } from 'vitest';
import type { Bag, Component, Photo } from '@schema/types';
import type { RefMatch } from './match';
import { deferSkipped, filterSide, refsOnSide, groupDone, groupSide, nextUnsoldered, solderGroups } from './solder';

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

describe('filterSide', () => {
  const bags = [bag('A', 0), bag('B', 50)];
  const gs = solderGroups(
    [m(comp('C1'), 'matched', 'A'), m(comp('C2', 'bottom'), 'matched', 'A'), m(comp('R1', 'bottom', '10k'), 'matched', 'B')],
    bags,
    photos,
  );
  it('全部：原样返回', () => {
    expect(filterSide(gs, 'all')).toBe(gs);
  });
  it('只看顶面：组里只留顶面位号，没有顶面位号的组去掉', () => {
    const top = filterSide(gs, 'top');
    expect(top.map((g) => g.key)).toEqual(['b:A']);
    expect(top[0].comps.map((c) => c.ref)).toEqual(['C1']);
  });
  it('只看底面：两面都有的组也在，顺序不变', () => {
    const bottom = filterSide(gs, 'bottom');
    expect(bottom.map((g) => g.key)).toEqual(['b:A', 'b:B']);
    expect(bottom[0].comps.map((c) => c.ref)).toEqual(['C2']);
  });
});

describe('deferSkipped', () => {
  const gs = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }];
  it('跳过的排到最后，彼此先后不变', () => {
    expect(deferSkipped(gs, ['c', 'a']).map((g) => g.key)).toEqual(['b', 'd', 'a', 'c']);
  });
  it('没跳过的原样返回', () => {
    expect(deferSkipped(gs, [])).toBe(gs);
    expect(deferSkipped(gs, undefined)).toBe(gs);
  });
});

describe('solderGroups 没对上料袋的组', () => {
  const part = (ref: string, footprint: string): Component => ({ ref, layer: 'top', x: 0, y: 0, footprint, lcsc: 'C7420375', mpn: 'SM712' });
  const gs = solderGroups([m(part('D2', 'SOT-23-3_L2.9-W1.3-P1.90-LS2.4-BR'), 'missing'), m(part('D10', 'SOT-23-3_L2.9-W1.3-P1.90-LS2.4-BR_1'), 'missing')], [], photos);
  it('没有值时用型号当名字，封装名截短，C 编号另外给出', () => {
    expect(gs.map((g) => [g.title, g.part])).toEqual([['SM712 · SOT-23-3', 'C7420375']]);
  });
  it('同一个 C 编号的归一组，封装名带 _1 后缀也算', () => {
    expect(gs[0].comps.map((c) => c.ref)).toEqual(['D2', 'D10']);
  });
});

describe('refsOnSide', () => {
  const r = (ref: string, layer: 'top' | 'bottom') => ({ ref, layer });
  it('两面都有：只给正在看的这一面', () => {
    expect(refsOnSide([r('C1', 'top'), r('C2', 'bottom'), r('C3', 'top')], 'top').map((x) => x.ref)).toEqual(['C1', 'C3']);
  });
  it('只有一面：全给（哪怕看的是另一面）', () => {
    expect(refsOnSide([r('C1', 'top'), r('C3', 'top')], 'bottom').map((x) => x.ref)).toEqual(['C1', 'C3']);
  });
});
