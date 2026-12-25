/**
 * 转成灰度并锐化（原图 + 3 ×（原图 − 5×5 平均）），直接改 d（RGBA）。
 * 小码放大后边缘发糊，人能认出来，解码程序却差几格对不上；锐化后能多读出不少。
 */
export function sharpen(d: Uint8ClampedArray, w: number, h: number): void {
  const R = 2;
  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) gray[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  // 先横着加 5 个，再竖着加 5 行；边上用最外面那个补
  const row = new Uint16Array(n);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = gray[o] * R;
    for (let i = 0; i <= R; i++) sum += gray[o + Math.min(i, w - 1)];
    for (let x = 0; x < w; x++) {
      row[o + x] = sum;
      sum += gray[o + Math.min(x + R + 1, w - 1)] - gray[o + Math.max(x - R, 0)];
    }
  }
  const col = new Uint32Array(w);
  for (let i = -R; i <= R; i++) {
    const o = Math.max(0, Math.min(h - 1, i)) * w;
    for (let x = 0; x < w; x++) col[x] += row[o + x];
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const add = Math.min(y + R + 1, h - 1) * w;
    const sub = Math.max(y - R, 0) * w;
    for (let x = 0; x < w; x++) {
      const p = (o + x) * 4;
      d[p] = d[p + 1] = d[p + 2] = 4 * gray[o + x] - (3 * col[x]) / 25;
      col[x] += row[add + x] - row[sub + x];
    }
  }
}
