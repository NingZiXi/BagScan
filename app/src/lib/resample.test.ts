import { describe, expect, it } from 'vitest';
import { autoContrast, cropGray, resizeGray, unsharp } from './resample';

describe('resizeGray (Lanczos-3)', () => {
  it('常数图放大后仍是常数', () => {
    const g = new Uint8ClampedArray(10 * 8).fill(137);
    const out = resizeGray(g, 10, 8, 37, 29);
    expect(out.length).toBe(37 * 29);
    expect(Math.min(...out)).toBe(137);
    expect(Math.max(...out)).toBe(137);
  });
  it('边缘保持锐利（比双线性陡）', () => {
    // 左黑右白 8×1 → 放大 4 倍，中间过渡带应很窄
    const g = new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 255]);
    const out = resizeGray(g, 8, 1, 32, 1);
    const mid = [...out].filter((v) => v > 30 && v < 225).length;
    expect(mid).toBeLessThanOrEqual(4);
    expect(out[0]).toBe(0);
    expect(out[31]).toBe(255);
  });
  it('autoContrast 拉伸到满幅', () => {
    const g = new Uint8ClampedArray(1000).map((_, i) => 100 + (i % 50));
    const o = autoContrast(g, 0);
    expect(Math.min(...o)).toBe(0);
    expect(Math.max(...o)).toBe(255);
  });
  it('cropGray 裁出正确的块', () => {
    const g = new Uint8ClampedArray(5 * 4).map((_, i) => i);
    expect([...cropGray(g, 5, 1, 2, 3, 2)]).toEqual([11, 12, 13, 16, 17, 18]);
  });
});

describe('unsharp', () => {
  it('常数图不变，边缘两侧被拉开', () => {
    const flat = new Uint8ClampedArray(64).fill(100);
    expect([...unsharp(flat, 8, 8, 1, 2)].every((v) => v === 100)).toBe(true);
    const step = new Uint8ClampedArray(16 * 4).map((_, i) => (i % 16 < 8 ? 80 : 160));
    const out = unsharp(step, 16, 4, 2, 1.5);
    expect(out[7]).toBeLessThan(80);
    expect(out[8]).toBeGreaterThan(160);
  });
});
