import { expect, it } from 'vitest';
import { sharpen } from './sharpen';

const W = 9;
const rgba = (f: (x: number, y: number) => number) => {
  const d = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) d.set([f(x, y), f(x, y), f(x, y), 255], (y * W + x) * 4);
  return d;
};
const at = (d: Uint8ClampedArray, x: number, y: number) => d[(y * W + x) * 4];

it('平的地方不变，包括边上', () => {
  const d = rgba(() => 120);
  sharpen(d, W, W);
  for (let i = 0; i < W * W; i++) expect(Math.abs(d[i * 4] - 120)).toBeLessThanOrEqual(1);
  expect(d[3]).toBe(255);
});

it('和直接按定义算的一样', () => {
  const f = (x: number, y: number) => 90 + ((x * 7 + y * 13 + x * y) % 40);
  const d = rgba(f);
  sharpen(d, W, W);
  const c = (v: number) => Math.max(0, Math.min(W - 1, v));
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) sum += f(c(x + i), c(y + j));
      expect(Math.abs(at(d, x, y) - Math.max(0, Math.min(255, 4 * f(x, y) - (3 * sum) / 25)))).toBeLessThanOrEqual(1);
    }
});
