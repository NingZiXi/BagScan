import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { filterPickSide, phoneLoop, phoneState, phoneUpload, PICK_DONE_TASK, PICK_FOCUS_TASK, PICK_SKIP_TASK, retry, sendFailText, type FocusState, type LanPreview, type PickGroup, type PickState } from '../lib/lan';
import { refsOnSide } from '../lib/solder';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
import { t } from '../lib/i18n';
import { PhotoLocator, PhotoViewer } from './PhotoLocator';

interface BoardPack {
  rev: string;
  board: Board;
  art?: BoardArt | null;
}

interface Props {
  k: string;
  /** 照片预览（和补拍标签共用，MobilePage 负责取） */
  previews: Record<string, LanPreview>;
  /** 缺预览时让 MobilePage 去取 */
  onNeedPreviews: () => void;
  /** 从哪一袋开始（焊接页点哪袋开哪袋）；不给就从第一袋没焊完的开始 */
  startKey?: string;
  onClose: () => void;
}

type SideF = 'all' | 'top' | 'bottom';

/**
 * 手机上的“取料焊接”（照片找料第 3 步）：电脑算好取料单推过来，手机一袋一页——
 * 照片上框出这袋在桌上哪里、板子上标出焊到哪；“焊好了”勾上这袋和它的位号，跳到下一袋。勾选和电脑同步。
 */
export function PickSheet({ k, previews, onNeedPreviews, startKey, onClose }: Props) {
  const [st, setSt] = useState<PickState | null>(null);
  const [pack, setPack] = useState<BoardPack | null>(null);
  const boardLoading = useRef('');
  /** 勾了还没等到电脑确认的（先显示出来） */
  const [localRefs, setLocalRefs] = useState<Record<string, boolean>>({});
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [localBags, setLocalBags] = useState<Record<string, boolean>>({});
  /** 点了跳过 / 取消跳过、还没等到电脑确认的 */
  const [localSkip, setLocalSkip] = useState<Record<string, boolean>>({});
  const [idx, setIdx] = useState<number | null>(null);
  const [side, setSide] = useState<'top' | 'bottom' | null>(null);
  const [zoom, setZoom] = useState(false);
  const [list, setList] = useState(false);
  /** 刚点了“焊好了”：5 秒内可以撤销 */
  const [undo, setUndo] = useState<{ text: string; body: { bags?: string[]; refs: string[] }; back: number } | null>(null);
  /** 上次翻页的时间：翻页后一小会儿内不响应主按钮，免得连点两下把下一袋也勾了 */
  const flipAt = useRef(0);

  useEffect(() => {
    let stop = false;
    // 取料单没变时助手回 304、拿到的是同一个对象：两样都没变就不重画
    let last: [unknown, unknown] = [undefined, undefined];
    const end = phoneLoop(
      k,
      async () => {
        const [s, f] = await Promise.all([phoneState<PickState>(k, 'pick'), phoneState<FocusState>(k, 'focus').catch(() => null)]);
        if (stop || (s === last[0] && f === last[1])) return;
        last = [s, f];
        setSt(s && f ? { ...s, ...f } : s);
        if (s?.boardRev && s.boardRev !== pack?.rev && boardLoading.current !== s.boardRev) {
          boardLoading.current = s.boardRev;
          phoneState<BoardPack>(k, 'board', 30000)
            .then((p) => !stop && p && setPack(p))
            .catch(() => (boardLoading.current = ''));
        }
      },
      () => 1500,
    );
    return () => {
      stop = true;
      end();
    };
  }, [k, pack?.rev]);

  // 电脑那边已经是这个状态了，就不用本地记着
  useEffect(() => {
    if (!st) return;
    const refs = new Map(st.groups.flatMap((g) => g.refs.map((r) => [r.ref, r.done] as const)));
    const bags = new Map(st.groups.filter((g) => g.bag).map((g) => [g.bag!, g.picked] as const));
    setLocalRefs((l) => Object.fromEntries(Object.entries(l).filter(([r, on]) => refs.get(r) !== on)));
    setLocalBags((l) => Object.fromEntries(Object.entries(l).filter(([b, on]) => bags.get(b) !== on)));
    const skips = new Map(st.groups.map((g) => [g.key, !!g.skipped] as const));
    setLocalSkip((l) => Object.fromEntries(Object.entries(l).filter(([key, on]) => skips.get(key) !== on)));
  }, [st?.rev]);

  /** 只看顶面 / 底面：先焊完一面再翻板（两面都有器件的板子才有） */
  const [sideF, setSideFRaw] = useState<SideF>(() => (localStorage.getItem('bagscan.phoneSide') as SideF) || 'all');
  const saveSideF = (f: SideF) => (localStorage.setItem('bagscan.phoneSide', f), setSideFRaw(f));
  const sideCount = useMemo(() => {
    const refs = st?.groups.flatMap((x) => x.refs) ?? [];
    return { top: refs.filter((r) => r.layer === 'top').length, bottom: refs.filter((r) => r.layer === 'bottom').length };
  }, [st?.rev]);
  const twoSided = sideCount.top > 0 && sideCount.bottom > 0;
  const filter: SideF = twoSided ? sideF : 'all';
  /**
   * 板子上要焊的全列出来：对上料袋的按取料顺序在前，没对上料袋的（待确认 / 缺料，料可能放在别处）排在最后。
   * 只看一面时每组只留这一面的位号，这一面没有位号的组不列。
   */
  const groups = useMemo(() => filterPickSide(st?.groups ?? [], filter), [st?.rev, filter]);
  const noBag = groups.filter((x) => !x.bag).length;
  const refDone = (r: PickGroup['refs'][number]) => localRefs[r.ref] ?? r.done;
  const bagPicked = (g: PickGroup) => (g.bag ? (localBags[g.bag] ?? g.picked) : true);
  const groupDone = (g: PickGroup) => g.refs.every(refDone);

  /**
   * 换只看哪面（自己点的，或者电脑上换的）：key 这组在新列表里就停在它，不在就去这一面第一组没焊完的
   */
  const moveTo = (f: SideF, key: string | null | undefined) => {
    const list = filterPickSide(st?.groups ?? [], twoSided ? f : 'all');
    const at = key ? list.findIndex((x) => x.key === key) : -1;
    if (f !== sideF) saveSideF(f);
    const i = at >= 0 ? at : Math.max(0, list.findIndex((x) => !groupDone(x)));
    curKey.current = list[i]?.key ?? null;
    setIdx(i);
  };
  const setSideF = (f: SideF) => {
    moveTo(f, g?.key);
    setSide(null);
    setUndo(null);
  };
  /** 板子图翻面：列表只看一面时跟着换到那一面（和电脑上一样），看全部时只翻板子图 */
  const viewSide = (s: 'top' | 'bottom') => {
    if (twoSided && sideF !== 'all') {
      if (s !== sideF) setSideF(s);
    } else setSide(s);
  };

  /** 要告诉电脑的位置：正在发的时候又换了，只记最新的，发完再发它 */
  const focusOut = useRef<{ next: { key: string; side: SideF } | null; busy: boolean }>({ next: null, busy: false });
  const sendFocus = (v: { key: string; side: SideF }) => {
    const q = focusOut.current;
    q.next = v;
    if (q.busy) return;
    q.busy = true;
    void (async () => {
      while (q.next) {
        const body = q.next;
        q.next = null;
        await retry(() => phoneUpload(k, new Blob([JSON.stringify(body)], { type: 'application/json' }), PICK_FOCUS_TASK)).catch(() => undefined);
      }
      q.busy = false;
    })();
  };

  /** 正在看的那组的 key（取料单重排后按它找回来） */
  const curKey = useRef<string | null>(null);

  /** 电脑上最后一次换组 / 换面的编号：电脑那边换了就跟过去 */
  const seenFocus = useRef(-1);
  /** 两边已经一致的位置：自己这边换了组才发给电脑，跟着电脑换的不再发回去 */
  const synced = useRef<{ key: string | null; side: SideF } | null>(null);
  useEffect(() => {
    const f = st?.focus;
    if (!f || f.n === seenFocus.current) return;
    const first = seenFocus.current < 0;
    seenFocus.current = f.n;
    // 第一次打开：点了某一袋进来的停在那一袋，否则接着电脑上的位置
    if (first) {
      synced.current = { key: f.key, side: f.side };
      return moveTo(f.side, startKey ?? f.key);
    }
    if (f.by !== 'pc') return;
    synced.current = { key: f.key, side: f.side };
    moveTo(f.side, f.key);
    setSide(null);
    navigator.vibrate?.(15);
  }, [st?.focus?.n]);

  // 第一次拿到取料单（或电脑上换了板子）：从第一袋没焊完的开始（旧电脑页不带共用位置时）
  useEffect(() => {
    if (idx !== null || !groups.length || st?.focus) return;
    const at = startKey ? groups.findIndex((g) => g.key === startKey) : -1;
    setIdx(at >= 0 ? at : Math.max(0, groups.findIndex((g) => !groupDone(g))));
  }, [groups.length, idx === null]);
  // 电脑上换了一块板子：停在原来第几袋没有意义，回到新板子第一袋没焊完的
  const boardName = useRef<string | undefined>(undefined);
  useEffect(() => {
    const name = pack?.board.name;
    if (!pack) return;
    if (boardName.current !== undefined && boardName.current !== name) {
      if (st?.focus) moveTo(filter, null);
      else setIdx(null);
      setUndo(null);
      setSendErr(t('电脑上换了板子：{name}，从第一袋没焊完的开始', { name: name ?? t('新板子') }));
    }
    boardName.current = name ?? '';
  }, [pack?.board.name]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(timer);
  }, [undo]);

  const cur = idx === null ? 0 : Math.min(idx, Math.max(0, groups.length - 1));
  const g = groups[cur] as PickGroup | undefined;
  // 取料单顺序变了（有组跳过排到了最后）：停在原来那组，不跟着位置跑到别的组
  useEffect(() => {
    if (idx === null || !curKey.current) return;
    const i = groups.findIndex((x) => x.key === curKey.current);
    if (i >= 0 && i !== idx) setIdx(i);
  }, [groups]);
  useEffect(() => {
    curKey.current = g?.key ?? null;
  }, [g?.key]);
  const pv = g?.photo ? previews[g.photo] : undefined;
  useEffect(() => {
    if (g?.photo && !previews[g.photo]) onNeedPreviews();
  }, [g?.photo, !!pv]);

  useEffect(() => {
    if (!g || idx === null || !st?.focus) return;
    const s = synced.current;
    if (s && s.key === g.key && s.side === filter) return;
    synced.current = { key: g.key, side: filter };
    sendFocus({ key: g.key, side: filter });
  }, [g?.key, filter, idx === null]);

  const highlight = useMemo(() => new Set(g?.refs.map((r) => r.ref) ?? []), [g?.key]);
  const done = useMemo(() => new Set(g?.refs.filter(refDone).map((r) => r.ref) ?? []), [g?.key, st?.rev, localRefs]);
  const autoSide = useMemo(() => {
    const todo = g?.refs.filter((r) => !refDone(r)) ?? [];
    const l = todo.length ? todo : (g?.refs ?? []);
    const top = l.filter((r) => r.layer === 'top').length;
    return top >= l.length - top ? 'top' : 'bottom';
  }, [g?.key, !!pack]);
  /** 在板子图上点别的位号跳过去的：留在当前这一面，不自动翻面 */
  const keepSide = useRef<'top' | 'bottom' | null>(null);
  useEffect(() => {
    setSide(keepSide.current);
    keepSide.current = null;
  }, [g?.key]);
  /** 点板子图上的器件：这袋的位号勾焊好；别的位号跳到它那袋 */
  const pickRef = (ref: string) => {
    if (highlight.has(ref)) return send({ refs: [ref], on: !done.has(ref) });
    const i = groups.findIndex((x) => x.refs.some((r) => r.ref === ref));
    if (i >= 0) {
      keepSide.current = shownSide;
      setIdx(i);
      setSendErr(null);
      navigator.vibrate?.(20);
      return;
    }
    // 不在列表里：只看一面时另一面的位号
    const other = st?.groups.flatMap((x) => x.refs).find((r) => r.ref === ref);
    setSendErr(other ? t('{ref} 在{side}，上面切到“全部”或“{side}”才列出来', { ref, side: other.layer === 'bottom' ? t('底面') : t('顶面') }) : t('{ref} 不用焊', { ref }));
  };
  const shownSide = side ?? (filter !== 'all' ? filter : autoSide);

  /** back：失败时翻回这一袋（点“焊好了”会自动翻到下一袋，失败了要回来重点） */
  const send = (body: { bags?: string[]; refs?: string[]; on: boolean }, back?: number) => {
    if (body.refs) setLocalRefs((l) => ({ ...l, ...Object.fromEntries(body.refs!.map((r) => [r, body.on])) }));
    if (body.bags) setLocalBags((l) => ({ ...l, ...Object.fromEntries(body.bags!.map((b) => [b, body.on])) }));
    setSendErr(null);
    retry(() => phoneUpload(k, new Blob([JSON.stringify(body)], { type: 'application/json' }), PICK_DONE_TASK)).catch((e) => {
      // 没发出去：撤回本地的勾，按电脑上的状态显示
      const drop = <T,>(l: Record<string, T>, keys: string[] = []) => Object.fromEntries(Object.entries(l).filter(([x]) => !keys.includes(x)));
      setLocalRefs((l) => drop(l, body.refs));
      setLocalBags((l) => drop(l, body.bags));
      setSendErr(sendFailText(e));
      setUndo(null);
      if (back !== undefined) setIdx(back);
    });
  };

  /** 下一袋没焊完的（往后找，绕一圈） */
  const nextTodo = (from: number, skip?: string) => {
    for (let d = 1; d <= groups.length; d++) {
      const i = (from + d) % groups.length;
      if (groups[i].key !== skip && !groupDone(groups[i])) return i;
    }
    return -1;
  };

  const finish = () => {
    if (!g || Date.now() - flipAt.current < 600) return;
    // 两面都有位号时只勾板子上正在看的这一面，另一面翻过来再焊
    const refs = refsOnSide(g.refs, shownSide);
    const body = { bags: g.bag && !bagPicked(g) ? [g.bag] : undefined, refs: refs.filter((r) => !refDone(r)).map((r) => r.ref) };
    send({ bags: g.bag ? [g.bag] : undefined, refs: refs.map((r) => r.ref), on: true }, cur);
    setUndo({ text: t('{title}：勾了 {n} 个位号', { title: g.title, n: body.refs.length }), body, back: cur });
    navigator.vibrate?.(40);
    const n = nextTodo(cur, g.key);
    if (n >= 0) {
      flipAt.current = Date.now();
      setIdx(n);
    }
  };

  const isSkipped = (x: PickGroup) => localSkip[x.key] ?? !!x.skipped;
  /** 这组先不焊：排到最后、翻到下一组没焊的；已经跳过的再点取消 */
  const toggleSkip = () => {
    if (!g) return;
    const on = !isSkipped(g);
    setLocalSkip((l) => ({ ...l, [g.key]: on }));
    setSendErr(null);
    retry(() => phoneUpload(k, new Blob([JSON.stringify({ key: g.key, on })], { type: 'application/json' }), PICK_SKIP_TASK)).catch((e) => {
      setLocalSkip((l) => Object.fromEntries(Object.entries(l).filter(([x]) => x !== g.key)));
      setSendErr(sendFailText(e));
    });
    navigator.vibrate?.(20);
    if (on) {
      const n = nextTodo(cur, g.key);
      if (n >= 0) {
        flipAt.current = Date.now();
        setIdx(n);
      }
    }
  };

  const totalRefs = groups.reduce((n, x) => n + x.refs.length, 0);
  const doneRefs = groups.reduce((n, x) => n + x.refs.filter(refDone).length, 0);
  const doneBags = groups.filter(groupDone).length;
  const allDone = groups.length > 0 && doneRefs === totalRefs;
  const gDone = g ? groupDone(g) : false;

  return (
    <div class="ts pk">
      {sendErr && (
        <button type="button" class="m-toast" onClick={() => setSendErr(null)}>
          {sendErr}
        </button>
      )}
      {undo && !sendErr && (
        <div class="m-undo" role="status">
          <span>{undo.text}</span>
          <button
            onClick={() => {
              send({ ...undo.body, on: false });
              setIdx(undo.back);
              setUndo(null);
            }}
          >
            {t('撤销')}
          </button>
        </div>
      )}
      <header class="ts-head">
        <div class="ts-t">
          <span>
            {t('取料焊接')}
            {groups.length ? ' · ' + t('第 {i} / {total} 组', { i: cur + 1, total: groups.length }) : ''}
            {st?.focus ? ' · ' + t('和电脑同步') : ''}
          </span>
          <b>{g ? g.title : t('取料单')}</b>
        </div>
        {groups.length > 0 && (
          <button class="ts-x" onClick={() => setList(true)} aria-label={t('全部')}>
            <Icon name="columns" size={19} />
          </button>
        )}
        <button class="ts-x" onClick={onClose} aria-label={t('关闭')}>
          <Icon name="x" size={20} />
        </button>
        {totalRefs > 0 && (
          <div class="so-prog">
            <span class="m-hb-bar">
              <i style={{ width: `${Math.round((doneRefs / totalRefs) * 100)}%` }} />
            </span>
            <span class="m-hb-num">
              <b>{doneBags}</b>/{groups.length} {t('组')} · <b>{doneRefs}</b>/{totalRefs} {t('位号')}
            </span>
          </div>
        )}
        {twoSided && (
          <div class="pk-sidef" role="group" aria-label={t('只看一面')}>
            {(['all', 'top', 'bottom'] as const).map((f) => (
              <button key={f} class={filter === f ? 'is-on' : ''} onClick={() => setSideF(f)}>
                {f === 'all' ? t('全部') : f === 'top' ? t('顶面') : t('底面')}
                {f !== 'all' && <small>{sideCount[f]}</small>}
              </button>
            ))}
          </div>
        )}
      </header>

      <div class="ts-body">
        {!st ? (
          <div class="so-idle">
            <Icon name="refresh" size={32} class="spin" />
            <span>{t('正在从电脑取取料单…')}</span>
          </div>
        ) : !groups.length ? (
          <div class="so-idle">
            <Icon name="photo" size={40} />
            <b>{t('还没有取料单')}</b>
            <span>{t('电脑上导入板子后，这里按袋列出要焊的位号；拍料袋建库、对上位号后还能看到每袋料在桌上哪里')}</span>
          </div>
        ) : (
          g && (
            <>
              <div class="pk-meta">
                {g.lcsc && <code>{g.lcsc}</code>}
                {g.qty != null && <span>×{g.qty}</span>}
                {!g.bag && <span class={`pk-tag is-${g.status}`}>{g.status === 'review' ? t('待确认') : t('没对上料袋')}</span>}
                {gDone && (
                  <span class="pk-tag is-done">
                    <Icon name="check" size={13} /> {t('已焊')}
                  </span>
                )}
                <span class="grow" />
                <span class="pk-n">{t('焊 {n} 个', { n: g.refs.length })}</span>
                {!gDone && (
                  <button class={`pk-skip${isSkipped(g) ? ' is-on' : ''}`} onClick={toggleSkip}>
                    {isSkipped(g) ? t('取消跳过') : t('先跳过')}
                  </button>
                )}
              </div>

              {!g.bag ? (
                <p class="pk-note">
                  <Icon name="alert" size={15} />
                  {g.status === 'review'
                    ? t('库里有几袋都可能是它，还没确定用哪袋：料在手边就照着规格焊；想记清楚用哪袋，到“核对匹配”里确认。')
                    : t('料袋库里没有这个料：可能放在别处（散料、盘料、没拍的袋子），找到后照着规格焊。')}
                </p>
              ) : (
              <div class="m-task-map">
                {pv ? <PhotoLocator preview={pv} box={g.box} onClick={() => setZoom(true)} /> : <div class="pk-wait">{t('正在取照片…')}</div>}
                {pv && (
                  <button class="m-task-zoom" onClick={() => setZoom(true)} aria-label={t('放大看')}>
                    <Icon name="search" size={15} />
                  </button>
                )}
              </div>
              )}

              {pack && (
                <div class="so-board">
                  <BoardView board={pack.board} art={pack.art} side={shownSide} highlight={highlight} done={done} onPick={pickRef} />
                  <div class="so-side">
                    <button class={shownSide === 'top' ? 'is-on' : ''} onClick={() => viewSide('top')}>
                      {t('顶面')}
                    </button>
                    <button class={shownSide === 'bottom' ? 'is-on' : ''} onClick={() => viewSide('bottom')}>
                      {t('底面')}
                    </button>
                  </div>
                </div>
              )}
              {pack && <p class="so-tip">{t('点板子上标红的器件勾焊好，点别的器件跳到它用的那袋')}</p>}

              <ul class="so-refs">
                {g.refs.map((r) => {
                  const d = refDone(r);
                  return (
                    <li key={r.ref} class={d ? 'is-done' : ''} onClick={() => send({ refs: [r.ref], on: !d })}>
                      <span class="so-check">{d && <Icon name="check" size={16} />}</span>
                      <b>{r.ref}</b>
                      <span class="so-why">
                        {r.layer === 'bottom' ? t('底面') : t('顶面')}
                        {r.value ? ` · ${r.value}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )
        )}
      </div>

      {g && (
        <footer class="ts-foot pk-foot">
          <button class="pk-nav" disabled={cur <= 0} onClick={() => setIdx(cur - 1)} aria-label={t('上一组')}>
            <Icon name="next" size={18} class="flip" />
          </button>
          {allDone ? (
            <button class="primary" onClick={onClose}>
              <Icon name="check" size={18} /> {t('全部焊完了')}
            </button>
          ) : gDone ? (
            <button
              class="primary"
              onClick={() => {
                if (Date.now() - flipAt.current < 600) return;
                flipAt.current = Date.now();
                setIdx(Math.max(0, nextTodo(cur)));
              }}
            >
              {t('下一组没焊的')} <Icon name="next" size={18} />
            </button>
          ) : (
            <button class="primary" onClick={finish}>
              <Icon name="check" size={18} /> {bagPicked(g) ? t('焊好了') : t('取好了，焊好了')}
            </button>
          )}
          <button class="pk-nav" disabled={cur >= groups.length - 1} onClick={() => setIdx(cur + 1)} aria-label={t('下一组')}>
            <Icon name="next" size={18} />
          </button>
        </footer>
      )}

      {list && (
        <div class="ts pk-list">
          <header class="ts-head">
            <div class="ts-t">
              <span>{t('取料单')}</span>
              <b>
                {t('{done}/{total} 组已焊', { done: doneBags, total: groups.length })}
              </b>
            </div>
            <button class="ts-x" onClick={() => setList(false)} aria-label={t('关闭')}>
              <Icon name="x" size={20} />
            </button>
          </header>
          <div class="ts-body">
            {noBag > 0 && (
              <p class="pk-note">
                <Icon name="alert" size={15} />
                {t('最后 {n} 组没对上料袋（待确认 / 库里没有），料可能放在别处，照着规格找来焊；待确认的也可以到“核对匹配”里确认用哪袋', { n: noBag })}
              </p>
            )}
            <ul class="pk-rows">
              {groups.map((x, i) => {
                const d = groupDone(x);
                return (
                  <li key={x.key}>
                    <button
                      class={`pk-row${i === cur ? ' is-cur' : ''}${d ? ' is-done' : ''}`}
                      onClick={() => {
                        setIdx(i);
                        setList(false);
                      }}
                    >
                      <span class="pk-i">{d ? <Icon name="check" size={14} /> : i + 1}</span>
                      <span class="pk-rt">
                        <b>{x.title}</b>
                        <small>
                          {isSkipped(x) && !d ? t('已跳过') + ' · ' : ''}
                          {!x.bag ? (x.status === 'review' ? t('待确认') : t('没对上料袋')) + ' · ' : ''}
                          {x.lcsc ? `${x.lcsc} · ` : ''}{x.refs.map((r) => r.ref).slice(0, 6).join(' ')}
                          {x.refs.length > 6 ? ' ' + t('等 {n} 个', { n: x.refs.length }) : ''}
                        </small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {zoom && pv && <PhotoViewer preview={pv} box={g?.box} title={g?.title} onClose={() => setZoom(false)} />}
    </div>
  );
}
