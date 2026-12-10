import { describe, expect, it } from 'vitest';
import { clickSelect } from './PhotoManager';

const order = ['a', 'b', 'c', 'd', 'e'];
const ids = (s: Set<string>) => [...s].sort();

describe('clickSelect', () => {
  it('普通点击切换一张', () => {
    expect(ids(clickSelect(new Set(), order, 'b', false, null))).toEqual(['b']);
    expect(ids(clickSelect(new Set(['b', 'c']), order, 'b', false, 'c'))).toEqual(['c']);
  });

  it('Shift 点：上次点的到这次点的之间都选上（往前往后都行）', () => {
    expect(ids(clickSelect(new Set(['b']), order, 'd', true, 'b'))).toEqual(['b', 'c', 'd']);
    expect(ids(clickSelect(new Set(['d']), order, 'a', true, 'd'))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('Shift 点一张已选中的：这一段都取消', () => {
    expect(ids(clickSelect(new Set(['a', 'b', 'c', 'd']), order, 'c', true, 'a'))).toEqual(['d']);
  });

  it('没有上次点的（或那张已经删掉）时 Shift 点只切换这一张', () => {
    expect(ids(clickSelect(new Set(), order, 'c', true, null))).toEqual(['c']);
    expect(ids(clickSelect(new Set(), order, 'c', true, 'gone'))).toEqual(['c']);
  });
});
