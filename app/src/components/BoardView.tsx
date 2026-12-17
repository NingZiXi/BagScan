import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board, Box, Component, Pad } from '@schema/types';
import { MASK_COLORS, recolorArt, type BoardArt, type MaskColor } from '../lib/boardArt';
import { Board3dRenderer } from '../lib/board3d';
import { Icon } from './Icon';
import { t } from '../lib/i18n';

interface Props {
  board: Board;
  /** 真实板图（Gerber 渲染），有就当底图 */
  art?: BoardArt | null;
  side: 'top' | 'bottom';
  /** 当前这组要焊的位号 */
  highlight: Set<string>;
  /** 已焊的位号 */
  done: Set<string>;
  onPick?: (ref: string) => void;
}

interface VB {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 板子视图（SVG，单位 mm，Y 向下）。底面按翻过来看的样子左右镜像。
 * 滚轮/双指缩放、拖动平移；点器件回调 onPick。
 */
export function BoardView({ board, art, side, highlight, done, onPick }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const bounds = useMemo(() => boardBounds(board), [board]);
  const mirror = side === 'bottom';
  // 底面以板子中线左右镜像，板子范围映射到自身
  const X = (x: number) => (mirror ? bounds[0] + bounds[2] - x : x);

  // 板图画在 SVG 下面的 canvas 上：拖动/缩放时用预渲染位图，停下后按当前视野重画一遍清晰矢量。
  // （直接把 1MB+ 的板图 SVG 放进 <image>，某些缩放级别每帧要重绘 1 秒）
  const canvas = useRef<HTMLCanvasElement>(null);
  // 板子统一画成蓝色阻焊
  const color: MaskColor = 'blue';
  const artSrc = useArtSource(art, side, color);
  // 有板图就按“真实板图”方式画器件（只画高亮），哪怕位图还在准备，避免先闪一下简图
  const artUrl = art ? 'art' : null;
  // 3D 器件层（WebGL），每次视野变化都重画，GPU 很快
  const gl3d = useRef<HTMLCanvasElement>(null);
  const r3d = useRef<{ r: Board3dRenderer; key: unknown } | null>(null);
  const model = artSrc ? art?.model : undefined;

  const [vb, setVb] = useState<VB>({ x: 0, y: 0, w: 1, h: 1 });
  const vbRef = useRef(vb);
  vbRef.current = vb;

  /** 让 [x0,y0,x1,y1]（板子坐标，已镜像）居中铺满窗口 */
  const show = (b: Box, pad = 0.06) => {
    const el = host.current;
    if (!el) return;
    const aspect = el.clientWidth / Math.max(1, el.clientHeight);
    let w = (b[2] - b[0]) * (1 + pad * 2);
    let h = (b[3] - b[1]) * (1 + pad * 2);
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    setVb({ x: (b[0] + b[2]) / 2 - w / 2, y: (b[1] + b[3]) / 2 - h / 2, w, h });
  };
  const fit = () => show(bounds);

  useLayoutEffect(() => {
    const c = canvas.current;
    const el = host.current;
    if (!c || !el || !artSrc) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(el.clientWidth * dpr);
    const ch = Math.round(el.clientHeight * dpr);
    if (c.width !== cw || c.height !== ch) ((c.width = cw), (c.height = ch));
    const g = c.getContext('2d')!;
    // 与 SVG 的 preserveAspectRatio="xMidYMid meet" 一致
    const k = Math.min(cw / vb.w, ch / vb.h);
    const ox = (cw - vb.w * k) / 2 - vb.x * k;
    const oy = (ch - vb.h * k) / 2 - vb.y * k;
    const [bx0, by0, bx1, by1] = bounds;
    const draw = (src: CanvasImageSource, iw: number, ih: number, crisp: boolean) => {
      g.clearRect(0, 0, cw, ch);
      g.imageSmoothingQuality = 'high';
      if (!crisp) return g.drawImage(src, ox + bx0 * k, oy + by0 * k, (bx1 - bx0) * k, (by1 - by0) * k);
      // 只画视野内那一块：板子坐标 → 图片坐标
      const vx0 = Math.max(bx0, -ox / k);
      const vy0 = Math.max(by0, -oy / k);
      const vx1 = Math.min(bx1, (cw - ox) / k);
      const vy1 = Math.min(by1, (ch - oy) / k);
      if (vx1 <= vx0 || vy1 <= vy0) return;
      const sx = iw / (bx1 - bx0);
      const sy = ih / (by1 - by0);
      g.drawImage(src, (vx0 - bx0) * sx, (vy0 - by0) * sy, (vx1 - vx0) * sx, (vy1 - vy0) * sy, ox + vx0 * k, oy + vy0 * k, (vx1 - vx0) * k, (vy1 - vy0) * k);
    };
    draw3d(cw, ch, k, ox, oy);
    const base = artSrc.base;
    draw(base, base.width, base.height, false);
    // 位图分辨率不够时，停下 120ms 后补一张清晰的
    if ((bx1 - bx0) * k <= base.width * 0.9) return;
    const timer = setTimeout(() => draw(artSrc.img, artSrc.w, artSrc.h, true), 120);
    return () => clearTimeout(timer);
  }, [artSrc, vb, bounds, model]);

  /** 3D 器件：把当前视野（板子坐标）换算成 OBJ 坐标交给 WebGL */
  function draw3d(cw: number, ch: number, k: number, ox: number, oy: number) {
    const c = gl3d.current;
    if (!c || !model || !art) return;
    if (c.width !== cw || c.height !== ch) ((c.width = cw), (c.height = ch));
    try {
      if (!r3d.current || r3d.current.r.canvas !== c) r3d.current = { r: new Board3dRenderer(c), key: null };
      const key = [model, side];
      const cur = r3d.current;
      if (cur.key === null || (cur.key as unknown[])[0] !== model || (cur.key as unknown[])[1] !== side) {
        cur.r.setMesh(model[side]);
        cur.key = key;
      }
      const OX = art.viewBox[0];
      const OY = -art.viewBox[1];
      const dxL = -ox / k;
      const dxR = (cw - ox) / k;
      const dyT = -oy / k;
      const dyB = (ch - oy) / k;
      const m = bounds[0] + bounds[2];
      cur.r.render({
        side,
        x0: OX + (mirror ? m - dxR : dxL),
        x1: OX + (mirror ? m - dxL : dxR),
        yTop: OY - dyT,
        yBottom: OY - dyB,
      });
    } catch (e) {
      console.warn('[bagscan] 3D 渲染失败', e);
    }
  }

  // 换面或换组：板子小就看全板；板子大就对准这组位号
  const comps = board.components.filter((c) => c.layer === side && !c.dnp);
  const hlKey = [...highlight].join(',');
  const focus = () => {
    const hl = comps.filter((c) => highlight.has(c.ref));
    const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    if (!hl.length || span <= 80) return fit();
    const bb = hl.map((c) => mirrorBox(compBox(c), X)).reduce(unionBox);
    const min = span * 0.35;
    const cx = (bb[0] + bb[2]) / 2;
    const cy = (bb[1] + bb[3]) / 2;
    const w = Math.max(bb[2] - bb[0], min);
    const h = Math.max(bb[3] - bb[1], min);
    show([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]);
  };
  useLayoutEffect(focus, [board, side, hlKey]);

  // 容器尺寸变化时重新对准（手机上照片加载完、页面排好版后尺寸会变，不能退回看全板）
  const refit = useRef(focus);
  refit.current = focus;
  useEffect(() => {
    const el = host.current!;
    const ro = new ResizeObserver(() => refit.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 屏幕坐标 → viewBox 坐标
  const toVb = (cx: number, cy: number) => {
    const r = svg.current!.getBoundingClientRect();
    const v = vbRef.current;
    return [v.x + ((cx - r.left) / r.width) * v.w, v.y + ((cy - r.top) / r.height) * v.h];
  };
  const zoomAt = (cx: number, cy: number, k: number) => {
    const [px, py] = toVb(cx, cy);
    const v = vbRef.current;
    const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    const w = Math.min(span * 4, Math.max(span / 60, v.w / k));
    const kk = w / v.w;
    setVb({ x: px - (px - v.x) * kk, y: py - (py - v.y) * kk, w, h: v.h * kk });
  };
  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [bounds]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const onDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
  };
  const onMove = (e: PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (ps.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (!moved.current && Math.abs(dx) + Math.abs(dy) < 3) return;
      if (!moved.current) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      moved.current = true;
      const r = svg.current!.getBoundingClientRect();
      setVb((v) => ({ ...v, x: v.x - (dx / r.width) * v.w, y: v.y - (dy / r.height) * v.h }));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      if (d0 > 0) zoomAt((cur.x + other.x) / 2, (cur.y + other.y) / 2, d1 / d0);
      moved.current = true;
    }
    ps.set(e.pointerId, cur);
  };
  const onUp = (e: PointerEvent) => pointers.current.delete(e.pointerId);

  // 标签字号：大屏约为视野宽度的 1.9%，窄屏（手机）至少 11 像素，不然看不清
  const hostW = host.current?.clientWidth || 600;
  const font = vb.w * Math.max(0.019, 11 / hostW);
  const otherSide = board.components.filter((c) => c.layer !== side && highlight.has(c.ref) && !done.has(c.ref)).length;

  return (
    <div class="board-view" ref={host} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {artSrc && <canvas ref={canvas} class="bv-art" />}
      {model && <canvas ref={gl3d} class="bv-art bv-3d" />}
      <svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet">
        {art && !artSrc && <rect x={bounds[0]} y={bounds[1]} width={bounds[2] - bounds[0]} height={bounds[3] - bounds[1]} rx={1} style={{ fill: MASK_COLORS[color].mask }} />}
        {artUrl ? (
          <>{comps.some((c) => highlight.has(c.ref)) && <rect class="bv-dim" x={bounds[0] - 1} y={bounds[1] - 1} width={bounds[2] - bounds[0] + 2} height={bounds[3] - bounds[1] + 2} rx={1} />}</>
        ) : (
          <>
            <rect class="bv-board" x={bounds[0]} y={bounds[1]} width={bounds[2] - bounds[0]} height={bounds[3] - bounds[1]} style={{ fill: MASK_COLORS[color].mask }} />
            {board.outline?.map((poly, i) => (
              <polyline key={i} class="bv-outline" points={poly.map(([x, y]) => `${X(x)},${y}`).join(' ')} style={{ strokeWidth: vb.w * 0.003 }} />
            ))}
          </>
        )}
        {comps.map((c) => {
          const hl = highlight.has(c.ref);
          const ok = done.has(c.ref);
          const b = mirrorBox(compBox(c), X);
          const cls = `bv-comp${hl ? ' is-hl' : ''}${ok ? ' is-done' : ''}${artUrl ? ' on-art' : ''}`;
          // 真实板图上：普通器件只留透明点击区，高亮/已焊的才画焊盘
          const pads = !artUrl || hl || ok;
          const m = artUrl ? Math.max(0.25, vb.w * 0.002) : 0;
          return (
            <g
              key={c.ref}
              class={cls}
              onClick={(e) => {
                e.stopPropagation();
                if (!moved.current) onPick?.(c.ref);
              }}
            >
              <title>{[c.ref, c.value, c.footprint].filter(Boolean).join('  ')}</title>
              <rect class="bv-body" x={b[0] - m} y={b[1] - m} width={b[2] - b[0] + 2 * m} height={b[3] - b[1] + 2 * m} rx={artUrl ? m : 0} style={{ strokeWidth: vb.w * (hl ? (artUrl ? 0.0035 : 0.004) : 0.0015) }} />
              {pads && c.pads?.map((p, i) => <PadShape key={i} p={p} X={X} mirror={mirror} />)}
            </g>
          );
        })}
        {placeLabels(
          comps.filter((c) => highlight.has(c.ref)).map((c) => ({ c, b: mirrorBox(compBox(c), X), text: (done.has(c.ref) ? '✓' : '') + c.ref })),
          font,
        ).map(({ c, text, x, y }) => (
          <text key={c.ref} class={`bv-label${done.has(c.ref) ? ' is-done' : ''}`} x={x} y={y} font-size={font}>
            {text}
          </text>
        ))}
      </svg>
      <div class="bv-side">{mirror ? t('底面（翻过来看）') : t('顶面')}</div>
      {otherSide > 0 && <div class="bv-other">{t('另一面还有 {n} 个', { n: otherSide })}</div>}
      <div class="view-tools">
        <button onClick={() => zoomAt(host.current!.getBoundingClientRect().left + host.current!.clientWidth / 2, host.current!.getBoundingClientRect().top + host.current!.clientHeight / 2, 1.4)} title={t('放大')}>
          <Icon name="plus" />
        </button>
        <button onClick={() => zoomAt(host.current!.getBoundingClientRect().left + host.current!.clientWidth / 2, host.current!.getBoundingClientRect().top + host.current!.clientHeight / 2, 1 / 1.4)} title={t('缩小')}>
          <Icon name="minus" />
        </button>
        <button onClick={fit} title={t('看全板')}>
          <Icon name="fit" />
        </button>
      </div>
    </div>
  );
}

interface ArtSource {
  /** 矢量原图（固有尺寸 w×h 像素） */
  img: HTMLImageElement;
  w: number;
  h: number;
  /** 预渲染位图，拖动缩放时用 */
  base: HTMLCanvasElement;
}

/**
 * 板图 SVG → 已解码的图片 + 整板位图（最长边 4096px）。
 * 这一步很重（1MB 的 SVG 解码、再画成 4096px 位图，几百毫秒），按板图对象 + 面 + 颜色缓存：
 * 切页面、扫码焊接 / 照片找料来回切时板图组件重新挂上，直接拿现成的，不再重做。板图换了，旧的跟着被回收。
 */
const artCache = new WeakMap<BoardArt, Map<string, { ready: Promise<ArtSource | null>; value?: ArtSource | null }>>();

function artEntry(art: BoardArt, side: 'top' | 'bottom', color: MaskColor) {
  let m = artCache.get(art);
  if (!m) artCache.set(art, (m = new Map()));
  const key = side + '|' + color;
  let e = m.get(key);
  if (e) return e;
  // 给根节点写上固有尺寸（10 px/mm），drawImage 的源坐标就按这个算
  const [, , vw, vh] = art.viewBox;
  const w = Math.round(vw * 10);
  const h = Math.round(vh * 10);
  const svgText = recolorArt(art[side], color).replace(/^<svg /, `<svg width="${w}" height="${h}" preserveAspectRatio="none" `);
  // 图片在缓存里会一直拿来画（放大时补清晰的那张），网址不回收；板图对象没了它跟着一起被回收
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  const img = new Image();
  img.src = url;
  const entry: { ready: Promise<ArtSource | null>; value?: ArtSource | null } = {
    ready: img
      .decode()
      .then(() => {
        const s = 4096 / Math.max(w, h);
        const base = document.createElement('canvas');
        base.width = Math.round(w * s);
        base.height = Math.round(h * s);
        base.getContext('2d')!.drawImage(img, 0, 0, base.width, base.height);
        return (entry.value = { img, w, h, base });
      })
      .catch(() => (entry.value = null)),
  };
  m.set(key, entry);
  return entry;
}

/** 板子一导入就在空闲时把板图准备好（扫码焊接、核对匹配用的蓝色阻焊、顶面），第一次打开那页也不用等 */
export function warmBoardArt(art: BoardArt | null | undefined) {
  if (!art) return;
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  const go = () => void artEntry(art, 'top', 'blue');
  if (idle) idle(go, { timeout: 2000 });
  else setTimeout(go, 300);
}

/** 板图 SVG → 已解码的图片 + 整板位图；有缓存直接用（第一帧就画出来），换面/换板图时重建 */
function useArtSource(art: BoardArt | null | undefined, side: 'top' | 'bottom', color: MaskColor): ArtSource | null {
  const [src, setSrc] = useState<ArtSource | null>(() => (art ? (artEntry(art, side, color).value ?? null) : null));
  const shown = useRef<{ art: unknown; side: string } | null>(null);
  useEffect(() => {
    const e = art ? artEntry(art, side, color) : null;
    // 只换颜色时先留着旧图，新图好了再替换；换板图或换面才清掉
    if (!e?.value && (!shown.current || shown.current.art !== art || shown.current.side !== side)) setSrc(null);
    shown.current = { art, side };
    if (!e) return;
    if (e.value !== undefined) return void setSrc(e.value);
    let alive = true;
    void e.ready.then((v) => alive && setSrc(v));
    return () => {
      alive = false;
    };
  }, [art, side, color]);
  return src;
}

function PadShape({ p, X, mirror }: { p: Pad; X: (x: number) => number; mirror: boolean }) {
  const w = p.w ?? 0.6;
  const h = p.h ?? w;
  // KiCad 角度逆时针为正；SVG 里 Y 向下，rotate 顺时针为正，所以取反；镜像后方向再反一次
  const rot = (mirror ? 1 : -1) * (p.rotation ?? 0);
  const t = `translate(${X(p.x)} ${p.y}) rotate(${rot})`;
  if (p.shape === 'circle') return <circle class="bv-pad" transform={t} r={w / 2} />;
  const rx = p.shape === 'oval' ? Math.min(w, h) / 2 : p.shape === 'roundrect' ? Math.min(w, h) * 0.25 : 0;
  return <rect class="bv-pad" transform={t} x={-w / 2} y={-h / 2} width={w} height={h} rx={rx} />;
}

function compBox(c: Component): Box {
  if (c.bbox) return c.bbox;
  if (c.pads?.length) {
    const xs = c.pads.flatMap((p) => [p.x - (p.w ?? 0.5) / 2, p.x + (p.w ?? 0.5) / 2]);
    const ys = c.pads.flatMap((p) => [p.y - (p.h ?? 0.5) / 2, p.y + (p.h ?? 0.5) / 2]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  return [c.x - 0.5, c.y - 0.5, c.x + 0.5, c.y + 0.5];
}

/**
 * 位号标签摆放：依次试上、下、右、左，避开已放的标签和高亮器件本身；都挡住就选挡得最少的。
 * 返回文字基线位置（text-anchor: middle）。
 */
/**
 * 位号标签放在器件旁边（上、下、右、左、四角里挑不压别的器件的位置）。
 * 挤在一起的放不下时不画（叠在一起谁也看不清）：器件本身仍然标红，放大后自然有地方放标签。
 */
function placeLabels<T extends { b: Box; text: string }>(items: T[], font: number): (T & { x: number; y: number })[] {
  const gap = font * 0.25;
  const bodies: Box[] = items.map((i) => i.b);
  const labels: Box[] = [];
  const area = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  // 从上到下、从左到右放
  const order = [...items].sort((p, q) => p.b[1] - q.b[1] || p.b[0] - q.b[0]);
  const out: (T & { x: number; y: number })[] = [];
  for (const it of order) {
    const w = font * 0.62 * it.text.length;
    const h = font * 0.9;
    const [x0, y0, x1, y1] = it.b;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const cands: Box[] = [
      [cx - w / 2, y0 - gap - h, cx + w / 2, y0 - gap],
      [cx - w / 2, y1 + gap, cx + w / 2, y1 + gap + h],
      [x1 + gap, cy - h / 2, x1 + gap + w, cy + h / 2],
      [x0 - gap - w, cy - h / 2, x0 - gap, cy + h / 2],
      [x1 + gap, y0 - gap - h, x1 + gap + w, y0 - gap],
      [x0 - gap - w, y0 - gap - h, x0 - gap, y0 - gap],
      [x1 + gap, y1 + gap, x1 + gap + w, y1 + gap + h],
      [x0 - gap - w, y1 + gap, x0 - gap, y1 + gap + h],
    ];
    let best: Box | null = null;
    let bestCost = Infinity;
    for (const c of cands) {
      // 压住别的标签不行；压住器件尽量少
      if (labels.some((t) => area(c, t) > 0)) continue;
      const cost = bodies.reduce((s, t) => s + area(c, t), 0);
      if (cost < bestCost - 1e-9) ((best = c), (bestCost = cost));
      if (cost === 0) break;
    }
    if (!best) continue;
    labels.push(best);
    out.push({ ...it, x: (best[0] + best[2]) / 2, y: best[3] - h * 0.12 });
  }
  return out;
}

const mirrorBox = (b: Box, X: (x: number) => number): Box => {
  const a = X(b[0]);
  const c = X(b[2]);
  return [Math.min(a, c), b[1], Math.max(a, c), b[3]];
};

const unionBox = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** 板子范围：有板框用板框，否则用全部器件 */
function boardBounds(board: Board): Box {
  const pts = board.outline?.flat() ?? [];
  if (pts.length) {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (board.size) return [0, 0, board.size.w, board.size.h];
  return board.components.map(compBox).reduce(unionBox, [Infinity, Infinity, -Infinity, -Infinity] as Box);
}
