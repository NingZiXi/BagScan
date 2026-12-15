import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Photo } from '@schema/types';
import { apply } from '../lib/geometry';
import { MIN_SHARED, planStitch, sharedCounts, type Link, type StitchPlan } from '../lib/stitch';
import { errText, t } from '../lib/i18n';
import { Icon } from './Icon';
import { Modal } from './Modal';

interface Props {
  photos: Photo[];
  /** 照片 id → 原图地址（缩略图、拼接预览用） */
  urls: Record<string, string>;
  /** 每张照片上认出了几袋 */
  bagCount: (photoId: string) => number;
  /** 正在做的事（识别定位点 / 生成全景），有值时按钮禁用 */
  busy: string | null;
  onEnsureCodes: (ids: string[]) => void;
  /** 按组拼接：每组拼成一张全景 */
  onRun: (groups: string[][]) => void;
  onClose: () => void;
}

type WithCodes = Photo & { codes: NonNullable<Photo['codes']> };
const hasCodes = (p: Photo): p is WithCodes => !!p.codes;

/** 组的颜色（卡片边框、角标、预览描边） */
const COLORS = ['#e8772e', '#2f80ed', '#16a34a', '#9b51e0', '#d6336c', '#0e9aa7'];
const color = (g: number) => COLORS[(g - 1) % COLORS.length];

/** 能通过共同二维码连起来的照片分成一组（两张以上的才算） */
export function autoGroups(ready: Pick<Photo, 'id'>[], links: Link[]): Record<string, number> {
  const out: Record<string, number> = {};
  let n = 0;
  for (const p of ready) {
    if (out[p.id] !== undefined) continue;
    const g = new Set([p.id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const l of links)
        if (g.has(l.a) !== g.has(l.b)) {
          g.add(l.a);
          g.add(l.b);
          grew = true;
        }
    }
    const id = g.size > 1 ? ++n : 0;
    for (const x of g) out[x] = id;
  }
  return out;
}

/** 去掉空出来的组号（2 组空了，3 组变成 2 组）；已有的组保持先后顺序，颜色不乱跳 */
export function renumber(grp: Record<string, number>, order: string[]): Record<string, number> {
  const ids = [...new Set(order.map((id) => grp[id] ?? 0).filter((g) => g > 0))].sort((a, b) => a - b);
  const map = new Map(ids.map((g, i) => [g, i + 1]));
  const out: Record<string, number> = {};
  for (const id of order) out[id] = map.get(grp[id] ?? 0) ?? 0;
  return out;
}

/**
 * 拼接照片：同一张桌面分几次拍的照片拼成一张全景。可以分几组，每组拼成一张。
 * 配准靠同时拍到的同一袋料的二维码。
 */
export function StitchDialog({ photos, urls, bagCount, busy, onEnsureCodes, onRun, onClose }: Props) {
  const ready = photos.filter(hasCodes);
  const missing = photos.filter((p) => !p.codes);
  const links = useMemo(() => sharedCounts(ready).filter((l) => l.shared >= MIN_SHARED), [photos]);
  // 手机传来的照片名字很长（一长串数字），说明里只留头尾
  const name = (id: string) => {
    const n = photos.find((p) => p.id === id)?.name ?? id;
    return n.length > 16 ? `${n.slice(0, 6)}…${n.slice(-6)}` : n;
  };
  const order = photos.map((p) => p.id);

  // 每张照片在第几组（0 = 不拼）；默认按共同二维码自动分组。
  // 用户动过分组之后，照片列表再变（手机后台上传、重新识别定位点）也不能改掉用户的选择：
  // 新出现的照片默认“不拼”，删掉的照片从组里去掉。
  const touched = useRef(false);
  const [grp, setGrp] = useState<Record<string, number>>(() => renumber(autoGroups(ready, links), order));
  useEffect(() => setGrp((s) => renumber(touched.current ? s : autoGroups(ready, links), order)), [links]);
  const used = [...new Set(order.map((id) => grp[id] ?? 0).filter((g) => g > 0))].sort((a, b) => a - b);
  const nextGroup = used.length + 1;

  const groups = useMemo(
    () =>
      used.map((g) => {
        const list = ready.filter((p) => grp[p.id] === g);
        let plan: StitchPlan | undefined;
        let error: string | undefined;
        if (list.length < 2) error = t('这组只有 1 张，再放 1 张进来才能拼');
        else
          try {
            plan = planStitch(list);
          } catch (e) {
            error = errText(e);
          }
        return { g, list, plan, error };
      }),
    [grp, photos],
  );
  const runnable = groups.filter((x) => x.plan);
  const blocked = groups.some((x) => x.error);
  const alone = (g: number) => g > 0 && groups.find((x) => x.g === g)?.list.length === 1;

  const setGroup = (id: string, g: number) => {
    touched.current = true;
    setGrp((s) => renumber({ ...s, [id]: g }, order));
  };

  return (
    <Modal
      title={t('拼接照片')}
      icon="stitch"
      class="stitch"
      onClose={busy ? undefined : onClose}
      actions={
        <>
          <span class="stitch-foot">{blocked ? t('有一组还拼不了，调整好再拼') : runnable.length ? t('拼好后每组的原照片会删掉、换成一张全景（不能撤销），料袋框自动换算过去') : t('选两张以上放进同一组')}</span>
          <button onClick={onClose} disabled={!!busy}>
            {t('关闭')}
          </button>
          <button class="primary" disabled={!runnable.length || blocked || !!busy} onClick={() => onRun(runnable.map((x) => x.list.map((p) => p.id)))}>
            {runnable.length > 1 ? t('拼接 {n} 组', { n: runnable.length }) : runnable.length ? t('拼接 {n} 张', { n: runnable[0].list.length }) : t('拼接')}
          </button>
        </>
      }
    >
      <p class="hint">
        {t('同一张桌面分几次拍的照片可以拼成一张全景，并自动转正。两张照片之间至少要有 {n} 袋料的标签同时拍到，靠这些二维码对齐。', { n: MIN_SHARED })}
        {t('不是同一张桌面的照片分到不同组，每组拼成一张；不想拼的选“不拼”。')}
      </p>

      {missing.length > 0 && (
        <div class="notice">
          {t('{n} 张照片是旧版本添加的，没有记录二维码位置，需要重新识别一次（每张约 20 秒；已有料袋不变，新找到的会补进库）。', { n: missing.length })}
          <button onClick={() => onEnsureCodes(missing.map((p) => p.id))} disabled={!!busy}>
            {t('重新识别定位点')}
          </button>
        </div>
      )}

      <ul class="stitch-grid">
        {photos.map((p) => {
          const g = grp[p.id] ?? 0;
          const mine = links.filter((l) => l.a === p.id || l.b === p.id);
          return (
            <li key={p.id} class={g ? 'in-group' : ''} style={g ? { '--g': color(g) } : undefined}>
              <div class="sg-thumb">
                {urls[p.id] ? <img src={urls[p.id]} alt="" loading="lazy" /> : <Icon name="photo" size={22} />}
                {g > 0 && <i class="sg-badge">{g}</i>}
              </div>
              <div class="sg-meta">
                <b title={p.name}>{p.name ?? p.id}</b>
                <span>{t('{n} 袋', { n: bagCount(p.id) })}</span>
              </div>
              <span class="sg-links">
                {!p.codes
                  ? t('没有记录定位点，先重新识别')
                  : mine.length
                    ? mine.map((l) => t('和“{name}”有 {n} 袋相同', { name: name(l.a === p.id ? l.b : l.a), n: l.shared })).join(t('；'))
                    : t('和其他照片没有相同的料袋，拼不上')}
              </span>
              <div class="sg-pick" role="group" aria-label={t('分到哪一组')}>
                <button class={g === 0 ? 'is-on' : ''} disabled={!!busy} onClick={() => setGroup(p.id, 0)}>
                  {t('不拼')}
                </button>
                {used.map((x) => (
                  <button key={x} class={g === x ? 'is-on' : ''} style={{ '--g': color(x) }} disabled={!p.codes || !!busy} onClick={() => setGroup(p.id, x)}>
                    {t('{x} 组', { x })}
                  </button>
                ))}
                <button class="sg-new" disabled={!p.codes || !!busy || alone(g)} onClick={() => setGroup(p.id, nextGroup)} title={t('新建一组，把这张放进去')}>
                  + {t('新组')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {groups.length > 0 && (
        <div class="stitch-groups">
          {groups.map(({ g, list, plan, error }) => (
            <section key={g} class="stitch-group" style={{ '--g': color(g) }}>
              <h4>
                <i class="sg-badge">{g}</i> {t('第 {g} 组', { g })} · {t('{n} 张', { n: list.length })}
                {plan && (
                  <small>
                    {t('拼出来约 {w}×{h} 像素', { w: plan.width, h: plan.height })}
                    {plan.scale < 1 ? t('（缩小到 {pct}%）', { pct: Math.round(plan.scale * 100) }) : ''} ·{' '}
                    {t('对齐误差 {px} 像素', { px: Math.round(Math.max(...plan.links.map((l) => l.rms ?? 0))) })}
                  </small>
                )}
              </h4>
              {plan ? (
                <>
                  <GroupPreview plan={plan} photos={list} urls={urls} color={color(g)} />
                  {plan.links.some((l) => (l.rms ?? 0) > 20) && <p class="msg is-warn">{t('对齐误差偏大，接缝处可能错位。可以去掉一张试试。')}</p>}
                </>
              ) : (
                <p class="msg is-err">{error}</p>
              )}
            </section>
          ))}
        </div>
      )}
      {busy && <p class="msg">{busy}</p>}
    </Modal>
  );
}

/** 一组拼出来大概的样子：照片按配准结果摆好（预览只用仿射近似），描出每张的边 */
function GroupPreview({ plan, photos, urls, color }: { plan: StitchPlan; photos: WithCodes[]; urls: Record<string, string>; color: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const W = c.parentElement?.clientWidth || 600;
    const H = 220;
    const k = Math.min(W / plan.width, H / plan.height);
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(plan.width * k));
    const h = Math.max(1, Math.round(plan.height * k));
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let stop = false;
    const imgs = photos.map((p) => {
      const im = new Image();
      im.src = urls[p.id] ?? '';
      return im;
    });
    const s = k * dpr;
    const draw = () => {
      if (stop) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      photos.forEach((p, i) => {
        const M = plan.transforms[p.id];
        const p0 = apply(M, [0, 0]);
        const p1 = apply(M, [p.width, 0]);
        const p2 = apply(M, [0, p.height]);
        ctx.setTransform(((p1[0] - p0[0]) / p.width) * s, ((p1[1] - p0[1]) / p.width) * s, ((p2[0] - p0[0]) / p.height) * s, ((p2[1] - p0[1]) / p.height) * s, p0[0] * s, p0[1] * s);
        if (imgs[i].complete && imgs[i].naturalWidth) ctx.drawImage(imgs[i], 0, 0, p.width, p.height);
      });
      // 每张照片的边框画在最上面，看得出哪里重叠
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 * dpr;
      for (const p of photos) {
        const M = plan.transforms[p.id];
        const q = [apply(M, [0, 0]), apply(M, [p.width, 0]), apply(M, [p.width, p.height]), apply(M, [0, p.height])];
        ctx.beginPath();
        q.forEach(([x, y], j) => (j ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
        ctx.closePath();
        ctx.stroke();
      }
    };
    draw();
    imgs.forEach((im) => (im.onload = draw));
    return () => {
      stop = true;
    };
  }, [plan, photos, urls]);
  return (
    <div class="sg-preview">
      <canvas ref={cv} />
    </div>
  );
}
