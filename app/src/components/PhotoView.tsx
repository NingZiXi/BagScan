import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Bag, Box, Photo } from '@schema/types';
import { Icon } from './Icon';
import { t } from '../lib/i18n';

interface Props {
  photo: Photo;
  url: string;
  bags: Bag[];
  selected?: string | null;
  /** 高亮（例如搜索命中）的料袋 id */
  highlight?: Set<string>;
  onSelect?: (id: string) => void;
  /** 拖框模式：单指/鼠标拖动画矩形而不是平移 */
  /** 框选模式：'new' 框一个新的漏扫标签，'rebox' 重画选中那袋的框 */
  drawing?: boolean | 'new' | 'rebox';
  onDraw?: (box: Box) => void;
  /** 框上的文字，默认显示 C 编号（取料模式里显示位号） */
  labels?: Record<string, string>;
  /** 已完成（已取）的料袋：变暗并打勾 */
  done?: Set<string>;
  /** 定位到但读不出的标签框：橙色虚线，点击回调（补录） */
  unread?: Box[];
  onUnread?: (box: Box) => void;
}

interface View {
  s: number;
  x: number;
  y: number;
}

/** 照片查看器：滚轮/双指缩放、拖动平移，料袋框叠加在照片坐标系上。 */
export function PhotoView({ photo, url, bags, selected, highlight, onSelect, drawing, onDraw, labels, done, unread, onUnread }: Props) {
  const [draft, setDraft] = useState<Box | null>(null);
  const drawStart = useRef<[number, number] | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const fit = () => {
    const el = host.current;
    if (!el) return;
    const s = Math.min(el.clientWidth / photo.width, el.clientHeight / photo.height);
    setView({ s, x: (el.clientWidth - photo.width * s) / 2, y: (el.clientHeight - photo.height * s) / 2 });
  };

  useLayoutEffect(fit, [photo.id, photo.width, photo.height]);

  const focus = (b: Box) => {
    const el = host.current;
    if (!el) return;
    const bw = b[2] - b[0];
    const bh = b[3] - b[1];
    const s = Math.min(el.clientWidth / (bw * 3.5), el.clientHeight / (bh * 3.5), 2);
    setView({ s, x: el.clientWidth / 2 - ((b[0] + b[2]) / 2) * s, y: el.clientHeight / 2 - ((b[1] + b[3]) / 2) * s });
  };

  // 选中料袋时先看全图（框高亮、其余变暗），方便从整体里找；在照片上点框才放大到那袋
  const zoomed = useRef(false);
  const zoomNext = useRef(false);
  useEffect(() => {
    const b = bags.find((x) => x.id === selected);
    zoomed.current = !!b && zoomNext.current;
    zoomNext.current = false;
    // 等布局稳定（刚从其他页切过来时容器尺寸可能还没定）
    const id = requestAnimationFrame(() => requestAnimationFrame(() => (b && zoomed.current ? focus(b.box) : fit())));
    return () => cancelAnimationFrame(id);
  }, [selected, photo.id]);

  // 容器尺寸变化（窗口缩放、手机旋转）后：放大看某袋就重新对准它，否则适应窗口
  const refit = useRef(() => {});
  refit.current = () => {
    const b = bags.find((x) => x.id === selected);
    if (b && zoomed.current) focus(b.box);
    else fit();
  };
  useEffect(() => {
    const el = host.current!;
    let w = el.clientWidth;
    let h = el.clientHeight;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w && el.clientHeight === h) return;
      w = el.clientWidth;
      h = el.clientHeight;
      refit.current();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 滚轮缩放（以鼠标位置为中心）
  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomAt = (px: number, py: number, k: number) => {
    const v = viewRef.current;
    const s = Math.max(0.02, Math.min(8, v.s * k));
    const kk = s / v.s;
    setView({ s, x: px - (px - v.x) * kk, y: py - (py - v.y) * kk });
  };

  // 拖动 + 双指缩放
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const toPhoto = (cx: number, cy: number): [number, number] => {
    const r = host.current!.getBoundingClientRect();
    const v = viewRef.current;
    const x = (cx - r.left - v.x) / v.s;
    const y = (cy - r.top - v.y) / v.s;
    return [Math.max(0, Math.min(photo.width, x)), Math.max(0, Math.min(photo.height, y))];
  };
  const onDown = (e: PointerEvent) => {
    // 不在按下时捕获指针：捕获后 click 会落到容器上，点不中料袋框。真正拖动时再捕获（见 onMove）
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (drawing && pointers.current.size === 1) {
      drawStart.current = toPhoto(e.clientX, e.clientY);
      setDraft(null);
    } else {
      drawStart.current = null;
      setDraft(null);
    }
  };
  const onMove = (e: PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    const el = e.currentTarget as HTMLElement;
    if (!el.hasPointerCapture(e.pointerId) && Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) > 2) el.setPointerCapture(e.pointerId);
    if (ps.size === 1 && drawStart.current) {
      const [x0, y0] = drawStart.current;
      const [x1, y1] = toPhoto(cur.x, cur.y);
      setDraft([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]);
      moved.current = true;
    } else if (ps.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved.current = true;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const r = host.current!.getBoundingClientRect();
      if (d0 > 0) zoomAt((cur.x + other.x) / 2 - r.left, (cur.y + other.y) / 2 - r.top, d1 / d0);
      moved.current = true;
    }
    ps.set(e.pointerId, cur);
  };
  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (drawStart.current && draft) {
      // 太小的框当误触（屏幕上不到 12px）
      const minPx = 12 / viewRef.current.s;
      if (draft[2] - draft[0] > minPx && draft[3] - draft[1] > minPx) onDraw?.(draft.map(Math.round) as Box);
    }
    drawStart.current = null;
    setDraft(null);
  };

  const stroke = Math.max(2, 3 / view.s);

  return (
    <div class={`photo-view${drawing ? ' is-drawing' : ''}${selected && bags.some((b) => b.id === selected) ? ' has-selection' : ''}`} ref={host} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div
        class="photo-layer"
        style={{
          width: `${photo.width}px`,
          height: `${photo.height}px`,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
        }}
      >
        <img src={url} width={photo.width} height={photo.height} draggable={false} alt={photo.name ?? photo.id} />
        {bags.map((b) => {
          const cls = ['bag-box', b.id === selected ? 'is-selected' : '', highlight?.has(b.id) ? 'is-hit' : '', b.source === 'manual' ? 'is-manual' : '', done?.has(b.id) ? 'is-done' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={b.id}
              class={cls}
              style={{
                left: `${b.box[0]}px`,
                top: `${b.box[1]}px`,
                width: `${b.box[2] - b.box[0]}px`,
                height: `${b.box[3] - b.box[1]}px`,
                borderWidth: `${stroke}px`,
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (moved.current) return;
                // 点框 = 放大到这袋；已选中的再点一次直接放大
                if (b.id === selected) {
                  zoomed.current = true;
                  focus(b.box);
                } else {
                  zoomNext.current = true;
                  onSelect?.(b.id);
                }
              }}
            >
              <span class="bag-tag" style={{ fontSize: `${Math.max(14, 13 / view.s)}px` }}>
                {done?.has(b.id) ? '✓ ' : ''}
                {labels?.[b.id] ?? b.lcsc}
              </span>
            </div>
          );
        })}
        {unread?.map((u, i) => (
          <div
            key={`u${i}`}
            class="bag-box is-unread"
            title={t('这里有标签但二维码没读出来，点击补录；认错了的可以在补录里删掉这个框')}
            style={{ left: `${u[0]}px`, top: `${u[1]}px`, width: `${u[2] - u[0]}px`, height: `${u[3] - u[1]}px`, borderWidth: `${stroke}px` }}
            onClick={(e) => {
              e.stopPropagation();
              if (!moved.current && !drawing) onUnread?.(u);
            }}
          >
            <span class="bag-tag" style={{ fontSize: `${Math.max(14, 13 / view.s)}px` }}>
              {t('未读出')}
            </span>
          </div>
        ))}
        {draft && (
          <div
            class="bag-box is-draft"
            style={{
              left: `${draft[0]}px`,
              top: `${draft[1]}px`,
              width: `${draft[2] - draft[0]}px`,
              height: `${draft[3] - draft[1]}px`,
              borderWidth: `${stroke}px`,
            }}
          />
        )}
      </div>
      {drawing && <div class="draw-hint">{drawing === 'rebox' ? t('拖一个新框，替换这袋原来的框（Esc 取消）') : t('在照片上拖出一个框，圈住漏扫的标签（Esc 取消）')}</div>}
      <div class="view-tools">
        <button onClick={() => zoomAt(host.current!.clientWidth / 2, host.current!.clientHeight / 2, 1.4)} title={t('放大')}>
          <Icon name="plus" />
        </button>
        <button onClick={() => zoomAt(host.current!.clientWidth / 2, host.current!.clientHeight / 2, 1 / 1.4)} title={t('缩小')}>
          <Icon name="minus" />
        </button>
        <button
          onClick={() => {
            zoomed.current = false;
            fit();
          }}
          title={t('看全图')}
        >
          <Icon name="fit" />
        </button>
      </div>
    </div>
  );
}
