import { describe, expect, it } from 'vitest';
import type { Bag, Box, Photo } from '@schema/types';
import type { PickLine, RefMatch } from './match';
import { nextUnpicked, orderPickLines, pickCsv } from './pick';

const photos: Photo[] = [
  { id: 'p1', width: 1000, height: 1000 },
  { id: 'p2', width: 1000, height: 1000 },
];
const line = (id: string, photo: string, box: Box, refs: string[] = ['R1']): PickLine => ({
  bag: { id, photo, box, source: 'qr' } as Bag,
  refs: refs.map((ref) => ({ ref }) as RefMatch),
  need: refs.length,
  short: false,
});

describe('orderPickLines', () => {
  it('先按照片，再按行从上到下、行内从左到右', () => {
    const lines = [
      line('p2a', 'p2', [0, 0, 100, 100]),
      line('b', 'p1', [500, 410, 600, 510]), // 第二行右
      line('a2', 'p1', [400, 20, 500, 120]), // 第一行右（比 a1 低一点，仍算同一行）
      line('c', 'p1', [100, 400, 200, 500]), // 第二行左
      line('a1', 'p1', [100, 0, 200, 100]), // 第一行左
    ];
    expect(orderPickLines(lines, photos).map((l) => l.bag.id)).toEqual(['a1', 'a2', 'c', 'b', 'p2a']);
  });
  it('位号自然排序', () => {
    const [l] = orderPickLines([line('a', 'p1', [0, 0, 10, 10], ['C10', 'C2', 'C1'])], photos);
    expect(l.refs.map((r) => r.ref)).toEqual(['C1', 'C2', 'C10']);
  });
});

describe('nextUnpicked', () => {
  const lines = ['a', 'b', 'c'].map((id) => line(id, 'p1', [0, 0, 1, 1]));
  it('跳过已取的，到末尾后回到开头', () => {
    expect(nextUnpicked(lines, new Set(['b']), 0)).toBe(2);
    expect(nextUnpicked(lines, new Set(['c']), 1)).toBe(0);
    expect(nextUnpicked(lines, new Set(), -1)).toBe(0);
  });
  it('全取完返回 -1', () => {
    expect(nextUnpicked(lines, new Set(['a', 'b', 'c']), 0)).toBe(-1);
  });
});

describe('pickCsv', () => {
  it('带 BOM、表头，一袋一行，逗号转义', () => {
    const csv = pickCsv(
      [{ bag: { id: 'b1', photo: 'p1', source: 'qr', lcsc: 'C1525', mpn: 'CL05B104KO5NNNC', qty: 100 } as never, refs: [{ ref: 'C1' }, { ref: 'C2' }] as never, need: 2, short: false }],
      [{ id: 'p1', name: '电容, 一盘', width: 1, height: 1 }],
    );
    expect(csv.startsWith('﻿序号,照片,C 编号')).toBe(true);
    expect(csv).toContain('1,"电容, 一盘",C1525,CL05B104KO5NNNC,,2,100,,C1 C2');
  });
});
