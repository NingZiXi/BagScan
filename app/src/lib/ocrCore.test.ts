import { describe, expect, it } from 'vitest';
import { consensus, ctcDecode, detBoxes, pickCnum } from './ocrCore';

describe('detBoxes', () => {
  it('两块文字区域各出一个外扩后的框，低分区域丢掉', () => {
    const w = 40;
    const h = 20;
    const p = new Float32Array(w * h);
    const fill = (x0: number, y0: number, x1: number, y1: number, v: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) p[y * w + x] = v;
    };
    fill(2, 2, 18, 6, 0.9); // 第一行
    fill(2, 10, 30, 14, 0.8); // 第二行
    fill(32, 15, 38, 19, 0.35); // 过了 0.3 但平均分不到 0.5
    const bs = detBoxes(p, w, h);
    expect(bs).toHaveLength(2);
    expect(bs[0].box[0]).toBeLessThan(2);
    expect(bs[0].box[2]).toBeGreaterThan(19);
    expect(bs[1].box[1]).toBeLessThan(10);
  });
});

describe('ctcDecode', () => {
  it('去重复和空白', () => {
    const chars = ['', 'C', '1', '2'];
    const seq = [1, 1, 0, 2, 2, 0, 2, 3]; // C C _ 1 1 _ 1 2 → C112
    const data = new Float32Array(seq.length * 4);
    seq.forEach((c, t) => (data[t * 4 + c] = 0.9));
    expect(ctcDecode(data, seq.length, 4, chars)).toEqual({ text: 'C112', score: expect.closeTo(0.9, 5) });
  });
});

describe('pickCnum', () => {
  it('行首 C+数字，后面可带标记；O 当 0', () => {
    expect(pickCnum([{ text: '3428-A-A05-032', score: 0.99 }, { text: 'C12559', score: 0.98 }])).toBe('C12559');
    expect(pickCnum([{ text: 'C2977777 静', score: 0.9 }])).toBe('C2977777');
    expect(pickCnum([{ text: 'C48l3OO', score: 0.9 }])).toBeUndefined();
    expect(pickCnum([{ text: 'C4813O0', score: 0.9 }])).toBe('C481300');
    expect(pickCnum([{ text: 'QTY:100个', score: 0.9 }, { text: 'SO2611252', score: 0.9 }])).toBeUndefined();
  });
});

describe('consensus', () => {
  it('至少 3 个一致，其余只能是空或截短的前缀', () => {
    expect(consensus(['C1', 'C1', 'C1', 'C1']).value).toBe('C1');
    expect(consensus(['C364', 'C36409', 'C36409', 'C36409']).value).toBe('C36409');
    expect(consensus([undefined, 'C93112', 'C93112', 'C93112']).value).toBe('C93112');
    expect(consensus(['C55255', 'C55256', 'C55256', 'C55255'])).toEqual({ value: undefined, candidates: ['C55255', 'C55256'] });
    expect(consensus(['C2507241', 'C2507241', 'C2507241', 'C2407241']).value).toBeUndefined(); // 有冲突就不采用
    expect(consensus(['C93112', undefined, undefined, undefined]).value).toBeUndefined();
  });
});
