import { useEffect, useRef, useState } from 'preact/hooks';
import type { LanPreview } from '../lib/lan';
import { Icon } from './Icon';
import { t } from '../lib/i18n';

type Box = [number, number, number, number];

/** 整张照片 + 已识别料袋的细框 + 要找的那袋（红色闪烁框）。坐标都是 0–1。 */
export function PhotoLocator({ preview, box, labels = false, onClick }: { preview: LanPreview; box?: Box; labels?: boolean; onClick?: () => void }) {
  return (
    <div class={`ploc ${onClick ? 'is-click' : ''}`} style={{ aspectRatio: `${preview.w} / ${preview.h}` }} onClick={onClick}>
      <img src={preview.url} alt="" draggable={false} />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
        {preview.bags.map((b, i) => (
          <rect
            key={i}
            class="ploc-bag"
            x={b.box[0] * 1000}
            y={b.box[1] * 1000}
            width={(b.box[2] - b.box[0]) * 1000}
            height={(b.box[3] - b.box[1]) * 1000}
            vector-effect="non-scaling-stroke"
          />
        ))}
        {box && (
          <>
            <rect
              class="ploc-halo"
              x={box[0] * 1000}
              y={box[1] * 1000}
              width={(box[2] - box[0]) * 1000}
              height={(box[3] - box[1]) * 1000}
              vector-effect="non-scaling-stroke"
            />
            <rect
              class="ploc-hit"
              x={box[0] * 1000}
              y={box[1] * 1000}
              width={(box[2] - box[0]) * 1000}
              height={(box[3] - box[1]) * 1000}
              vector-effect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {labels &&
        preview.bags.map((b, i) => (
          <span
            key={i}
            class="ploc-label"
            style={{
              left: `${((b.box[0] + b.box[2]) / 2) * 100}%`,
              top: `${b.box[1] * 100}%`,
            }}
          >
            {b.label}
          </span>
        ))}
      {box && (
        <span
          class="ploc-pin"
          style={{
            left: `${((box[0] + box[2]) / 2) * 100}%`,
            top: `${box[1] * 100}%`,
          }}
        />
      )}
    </div>
  );
}

const ZOOMS = [1, 2.5, 5];

/** 全屏看整张照片，可放大，自动把要找的那袋滚到中间 */
export function PhotoViewer({ preview, box, title, onClose }: { preview: LanPreview; box?: Box; title?: string; onClose: () => void }) {
  const [zi, setZi] = useState(box ? 1 : 0);
  const wrap = useRef<HTMLDivElement>(null);
  const zoom = ZOOMS[zi];

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const cx = box ? (box[0] + box[2]) / 2 : 0.5;
    const cy = box ? (box[1] + box[3]) / 2 : 0.5;
    requestAnimationFrame(() => {
      el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
    });
  }, [zi, box]);

  return (
    <div class="pview">
      <div class="pview-head">
        <div class="pview-t">
          <b>{title ?? preview.name}</b>
          <span>{t('{name} · 红框就是这袋', { name: preview.name })}</span>
        </div>
        <button class="icon-btn" aria-label={t('关闭')} onClick={onClose}>
          <Icon name="x" size={20} />
        </button>
      </div>
      <div class="pview-body" ref={wrap}>
        <div class="pview-inner" style={{ width: `${zoom * 100}%` }}>
          <PhotoLocator preview={preview} box={box} labels={zoom > 1} />
        </div>
      </div>
      <div class="pview-zoom">
        {ZOOMS.map((z, i) => (
          <button key={z} class={i === zi ? 'is-on' : ''} onClick={() => setZi(i)}>
            {z}×
          </button>
        ))}
      </div>
    </div>
  );
}
