import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Photo } from '@schema/types';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { Modal, topModal } from './Modal';

interface Props {
  photos: Photo[];
  /** 照片 id → 原图地址 */
  urls: Record<string, string>;
  /** 正在看的那张 */
  current: string | null;
  /** 每张照片上认出了几袋 */
  bagCount: (photoId: string) => number;
  /** 正在做的事（识别、拼接、转正），有值时删除按钮禁用 */
  busy: string | null;
  /** 打开这张照片（关掉总览，回到大图） */
  onOpen: (id: string) => void;
  onRename: (p: Photo) => void;
  /** 删除这些照片（由外面确认）；返回 true 表示删掉了 */
  onDelete: (ids: string[]) => Promise<boolean>;
  onClose: () => void;
}

/**
 * 点选一张照片：普通点击切换这一张；按住 Shift 点，把上次点的那张到这张之间都设成和这张一样（选中或取消）。
 * 返回新的选中集合。
 */
export function clickSelect(sel: Set<string>, order: string[], id: string, shift: boolean, anchor: string | null): Set<string> {
  const out = new Set(sel);
  const on = !sel.has(id);
  const a = shift && anchor ? order.indexOf(anchor) : -1;
  const b = order.indexOf(id);
  if (a < 0 || b < 0) {
    if (on) out.add(id);
    else out.delete(id);
    return out;
  }
  for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) {
    if (on) out.add(x);
    else out.delete(x);
  }
  return out;
}

/** 照片总览：所有照片排成网格，可以多选后一起删除；拼接在照片栏的“拼接”里（自动分组） */
export function PhotoManager({ photos, urls, current, bagCount, busy, onOpen, onRename, onDelete, onClose }: Props) {
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const order = photos.map((p) => p.id);
  // 照片被删掉、拼接掉之后，选中里去掉已经不在的
  useEffect(() => setSel((s) => (s.size && [...s].some((id) => !order.includes(id)) ? new Set([...s].filter((id) => order.includes(id))) : s)), [photos]);

  const empty = useMemo(() => photos.filter((p) => !bagCount(p.id)).map((p) => p.id), [photos, bagCount]);
  const chosen = photos.filter((p) => sel.has(p.id));
  const bags = chosen.reduce((n, p) => n + bagCount(p.id), 0);
  const allOn = photos.length > 0 && sel.size === photos.length;

  const del = async () => {
    if (!chosen.length || busy) return;
    if (await onDelete(chosen.map((p) => p.id))) setSel(new Set());
  };

  // Ctrl+A 全选，Delete 删除选中的（输入框里不管）
  const delRef = useRef(del);
  delRef.current = del;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      // 上面弹着确认框、改名框时不管
      if (!topModal()?.classList.contains('photo-mgr')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSel(new Set(order));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        delRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photos]);

  const name = (p: Photo) => p.name ?? p.id;

  return (
    <Modal
      title={t('全部照片（{n} 张）', { n: photos.length })}
      icon="grid"
      class="photo-mgr"
      onClose={onClose}
      actions={
        <>
          <span class="pm-foot">
            {chosen.length ? (
              <>
                {t('选中 {n} 张', { n: chosen.length })}
                {bags ? t('，上面认出 {n} 袋料', { n: bags }) : ''}
              </>
            ) : (
              t('点照片选中，按住 Shift 连选；双击打开')
            )}
          </span>
          <button class="danger" onClick={del} disabled={!chosen.length || !!busy} title={t('删除选中的照片，连同从它们认出的料袋（Delete 键）')}>
            <Icon name="trash" /> {chosen.length ? t('删除 {n} 张', { n: chosen.length }) : t('删除')}
          </button>
        </>
      }
    >
      {photos.length ? (
        <>
          <div class="pm-bar">
            <label class="pm-all">
              <input type="checkbox" checked={allOn} ref={(el) => {
                  if (el) el.indeterminate = sel.size > 0 && !allOn;
                }} onChange={() => setSel(allOn ? new Set() : new Set(order))} />
              {t('全选')}
            </label>
            {empty.length > 0 && empty.length < photos.length && (
              <button class="ghost sm" onClick={() => setSel(new Set(empty))} title={t('一袋都没认出来的照片，多半是拍错了或者重复的')}>
                {t('选中没认出料袋的（{n}）', { n: empty.length })}
              </button>
            )}
            {sel.size > 0 && (
              <button class="ghost sm" onClick={() => setSel(new Set())}>
                {t('取消选择')}
              </button>
            )}
            {busy && (
              <span class="pm-busy">
                <Icon name="refresh" size={14} class="spin" /> {busy}
              </span>
            )}
          </div>
          <ul class="pm-grid">
            {photos.map((p) => {
              const n = bagCount(p.id);
              const on = sel.has(p.id);
              return (
                <li
                  key={p.id}
                  class={`${on ? 'is-on' : ''}${p.id === current ? ' is-current' : ''}`}
                  onClick={(e) => {
                    setSel((s) => clickSelect(s, order, p.id, e.shiftKey, anchor.current));
                    anchor.current = p.id;
                  }}
                  onDblClick={() => onOpen(p.id)}
                  title={t('{name}（双击打开）', { name: name(p) })}
                >
                  <div class="pm-thumb">
                    {urls[p.id] ? <img src={urls[p.id]} alt="" loading="lazy" decoding="async" draggable={false} /> : <Icon name="photo" size={28} />}
                    <span class="pm-check" aria-hidden="true">
                      {on && <Icon name="check" size={14} />}
                    </span>
                    {p.id === current && <span class="pm-tag">{t('正在看')}</span>}
                    <button
                      class="pm-open"
                      title={t('打开这张照片')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(p.id);
                      }}
                    >
                      <Icon name="fit" size={15} />
                    </button>
                  </div>
                  <div class="pm-meta">
                    <b>{name(p)}</b>
                    <button
                      class="ghost icon-btn sm"
                      title={t('改名')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRename(p);
                      }}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                  </div>
                  <div class={`pm-sub${n ? '' : ' is-none'}`}>
                    {n ? t('认出 {n} 袋', { n }) : t('没认出料袋')}
                    {!!p.unread?.length && <span class="warn"> · {t('{n} 个没读出', { n: p.unread.length })}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p class="hint">{t('照片都删掉了。点“添加照片”或用手机拍，重新建库。')}</p>
      )}
    </Modal>
  );
}
