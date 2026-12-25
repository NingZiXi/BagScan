// 手机页面这一侧的实时扫码：打开官网上的扫码页，收它扫到的内容，交给电脑查，再把结果告诉它（约定见 scanLink.ts）。
import { useEffect, useState } from 'preact/hooks';
import { errText, getLang, t } from './i18n';
import { phoneState, phoneUpload, QR_TYPE, SOLDER_TASK, type SolderRef, type SolderState } from './lan';
import { readerWasm } from './photoQr';
import { readBackScan, scanPageUrl, type PhoneToScan, type ScanResult, type ScanToPhone } from './scanLink';

/**
 * 扫码页放了几份，哪份先连上用哪份（GitHub 在国内很慢，Netlify 快得多）。
 * Netlify 那份不会自动更新：改了 app/scan/ 后，把 pnpm build:scan 出来的 _site/scan 重新传到它的 bagscan-scan 项目。
 * 这里只能写自己管着的地址：打开时会把手机页面的口令带过去。
 */
const PAGES: string[] = (import.meta.env.VITE_SCAN_PAGE || 'https://bagscan-scan.netlify.app/,https://ningzixi.github.io/BagScan/scan/').split(',');

const PREF = 'bagscan.scanBy';
const NAV = 'bagscan.scanNav';
/** 上次打得开的那份扫码页：它会缓存自己，以后没外网也能开，所以一直用它 */
const SEEN = 'bagscan.scanSeen';
/** 正在打开的那份，跳回来时用 */
const TRY = 'bagscan.scanTry';
const read = (s: 'localStorage' | 'sessionStorage', k: string) => {
  try {
    return window[s].getItem(k);
  } catch {
    return null;
  }
};
const write = (s: 'localStorage' | 'sessionStorage', k: string, v: string) => {
  try {
    window[s].setItem(k, v);
  } catch {
    /* 隐私模式存不了 */
  }
};

/** 现在用哪份扫码页；空的是还没试出来，只给拍照 */
let page = PAGES.find((p) => p === read('localStorage', SEEN)) ?? '';
/** 试着能连上、打开却一直没加载出来的 */
const bad = new Set<string>();
let probing = false;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

/** 几份同时试，6 秒内最先连上的那份 */
function probe() {
  if (page || probing) return;
  probing = true;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  const one = async (p: string) => {
    const r = await fetch(p, { method: 'HEAD', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal });
    if (!r.ok) throw new Error(String(r.status));
    return p;
  };
  // 不用 Promise.any：iPhone 要 iOS 14 以上才有
  const tries = PAGES.filter((p) => !bad.has(p)).map((p) =>
    one(p).then(
      (ok) => {
        if (page) return;
        page = ok;
        changed();
      },
      () => undefined,
    ),
  );
  void Promise.all(tries).then(() => {
    clearTimeout(timer);
    probing = false;
  });
}

/** live：点“扫一袋”用实时扫码；available：能用实时扫码（可以切换）；failed：刚才没打开，改成拍照了 */
export function useLiveScan() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    probe();
    return () => void subs.delete(f);
  }, []);
  const prefer = (by: 'photo' | 'live') => {
    write('localStorage', PREF, by);
    changed();
  };
  return { available: !!page, live: !!page && read('localStorage', PREF) !== 'photo', failed: !page && bad.size > 0, prefer };
}

/** 扫码页跳回来时带的内容；取一次就从地址里去掉（刷新页面不会再发一遍） */
export function takeBackScan(): string | null {
  const text = readBackScan(location.hash);
  if (text === null) return null;
  history.replaceState(null, '', location.pathname + location.search);
  write('sessionStorage', NAV, '1');
  page = PAGES.find((p) => p === read('sessionStorage', TRY)) ?? page;
  write('localStorage', SEEN, page);
  return text;
}

const OPEN_MS = 20000;
let win: Window | null = null;
let winPage = '';
let openTimer = 0;
let listening = false;

/** 打开扫码页。必须在点击里直接调用，不然会被当成弹窗拦掉 */
export function openLiveScan(k: string): void {
  // 微信里没有新窗口；上次是跳回来的，说明后台页面收不到消息：直接跳过去
  const nav = /MicroMessenger/i.test(navigator.userAgent) || !!read('sessionStorage', NAV);
  const p = page;
  write('sessionStorage', TRY, p);
  const url = (n: boolean) => scanPageUrl(p, { back: location.href, lang: getLang(), nav: n });
  if (!nav) {
    if (!listening) {
      listening = true;
      addEventListener('message', (e) => void onMessage(e, k));
    }
    win = window.open(url(false), 'bagscan-scan');
    winPage = p;
    if (win) {
      const opened = Date.now();
      clearTimeout(openTimer);
      openTimer = window.setTimeout(() => {
        // 这个页面在后台被停住过，计时不准
        if (Date.now() - opened > OPEN_MS + 3000) return;
        win?.close();
        bad.add(p);
        page = '';
        write('localStorage', SEEN, '');
        changed();
        probe(); // 看看别的那份行不行
      }, OPEN_MS);
      return win.focus();
    }
  }
  location.assign(url(true));
}

async function onMessage(e: MessageEvent, k: string) {
  const m = e.data as ScanToPhone | null;
  const origin = winPage && new URL(winPage).origin;
  if (e.origin !== origin || !win || e.source !== win || !m) return;
  const reply = (r: PhoneToScan) => win?.postMessage(r, origin);
  if (m.bagscan === 'ready') {
    clearTimeout(openTimer);
    return write('localStorage', SEEN, winPage);
  }
  if (m.bagscan === 'need') return reply({ bagscan: 'wasm', bytes: await readerWasm() });
  if (m.bagscan !== 'code' || typeof m.text !== 'string') return;
  reply({ bagscan: 'ack', id: m.id });
  const res = await lookup(k, m.text.slice(0, 2000)).catch((err): ScanResult => ({ tone: 'err', title: t('没发给电脑'), text: errText(err), refs: [] }));
  reply({ bagscan: 'result', id: m.id, ...res });
}

async function lookup(k: string, text: string): Promise<ScanResult> {
  const { seq, pcOnline } = await phoneUpload(k, new Blob([text], { type: QR_TYPE }), SOLDER_TASK);
  // 电脑页面在后台时也可能报没开着：等几秒，真没结果再说
  const end = Date.now() + (pcOnline ? 15000 : 6000);
  while (Date.now() < end) {
    const s = await phoneState<SolderState>(k, 'solder').catch(() => null);
    if (s?.current?.seq === seq) return describe(s.current);
    if (s?.error?.seq === seq) return { tone: 'err', title: t('没查到'), text: s.error.text, refs: [] };
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!pcOnline) return { tone: 'err', title: t('电脑上的 BagScan 没开着'), text: t('打开后会自动查这袋'), refs: [] };
  return { tone: 'err', title: t('电脑一直没回应'), text: t('看看电脑上的 BagScan 还开着没有'), refs: [] };
}

/** 电脑查到的结果 → 扫码页上显示的几行字 */
export function describe(c: NonNullable<SolderState['current']>): ScanResult {
  const title = [c.lcsc, c.spec ?? c.mpn].filter(Boolean).join(' ') || t('这袋料');
  const list = c.refs.length ? c.refs : c.maybe;
  const side = (l: SolderRef['layer'], name: string): [string, string][] => {
    const r = list.filter((x) => x.layer === l && !x.done).map((x) => x.ref);
    return r.length ? [[name, r.join(' ')]] : [];
  };
  const refs = [...side('top', t('顶面')), ...side('bottom', t('底面'))];
  const left = list.filter((x) => !x.done).length;
  if (c.refs.length)
    return left
      ? { tone: 'ok', title, text: left < list.length ? t('焊到 {n} 个位置，还剩 {left} 个', { n: list.length, left }) : t('焊到 {n} 个位置', { n: list.length }), refs }
      : { tone: 'ok', title, text: t('这袋都焊好了'), refs };
  if (c.maybe.length) return { tone: 'maybe', title, text: t('没有完全对上的，{n} 个位号参数相近，确认能代用再焊', { n: c.maybe.length }), refs };
  return { tone: 'none', title, text: t('这块板子用不到这袋料'), refs };
}
