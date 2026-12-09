import { describe, expect, it } from 'vitest';
import { autoGroups, renumber } from './StitchDialog';

describe('拼接分组', () => {
  it('按共同二维码自动分组，单张的不拼', () => {
    const ps = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
    const g = autoGroups(ps, [
      { a: 'a', b: 'b', shared: 3 },
      { a: 'c', b: 'd', shared: 2 },
      { a: 'd', b: 'e', shared: 5 },
    ]);
    expect(g).toEqual({ a: 1, b: 1, c: 2, d: 2, e: 2 });
    expect(autoGroups([{ id: 'x' }], [])).toEqual({ x: 0 });
  });

  it('新建一组放在最后，已有组的编号不变；空出来的号补上', () => {
    const order = ['a', 'b', 'c', 'd'];
    // a 原来在 2 组，挪进新建的 3 组：1、2 组不动
    expect(renumber({ a: 3, b: 1, c: 2, d: 2 }, order)).toEqual({ a: 3, b: 1, c: 2, d: 2 });
    // 1 组空了：2、3 组变成 1、2 组，先后顺序不变
    expect(renumber({ a: 3, b: 0, c: 2, d: 2 }, order)).toEqual({ a: 2, b: 0, c: 1, d: 1 });
  });
});
