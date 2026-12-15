import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board, Session } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import type { LookupResult } from '../lib/lookup';
import { boardHost, locateTitle } from '../lib/host';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
import { ScanWaysAnim } from './ModeAnim';

export interface ScanEntry {
  id: number;
  time: number;
  from: 'phone' | 'input';
  result: LookupResult;
  /** 手机传来的：对应上传的 seq */
  phoneSeq?: number;
}

interface Props {
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  scans: ScanEntry[];
  /** 当前显示的那次扫码 id */
  current: number | null;
  onCurrent: (id: number) => void;
  /** 扫码枪/手输的内容；返回错误提示（不是立创标签、编号不对），成功返回 null */
  onInput: (text: string) => string | null;
  onSession: (s: Session) => void;
  /** 板子图上点了别的位号：换成它用的那袋；返回错误提示（缺料等），成功返回 null */
  onPickRef: (ref: string) => string | null;
  onGoBoard: () => void;
  onPhone: () => void;
  phoneOn: boolean;
}

/** 扫码枪像键盘一样输入：字符间隔很短、最后一个回车。焦点不在输入框时也能接住 */
const SCANNER_GAP = 45;

/**
 * 扫码焊接：随手拿一袋料扫标签，板子上立刻标出它要焊在哪。
 * 输入：手机拍标签（经助手传来）、USB 扫码枪、手输 C 编号。焊接进度存 session.soldered，和“取料焊接”共用。
 */
export function ScanPage({ board, art, session, scans, current, onCurrent, onInput, onSession, onPickRef, onGoBoard, onPhone, phoneOn }: Props) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sideOverride, setSideOverride] = useState<'top' | 'bottom' | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const eda = boardHost(board);
  const soldered = useMemo(() => new Set(session.soldered), [session.soldered]);
  const cur = scans.find((s) => s.id === current) ?? scans[0];
  const r = cur?.result;
  // 有确定的位号就只标它们；只有“可能”的时候标“可能”的
  const shown = r ? (r.refs.length ? r.refs : r.maybe) : [];
  const highlight = useMemo(() => new Set(shown.map((x) => x.comp.ref)), [cur?.id]);
  const todo = shown.filter((x) => !soldered.has(x.comp.ref));
  // 扫到新的一袋时按没焊的位号选一面；之后勾选不再自动翻面（焊到一半板子图突然翻过去会找不着）
  const autoSide: 'top' | 'bottom' = useMemo(() => {
    const list = todo.length ? todo : shown;
    const top = list.filter((x) => x.comp.layer === 'top').length;
    return top >= list.length - top ? 'top' : 'bottom';
  }, [cur?.id]);
  const side = sideOverride ?? autoSide;

  const submit = (t: string) => {
    if (!t.trim()) return;
    const e = onInput(t);
    setErr(e);
    if (!e) setText('');
  };

  /** 在板子图上点位号换的袋：留在当前这一面（点的就是这面上的器件），不自动翻面 */
  const keepSide = useRef<'top' | 'bottom' | null>(null);
  // 新扫一袋：回到自动选面，EDA 里顺便在画布上选中（嘉立创还会缩放过去）
  useEffect(() => {
    setSideOverride(keepSide.current);
    keepSide.current = null;
    if (eda && shown.length) void eda.select(shown.map((x) => x.comp.uid!).filter(Boolean), true);
  }, [cur?.id]);

  // 扫码枪：焦点不在任何输入框时，快速连续的按键 + 回车当成一次扫码
  useEffect(() => {
    let buf = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.altKey || e.metaKey) return;
      const now = performance.now();
      if (now - last > SCANNER_GAP * 4) buf = '';
      last = now;
      if (e.key === 'Enter') {
        if (buf.length >= 4) {
          e.preventDefault();
          submit(buf);
        }
        buf = '';
      } else if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onInput]);

  useEffect(() => input.current?.focus(), []);

  const setRefs = (refs: string[], on: boolean) => {
    const s = new Set(session.soldered);
    refs.forEach((x) => (on ? s.add(x) : s.delete(x)));
    onSession({ ...session, soldered: [...s] });
  };

  if (!board)
    return (
      <div class="placeholder">
        <div class="hero">
          <Icon name="board" size={48} />
          <b>先导入板子</b>
          <span>扫码焊接要知道板子上每个器件的位置：回首页第 1 步导入板子就行，不需要先拍照建库。</span>
          <button class="primary" onClick={onGoBoard}>
            去导入板子 <Icon name="next" />
          </button>
        </div>
      </div>
    );

  return (
    <div class="app scan-page">
      <aside class="side">
        <header class="side-head">
          <form
            class="scan-input"
            onSubmit={(e) => {
              e.preventDefault();
              submit(text);
            }}
          >
            <Icon name="scan" />
            <input
              ref={input}
              type="text"
              value={text}
              placeholder="扫码枪扫标签，或输入 C 编号回车"
              onInput={(e) => {
                setText((e.target as HTMLInputElement).value);
                setErr(null);
              }}
            />
          </form>
          {err && <p class="scan-err">{err}</p>}
          <button class={phoneOn ? 'scan-phone is-on' : 'scan-phone'} onClick={onPhone}>
            <Icon name="phone" />
            {phoneOn ? '手机已连接：在手机上点“扫一袋”拍标签' : '用手机拍标签（扫码连接手机）'}
          </button>
        </header>

        {r ? (
          <div class="scan-result">
            <div class="scan-bag">
              <b class="mono">{r.bag.lcsc ?? '无编号'}</b>
              {r.bag.qty != null && <span class="qty">×{r.bag.qty}</span>}
              <div class="mpn">{[r.spec, r.bag.mpn].filter(Boolean).join(' · ') || '（没有型号信息）'}</div>
            </div>
            {r.refs.length ? (
              <div class={`scan-verdict${todo.length ? '' : ' is-done'}`}>
                {todo.length ? (
                  <>
                    焊到 <b>{r.refs.length}</b> 个位置{r.refs.length - todo.length > 0 && `，已焊 ${r.refs.length - todo.length} 个`}
                  </>
                ) : (
                  <>
                    <Icon name="check" /> 这袋的 {r.refs.length} 个位置都焊好了
                  </>
                )}
              </div>
            ) : r.maybe.length ? (
              <div class="scan-verdict is-maybe">
                <Icon name="alert" /> 没有完全对上的位号，下面 {r.maybe.length} 个参数相近，确认能代用再焊
              </div>
            ) : (
              <div class="scan-verdict is-none">
                <Icon name="x" /> 这块板子用不到这袋料
              </div>
            )}
            <ul class="scan-refs">
              {shown.map((x) => {
                const done = soldered.has(x.comp.ref);
                return (
                  <li key={x.comp.ref} class={done ? 'is-done' : ''}>
                    <label>
                      <input type="checkbox" checked={done} onChange={() => setRefs([x.comp.ref], !done)} />
                      <b class="mono">{x.comp.ref}</b>
                      <span class="where">{x.comp.layer === 'bottom' ? '底面' : '顶面'}</span>
                    </label>
                    <span class="why">{[x.comp.value, x.reason].filter(Boolean).join(' · ')}</span>
                  </li>
                );
              })}
            </ul>
            {todo.length > 0 && r.refs.length > 0 && (
              <button class="primary scan-all" onClick={() => setRefs(todo.map((x) => x.comp.ref), true)}>
                <Icon name="check" /> 全部焊好了
              </button>
            )}
          </div>
        ) : (
          <div class="scan-empty">
            <b>拿起一袋料，扫一下标签</b>
            <ScanWaysAnim />
            <p class="muted">也可以直接点右边板子上的器件，找到它用的那袋。</p>
            <p class="muted">扫码枪扫不进去时，把输入法切到英文。</p>
          </div>
        )}

        {scans.length > 1 && (
          <div class="scan-history">
            <div class="h">最近扫过</div>
            <ul>
              {scans.slice(0, 12).map((s) => {
                const left = s.result.refs.filter((x) => !soldered.has(x.comp.ref)).length;
                return (
                  <li key={s.id} class={s.id === cur?.id ? 'is-selected' : ''} onClick={() => onCurrent(s.id)}>
                    <b class="mono">{s.result.bag.lcsc}</b>
                    <span class="refs">{s.result.refs.map((x) => x.comp.ref).join(', ') || (s.result.maybe.length ? '可能代用' : '用不到')}</span>
                    <span class={`st${s.result.refs.length && !left ? ' is-done' : ''}`}>{s.result.refs.length ? (left ? `剩 ${left}` : '✓') : ''}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </aside>

      <main class="main work-main">
        <section class="work-pane scan-board">
          <BoardView board={board} art={art} side={side} highlight={highlight} done={soldered} onPick={(ref) => {
              // 点这袋的位号：勾焊好；点别的位号：换成它用的那袋
              if (highlight.has(ref)) setRefs([ref], !soldered.has(ref));
              else {
                keepSide.current = side;
                const e = onPickRef(ref);
                if (e) keepSide.current = null;
                setErr(e);
              }
            }}
          />
          <div class="pane-tools">
            <button class={side === 'top' ? 'is-on' : ''} onClick={() => setSideOverride('top')}>
              顶面
            </button>
            <button class={side === 'bottom' ? 'is-on' : ''} onClick={() => setSideOverride('bottom')}>
              底面
            </button>
            {eda && shown.length > 0 && (
              <button onClick={() => eda.select(shown.map((x) => x.comp.uid!).filter(Boolean), true)} title={locateTitle(eda)}>
                <Icon name="target" size={13} /> 画布定位
              </button>
            )}
          </div>
          {r && shown.length > 0 && (
            <div class="pick-card scan-card">
              <b>
                {r.bag.lcsc} {r.spec ?? r.bag.mpn ?? ''}
              </b>
              <div>{todo.length ? `还剩 ${todo.length} / ${shown.length} 个没焊` : `${shown.length} 个都焊好了`}</div>
              <div class="scan-card-tip">点板子上标红的器件勾焊好；点别的器件换成它用的那袋</div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
