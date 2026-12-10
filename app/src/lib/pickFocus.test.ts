import { describe, expect, it } from 'vitest';
import { filterPickSide } from './lan';

describe('filterPickSide', () => {
  const groups = [
    { key: 'a', refs: [{ ref: 'C1', layer: 'top' as const }, { ref: 'C2', layer: 'bottom' as const }] },
    { key: 'b', refs: [{ ref: 'R1', layer: 'bottom' as const }] },
  ];
  it('全部：原样返回', () => {
    expect(filterPickSide(groups, 'all')).toBe(groups);
  });
  it('只看一面：组里只留这一面的位号，没有的组去掉，顺序不变', () => {
    expect(filterPickSide(groups, 'top').map((g) => [g.key, g.refs.map((r) => r.ref)])).toEqual([['a', ['C1']]]);
    expect(filterPickSide(groups, 'bottom').map((g) => [g.key, g.refs.map((r) => r.ref)])).toEqual([
      ['a', ['C2']],
      ['b', ['R1']],
    ]);
  });
});
