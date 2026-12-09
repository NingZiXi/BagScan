import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { phoneState, phoneUpload, PICK_DONE_TASK, retry, sendFailText, type LanPreview, type PickGroup, type PickState } from '../lib/lan';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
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
    const tick = async () => {
      try {
        const s = await phoneState<PickState>(k, 'pick');
        if (stop) return;
        setSt(s);
        if (s?.boardRev && s.boardRev !== pack?.rev && boardLoading.current !== s.boardRev) {
          boardLoading.current = s.boardRev;
          phoneState<BoardPack>(k, 'board', 30000)
            .then((p) => !stop && p && setPack(p))
            .catch(() => (boardLoading.current = ''));
        }
      } catch {
        /* 下次再试 */
      }
      if (!stop) setTimeout(tick, 1500);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [k, pack?.rev]);

  // 电脑那边已经是这个状态了，就不用本地记着
  useEffect(() => {
    if (!st) return;
    const refs = new Map(st.groups.flatMap((g) => g.refs.map((r) => [r.ref, r.done] as const)));
    const bags = new Map(st.groups.filter((g) => g.bag).map((g) => [g.bag!, g.picked] as const));
    setLocalRefs((l) => Object.fromEntries(Object.entries(l).filter(([r, on]) => refs.get(r) !== on)));
    setLocalBags((l) => Object.fromEntries(Object.entries(l).filter(([b, on]) => bags.get(b) !== on)));
  }, [st?.rev]);

  /** 手机上只翻有料袋的组；没对上料袋的位号在电脑上确认，或者用“焊接页”按位号焊 */
  const groups = useMemo(() => st?.groups.filter((x) => x.bag) ?? [], [st?.rev]);
  const noBag = (st?.groups.length ?? 0) - groups.length;
  const refDone = (r: PickGroup['refs'][number]) => localRefs[r.ref] ?? r.done;
  const bagPicked = (g: PickGroup) => (g.bag ? (localBags[g.bag] ?? g.picked) : true);
  const groupDone = (g: PickGroup) => g.refs.every(refDone);

  // 第一次拿到取料单（或电脑上换了板子）：从第一袋没焊完的开始
  useEffect(() => {
    if (idx !== null || !groups.length) return;
    const at = startKey ? groups.findIndex((g) => g.key === startKey) : -1;
    setIdx(at >= 0 ? at : Math.max(0, groups.findIndex((g) => !groupDone(g))));
  }, [groups.length, idx === null]);
  // 电脑上换了一块板子：停在原来第几袋没有意义，回到新板子第一袋没焊完的
  const boardName = useRef<string | undefined>(undefined);
  useEffect(() => {
    const name = pack?.board.name;
    if (!pack) return;
    if (boardName.current !== undefined && boardName.current !== name) {
      setIdx(null);
      setUndo(null);
      setSendErr(`电脑上换了板子：${name ?? '新板子'}，从第一袋没焊完的开始`);
    }
    boardName.current = name ?? '';
  }, [pack?.board.name]);
  useEffect(() => {
    flipAt.current = Date.now();
  }, [idx]);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(t);
  }, [undo]);

  const cur = idx === null ? 0 : Math.min(idx, Math.max(0, groups.length - 1));
  const g = groups[cur] as PickGroup | undefined;
  const pv = g?.photo ? previews[g.photo] : undefined;
  useEffect(() => {
    if (g?.photo && !previews[g.photo]) onNeedPreviews();
  }, [g?.photo, !!pv]);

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
    const other = st?.groups.find((x) => x.refs.some((r) => r.ref === ref));
    setSendErr(other ? `${ref}（${other.title}）${other.status === 'review' ? '还没确定用哪袋：先在“核对”里确认' : '料袋库里没有它的料（缺料）'}` : `${ref} 不用焊`);
  };
  const shownSide = side ?? autoSide;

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
    if (!g || Date.now() - flipAt.current < 800) return;
    const body = { bags: g.bag && !bagPicked(g) ? [g.bag] : undefined, refs: g.refs.filter((r) => !refDone(r)).map((r) => r.ref) };
    send({ bags: g.bag ? [g.bag] : undefined, refs: g.refs.map((r) => r.ref), on: true }, cur);
    setUndo({ text: `${g.title}：勾了 ${body.refs.length} 个位号`, body, back: cur });
    navigator.vibrate?.(40);
    const n = nextTodo(cur, g.key);
    if (n >= 0) setIdx(n);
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
            撤销
          </button>
        </div>
      )}
      <header class="ts-head">
        <div class="ts-t">
          <span>取料焊接{groups.length ? ` · 第 ${cur + 1} / ${groups.length} 袋` : ''}</span>
          <b>{g ? g.title : '取料单'}</b>
        </div>
        {groups.length > 0 && (
          <button class="ts-x" onClick={() => setList(true)} aria-label="全部">
            <Icon name="columns" size={19} />
          </button>
        )}
        <button class="ts-x" onClick={onClose} aria-label="关闭">
          <Icon name="x" size={20} />
        </button>
        {totalRefs > 0 && (
          <div class="so-prog">
            <span class="m-hb-bar">
              <i style={{ width: `${Math.round((doneRefs / totalRefs) * 100)}%` }} />
            </span>
            <span class="m-hb-num">
              <b>{doneBags}</b>/{groups.length} 袋 · <b>{doneRefs}</b>/{totalRefs} 位号
            </span>
          </div>
        )}
      </header>

      <div class="ts-body">
        {!st ? (
          <div class="so-idle">
            <Icon name="refresh" size={32} class="spin" />
            <span>正在从电脑取取料单…</span>
          </div>
        ) : !groups.length ? (
          <div class="so-idle">
            <Icon name="photo" size={40} />
            <b>{st.groups.length ? '还没有对上料袋的位号' : '还没有取料单'}</b>
            <span>{st.groups.length ? '拍的料袋还没和板子的位号对上：回首页点“核对”确认；手头有料也可以用“按位号焊”直接焊' : '先拍料袋发给电脑建库；电脑识别、对上板子的位号后，这里按袋列出来'}</span>
          </div>
        ) : (
          g && (
            <>
              <div class="pk-meta">
                {g.lcsc && <code>{g.lcsc}</code>}
                {g.qty != null && <span>×{g.qty}</span>}
                {gDone && (
                  <span class="pk-tag is-done">
                    <Icon name="check" size={13} /> 已焊
                  </span>
                )}
                <span class="grow" />
                <span class="pk-n">焊 {g.refs.length} 个</span>
              </div>

              <div class="m-task-map">
                {pv ? <PhotoLocator preview={pv} box={g.box} onClick={() => setZoom(true)} /> : <div class="pk-wait">正在取照片…</div>}
                {pv && (
                  <button class="m-task-zoom" onClick={() => setZoom(true)} aria-label="放大看">
                    <Icon name="search" size={15} />
                  </button>
                )}
              </div>

              {pack && (
                <div class="so-board">
                  <BoardView board={pack.board} art={pack.art} side={shownSide} highlight={highlight} done={done} onPick={pickRef} />
                  <div class="so-side">
                    <button class={shownSide === 'top' ? 'is-on' : ''} onClick={() => setSide('top')}>
                      顶面
                    </button>
                    <button class={shownSide === 'bottom' ? 'is-on' : ''} onClick={() => setSide('bottom')}>
                      底面
                    </button>
                  </div>
                </div>
              )}
              {pack && <p class="so-tip">点板子上标红的器件勾焊好，点别的器件跳到它用的那袋</p>}

              <ul class="so-refs">
                {g.refs.map((r) => {
                  const d = refDone(r);
                  return (
                    <li key={r.ref} class={d ? 'is-done' : ''} onClick={() => send({ refs: [r.ref], on: !d })}>
                      <span class="so-check">{d && <Icon name="check" size={16} />}</span>
                      <b>{r.ref}</b>
                      <span class="so-why">
                        {r.layer === 'bottom' ? '底面' : '顶面'}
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
          <button class="pk-nav" disabled={cur <= 0} onClick={() => setIdx(cur - 1)} aria-label="上一组">
            <Icon name="next" size={18} class="flip" />
          </button>
          {allDone ? (
            <button class="primary" onClick={onClose}>
              <Icon name="check" size={18} /> 全部焊完了
            </button>
          ) : gDone ? (
            <button class="primary" onClick={() => Date.now() - flipAt.current >= 800 && setIdx(Math.max(0, nextTodo(cur)))}>
              下一组没焊的 <Icon name="next" size={18} />
            </button>
          ) : (
            <button class="primary" onClick={finish}>
              <Icon name="check" size={18} /> {bagPicked(g) ? '焊好了' : '取好了，焊好了'}
            </button>
          )}
          <button class="pk-nav" disabled={cur >= groups.length - 1} onClick={() => setIdx(cur + 1)} aria-label="下一组">
            <Icon name="next" size={18} />
          </button>
        </footer>
      )}

      {list && (
        <div class="ts pk-list">
          <header class="ts-head">
            <div class="ts-t">
              <span>取料单</span>
              <b>
                {doneBags}/{groups.length} 袋已焊
              </b>
            </div>
            <button class="ts-x" onClick={() => setList(false)} aria-label="关闭">
              <Icon name="x" size={20} />
            </button>
          </header>
          <div class="ts-body">
            {noBag > 0 && st && (
              <p class="pk-note">
                <Icon name="alert" size={15} />
                另有 {[st.review ? `${st.review} 个位号待确认` : '', st.missing ? `${st.missing} 个位号没拍到料袋` : ''].filter(Boolean).join('、')}，不在这里：待确认的回首页点“核对”确认；没料袋的手头有料就用“按位号焊”，照样能勾焊好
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
                          {x.lcsc ? `${x.lcsc} · ` : ''}{x.refs.map((r) => r.ref).slice(0, 6).join(' ')}
                          {x.refs.length > 6 ? ` 等 ${x.refs.length} 个` : ''}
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
