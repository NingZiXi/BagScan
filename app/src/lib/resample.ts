// 灰度图 Lanczos-3 缩放。
// 实测：浏览器 canvas 的平滑放大（接近双线性）会把二维码模块边缘抹平，导致解不出；
// 同一区域用 Lanczos 放大 2~4 倍就能解出。所以框内识别用这个自己的实现。

const A = 3;

function sinc(x: number) {
  if (x === 0) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
}
const lanczos = (x: number) => (x > -A && x < A ? sinc(x) * sinc(x / A) : 0);

/** 预计算一维权重：对每个目标像素给出起始源索引和权重表 */
function weights(src: number, dst: number) {
  const scale = dst / src;
  const support = scale < 1 ? A / scale : A; // 缩小时放宽核
  const fs = scale < 1 ? scale : 1;
  const starts = new Int32Array(dst);
  const counts = new Int32Array(dst);
  const n = Math.ceil(support) * 2 + 1;
  const w = new Float32Array(dst * n);
  for (let i = 0; i < dst; i++) {
    const center = (i + 0.5) / scale - 0.5;
    const s = Math.ceil(center - support);
    let sum = 0;
    let k = 0;
    for (let j = s; j < s + n; j++) {
      const v = lanczos((j - center) * fs);
      w[i * n + k++] = v;
      sum += v;
    }
    for (let q = 0; q < k; q++) w[i * n + q] /= sum || 1;
    starts[i] = s;
    counts[i] = k;
  }
  return { starts, counts, w, n };
}

const clampIdx = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v);

/** gray: 长度 sw*sh 的 0~255 灰度；返回 dw*dh 灰度 */
export function resizeGray(gray: Uint8ClampedArray | Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const hx = weights(sw, dw);
  const hy = weights(sh, dh);
  // 水平
  const tmp = new Float32Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      const s = hx.starts[x];
      const base = x * hx.n;
      for (let k = 0; k < hx.counts[x]; k++) acc += gray[row + clampIdx(s + k, sw - 1)] * hx.w[base + k];
      tmp[y * dw + x] = acc;
    }
  }
  // 垂直
  const out = new Uint8ClampedArray(dw * dh);
  for (let y = 0; y < dh; y++) {
    const s = hy.starts[y];
    const base = y * hy.n;
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      for (let k = 0; k < hy.counts[y]; k++) acc += tmp[clampIdx(s + k, sh - 1) * dw + x] * hy.w[base + k];
      out[y * dw + x] = acc;
    }
  }
  return out;
}

/** 从整幅灰度图里裁出一块 */
export function cropGray(g: Uint8ClampedArray, W: number, x: number, y: number, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let r = 0; r < h; r++) out.set(g.subarray((y + r) * W + x, (y + r) * W + x + w), r * w);
  return out;
}

/** RGBA → 灰度（BT.601） */
export function toGray(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const n = rgba.length >> 2;
  const g = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) g[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
  return g;
}

/** 对比度拉伸：去掉两端各 pct 的像素后线性拉到 0~255 */
export function autoContrast(g: Uint8ClampedArray, pct = 0.02): Uint8ClampedArray {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const cut = g.length * pct;
  let lo = 0;
  let hi = 255;
  for (let a = 0; lo < 255 && a + hist[lo] <= cut; lo++) a += hist[lo];
  for (let a = 0; hi > 0 && a + hist[hi] <= cut; hi--) a += hist[hi];
  if (hi <= lo) return g;
  const out = new Uint8ClampedArray(g.length);
  const k = 255 / (hi - lo);
  for (let i = 0; i < g.length; i++) out[i] = (g[i] - lo) * k;
  return out;
}

/** 灰度 → ImageData（zxing 需要 RGBA） */
export function grayToImageData(g: Uint8ClampedArray, w: number, h: number): ImageData {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < g.length; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g[i];
    rgba[i * 4 + 3] = 255;
  }
  return new ImageData(rgba, w, h);
}

/** 盒式模糊（水平 + 垂直各一遍，半径 r），重复 3 次近似高斯 */
function blurGray(g: Uint8ClampedArray, w: number, h: number, r: number): Float32Array {
  let a = Float32Array.from(g);
  const b = new Float32Array(g.length);
  const n = 2 * r + 1;
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let s = 0;
      for (let x = -r; x <= r; x++) s += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = s / n;
        s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

/** USM 锐化：原图 + (原图 − 模糊) × amount，让发软的二维码模块边缘变陡 */
export function unsharp(g: Uint8ClampedArray, w: number, h: number, r: number, amount: number): Uint8ClampedArray {
  const bl = blurGray(g, w, h, r);
  const out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) out[i] = g[i] + (g[i] - bl[i]) * amount;
  return out;
}
