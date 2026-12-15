// 照片几何：单应/仿射拟合、坐标变换、90° 旋转、按二维码方向判断照片朝向。
// 矩阵都是 3×3 行优先的长度 9 数组。

import type { Box } from '@schema/types';

export type Pt = [number, number];
export type Mat3 = number[];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function apply(H: Mat3, [x, y]: Pt): Pt {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

export function mul(A: Mat3, B: Mat3): Mat3 {
  const C = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
  return C;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det) throw new Error('矩阵不可逆'); // i18n-ignore：warp.worker 也用，显示处 t(message)
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d];
  return inv.map((v) => v / det);
}

/** 高斯消元解 Ax=b（部分主元） */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('点的分布退化，无法拟合'); // i18n-ignore
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** 最小二乘：A 为 m×n（m≥n），用法方程求解 */
function lstsq(A: number[][], b: number[]): number[] {
  const n = A[0].length;
  const AtA = Array.from({ length: n }, () => new Array(n).fill(0));
  const Atb = new Array(n).fill(0);
  for (let r = 0; r < A.length; r++) {
    const row = A[r];
    for (let i = 0; i < n; i++) {
      Atb[i] += row[i] * b[r];
      for (let j = 0; j < n; j++) AtA[i][j] += row[i] * row[j];
    }
  }
  return solve(AtA, Atb);
}

/** 平移缩放到质心为原点、平均距离 √2（Hartley 归一化），提高数值稳定性 */
function normalizer(pts: Pt[]): Mat3 {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length || 1;
  const s = Math.SQRT2 / d;
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
}

/** 单应矩阵：src → dst，至少 4 对点 */
export function fitHomography(src: Pt[], dst: Pt[]): Mat3 {
  if (src.length < 4) throw new Error('至少需要 4 对点'); // i18n-ignore
  const Ts = normalizer(src);
  const Td = normalizer(dst);
  const s = src.map((p) => apply(Ts, p));
  const d = dst.map((p) => apply(Td, p));
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const [x, y] = s[i];
    const [u, v] = d[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = lstsq(A, b);
  const Hn = [...h, 1];
  const H = mul(invert(Td), mul(Hn, Ts));
  return H.map((v) => v / H[8]);
}

/** 仿射：src → dst，至少 3 对点 */
export function fitAffine(src: Pt[], dst: Pt[]): Mat3 {
  if (src.length < 3) throw new Error('至少需要 3 对点'); // i18n-ignore
  const Ts = normalizer(src);
  const Td = normalizer(dst);
  const s = src.map((p) => apply(Ts, p));
  const d = dst.map((p) => apply(Td, p));
  const A = s.map(([x, y]) => [x, y, 1]);
  const a = lstsq(A, d.map((p) => p[0]));
  const c = lstsq(A, d.map((p) => p[1]));
  return mul(invert(Td), mul([a[0], a[1], a[2], c[0], c[1], c[2], 0, 0, 1], Ts));
}

/** 均方根重投影误差（像素） */
export function rmsError(H: Mat3, src: Pt[], dst: Pt[]): number {
  let s = 0;
  for (let i = 0; i < src.length; i++) {
    const p = apply(H, src[i]);
    s += (p[0] - dst[i][0]) ** 2 + (p[1] - dst[i][1]) ** 2;
  }
  return Math.sqrt(s / src.length);
}

/** 宽 W 高 H 的图顺时针旋转 turns×90° 后的变换和新尺寸 */
export function rotation(turns: number, W: number, H: number): { M: Mat3; width: number; height: number } {
  const t = ((turns % 4) + 4) % 4;
  if (t === 1) return { M: [0, -1, H, 1, 0, 0, 0, 0, 1], width: H, height: W };
  if (t === 2) return { M: [-1, 0, W, 0, -1, H, 0, 0, 1], width: W, height: H };
  if (t === 3) return { M: [0, 1, 0, -1, 0, W, 0, 0, 1], width: H, height: W };
  return { M: IDENTITY, width: W, height: H };
}

/**
 * 照片要顺时针转几个 90° 才能让标签正过来。
 * 立创标签上二维码和文字同向：二维码左上→右上的方向就是文字的行方向，取中位数，取整到 90°。
 */
export function uprightTurns(codes: { corners: Pt[] }[]): number {
  if (!codes.length) return 0;
  const angles = codes.map(({ corners: [tl, tr] }) => (Math.atan2(tr[1] - tl[1], tr[0] - tl[0]) * 180) / Math.PI).sort((a, b) => a - b);
  // 角度是环形量，按四个朝向投票比中位数稳
  const votes = [0, 0, 0, 0];
  for (const a of angles) votes[((Math.round(a / 90) % 4) + 4) % 4]++;
  const dir = votes.indexOf(Math.max(...votes)); // 0 右 1 下 2 左 3 上
  return (4 - dir) % 4;
}

/** 轴对齐框经过变换后的外接框 */
export function transformBox(M: Mat3, [x0, y0, x1, y1]: Box): Box {
  const ps = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map((p) => apply(M, p));
  const xs = ps.map((p) => p[0]);
  const ys = ps.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round) as Box;
}
