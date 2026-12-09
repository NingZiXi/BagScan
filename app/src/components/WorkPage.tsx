import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Board, Inventory, Session } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { bagSpec, matchBoard, pickList } from '../lib/match';
import { formatValue } from '../lib/parts';
import { orderPickLines, pickCsv } from '../lib/pick';
import { inEda, selectInEda } from '../lib/jlceda';
import { groupDone, groupSide, solderGroups, type SolderGroup } from '../lib/solder';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
import { saveBlob } from '../lib/saveFile';
import { PhotoView } from './PhotoView';
import { ask, toast } from './Dialogs';

interface Props {
  inv: Inventory;
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  urls: Record<string, string>;
  onSession: (s: Session) => void;
  /** 去板子匹配页处理待确认/缺料 */
  onGoMatch: () => void;
}

type Mode = 'pick' | 'solder';
type Layout = 'both' | 'photo' | 'board';

const STATUS_TEXT = { review: '待确认', missing: '缺料' } as const;
const pref = <T extends string>(k: string, def: T): T => (localStorage.getItem(`bagscan.${k}`) as T) || def;

/**
 * 取料焊接：一袋料一组（取料单顺序：按照片从上到下、从左到右），
 * 照片（料袋在哪）和板子（焊到哪）并排对照。
 * 取料进度存 session.picked（料袋 id），焊接进度存 session.soldered（位号）。
 */
export function WorkPage({ inv, board, art, session, urls, onSession, onGoMatch }: Props) {
  const matches = useMemo(() => (board ? matchBoard(board, inv.bags, session.matches) : []), [board, inv.bags, session.matches]);
  const lines = useMemo(() => orderPickLines(pickList(matches, inv.bags), inv.photos), [matches, inv.bags, inv.photos]);
  const groups = useMemo(() => solderGroups(matches, inv.bags, inv.photos), [matches, inv.bags, inv.photos]);
  const lineOf = useMemo(() => new Map(lines.map((l) => [l.bag.id, l])), [lines]);
  const picked = useMemo(() => new Set(session.picked), [session.picked]);
  const soldered = useMemo(() => new Set(session.soldered), [session.soldered]);

  const [mode, setModeRaw] = useState<Mode>(() => pref('workMode', 'pick'));
  const [layout, setLayoutRaw] = useState<Layout>(() => pref('workLayout', 'both'));
  const setMode = (m: Mode) => (localStorage.setItem('bagscan.workMode', m), setModeRaw(m));
  const setLayout = (l: Layout) => (localStorage.setItem('bagscan.workLayout', l), setLayoutRaw(l));

  /** 这组在当前模式下算不算做完 */
  const isDone = (g: SolderGroup, m: Mode = mode) => (m === 'pick' ? !g.bag || picked.has(g.bag.id) : groupDone(g, soldered));
  const nextTodo = (from: number, m: Mode, p = picked, s = soldered) => {
    for (let k = 1; k <= groups.length; k++) {
      const i = (from + k) % groups.length;
      const g = groups[i];
      if (m === 'pick' ? g.bag && !p.has(g.bag.id) : !g.comps.every((c) => s.has(c.ref))) return i;
    }
    return -1;
  };

  const [curRaw, setCur] = useState(() => Math.max(0, nextTodo(-1, mode)));
  const cur = Math.max(0, Math.min(curRaw, groups.length - 1));
  const g = groups[cur] as SolderGroup | undefined;
  const line = g?.bag && lineOf.get(g.bag.id);
  const photo = g?.bag ? inv.photos.find((p) => p.id === g.bag!.photo) : undefined;

  const [sideOverride, setSideOverride] = useState<'top' | 'bottom' | null>(null);
  const side = sideOverride ?? (g ? groupSide(g, soldered) : 'top');

  // 换组时回到自动选面；在嘉立创里同步选中这组位号（不缩放，免得画布乱跳）
  const eda = inEda() && board?.source.tool === 'jlceda';
  useEffect(() => {
    setSideOverride(null);
    if (eda && g) selectInEda(g.comps.map((c) => c.uid!).filter(Boolean));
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
    const s = mode === 'solder' ? setRefs(g.comps.map((c) => c.ref), true) : new Set(session.soldered);
    save(p, s);
    const n = nextTodo(cur, mode, p, s);
    if (n >= 0) setCur(n);
  };

  /** 点板子上的器件：不在当前组就切过去；在当前组就切换已焊 */
  const pickRef = (ref: string) => {
    const i = groups.findIndex((x) => x.comps.some((c) => c.ref === ref));
    if (i < 0) return;
    if (i !== cur) setCur(i);
    else save(new Set(session.picked), setRefs([ref], !soldered.has(ref)));
    const uid = eda && board?.components.find((c) => c.ref === ref)?.uid;
    if (uid) selectInEda([uid], true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      // 有弹窗（清除确认、连接手机……）时快捷键不能在背后生效
      if (document.querySelector('.modal-back')) return;
      // 焦点在按钮 / 链接上时，回车和空格留给它自己（键盘用户要能按按钮）
      if ((e.key === ' ' || e.key === 'Enter') && t.closest('button, a, [role=dialog]')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        doneAndNext();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setCur((c) => Math.min(groups.length - 1, c + 1));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setCur((c) => Math.max(0, c - 1));
      } else if (e.key === 'f' || e.key === 'F') setSideOverride((s) => ((s ?? side) === 'top' ? 'bottom' : 'top'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!board) return <div class="placeholder">先回首页导入要焊的板子</div>;
  if (!groups.length) return <div class="placeholder">这块板没有需要焊的位号</div>;

  const bagGroups = groups.filter((x) => x.bag);
  const pickDone = bagGroups.filter((x) => picked.has(x.bag!.id)).length;
  const refTotal = groups.reduce((n, x) => n + x.comps.length, 0);
  const refDone = groups.reduce((n, x) => n + x.comps.filter((c) => soldered.has(c.ref)).length, 0);
  const pending = matches.filter((m) => m.status === 'review' || m.status === 'missing');
  const allDone = mode === 'pick' ? pickDone === bagGroups.length : refDone === refTotal;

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
              取料 <span class="n">{pickDone}/{bagGroups.length}</span>
            </button>
            <button class={mode === 'solder' ? 'is-on' : ''} onClick={() => setMode('solder')}>
              焊接 <span class="n">{refDone}/{refTotal}</span>
            </button>
          </div>
          <progress max={mode === 'pick' ? bagGroups.length : refTotal} value={mode === 'pick' ? pickDone : refDone} />
          {pending.length > 0 && (
            <div class="pick-warn">
              <Icon name="alert" size={14} />
              <span class="grow">
                {[
                  [pending.filter((m) => m.status === 'review').length, '个位号待确认'],
                  [pending.filter((m) => m.status === 'missing').length, '个缺料'],
                ]
                  .filter(([n]) => n)
                  .map(([n, t]) => `${n} ${t}`)
                  .join('、')}
                （列在最后）
              </span>
              <button onClick={onGoMatch}>去处理</button>
            </div>
          )}
          {mode === 'pick' && !bagGroups.length ? (
            <div class="pick-empty">
              还没有位号对上料袋。先去<b>拍照建库</b>、<b>核对匹配</b>；不拍照也可以切到“焊接”按位号焊。
            </div>
          ) : (
            <div class="btns">
              {allDone ? (
                <div class="pick-done">
                  <Icon name="check" size={14} />
                  <span class="grow">{mode === 'pick' ? `${bagGroups.length} 袋全部取完` : `${refTotal} 个位号全部焊完`}</span>
                  {mode === 'pick' && refDone < refTotal && (
                    <button
                      class="primary sm"
                      onClick={() => {
                        setMode('solder');
                        const i = nextTodo(-1, 'solder');
                        if (i >= 0) setCur(i);
                      }}
                    >
                      开始焊接 <Icon name="next" size={14} />
                    </button>
                  )}
                </div>
              ) : (
                <button class="primary" onClick={doneAndNext} disabled={!g || (mode === 'pick' && !g.bag)}>
                  {mode === 'pick' ? '取好了，下一袋' : g && groupDone(g, soldered) ? '下一组' : '这组焊好了，下一组'}
                  <Icon name="next" size={14} />
                </button>
              )}
              <button
                class="icon-btn"
                title={mode === 'pick' ? '清除所有“已取”勾选' : '清除所有“已焊”勾选'}
                onClick={async () => {
                  if (!(await ask({ title: mode === 'pick' ? '清除所有“已取”勾选？' : '清除所有“已焊”勾选？', body: mode === 'pick' ? '“已取”勾选会全部去掉，不能撤销。' : '“已焊”进度和“扫码焊接”共用，会一起清空，不能撤销。', ok: '清除', danger: true }))) return;
                  onSession(mode === 'pick' ? { ...session, picked: [] } : { ...session, soldered: [] });
                }}
                disabled={mode === 'pick' ? !pickDone : !refDone}
              >
                <Icon name="undo" />
              </button>
              {mode === 'pick' && (
                <button
                  class="icon-btn"
                  title="导出取料单（CSV，Excel 可直接打开、打印）"
                  onClick={() => saveBlob(new Blob([pickCsv(lines, inv.photos)], { type: 'text/csv' }), `取料单-${board.name ?? 'board'}.csv`).catch((e) => toast(`导出失败：${e}`, 'err'))}
                >
                  <Icon name="download" />
                </button>
              )}
            </div>
          )}
          <span class="kbd">
            <kbd>空格</kbd> {mode === 'pick' ? '取好了' : '焊好了'} <kbd>↑</kbd>
            <kbd>↓</kbd> 切换 <kbd>F</kbd> 翻面 · 点位号单个勾选
          </span>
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
                  照片 {ph.name ?? ph.id}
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
                {mode === 'pick' && !x.bag ? (
                  <span />
                ) : (
                  <input
                    type="checkbox"
                    checked={done}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const el = e.target as HTMLInputElement;
                      const on = el.checked;
                      // 勾完把焦点还回去：否则之后按空格会再点这个勾，而不是“取好了，下一袋”
                      el.blur();
                      if (mode === 'pick') save(setPicked([x.bag!.id], on), new Set(session.soldered));
                      else save(new Set(session.picked), setRefs(x.comps.map((c) => c.ref), on));
                    }}
                    title={mode === 'pick' ? '已取' : '这组全部已焊'}
                  />
                )}
                <span class="p-name">
                  {x.bag ? (
                    <>
                      {x.bag.lcsc ?? x.bag.mpn} {sp && <span class="muted">{formatValue(sp)}</span>}
                    </>
                  ) : (
                    <>
                      {x.title} <span class={`badge st-${x.status}`}>{STATUS_TEXT[x.status as 'review' | 'missing']}</span>
                    </>
                  )}
                </span>
                <span class={`p-need ${l?.short ? 'warn' : ''}`}>
                  {mode === 'pick' ? (l ? `取 ${l.need}${l.short ? `（袋内仅 ${x.bag!.qty}）` : ''}` : '') : `${nDone}/${x.comps.length}`}
                  {mode === 'pick' && x.bag && picked.has(x.bag.id) && nDone > 0 ? ` · 焊 ${nDone}/${x.comps.length}` : ''}
                </span>
                <span class="p-refs refs">
                  {x.comps.map((c) => (
                    <button
                      key={c.ref}
                      class={`ref-chip${soldered.has(c.ref) ? ' is-done' : ''}${c.layer === 'bottom' ? ' is-bottom' : ''}`}
                      title={(c.layer === 'bottom' ? '底面 · ' : '') + (soldered.has(c.ref) ? '已焊，点击取消' : '点击标记已焊')}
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
              <b>{g.bag ? g.bag.lcsc ?? g.bag.mpn : g.title}</b> {spec && formatValue(spec)}
              {line && (
                <>
                  {' · 取 '}
                  <b>{line.need}</b> 颗{line.short && <span class="warn">（袋内仅 {g.bag!.qty}）</span>}
                </>
              )}
              {' · 焊 '}
              {gDone}/{g.comps.length}
              {g.comps.some((c) => c.layer === 'bottom') && g.comps.some((c) => c.layer === 'top') && <span class="muted">（两面都有）</span>}
            </span>
            <span class="work-refs">{g.comps.map((c) => c.ref).join(', ')}</span>
            {line?.refs.some((r) => r.substitute) && (
              <span class="warn">
                <Icon name="alert" size={14} />
                替代料：{line.refs.find((r) => r.substitute)?.reason}
              </span>
            )}
            <span class="seg seg-sm">
              <button class={layout === 'photo' ? 'is-on' : ''} onClick={() => setLayout('photo')} title="只看照片">
                <Icon name="photo" size={14} /> 照片
              </button>
              <button class={layout === 'both' ? 'is-on' : ''} onClick={() => setLayout('both')} title="照片和板子并排">
                <Icon name="columns" size={14} /> 对照
              </button>
              <button class={layout === 'board' ? 'is-on' : ''} onClick={() => setLayout('board')} title="只看板子">
                <Icon name="board" size={14} /> 板子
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
                <div class="placeholder">{g?.bag ? '找不到这袋所在的照片' : '这组没有对应的料袋（待确认/缺料）'}</div>
              )}
            </section>
          )}
          {layout !== 'photo' && (
            <section class="work-pane">
              <BoardView board={board} art={art} side={side} highlight={highlight} done={soldered} onPick={pickRef} />
              <div class="pane-tools">
                <button class={side === 'top' ? 'is-on' : ''} onClick={() => setSideOverride('top')}>
                  顶面
                </button>
                <button class={side === 'bottom' ? 'is-on' : ''} onClick={() => setSideOverride('bottom')}>
                  底面
                </button>
                {eda && g && (
                  <button onClick={() => selectInEda(g.comps.map((c) => c.uid!).filter(Boolean), true)} title="在嘉立创EDA 画布上选中这组位号并缩放过去">
                    <Icon name="target" size={13} /> 画布定位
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
  return refs.length <= 4 ? refs.join(',') : `${refs.slice(0, 3).join(',')}…等${refs.length}个`;
}
