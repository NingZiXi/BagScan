import { useEffect, useRef, useState } from 'preact/hooks';
import { phoneState, retry, sendFailText, sendOp, type LanPreview, type PickState, type ReviewGroup } from '../lib/lan';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { PhotoLocator, PhotoViewer } from './PhotoLocator';

interface Props {
  k: string;
  previews: Record<string, LanPreview>;
  onNeedPreviews: () => void;
  /** 从哪一组开始（核对页点哪组开哪组） */
  startKey?: string;
  onClose: () => void;
}

/**
 * 手机上的“待确认”：自动匹配拿不准的位号，一组一页——上面写板子要什么，
 * 下面列候选料袋，点哪袋就在照片上框出哪袋，拿起来看一眼再点“用这袋”或“没有这料”。决定记到电脑的核对匹配里。
 */
export function ReviewSheet({ k, previews, onNeedPreviews, startKey, onClose }: Props) {
  const [st, setSt] = useState<PickState | null>(null);
  /** 已经点过、还没等到电脑推新状态的组 */
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [zoom, setZoom] = useState(false);
  const [count, setCount] = useState(0);
  /** 刚确认的那组：5 秒内可以撤销 */
  const [undo, setUndo] = useState<{ text: string; refs: string[]; key: string } | null>(null);
  /** 换到另一组的时间：刚换过来的一小会儿内不响应“用这袋”，免得连点两下把下一组也确认了 */
  const flipAt = useRef(0);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const s = await phoneState<PickState>(k, 'pick');
        if (!stop) setSt(s);
      } catch {
        /* 下次再试 */
      }
      if (!stop) setTimeout(tick, 1500);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [k]);

  // 电脑已经不再列出的组，本地就不用记着了
  useEffect(() => {
    if (!st) return;
    const keys = new Set((st.reviews ?? []).map((g) => g.key));
    setDecided((d) => (d.size ? new Set([...d].filter((x) => keys.has(x))) : d));
  }, [st?.rev]);

  const groups: ReviewGroup[] = (st?.reviews ?? []).filter((g) => !decided.has(g.key));
  // 第一次拿到清单：跳到指定的那组
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !st) return;
    started.current = true;
    const i = startKey ? groups.findIndex((g) => g.key === startKey) : -1;
    if (i > 0) setIdx(i);
  }, [st]);
  const cur = Math.min(idx, Math.max(0, groups.length - 1));
  const g = groups[cur] as ReviewGroup | undefined;
  const ci = g ? Math.min(sel[g.key] ?? 0, g.cands.length - 1) : 0;
  const c = g?.cands[ci];
  const pv = c?.photo ? previews[c.photo] : undefined;

  useEffect(() => {
    if (c?.photo && !previews[c.photo]) onNeedPreviews();
  }, [c?.photo, !!pv]);
  useEffect(() => setZoom(false), [g?.key, ci]);
  useEffect(() => {
    flipAt.current = Date.now();
  }, [g?.key]);
  useEffect(() => {
    if (!undo) return;
    const tm = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(tm);
  }, [undo]);
  const undoLast = () => {
    if (!undo) return;
    const u = undo;
    setUndo(null);
    retry(() => sendOp(k, { op: 'unmatch', refs: u.refs }))
      .then(() => {
        setDecided((d) => {
          const n = new Set(d);
          n.delete(u.key);
          return n;
        });
        setCount((n) => Math.max(0, n - 1));
        const i = (st?.reviews ?? []).filter((x) => x.key === u.key || !decided.has(x.key)).findIndex((x) => x.key === u.key);
        if (i >= 0) setIdx(i);
      })
      .catch((e) => setSendErr(sendFailText(e)));
  };

  const decide = (bag: string) => {
    if (!g || Date.now() - flipAt.current < 800) return;
    const refs = g.refs.map((r) => r.ref);
    const key = g.key;
    setSendErr(null);
    retry(() => sendOp(k, { op: 'match', items: [bag ? { refs, bag, substitute: c?.substitute, note: c?.reason } : { refs, bag: '' }] })).catch((e) => {
      // 没发出去：这组放回列表
      setDecided((d) => {
        const n = new Set(d);
        n.delete(key);
        return n;
      });
      setCount((n) => Math.max(0, n - 1));
      setUndo(null);
      setSendErr(sendFailText(e));
    });
    navigator.vibrate?.(40);
    setUndo({ text: bag ? t('{refs} 用 {bag}', { refs: refs.join(' '), bag: c?.lcsc ?? t('这袋') }) : t('{refs} 标成缺料', { refs: refs.join(' ') }), refs, key });
    setDecided((d) => new Set(d).add(g.key));
    setCount((n) => n + 1);
    // 当前这组从列表里拿掉，后面的顶上来；最后一组就退回前一组
    if (cur >= groups.length - 1) setIdx(Math.max(0, cur - 1));
  };

  const need = g?.refs.length ?? 0;
  const short = c?.qty !== undefined && c.qty < need;

  return (
    <div class="ts rv">
      {undo && !sendErr && (
        <div class="m-undo" role="status">
          <span>{undo.text}</span>
          <button onClick={undoLast}>{t('撤销')}</button>
        </div>
      )}
      {sendErr && (
        <button type="button" class="m-toast" onClick={() => setSendErr(null)}>
          {sendErr}
        </button>
      )}
      <header class="ts-head">
        <div class="ts-t">
          <span>{t('待确认')}{groups.length ? ' · ' + t('第 {i} / {total} 组', { i: cur + 1, total: groups.length }) : ''}</span>
          <b>{g ? g.title : st ? t('都处理完了') : t('正在读取')}</b>
        </div>
        <button class="ts-x" onClick={onClose} aria-label={t('关闭')}>
          <Icon name="x" size={20} />
        </button>
      </header>

      <div class="ts-body">
        {!st ? (
          <div class="so-idle">
            <Icon name="refresh" size={32} class="spin" />
            <span>{t('正在从电脑取待确认的位号…')}</span>
          </div>
        ) : !g ? (
          <div class="so-idle">
            <Icon name="check" size={40} />
            <b>{t('待确认都处理完了')}</b>
            <span>{count ? t('这次确认了 {n} 组，已经记到电脑的“核对匹配”里，取料单也跟着更新了', { n: count }) : t('自动匹配拿不准的位号会列在这里')}</span>
          </div>
        ) : (
          <>
            <section class="rv-need">
              <span class="rv-lab">{t('板子要的')}</span>
              <b>{g.title}</b>
              {g.part && <code>{g.part}</code>}
              <div class="rv-refs">
                {g.refs.map((r) => (
                  <span key={r.ref} class={r.layer === 'bottom' ? 'is-bottom' : ''} title={r.layer === 'bottom' ? t('底面') : t('顶面')}>
                    {r.ref}
                  </span>
                ))}
                <small>{t('共 {n} 个', { n: need })}{g.refs.some((r) => r.layer === 'bottom') ? t('，虚线框在底面') : ''}</small>
              </div>
            </section>

            <div class="m-task-map">
              {c?.photo ? (
                pv ? (
                  <PhotoLocator preview={pv} box={c.box} onClick={() => setZoom(true)} />
                ) : (
                  <div class="pk-wait">{t('正在取照片…')}</div>
                )
              ) : (
                <div class="pk-wait">{t('这袋没有照片（手动添加的）')}</div>
              )}
              {pv && (
                <button class="m-task-zoom" onClick={() => setZoom(true)} aria-label={t('放大看')}>
                  <Icon name="search" size={15} />
                </button>
              )}
            </div>

            <span class="rv-lab">{g.cands.length > 1 ? t('候选料袋（{n}），点一袋看它在哪', { n: g.cands.length }) : t('候选料袋')}</span>
            <ul class="rv-cands">
              {g.cands.map((x, i) => (
                <li key={x.bag}>
                  <button class={`rv-cand${i === ci ? ' is-on' : ''}`} onClick={() => setSel((s) => ({ ...s, [g.key]: i }))}>
                    <span class="rv-dot" />
                    <span class="rv-ct">
                      <b>
                        {x.lcsc && <code>{x.lcsc}</code>}
                        {x.spec ?? x.mpn ?? t('料袋')}
                      </b>
                      <small>
                        {x.substitute && <em>{t('替代')}</em>}
                        {x.reason}
                      </small>
                      {x.qty !== undefined && <small class={x.qty < need ? 'is-short' : ''}>{t('袋内 {qty}，要 {need}', { qty: x.qty, need })}{x.qty < need ? t('，不够') : ''}</small>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button class="ghost rv-miss" onClick={() => decide('')}>
              {t('都不对，标成缺料')}
            </button>
          </>
        )}
      </div>

      {g && c && (
        <footer class="ts-foot pk-foot">
          <button class="pk-nav" disabled={cur <= 0} onClick={() => setIdx(cur - 1)} aria-label={t('上一组')}>
            <Icon name="next" size={18} class="flip" />
          </button>
          <button class="primary" onClick={() => decide(c.bag)}>
            <Icon name="check" size={18} /> {t('用这袋')}{c.lcsc ? ` ${c.lcsc}` : ''}
            {short ? t('（不够）') : ''}
          </button>
          <button class="pk-nav" disabled={cur >= groups.length - 1} onClick={() => setIdx(cur + 1)} aria-label={t('下一组')}>
            <Icon name="next" size={18} />
          </button>
        </footer>
      )}
      {!g && st && (
        <footer class="ts-foot rv-foot">
          <button class="primary" onClick={onClose}>
            {t('回到首页')}
          </button>
        </footer>
      )}

      {zoom && pv && <PhotoViewer preview={pv} box={c?.box} title={c?.lcsc ?? c?.spec} onClose={() => setZoom(false)} />}
    </div>
  );
}
