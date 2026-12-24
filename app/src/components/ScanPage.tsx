import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board, Session } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import type { LookupResult } from '../lib/lookup';
import { boardHost, locateTitle } from '../lib/host';
import { normalizeScanText } from '../lib/lookup';
import { BoardView } from './BoardView';
import { t } from '../lib/i18n';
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
  /** 扫码枪不一定带回车：输入框里出现完整的 {...} 二维码内容后稍等一下自动提交 */
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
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

  const submit = (v: string) => {
    if (autoTimer.current) {
      clearTimeout(autoTimer.current);
      autoTimer.current = null;
    }
    if (!v.trim()) return;
    const e = onInput(v);
    setErr(e);
    if (!e) setText('');
  };
  useEffect(
    () => () => {
      if (autoTimer.current) clearTimeout(autoTimer.current);
    },
    [],
  );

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
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.altKey || e.metaKey) return;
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
          <b>{t('先导入板子')}</b>
          <span>{t('扫码焊接要知道板子上每个器件的位置：回首页第 1 步导入板子就行，不需要先拍照建库。')}</span>
          <button class="primary" onClick={onGoBoard}>
            {t('去导入板子')} <Icon name="next" />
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
              placeholder={t('扫码枪扫标签，或输入 C 编号回车')}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setText(v);
                setErr(null);
                if (autoTimer.current) {
                  clearTimeout(autoTimer.current);
                  autoTimer.current = null;
                }
                const norm = normalizeScanText(v);
                // 扫码枪可能不带回车：完整的二维码内容（{...}）出来后自动提交；中文输入法拼字过程中先不提交
                if (!composing.current && norm.startsWith('{') && norm.endsWith('}') && norm.length > 8) {
                  autoTimer.current = setTimeout(() => submit(v), 120);
                }
              }}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
            />
          </form>
          {err && <p class="scan-err">{err}</p>}
          <p class="scan-ime">{t('扫码枪像键盘一样打字：扫之前按 Shift 把输入法切到英文，中文输入法会把 { } , : 和字母改成中文。')}</p>
          <button class={phoneOn ? 'scan-phone is-on' : 'scan-phone'} onClick={onPhone}>
            <Icon name="phone" />
            {phoneOn ? t('手机已连接：在手机上点“扫一袋”拍标签') : t('用手机拍标签（扫码连接手机）')}
          </button>
        </header>

        {r ? (
          <div class="scan-result">
            <div class="scan-bag">
              <b class="mono">{r.bag.lcsc ?? r.bag.value ?? r.bag.mpn ?? t('无编号')}</b>
              {r.bag.qty != null && <span class="qty">×{r.bag.qty}</span>}
              <div class="mpn">{[r.spec ?? r.bag.value, r.bag.mpn, r.bag.package].filter(Boolean).join(' · ') || t('（没有型号信息）')}</div>
            </div>
            {r.refs.length ? (
              <div class={`scan-verdict${todo.length ? '' : ' is-done'}`}>
                {todo.length ? (
                  <>
                    {t('焊到 {n} 个位置', { n: r.refs.length })}
                    {r.refs.length - todo.length > 0 && t('，已焊 {n} 个', { n: r.refs.length - todo.length })}
                  </>
                ) : (
                  <>
                    <Icon name="check" /> {t('这袋的 {n} 个位置都焊好了', { n: r.refs.length })}
                  </>
                )}
              </div>
            ) : r.maybe.length ? (
              <div class="scan-verdict is-maybe">
                <Icon name="alert" /> {t('没有完全对上的位号，下面 {n} 个参数相近，确认能代用再焊', { n: r.maybe.length })}
              </div>
            ) : (
              <div class="scan-verdict is-none">
                <Icon name="x" /> {t('这块板子用不到这袋料')}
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
                      <span class="where">{x.comp.layer === 'bottom' ? t('底面') : t('顶面')}</span>
                    </label>
                    <span class="why">{[x.comp.value, x.reason].filter(Boolean).join(' · ')}</span>
                  </li>
                );
              })}
            </ul>
            {todo.length > 0 && r.refs.length > 0 && (
              <button class="primary scan-all" onClick={() => setRefs(todo.map((x) => x.comp.ref), true)}>
                <Icon name="check" /> {t('全部焊好了')}
              </button>
            )}
          </div>
        ) : (
          <div class="scan-empty">
            <b>{t('拿起一袋料，扫一下标签')}</b>
            <ScanWaysAnim />
            <p class="muted">{t('也可以直接点右边板子上的器件，找到它用的那袋。')}</p>
            <p class="muted">{t('扫码枪扫不进去时，把输入法切到英文。')}</p>
          </div>
        )}

        {scans.length > 1 && (
          <div class="scan-history">
            <div class="h">{t('最近扫过')}</div>
            <ul>
              {scans.slice(0, 12).map((s) => {
                const left = s.result.refs.filter((x) => !soldered.has(x.comp.ref)).length;
                return (
                  <li key={s.id} class={s.id === cur?.id ? 'is-selected' : ''} onClick={() => onCurrent(s.id)}>
                    <b class="mono">{s.result.bag.lcsc}</b>
                    <span class="refs">{s.result.refs.map((x) => x.comp.ref).join(', ') || (s.result.maybe.length ? t('可能代用') : t('用不到'))}</span>
                    <span class={`st${s.result.refs.length && !left ? ' is-done' : ''}`}>{s.result.refs.length ? (left ? t('剩 {n}', { n: left }) : '✓') : ''}</span>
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
              {t('顶面')}
            </button>
            <button class={side === 'bottom' ? 'is-on' : ''} onClick={() => setSideOverride('bottom')}>
              {t('底面')}
            </button>
            {eda && shown.length > 0 && (
              <button onClick={() => eda.select(shown.map((x) => x.comp.uid!).filter(Boolean), true)} title={locateTitle(eda)}>
                <Icon name="target" size={13} /> {t('画布定位')}
              </button>
            )}
          </div>
          {r && shown.length > 0 && (
            <div class="pick-card scan-card">
              <b>
                {[r.bag.lcsc, r.spec ?? r.bag.value ?? r.bag.mpn].filter(Boolean).join(' ')}
              </b>
              <div>{todo.length ? t('还剩 {left} / {total} 个没焊', { left: todo.length, total: shown.length }) : t('{n} 个都焊好了', { n: shown.length })}</div>
              <div class="scan-card-tip">{t('点板子上标红的器件勾焊好；点别的器件换成它用的那袋')}</div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
