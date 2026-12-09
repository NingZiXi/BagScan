// 识别 Worker 和主线程（并行识别时）共用的纯函数，不能放在 Worker 文件里：主线程一导入就会执行 Worker 的初始化代码。

type Corners = [number, number][];

/** 四个角 → 中心和边长 */
export function shape(corners: Corners) {
  const cx = corners.reduce((s, p) => s + p[0], 0) / 4;
  const cy = corners.reduce((s, p) => s + p[1], 0) / 4;
  const side = (Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) + Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1])) / 2;
  return { cx, cy, side, corners };
}

/** 没读出的码按位置合并成补救候选：同一个码会在多块里各报一次；已经读出的码周围的不算 */
export function rescueCandidates(misses: Corners[], known: { corners: Corners }[]) {
  const ks = known.map((c) => shape(c.corners));
  const cands: ReturnType<typeof shape>[] = [];
  for (const m of misses) {
    const s = shape(m);
    if (s.side < 20 || s.side > 600) continue;
    if (ks.some((k) => Math.hypot(k.cx - s.cx, k.cy - s.cy) < Math.max(k.side, s.side) * 0.8)) continue;
    if (cands.some((k) => Math.hypot(k.cx - s.cx, k.cy - s.cy) < Math.max(k.side, s.side) * 0.8)) continue;
    cands.push(s);
  }
  return cands;
}
