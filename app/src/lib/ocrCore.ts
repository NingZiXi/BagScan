// PP-OCR 的前后处理（与 RapidOCR / PaddleOCR 默认参数一致），不依赖推理运行时，方便单测。

export interface TextBox {
  /** 检测图坐标 [x0,y0,x1,y1] */
  box: [number, number, number, number];
  score: number;
}

/**
 * DB 文本检测后处理：概率图二值化（0.3）→ 2×2 膨胀 → 连通域 → 外接框 → 均值得分过滤（0.5）→ 按 1.6 外扩。
 * 标签照片已转正，文字行基本水平，这里用轴对齐框代替最小外接旋转矩形。
 */
export function detBoxes(prob: Float32Array, w: number, h: number, { thresh = 0.3, boxThresh = 0.5, unclip = 1.6, minSize = 3 } = {}): TextBox[] {
  const bin = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // 2×2 膨胀：自己或左、上、左上任一为前景
      const on = (xx: number, yy: number) => xx >= 0 && yy >= 0 && prob[yy * w + xx] > thresh;
      if (on(x, y) || on(x - 1, y) || on(x, y - 1) || on(x - 1, y - 1)) bin[y * w + x] = 1;
    }
  const label = new Int32Array(w * h);
  const out: TextBox[] = [];
  const stack: number[] = [];
  let next = 0;
  for (let i = 0; i < w * h; i++) {
    if (!bin[i] || label[i]) continue;
    next++;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let sum = 0;
    let n = 0;
    label[i] = next;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w;
      const y = (j - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sum += prob[j];
      n++;
      for (const k of [j - 1, j + 1, j - w, j + w]) {
        if (k < 0 || k >= w * h || bin[k] === 0 || label[k]) continue;
        if ((k === j - 1 || k === j + 1) && Math.floor(k / w) !== y) continue;
        label[k] = next;
        stack.push(k);
      }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < minSize) continue;
    const score = sum / n;
    if (score < boxThresh) continue;
    const d = (bw * bh * unclip) / (2 * (bw + bh));
    out.push({
      box: [Math.max(0, x0 - d), Math.max(0, y0 - d), Math.min(w, x1 + 1 + d), Math.min(h, y1 + 1 + d)],
      score,
    });
  }
  return out.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/** CTC 贪心解码：每步取最大，去掉重复和空白（下标 0）。chars[0] 是空白占位 */
export function ctcDecode(data: Float32Array, steps: number, classes: number, chars: string[]): { text: string; score: number } {
  let text = '';
  let sum = 0;
  let n = 0;
  let prev = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let bv = -Infinity;
    const o = t * classes;
    for (let c = 0; c < classes; c++)
      if (data[o + c] > bv) {
        bv = data[o + c];
        best = c;
      }
    if (best !== 0 && best !== prev) {
      text += chars[best] ?? '';
      sum += bv;
      n++;
    }
    prev = best;
  }
  return { text, score: n ? sum / n : 0 };
}

/**
 * 从一张标签的识别行里找立创 C 编号：行首是 “C+数字”（后面可能跟着 “静”“BD” 等标记）。
 * O/o 常被认成 0 的反面（数字被认成字母），统一当 0。多行命中取得分高的。
 */
export function pickCnum(lines: { text: string; score: number }[]): string | undefined {
  let best: { v: string; s: number } | undefined;
  for (const l of lines) {
    const m = l.text.replace(/[Oo]/g, '0').match(/^[^A-Za-z0-9]*C\s?(\d{3,9})(?!\d)/);
    if (m && (!best || l.score > best.s)) best = { v: 'C' + m[1], s: l.score };
  }
  return best?.v;
}

/**
 * 多个变体（不同缩放/锐化）的识别结果投票：至少 3 个变体给出同一个编号，
 * 其余变体要么没读到，要么是这个编号被截短的前缀（检测框切掉了末尾几位）。
 * 实测读错的标签在各变体间结果互相不同（最多 2:2），读对的则基本一致。
 */
export function consensus(values: (string | undefined)[], need = 3): { value?: string; candidates: string[] } {
  const candidates = [...new Set(values.filter((v): v is string => !!v))];
  const count = (c: string) => values.filter((v) => v === c).length;
  const top = [...candidates].sort((a, b) => count(b) - count(a))[0];
  if (!top || count(top) < need) return { candidates };
  const clean = values.every((v) => !v || v === top || (top.startsWith(v) && v.length < top.length));
  return { value: clean ? top : undefined, candidates };
}
