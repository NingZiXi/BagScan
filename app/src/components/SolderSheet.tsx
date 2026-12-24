import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { isKeyError, KEY_FAIL, phoneLoop, phoneState, phoneUpload, QR_TYPE, retry, sendFailText, sendOp, SOLDER_DONE_TASK, SOLDER_TASK, type SolderRef, type SolderState } from '../lib/lan';
import { decodePhotoQr, qrLabel, warmUpPhotoQr, type PhotoQr } from '../lib/photoQr';
import { canLiveScan } from '../lib/liveQr';
import { BoardView } from './BoardView';
import { CodeEntry } from './CodeEntry';
import { Icon } from './Icon';
import { LiveScanner } from './LiveScanner';
import { errText, t } from '../lib/i18n';

interface BoardPack {
  rev: string;
  board: Board;
  art?: BoardArt | null;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'decoding' }
  /** 二维码读出来了 / 编号输好了，正在发给电脑 */
  | { kind: 'sending'; label: string }
  /** 已发给电脑，等电脑查板子；offline：电脑上的 BagScan 页面没开着，打开后才会查 */
  | { kind: 'waiting'; seq: number; label: string; offline?: boolean }
  /** canSend：可以把照片发给电脑识别；resend：可以把刚才的内容再发一次；hint：怎么拍好的提示 */
  | { kind: 'fail'; text: string; canSend: boolean; resend?: boolean; hint?: string };

/** 中文原文，用时再 t() */
const SHOOT_HINT = '对准标签上的二维码，离近一点、避开反光再拍一次。'; // i18n-ignore

/** 译文里的 {num}（传 NUM）换成加粗的数字 n */
const NUM = '\u0001';
const boldNum = (s: string, n: number) => {
  const [a, b = ''] = s.split(NUM);
  return (
    <>
      {a}
      <b>{n}</b>
      {b}
    </>
  );
};

/**
 * 手机上的“扫码焊接”：拍一袋料的标签 → 手机读出二维码发给电脑 → 电脑查出它焊在板子哪里 →
 * 手机上显示板子图（标出位置）和位号清单，焊完勾上（和电脑同步）。
 */
/** shot：首页“扫一袋”已经拍好的标签照片，打开就直接读；manual：一打开就是“输入 C 编号”；autoScan：打开就开实时扫码（有摄像头流时） */
export function SolderSheet({ k, shot, manual, autoScan, onClose }: { k: string; shot?: File | null; manual?: boolean; autoScan?: boolean; onClose: () => void }) {
  const [st, setSt] = useState<SolderState | null>(null);
  const [pack, setPack] = useState<BoardPack | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  /** 实时扫码（摄像头预览，自动识别）开着 */
  const [live, setLive] = useState(false);
  const [sideOverride, setSideOverride] = useState<'top' | 'bottom' | null>(null);
  /** 勾选后还没等到电脑确认的（先在手机上显示出来，不用等一轮） */
  const [local, setLocal] = useState<Record<string, boolean>>({});
  /** 二维码读不出：手动输入 C 编号 */
  const [typing, setTyping] = useState<false | 'lcsc' | 'ref'>(manual ? 'lcsc' : false);
  /** 轮询电脑状态的错误（断网、助手重启后口令失效），正常时为 null */
  const [linkErr, setLinkErr] = useState<string | null>(null);
  /** 发出去但没等到结果时，“再发一次”用 */
  const lastSend = useRef<(() => void) | null>(null);
  const cam = useRef<HTMLInputElement>(null);
  const lastShot = useRef<File | null>(null);
  /** 最近一次手输的编号：对不上时提醒核对有没有输错 */
  const typedCode = useRef('');
  const boardLoading = useRef('');

  useEffect(() => {
    warmUpPhotoQr();
    if (shot) onShot(shot);
    else if (autoScan && canLiveScan()) setLive(true);
  }, [shot]);

  // 电脑上的扫码结果一变就取（旧助手每秒问一次）；板子换了再去取板子
  useEffect(() => {
    let stop = false;
    const end = phoneLoop(
      k,
      async () => {
        try {
          const s = await phoneState<SolderState>(k, 'solder');
          if (stop) return;
          setSt(s);
          setLinkErr(null);
          if (s?.boardRev && s.boardRev !== pack?.rev && boardLoading.current !== s.boardRev) {
            boardLoading.current = s.boardRev;
            phoneState<BoardPack>(k, 'board', 30000)
              .then((p) => !stop && p && setPack(p))
              .catch(() => (boardLoading.current = ''));
          }
        } catch (e) {
          if (!stop) setLinkErr(e instanceof Error ? e.message : String(e));
          throw e;
        }
      },
      () => 1000,
    );
    return () => {
      stop = true;
      end();
    };
  }, [k, pack?.rev]);

  // 电脑回结果了：结束“等待”
  useEffect(() => {
    if (phase.kind !== 'waiting' || !st) return;
    if (st.current?.seq === phase.seq) {
      setPhase({ kind: 'idle' });
      setSideOverride(keepSide.current);
      keepSide.current = null;
      navigator.vibrate?.(st.current.refs.length ? 60 : [60, 80, 60]);
    } else if (st.error?.seq === phase.seq) setPhase({ kind: 'fail', text: st.error.text, canSend: false });
    // 电脑页面重新打开了：去掉“没开着”的提示
    else if (phase.offline && st.pc) setPhase({ ...phase, offline: false });
  }, [st, phase]);

  // 电脑一分钟都没回（电脑页面关了、睡眠了）：别一直转圈
  useEffect(() => {
    if (phase.kind !== 'waiting') return;
    const timer = setTimeout(
      () => setPhase({ kind: 'fail', text: t('电脑一直没回应：看看电脑上的 BagScan 还开着没有'), canSend: !lastSend.current && !!lastShot.current, resend: !!lastSend.current }),
      60000,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  // 电脑那边已经是这个状态了的勾选，就不用再本地记着
  useEffect(() => {
    const all = [...(st?.current?.refs ?? []), ...(st?.current?.maybe ?? [])];
    setLocal((l) => Object.fromEntries(Object.entries(l).filter(([ref, on]) => all.find((r) => r.ref === ref)?.done !== on)));
  }, [st?.rev]);

  /** 扫一袋 / 扫下一袋：能用实时扫码就开摄像头连续识别，否则用系统相机拍照 */
  const shoot = () => {
    if (canLiveScan()) setLive(true);
    else cam.current?.click();
  };

  /** 实时扫码识别到了：和拍出二维码一样直接发给电脑 */
  const onLive = (hit: PhotoQr) => {
    setLive(false);
    navigator.vibrate?.(40);
    lastShot.current = null;
    typedCode.current = '';
    void sendText(hit.text, qrLabel(hit.qr));
  };

  const onShot = async (f: File | undefined) => {
    if (!f) return;
    lastShot.current = f;
    lastSend.current = null;
    typedCode.current = '';
    setPhase({ kind: 'decoding' });
    try {
      const r = await decodePhotoQr(f);
      if (!r.hit) {
        setPhase({ kind: 'fail', text: r.other ? t('拍到的二维码不是立创料袋标签') : t('没读出标签上的二维码'), canSend: !r.other, hint: t(SHOOT_HINT) });
        return;
      }
      navigator.vibrate?.(40);
      await sendText(r.hit.text, qrLabel(r.hit.qr));
    } catch (e) {
      setPhase({ kind: 'fail', text: errText(e), canSend: true, hint: t(SHOOT_HINT) });
    }
  };

  /** 二维码原文或手输的编号发给电脑；发不出去可以“再发一次”，不用重拍 */
  const sendText = async (text: string, label: string) => {
    lastSend.current = () => void sendText(text, label);
    setPhase({ kind: 'sending', label });
    try {
      const res = await phoneUpload(k, new Blob([text], { type: QR_TYPE }), SOLDER_TASK);
      setPhase({ kind: 'waiting', seq: res.seq, label, offline: !res.pcOnline });
    } catch (e) {
      setPhase({ kind: 'fail', text: errText(e), canSend: false, resend: true });
    }
  };

  /** 手输的 C 编号：和扫到的二维码一样发给电脑（电脑认得纯编号） */
  const onCode = (code: string) => {
    setTyping(false);
    typedCode.current = code;
    lastShot.current = null;
    void sendText(code, code);
  };

  /** 手机读不出来：把照片发给电脑识别 */
  const [sendErr, setSendErr] = useState<string | null>(null);
  /** 在板子图上点别的位号换的袋：留在当前这一面，不自动翻面 */
  const keepSide = useRef<'top' | 'bottom' | null>(null);
  /** 点板子图上的器件：这袋的位号勾焊好；别的位号让电脑换成它用的那袋 */
  const pickRef = (ref: string) => {
    if (highlight.has(ref)) return mark([ref], !done.has(ref));
    askRef(ref);
  };
  /** 查某个位号用的那袋（板子图上点的，或手输的位号） */
  const askRef = (ref: string) => {
    if (busy) return;
    lastSend.current = null;
    keepSide.current = side;
    setSendErr(null);
    setPhase({ kind: 'waiting', seq: -1, label: t('{ref} 用的那袋', { ref }) });
    navigator.vibrate?.(20);
    retry(() => sendOp(k, { op: 'scanRef', ref }))
      .then((res) => setPhase({ kind: 'waiting', seq: res.seq, label: t('{ref} 用的那袋', { ref }) }))
      .catch((e) => {
        keepSide.current = null;
        setPhase({ kind: 'idle' });
        setSendErr(sendFailText(e));
      });
  };
  const sendPhoto = async () => {
    const f = lastShot.current;
    if (!f) return;
    try {
      lastSend.current = null;
      setPhase({ kind: 'sending', label: t('正在把照片发给电脑…') });
      const res = await phoneUpload(k, f, SOLDER_TASK);
      setPhase({ kind: 'waiting', seq: res.seq, label: t('照片已发给电脑识别'), offline: !res.pcOnline });
    } catch (e) {
      setPhase({ kind: 'fail', text: errText(e), canSend: true });
    }
  };

  const mark = (refs: string[], on: boolean) => {
    setLocal((l) => ({ ...l, ...Object.fromEntries(refs.map((r) => [r, on])) }));
    setSendErr(null);
    retry(() => phoneUpload(k, new Blob([JSON.stringify({ refs, on })], { type: 'application/json' }), SOLDER_DONE_TASK)).catch((e) => {
      setLocal((l) => Object.fromEntries(Object.entries(l).filter(([x]) => !refs.includes(x))));
      setSendErr(sendFailText(e));
    });
  };

  const cur = st?.current;
  const isDone = (r: SolderRef) => local[r.ref] ?? r.done;
  const shown = cur ? (cur.refs.length ? cur.refs : cur.maybe) : [];
  const todo = shown.filter((r) => !isDone(r));
  const highlight = useMemo(() => new Set(shown.map((r) => r.ref)), [cur?.id]);
  const done = useMemo(() => new Set(shown.filter(isDone).map((r) => r.ref)), [cur?.id, st?.rev, local]);
  // 扫到新的一袋时按没焊的位号选一面；之后勾选不再自动翻面（焊到一半板子图突然翻过去会找不着）
  const autoSide: 'top' | 'bottom' = useMemo(() => {
    const list = todo.length ? todo : shown;
    const top = list.filter((r) => r.layer === 'top').length;
    return top >= list.length - top ? 'top' : 'bottom';
  }, [cur?.id, !!pack]);
  const side = sideOverride ?? autoSide;
  const busy = phase.kind === 'decoding' || phase.kind === 'sending' || phase.kind === 'waiting';
  // 换了一袋（手机扫的或电脑上扫码枪扫的）：回到自动选面
  useEffect(() => {
    setSideOverride(keepSide.current);
    keepSide.current = null;
  }, [cur?.id]);

  return (
    <div class="ts so">
      {live && (
        <LiveScanner
          onDetect={onLive}
          onFallback={() => {
            setLive(false);
            cam.current?.click();
          }}
          onClose={() => setLive(false)}
        />
      )}
      {sendErr && (
        <button type="button" class="m-toast" onClick={() => setSendErr(null)}>
          {sendErr}
        </button>
      )}
      <header class="ts-head">
        <div class="ts-t">
          <span>{t('扫码焊接')}</span>
          <b>{cur ? `${cur.lcsc ?? cur.value ?? ''} ${cur.spec ?? ''}`.trim() || t('这袋料') : st?.boardName ?? t('拍一袋料的标签')}</b>
        </div>
        <button class="ts-x ghost" onClick={onClose} aria-label={t('关闭')}>
          <Icon name="x" size={20} />
        </button>
        {!!st?.progress.total && (
          <div class="so-prog">
            <span class="m-hb-bar">
              <i style={{ width: `${Math.round((st.progress.done / st.progress.total) * 100)}%` }} />
            </span>
            <span class="m-hb-num">
              <b>{st.progress.done}</b>/{st.progress.total} {t('已焊')}
            </span>
          </div>
        )}
      </header>

      <div class="ts-body">
        {linkErr && (st || isKeyError(linkErr)) && (
          <div class="ts-status is-fail">
            <Icon name="wifi" size={20} />
            <div>
              <b>{isKeyError(linkErr) ? t('要重新扫码') : t('和电脑断开了')}</b>
              <div class="ts-note">{isKeyError(linkErr) ? t(KEY_FAIL) : t('确认手机和电脑还在同一个 Wi-Fi、电脑上的 BagScan 开着，连上后会自动恢复。')}</div>
            </div>
          </div>
        )}
        {!st ? (
          !linkErr ? (
            <div class="ts-status">
              <Icon name="refresh" size={20} class="spin" />
              <div>
                <b>{t('正在连接电脑…')}</b>
              </div>
            </div>
          ) : !isKeyError(linkErr) ? (
            <div class="ts-status is-fail">
              <Icon name="wifi" size={20} />
              <div>
                <b>{t('连不上电脑')}</b>
                <div class="ts-note">{t('确认手机和电脑在同一个 Wi-Fi（或电脑连着手机热点），电脑上的 BagScan 开着。')}</div>
              </div>
            </div>
          ) : null
        ) : !st.boardRev ? (
          <div class="ts-status is-fail">
            <Icon name="alert" size={20} />
            <div>
              <b>{t('电脑上还没导入板子')}</b>
              <div class="ts-note">{t('在电脑 BagScan 首页的第 1 步导入要焊的板子（嘉立创、KiCad 里点“读取当前打开的 PCB”）。')}</div>
            </div>
          </div>
        ) : typing ? (
          <CodeEntry kind={typing} onSubmit={typing === 'ref' ? (ref) => (setTyping(false), askRef(ref)) : onCode} onCancel={() => setTyping(false)} />
        ) : phase.kind === 'decoding' || phase.kind === 'sending' ? (
          <div class="ts-status">
            <Icon name="refresh" size={20} class="spin" />
            <div>
              <b>{phase.kind === 'sending' ? phase.label : t('正在读二维码…')}</b>
              {phase.kind === 'sending' && <div class="ts-note">{t('正在发给电脑…')}</div>}
            </div>
          </div>
        ) : phase.kind === 'waiting' ? (
          <div class={`ts-status${phase.offline ? ' is-fail' : ''}`}>
            <Icon name="refresh" size={20} class="spin" />
            <div>
              <b>{phase.label}</b>
              <div class="ts-note">{phase.offline ? t('电脑上的 BagScan 页面没开着：打开后会自动查这袋') : t('电脑正在查它焊在哪…')}</div>
            </div>
          </div>
        ) : phase.kind === 'fail' ? (
          <div class="ts-status is-fail">
            <Icon name="alert" size={20} />
            <div>
              <b>{phase.text}</b>
              {phase.hint && <div class="ts-note">{phase.hint}</div>}
              <button class="ts-link" onClick={() => setTyping('lcsc')}>
                {t('二维码糊了？手动输入 C 编号')}
              </button>
            </div>
          </div>
        ) : null}

        {cur && !busy && !typing && (
          <div class={`so-verdict${cur.refs.length ? (todo.length ? '' : ' is-done') : cur.maybe.length ? ' is-maybe' : ' is-none'}`}>
            {cur.refs.length ? (
              todo.length ? (
                boldNum(
                  cur.refs.length - todo.length > 0
                    ? t('焊到 {num} 个位置，还剩 {left} 个', { n: cur.refs.length, num: NUM, left: todo.length })
                    : t('焊到 {num} 个位置', { n: cur.refs.length, num: NUM }),
                  cur.refs.length,
                )
              ) : (
                <>
                  <Icon name="check" /> {t('这袋都焊好了')}
                </>
              )
            ) : cur.maybe.length ? (
              <>
                <Icon name="alert" /> {t('没有完全对上的，{n} 个位号参数相近，确认能代用再焊', { n: cur.maybe.length })}
              </>
            ) : (
              <>
                <Icon name="x" /> {t('这块板子用不到这袋料')}
                {typedCode.current && typedCode.current === cur.lcsc && <small>{t('编号是手输的：核对一下有没有输错')}</small>}
              </>
            )}
            {cur.note ? <small>{cur.note}</small> : cur.mpn && <small>{cur.mpn}{cur.qty != null ? ` · ×${cur.qty}` : ''}</small>}
          </div>
        )}

        {!cur && !busy && !typing && phase.kind !== 'fail' && st?.boardRev && (
          <div class={`so-idle${pack ? ' is-compact' : ''}`}>
            {!pack && <Icon name="scan" size={40} />}
            <b>{t('拿一袋，拍它的标签')}</b>
            <span>{pack ? t('或者点板子上的器件，查它用哪袋') : t('板子图上标出焊哪，焊完点位号勾上')}</span>
          </div>
        )}

        {pack && st?.boardRev && !busy && !typing && (
          <div class="so-board">
            <BoardView board={pack.board} art={pack.art} side={side} highlight={highlight} done={done} onPick={pickRef} />
            <div class="so-side">
              <button class={side === 'top' ? 'is-on' : ''} onClick={() => setSideOverride('top')}>
                {t('顶面')}
              </button>
              <button class={side === 'bottom' ? 'is-on' : ''} onClick={() => setSideOverride('bottom')}>
                {t('底面')}
              </button>
            </div>
          </div>
        )}

        {pack && cur && shown.length > 0 && !busy && !typing && <p class="so-tip">{t('点板子上标红的器件勾焊好，点别的器件换成它用的那袋')}</p>}
        {cur && shown.length > 0 && !busy && !typing && (
          <ul class="so-refs">
            {shown.map((r) => {
              const d = isDone(r);
              return (
                <li key={r.ref} class={d ? 'is-done' : ''} onClick={() => mark([r.ref], !d)}>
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
        )}

        {st?.boardRev && !busy && !typing && (
          <div class="so-alt">
            <button class="ts-link" onClick={() => setTyping('lcsc')}>
              {t('二维码糊了？输入 C 编号')}
            </button>
            <button class="ts-link" onClick={() => setTyping('ref')}>
              {t('知道位号？输入位号查')}
            </button>
          </div>
        )}
      </div>

      <footer class="ts-foot" hidden={!!typing}>
        {phase.kind === 'fail' && phase.resend && lastSend.current ? (
          <>
            <button class="primary" onClick={() => lastSend.current?.()}>
              <Icon name="refresh" size={18} /> {t('再发一次')}
            </button>
            <button onClick={shoot}>
              <Icon name="camera" size={18} /> {t('重拍')}
            </button>
          </>
        ) : phase.kind === 'fail' && phase.canSend ? (
          <>
            <button class="primary" onClick={shoot}>
              <Icon name="camera" size={18} /> {t('重拍')}
            </button>
            <button onClick={sendPhoto}>{t('发照片给电脑')}</button>
          </>
        ) : cur && todo.length > 0 && cur.refs.length > 0 && !busy ? (
          <>
            <button class="primary" onClick={() => mark(todo.map((r) => r.ref), true)}>
              <Icon name="check" size={18} /> {t('焊好了')}
            </button>
            <button onClick={shoot} disabled={!st?.boardRev}>
              <Icon name="camera" size={18} /> {t('扫下一袋')}
            </button>
          </>
        ) : (
          <button class="primary so-one" onClick={shoot} disabled={busy || !st?.boardRev}>
            <Icon name="camera" size={18} /> {cur ? t('扫下一袋') : t('扫一袋')}
          </button>
        )}
      </footer>
      <input
        ref={cam}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          onShot((e.target as HTMLInputElement).files?.[0]);
          (e.target as HTMLInputElement).value = '';
        }}
      />
    </div>
  );
}
