import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Board, Inventory, Session } from '@schema/types';
import type { PickFocus } from '../lib/lan';
import type { BoardArt } from '../lib/boardArt';
import { bagSpec, matchBoard, pickList } from '../lib/match';
import { formatValue } from '../lib/parts';
import { orderPickLines, pickCsv } from '../lib/pick';
import { boardHost, locateTitle } from '../lib/host';
import { deferSkipped, filterSide, groupDone, groupSide, refsOnSide, solderGroups, type SideFilter, type SolderGroup } from '../lib/solder';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
import { saveBlob } from '../lib/saveFile';
import { PhotoView } from './PhotoView';
import { ask, toast } from './Dialogs';
import { t } from '../lib/i18n';

interface Props {
  inv: Inventory;
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  urls: Record<string, string>;
  onSession: (s: Session) => void;
  /** 去板子匹配页处理待确认/缺料 */
  onGoMatch: () => void;
  /** 正在焊哪组、只看哪面：和手机共用 */
  focus: PickFocus;
  onFocus: (key: string | null, side: SideFilter) => void;
  /** 手机连着：提示两边同步 */
  phoneOn?: boolean;
}

type Mode = 'pick' | 'solder';
type Layout = 'both' | 'photo' | 'board';

const STATUS_TEXT = { review: '待确认', missing: '缺料' } as const; // i18n-ignore
const pref = <T extends string>(k: string, def: T): T => (localStorage.getItem(`bagscan.${k}`) as T) || def;

/**
 * 取料焊接：一袋料一组（取料单顺序：按照片从上到下、从左到右），
 * 照片（料袋在哪）和板子（焊到哪）并排对照。
 * 取料进度存 session.picked（料袋 id），焊接进度存 session.soldered（位号）。
 */
export function WorkPage({ inv, board, art, session, urls, onSession, onGoMatch, focus, onFocus, phoneOn }: Props) {
  const matches = useMemo(() => (board ? matchBoard(board, inv.bags, session.matches) : []), [board, inv.bags, session.matches]);
  const lines = useMemo(() => orderPickLines(pickList(matches, inv.bags), inv.photos), [matches, inv.bags, inv.photos]);
  // 先跳过的组排到最后
  const allGroups = useMemo(() => deferSkipped(solderGroups(matches, inv.bags, inv.photos), session.skipped), [matches, inv.bags, inv.photos, session.skipped]);
  const skipped = useMemo(() => new Set(session.skipped ?? []), [session.skipped]);
  /** 只看顶面 / 底面：先焊完一面再翻板 */
  const sideFilter = focus.side;
  const sideCount = useMemo(() => {
    const comps = allGroups.flatMap((x) => x.comps);
    return {
      top: comps.filter((c) => c.layer === 'top').length,
      bottom: comps.filter((c) => c.layer === 'bottom').length,
    };
  }, [allGroups]);
  // 板子只有一面时不显示筛选，也不按上次存的面过滤
  const twoSided = sideCount.top > 0 && sideCount.bottom > 0;
  const groups = useMemo(() => filterSide(allGroups, twoSided ? sideFilter : 'all'), [allGroups, sideFilter, twoSided]);
  const lineOf = useMemo(() => new Map(lines.map((l) => [l.bag.id, l])), [lines]);
  const picked = useMemo(() => new Set(session.picked), [session.picked]);
  const soldered = useMemo(() => new Set(session.soldered), [session.soldered]);

  const [mode, setModeRaw] = useState<Mode>(() => pref('workMode', 'pick'));
  const [layout, setLayoutRaw] = useState<Layout>(() => pref('workLayout', 'both'));
  const setMode = (m: Mode) => (localStorage.setItem('bagscan.workMode', m), setModeRaw(m));
  const setLayout = (l: Layout) => (localStorage.setItem('bagscan.workLayout', l), setLayoutRaw(l));

  /** 这组在当前模式下算不算做完 */
  // 没对上料袋的组（缺料 / 待确认，多半是手头本来就有的料）取料时也要焊：位号全焊了才算做完
  const isDone = (g: SolderGroup, m: Mode = mode) => (m === 'pick' && g.bag ? picked.has(g.bag.id) : groupDone(g, soldered));
  const nextTodo = (from: number, m: Mode, p = picked, s = soldered) => {
    for (let k = 1; k <= groups.length; k++) {
      const i = (from + k) % groups.length;
      const g = groups[i];
      if (m === 'pick' && g.bag ? !p.has(g.bag.id) : !g.comps.every((c) => s.has(c.ref))) return i;
    }
    return -1;
  };

  // 当前组按 key 找（电脑、手机谁换的组都一样）；还没定过、或者这一面没有这组时，从第一组没做完的开始
  const found = groups.findIndex((x) => x.key === focus.key);
  const cur = found >= 0 ? found : Math.max(0, nextTodo(-1, mode));
  const g = groups[cur] as SolderGroup | undefined;
  const setCur = (i: number) => groups[i] && onFocus(groups[i].key, sideFilter);
  /** 换只看哪面：当前这组这一面也有位号就留在这组，没有就去这一面第一组没做完的 */
  const setSideFilter = (f: SideFilter) => onFocus(focus.key, f);
  useEffect(() => {
    if (found < 0 && g) onFocus(g.key, sideFilter);
  }, [found < 0, g?.key]);
  const line = g?.bag && lineOf.get(g.bag.id);
  const photo = g?.bag ? inv.photos.find((p) => p.id === g.bag!.photo) : undefined;

  const [sideOverride, setSideOverride] = useState<'top' | 'bottom' | null>(null);
  const side = sideOverride ?? (twoSided && sideFilter !== 'all' ? sideFilter : g ? groupSide(g, soldered) : 'top');
  /**
   * 板子图翻面：左边列表只看一面时跟着换到那一面（不然翻到底面点器件，列表里没有、选不中）；看全部时只翻板子图
   */
  const viewSide = (s: 'top' | 'bottom') => {
    if (twoSided && sideFilter !== 'all') {
      setSideOverride(null);
      if (s !== sideFilter) setSideFilter(s);
    } else setSideOverride(s);
  };
  // 列表换了只看哪面：板子图跟着这一面
  useEffect(() => setSideOverride(null), [sideFilter]);

  // 换组时回到自动选面；在 EDA 里同步选中这组位号（不缩放，免得画布乱跳）
  const eda = boardHost(board);
  useEffect(() => {
    setSideOverride(null);
    if (eda && g) void eda.select(g.comps.map((c) => c.uid!).filter(Boolean));
  }, [cur, g?.key]);

  const setPicked = (ids: string[], on: boolean) => {
    const s = new Set(session.picked);
    ids.forEach((id) => (on ? s.add(id) : s.delete(id)));
    return s;
  };
  const setRefs = (refs: string[], on: boolean) => {
    const s = new Set(session.soldered);
    refs.forEach((r) => (on ? s.add(r) : s.delete(r)));
    return s;
  };
  const save = (p: Set<string>, s: Set<string>) => onSession({ ...session, picked: [...p], soldered: [...s] });

  /** 主按钮：取料模式 = 取好了；焊接模式 = 这组焊好了（顺带算已取）。然后跳到下一组没做完的 */
  const doneAndNext = () => {
    if (!g) return;
    const p = g.bag ? setPicked([g.bag.id], true) : new Set(session.picked);
    // 取料模式下点“取好了，焊好了”也一样：这组（当前这一面）的位号全部记成已焊，和手机上的同一个按钮一致
    // 两面都有位号时只勾板子上正在看的这一面
    const s = setRefs(refsOnSide(g.comps, side).map((c) => c.ref), true);
    save(p, s);
    const n = nextTodo(cur, mode, p, s);
    if (n >= 0) setCur(n);
  };

  /** 这组先不焊：排到最后，跳到下一组没做完的；已经跳过的再点一次取消 */
  const toggleSkip = () => {
    if (!g) return;
    const on = !skipped.has(g.key);
    const s = new Set(skipped);
    if (on) s.add(g.key);
    else s.delete(g.key);
    const n = on ? nextTodo(cur, mode) : -1;
    onSession({ ...session, skipped: [...s] });
    if (n >= 0 && groups[n].key !== g.key) onFocus(groups[n].key, sideFilter);
  };

  /** 点板子上的器件：不在当前组就切过去；在当前组就切换已焊 */
  const pickRef = (ref: string) => {
    const i = groups.findIndex((x) => x.comps.some((c) => c.ref === ref));
    if (i < 0) return;
    if (i !== cur) setCur(i);
    else save(new Set(session.picked), setRefs([ref], !soldered.has(ref)));
    const uid = eda && board?.components.find((c) => c.ref === ref)?.uid;
    if (eda && uid) void eda.select([uid], true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
      // 有弹窗（清除确认、连接手机……）时快捷键不能在背后生效
      if (document.querySelector('.modal-back')) return;
      // 焦点在按钮 / 链接上时，回车和空格留给它自己（键盘用户要能按按钮）
      if ((e.key === ' ' || e.key === 'Enter') && el.closest('button, a, [role=dialog]')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        doneAndNext();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setCur(Math.min(groups.length - 1, cur + 1));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setCur(Math.max(0, cur - 1));
      } else if (e.key === 'f' || e.key === 'F') viewSide(side === 'top' ? 'bottom' : 'top');
      else if (e.key === 's' || e.key === 'S') toggleSkip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!board) return <div class="placeholder">{t('先回首页导入要焊的板子')}</div>;
  if (!allGroups.length) return <div class="placeholder">{t('这块板没有需要焊的位号')}</div>;

  const bagGroups = groups.filter((x) => x.bag);
  const pickDone = bagGroups.filter((x) => picked.has(x.bag!.id)).length;
  const refTotal = groups.reduce((n, x) => n + x.comps.length, 0);
  const refDone = groups.reduce((n, x) => n + x.comps.filter((c) => soldered.has(c.ref)).length, 0);
  const nReview = matches.filter((m) => m.status === 'review').length;
  const nMissing = matches.filter((m) => m.status === 'missing').length;
  const allDone = mode === 'pick' ? groups.every((x) => isDone(x)) : refDone === refTotal;

  const labels = Object.fromEntries(lines.map((l) => [l.bag.id, shortRefs(l.refs.map((r) => r.ref))]));
  const photoBags = photo ? lines.filter((l) => l.bag.photo === photo.id).map((l) => l.bag) : [];
  const doneBags = new Set(groups.filter((x) => x.bag && isDone(x)).map((x) => x.bag!.id));
  const highlight = new Set(g?.comps.map((c) => c.ref) ?? []);
  const spec = g?.bag && bagSpec(g.bag);
  const gDone = g ? g.comps.filter((c) => soldered.has(c.ref)).length : 0;

  return (
    <div class="app">
      <aside class="side">
        <div class="pick-head">
          <div class="seg">
            <button class={mode === 'pick' ? 'is-on' : ''} onClick={() => setMode('pick')}>
              {t('取料')} <span class="n">{pickDone}/{bagGroups.length}</span>
            </button>
            <button class={mode === 'solder' ? 'is-on' : ''} onClick={() => setMode('solder')}>
              {t('焊接')} <span class="n">{refDone}/{refTotal}</span>
            </button>
          </div>
          {twoSided && (
            <div class="seg seg-sm side-filter" title={t('先焊完一面再翻板：只列这一面的位号，“焊好了”也只勾这一面')}>
              <button class={sideFilter === 'all' ? 'is-on' : ''} onClick={() => setSideFilter('all')}>
                {t('全部')}
              </button>
              <button class={sideFilter === 'top' ? 'is-on' : ''} onClick={() => setSideFilter('top')}>
                {t('顶面')} <span class="n">{sideCount.top}</span>
              </button>
              <button class={sideFilter === 'bottom' ? 'is-on' : ''} onClick={() => setSideFilter('bottom')}>
                {t('底面')} <span class="n">{sideCount.bottom}</span>
              </button>
            </div>
          )}
          <progress max={mode === 'pick' ? bagGroups.length : refTotal} value={mode === 'pick' ? pickDone : refDone} />
          {nReview + nMissing > 0 && (
            <div class="pick-warn">
              <Icon name="alert" size={14} />
              <span class="grow">
                {[nReview ? t('{n} 个位号待确认', { n: nReview }) : '', nMissing ? t('{n} 个缺料', { n: nMissing }) : ''].filter(Boolean).join(t('、'))}
                {t('（列在最后）')}
              </span>
              <button onClick={onGoMatch}>{t('去处理')}</button>
            </div>
          )}
          {mode === 'pick' && !bagGroups.length ? (
            <div class="pick-empty">
              {t('还没有位号对上料袋。先去')}
              <b>{t('拍照建库')}</b>
              {t('、')}
              <b>{t('核对匹配')}</b>
              {t('；不拍照也可以切到“焊接”按位号焊。')}
            </div>
          ) : (
            <div class="btns">
              {allDone ? (
                <div class="pick-done">
                  <Icon name="check" size={14} />
                  <span class="grow">{mode === 'pick' ? t('{n} 袋全部取完', { n: bagGroups.length }) : t('{n} 个位号全部焊完', { n: refTotal })}</span>
                  {mode === 'pick' && refDone < refTotal && (
                    <button
                      class="primary sm"
                      onClick={() => {
                        setMode('solder');
                        const i = nextTodo(-1, 'solder');
                        if (i >= 0) setCur(i);
                      }}
                    >
                      {t('开始焊接')} <Icon name="next" size={14} />
                    </button>
                  )}
                </div>
              ) : (
                <button class="primary" onClick={doneAndNext} disabled={!g}>
                  {mode === 'pick' ? (g && !g.bag ? t('焊好了') : t('取好了，焊好了')) : g && groupDone(g, soldered) ? t('下一组') : t('这组焊好了，下一组')}
                  <Icon name="next" size={14} />
                </button>
              )}
              {!allDone && g && (
                <button
                  class={`sm${skipped.has(g.key) ? ' is-on' : ''}`}
                  onClick={toggleSkip}
                  title={skipped.has(g.key) ? t('这组已经排到最后了，点一下放回原来的位置') : t('这组先不焊，排到最后去（快捷键 S）')}
                >
                  {skipped.has(g.key) ? t('取消跳过') : t('跳过')}
                </button>
              )}
              <button
                class="icon-btn"
                title={mode === 'pick' ? t('清除所有“已取”勾选') : t('清除所有“已焊”勾选')}
                onClick={async () => {
                  const ok = await ask({
                    title: mode === 'pick' ? t('清除所有“已取”勾选？') : t('清除所有“已焊”勾选？'),
                    body: mode === 'pick' ? t('“已取”勾选会全部去掉，不能撤销。') : t('“已焊”进度和“扫码焊接”共用，会一起清空，不能撤销。'),
                    ok: t('清除'),
                    danger: true,
                  });
                  if (!ok) return;
                  onSession(mode === 'pick' ? { ...session, picked: [] } : { ...session, soldered: [], skipped: [] });
                }}
                disabled={mode === 'pick' ? !pickDone : !refDone}
              >
                <Icon name="undo" />
              </button>
              {mode === 'pick' && (
                <button
                  class="icon-btn"
                  title={t('导出取料单（CSV，Excel 可直接打开、打印）')}
                  onClick={() =>
                    saveBlob(
                      new Blob([pickCsv(lines, inv.photos)], {
                        type: 'text/csv',
                      }),
                      t('取料单-{name}.csv', { name: board.name ?? 'board' }),
                    ).catch((e) => toast(t('导出失败：{err}', { err: String(e) }), 'err'))
                  }
                >
                  <Icon name="download" />
                </button>
              )}
            </div>
          )}
          <span class="kbd">
            <kbd>{t('空格')}</kbd> {mode === 'pick' ? t('取好了') : t('焊好了')} <kbd>↑</kbd>
            <kbd>↓</kbd> {t('切换')} <kbd>S</kbd> {t('跳过')} <kbd>F</kbd> {t('翻面')} · {t('点位号单个勾选')}
          </span>
          {phoneOn && (
            <span class="sync-note" title={t('在手机上换组、勾焊好，这里跟着变；这里换组，手机也跟着翻过去')}>
              <Icon name="phone" size={13} /> {t('和手机同步：正在焊哪组、勾了哪些')}
            </span>
          )}
        </div>
        <ul class="pick-list solder-list">
          {groups.map((x, i) => {
            const ph = x.bag && (i === 0 || groups[i - 1].bag?.photo !== x.bag.photo) ? inv.photos.find((p) => p.id === x.bag!.photo) : undefined;
            const l = x.bag && lineOf.get(x.bag.id);
            const sp = x.bag && bagSpec(x.bag);
            const done = isDone(x);
            const nDone = x.comps.filter((c) => soldered.has(c.ref)).length;
            return [
              ph && (
                <li key={`ph-${ph.id}`} class="p-photo">
                  {t('照片 {name}', { name: ph.name ?? ph.id })}
                </li>
              ),
              <li
                key={x.key}
                class={`${i === cur ? 'is-selected' : ''} ${done ? 'is-picked' : ''}`}
                onClick={() => setCur(i)}
                ref={(el) => {
                  if (el && i === cur) el.scrollIntoView({ block: 'nearest' });
                }}
              >
                {
                  <input
                    type="checkbox"
                    checked={done}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const el = e.target as HTMLInputElement;
                      const on = el.checked;
                      // 勾完把焦点还回去：否则之后按空格会再点这个勾，而不是“取好了，焊好了”
                      el.blur();
                      if (mode === 'pick' && x.bag) save(setPicked([x.bag.id], on), new Set(session.soldered));
                      else save(new Set(session.picked), setRefs(x.comps.map((c) => c.ref), on));
                    }}
                    title={mode === 'pick' && x.bag ? t('已取') : t('这组全部已焊')}
                  />
                }
                <span class="p-name">
                  {x.bag ? (
                    <>
                      {x.bag.lcsc ?? x.bag.mpn ?? x.bag.value} {sp && <span class="muted">{formatValue(sp)}</span>}
                    </>
                  ) : (
                    <>
                      {x.title} {x.part && <span class="muted">{x.part}</span>} <span class={`badge st-${x.status}`}>{t(STATUS_TEXT[x.status as 'review' | 'missing'])}</span>
                    </>
                  )}
                  {skipped.has(x.key) && !done && <span class="badge st-skip">{t('已跳过')}</span>}
                </span>
                <span class={`p-need ${l?.short ? 'warn' : ''}`}>
                  {mode === 'pick' ? (l ? t('取 {n}', { n: x.comps.length }) + (l.short ? t('（袋内仅 {qty}）', { qty: x.bag!.qty ?? 0 }) : '') : '') : `${nDone}/${x.comps.length}`}
                  {mode === 'pick' && x.bag && picked.has(x.bag.id) && nDone > 0 ? ' · ' + t('焊 {done}/{total}', { done: nDone, total: x.comps.length }) : ''}
                </span>
                <span class="p-refs refs">
                  {x.comps.map((c) => (
                    <button
                      key={c.ref}
                      class={`ref-chip${soldered.has(c.ref) ? ' is-done' : ''}${c.layer === 'bottom' ? ' is-bottom' : ''}`}
                      title={(c.layer === 'bottom' ? t('底面') + ' · ' : '') + (soldered.has(c.ref) ? t('已焊，点击取消') : t('点击标记已焊'))}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (i !== cur) setCur(i);
                        save(new Set(session.picked), setRefs([c.ref], !soldered.has(c.ref)));
                      }}
                    >
                      {c.ref}
                    </button>
                  ))}
                </span>
                {i === cur && x.bag?.mpn && <span class="p-sub">{x.bag.mpn}</span>}
              </li>,
            ];
          })}
        </ul>
      </aside>
      <main class="main work-main">
        {g && (
          <div class="work-bar">
            <span class="work-title">
              <b>{g.bag ? g.bag.lcsc ?? g.bag.mpn ?? g.bag.value : g.title}</b> {spec ? formatValue(spec) : g.part}
              {line && (
                <>
                  {' · '}
                  {t('取')} <b>{g.comps.length}</b> {t('颗')}
                  {line.short && <span class="warn">{t('（袋内仅 {qty}）', { qty: g.bag!.qty ?? 0 })}</span>}
                </>
              )}
              {' · '}
              {t('焊 {done}/{total}', { done: gDone, total: g.comps.length })}
              {g.comps.some((c) => c.layer === 'bottom') && g.comps.some((c) => c.layer === 'top') && <span class="muted">{t('（两面都有）')}</span>}
            </span>
            <span class="work-refs">{g.comps.map((c) => c.ref).join(', ')}</span>
            {line?.refs.some((r) => r.substitute) && (
              <span class="warn">
                <Icon name="alert" size={14} />
                {t('替代料：{reason}', { reason: line.refs.find((r) => r.substitute)?.reason ?? '' })}
              </span>
            )}
            <span class="seg seg-sm">
              <button class={layout === 'photo' ? 'is-on' : ''} onClick={() => setLayout('photo')} title={t('只看照片')}>
                <Icon name="photo" size={14} /> {t('照片')}
              </button>
              <button class={layout === 'both' ? 'is-on' : ''} onClick={() => setLayout('both')} title={t('照片和板子并排')}>
                <Icon name="columns" size={14} /> {t('对照')}
              </button>
              <button class={layout === 'board' ? 'is-on' : ''} onClick={() => setLayout('board')} title={t('只看板子')}>
                <Icon name="board" size={14} /> {t('板子')}
              </button>
            </span>
          </div>
        )}
        <div class={`work-panes is-${layout}`}>
          {layout !== 'board' && (
            <section class="work-pane">
              {photo && urls[photo.id] ? (
                <PhotoView
                  photo={photo}
                  url={urls[photo.id]}
                  bags={photoBags}
                  selected={g?.bag?.id}
                  labels={labels}
                  done={doneBags}
                  onSelect={(id) => {
                    const i = groups.findIndex((x) => x.bag?.id === id);
                    if (i >= 0) setCur(i);
                  }}
                />
              ) : (
                <div class="placeholder">{g?.bag ? t('找不到这袋所在的照片') : t('这组没有对应的料袋（待确认/缺料）')}</div>
              )}
            </section>
          )}
          {layout !== 'photo' && (
            <section class="work-pane">
              <BoardView board={board} art={art} side={side} highlight={highlight} done={soldered} onPick={pickRef} />
              <div class="pane-tools">
                <button class={side === 'top' ? 'is-on' : ''} onClick={() => viewSide('top')}>
                  {t('顶面')}
                </button>
                <button class={side === 'bottom' ? 'is-on' : ''} onClick={() => viewSide('bottom')}>
                  {t('底面')}
                </button>
                {eda && g && (
                  <button onClick={() => eda.select(g.comps.map((c) => c.uid!).filter(Boolean), true)} title={locateTitle(eda, t('这组位号'))}>
                    <Icon name="target" size={13} /> {t('画布定位')}
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

/** 框上标签：位号太多时只列前几个 */
function shortRefs(refs: string[]): string {
  return refs.length <= 4 ? refs.join(',') : t('{refs}…等{n}个', { refs: refs.slice(0, 3).join(','), n: refs.length });
}
