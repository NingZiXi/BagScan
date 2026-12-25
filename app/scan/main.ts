// 实时扫码页：发布在官网 /scan/，由手机上的 BagScan 页面打开（为什么要单独一页，见 src/lib/scanLink.ts）。
// 画面只在手机上识别，不保存、不上传。
import { parseLcscQr } from '../src/lib/lcscQr';
import { backWithScan, readScanParams, type PhoneToScan, type ScanResult, type ScanToPhone } from '../src/lib/scanLink';
import { place, zxingDetector, type Found } from './decoder';
import { sharpen } from './sharpen';

const ZH = {
  aim: '把料袋标签上的二维码放进框里',
  other: '这不是料袋标签的二维码',
  same: '这袋刚扫过，换下一袋',
  start: '正在打开摄像头…',
  sending: '正在查它焊在哪…',
  next: '扫下一袋',
  board: '看板子',
  back: '返回',
  retry: '再试一次',
  close: '关闭',
  zoom: '放大倍数',
  noReader: '识别程序没下载下来',
  noReaderText: '手机连不上 BagScan 官网，返回后改用拍照。',
  noCam: '摄像头打不开',
  denied: '没有摄像头权限。在浏览器的网站设置里允许使用摄像头，再点“再试一次”；也可以返回，改用拍照。',
  busy: '没找到能用的摄像头，或者它正被别的应用占着。可以返回，改用拍照。',
  old: '这个浏览器不支持实时扫码，返回后改用拍照。',
  alone: '请从手机上的 BagScan 页面打开',
  aloneText: '在电脑上的 BagScan 点“连接手机”，用手机扫码打开后，点“扫一袋”。',
  slow: '已经发给电脑了',
  slowText: '结果还没回来，返回 BagScan 页面看。',
};
const EN: typeof ZH = {
  aim: 'Fit the QR code on the bag label in the frame',
  other: 'Not a bag label QR code',
  same: 'Just scanned this one. Show the next bag',
  start: 'Starting camera…',
  sending: 'Finding where it goes…',
  next: 'Next bag',
  board: 'View board',
  back: 'Back',
  retry: 'Try again',
  close: 'Close',
  zoom: 'Zoom',
  noReader: "Couldn't load the QR reader",
  noReaderText: "The phone can't reach the BagScan site. Go back and take a photo instead.",
  noCam: "Can't open the camera",
  denied: 'Camera access is blocked. Allow it in the site settings of your browser and tap Try again, or go back and take a photo instead.',
  busy: 'No usable camera found, or another app is using it. You can go back and take a photo instead.',
  old: "This browser can't scan live. Go back and take a photo instead.",
  alone: 'Open this from BagScan on your phone',
  aloneText: 'In BagScan on your computer, click Connect phone, scan the code with your phone, then tap Scan a bag.',
  slow: 'Sent to your computer',
  slowText: 'No result yet. Go back to the BagScan page to see it.',
};

/** 页面原文，存进缓存用：不用为了缓存再从官网下一遍 */
const page = `<!doctype html>\n${document.documentElement.outerHTML}`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('v');
const card = $('card');
const params = readScanParams(location.hash);
const s = (params?.lang ?? (/^zh/i.test(navigator.language) ? 'zh' : 'en')) === 'en' ? EN : ZH;
const opener = window.opener as Window | null;
const canPost = !!opener && !!params && !params.nav;

document.documentElement.lang = s === EN ? 'en' : 'zh-CN';
$('close').setAttribute('aria-label', s.close);
$('zoom').setAttribute('aria-label', s.zoom);

let stream: MediaStream | null = null;
let scanning = false;
/** 刚扫过的那袋：点“扫下一袋”时它往往还在镜头前，拿开了再出现才算重新扫 */
let last = { text: '', seen: 0 };
let msgId = 0;
let waiting: { id: number; text: string; timer: number } | null = null;

const post = (m: ScanToPhone) => opener!.postMessage(m, new URL(params!.back).origin);
const tip = (text: string) => ($('tip').textContent = text);

function leave() {
  stream?.getTracks().forEach((x) => x.stop());
  // 手机页面开的窗口：关掉就回到它；关不掉（不是脚本开的）就跳回去
  if (canPost) window.close();
  if (params) setTimeout(() => location.replace(params.back), canPost ? 400 : 0);
}

function show(r: ScanResult, main: string, onMain: () => void, back = s.board) {
  scanning = false;
  card.dataset.tone = r.tone;
  $('title').textContent = r.title;
  $('text').textContent = r.text;
  $('refs').replaceChildren(
    ...r.refs.flatMap(([side, refs]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = side;
      dd.textContent = refs;
      return [dt, dd];
    }),
  );
  $('next').textContent = main;
  $('next').onclick = onMain;
  $('back').textContent = back;
  card.hidden = false;
  tip('');
}

function resume() {
  card.hidden = true;
  document.body.classList.remove('is-hit');
  if (!stream?.getVideoTracks().some((x) => x.readyState === 'live')) return void start();
  void video.play().catch(() => undefined);
  tip(s.aim);
  last.seen = Date.now();
  zoomBack();
  peeked = false;
  scanning = true;
}

// 标签上的码很小：画面要得细一点，不用把手机贴到袋子上（贴太近也对不上焦）
const SIZE = { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } };
const ZOOMS = [1, 2, 3];
const ZOOM_KEY = 'bagscan.zoom';
/** 平时的倍数，点按钮换 */
let base = 1;
try {
  const z = Number(localStorage.getItem(ZOOM_KEY));
  if (ZOOMS.includes(z)) base = z;
} catch {
  // 存不了就每次从 1 倍开始
}
/** 现在的倍数：找到了码但读不出来时，会自动放大过去 */
let zoom = base;
let zoomedAt = 0;
/** 这一袋已经试着放大看过了 */
let peeked = false;

type Caps = { zoom?: { min: number; max: number }; focusMode?: string[] };
const capsOf = (track: MediaStreamTrack) => (track.getCapabilities?.() ?? {}) as Caps;
const focus = (track: MediaStreamTrack) => (capsOf(track).focusMode?.includes('continuous') ? { focusMode: 'continuous' } : {});

/** 全靠摄像头变焦：放大时画面中心不动；不然是取景框中心不动 */
let lens = false;

/** 先用摄像头自己的变焦（细节更多），不支持或倍数不够的部分放大画面 */
async function applyZoom() {
  $('zoom').textContent = `${Math.round(zoom * 10) / 10}×`;
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  const range = capsOf(track).zoom;
  let real = 1;
  if (range && range.max > 1) {
    const want = Math.max(range.min, Math.min(range.max, zoom));
    const set = { zoom: want, ...focus(track) } as object;
    const before = track.getSettings().width ?? 0;
    try {
      // 分几步放大，不会突然跳一下
      const from = (track.getSettings() as { zoom?: number }).zoom ?? want;
      for (let i = 1; i < 4 && Math.abs(want - from) > 0.2; i++) {
        await track.applyConstraints({ advanced: [{ ...set, zoom: from + ((want - from) * i) / 4 } as object] });
        await new Promise((ok) => setTimeout(ok, 30));
      }
      await track.applyConstraints({ advanced: [set] });
      real = want;
      // 有的浏览器只设变焦会把画面尺寸丢回默认的
      if ((track.getSettings().width ?? 0) < before) await track.applyConstraints({ ...SIZE, advanced: [set] });
    } catch {
      // 设不了：全靠放大画面
    }
  }
  lens = zoom / real < 1.01;
  video.style.transform = `scale(${Math.max(1, zoom / real)})`;
}

$('zoom').onclick = () => {
  zoom = base = ZOOMS[(ZOOMS.indexOf(base) + 1) % ZOOMS.length];
  zoomedAt = 0;
  try {
    localStorage.setItem(ZOOM_KEY, String(base));
  } catch {
    // 同上
  }
  void applyZoom();
};

/** 回到平时的倍数 */
function zoomBack() {
  spot = null;
  if (zoom === base) return;
  zoom = base;
  zoomedAt = 0;
  void applyZoom();
}

/** 刚才那块画面在屏幕上的位置：左上角，和画布 1px 是屏幕上几像素；aimed：只看着找到过的那个码 */
const view = { x: 0, y: 0, px: 1, aimed: false };
/** 找到了但还没读出来的码，在屏幕上的中心和边长 */
type Spot = { x: number; y: number; size: number; at: number; seen: number };
let spot: Spot | null = null;

/** 找到了却读不出来：放大到它占取景框一半左右，又不会跑出画面。连着两次在差不多的位置看到才算，免得认错了乱放大 */
async function zoomTo(f: Found) {
  if (!f.size) return;
  const x = view.x + f.x * view.px;
  const y = view.y + f.y * view.px;
  const size = f.size * view.px;
  const now = Date.now();
  const again = !!spot && now - spot.at < 1200 && Math.hypot(x - spot.x, y - spot.y) < 40;
  spot = { x, y, size, at: now, seen: again ? spot!.seen + 1 : 1 };
  if (!again || zoomedAt) return;
  const fr = $('frame').getBoundingClientRect();
  const ox = innerWidth / 2;
  const oy = lens ? innerHeight / 2 : fr.top + fr.height / 2;
  const half = size / 2 + 8;
  const room = (d: number, before: number, after: number) => Math.min(d + half > 0 ? after / (d + half) : 9, half - d > 0 ? before / (half - d) : 9);
  const by = Math.min((fr.width * 0.5) / size, room(x - ox, ox, innerWidth - ox), room(y - oy, oy, innerHeight - oy), 5 / zoom);
  if (by < 1.25) return;
  zoom *= by;
  zoomedAt = now;
  spot = { x: ox + (x - ox) * by, y: oy + (y - oy) * by, size: size * by, at: now, seen: 2 };
  await applyZoom();
  spot.at = zoomedAt = Date.now();
}

/** 一定要后置摄像头；电脑等没有后置的，有什么用什么 */
async function openCamera() {
  const open = (which: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...which, ...SIZE } });
  let got: MediaStream;
  try {
    got = await open({ facingMode: { exact: 'environment' } });
  } catch (e) {
    if ((e as Error).name !== 'OverconstrainedError') throw e;
    return open({ facingMode: { ideal: 'environment' } });
  }
  // 安卓有几颗后置镜头时，浏览器可能给的是不能对焦的广角；编号最小的那颗是主摄（名字像 camera2 0, facing back）
  const no = (label: string) => Number(/(\d+), facing back/.exec(label)?.[1] ?? NaN);
  const now = no(got.getVideoTracks()[0].label);
  if (Number.isNaN(now)) return got;
  const main = (await navigator.mediaDevices.enumerateDevices()).filter((d) => no(d.label) < now).sort((a, b) => no(a.label) - no(b.label))[0];
  if (!main) return got;
  got.getTracks().forEach((x) => x.stop());
  return open({ deviceId: { exact: main.deviceId } }).catch(() => open({ facingMode: { exact: 'environment' } }));
}

type Still = { takePhoto(o?: object): Promise<Blob>; getPhotoCapabilities(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }> };
let still: { cam: Still; opts: object } | null = null;

/** 视频不够细（1080p 之类）又能拍照的话，读不出来时拍一张：分辨率和原相机一样 */
async function prepareStill() {
  still = null;
  const IC = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => Still }).ImageCapture;
  const track = stream?.getVideoTracks()[0];
  if (!IC || !track) return;
  // 视频已经够细：拍照不会更清楚，还要停一秒
  if (Math.min(video.videoWidth, video.videoHeight) > 1500) return;
  try {
    const cam = new IC(track);
    if (!cam.takePhoto) return;
    const c = await cam.getPhotoCapabilities();
    still = { cam, opts: c.imageWidth?.max && c.imageHeight?.max ? { imageWidth: c.imageWidth.max, imageHeight: c.imageHeight.max } : {} };
  } catch {
    // 拍不了：只用视频画面
  }
}

async function start() {
  card.hidden = true;
  tip(s.start);
  if (!navigator.mediaDevices?.getUserMedia) return show({ tone: 'err', title: s.noCam, text: s.old, refs: [] }, s.back, leave, s.close);
  try {
    stream = await openCamera();
    video.srcObject = stream;
    await video.play();
    $('zoom').hidden = false;
    await applyZoom();
    await prepareStill();
    resume();
  } catch (e) {
    const denied = ['NotAllowedError', 'SecurityError'].includes((e as Error).name);
    show({ tone: 'err', title: s.noCam, text: denied ? s.denied : s.busy, refs: [] }, s.retry, () => void start(), s.back);
  }
}

// ---- 识别 ----

type Detector = (c: HTMLCanvasElement) => Promise<Found[]>;
type NativeDetector = { new (o: { formats: string[] }): { detect(c: HTMLCanvasElement): Promise<{ rawValue: string; cornerPoints: { x: number; y: number }[] }[]> }; getSupportedFormats(): Promise<string[]> };

let onWasm: ((b: ArrayBuffer) => void) | null = null;
/** 手机页面在局域网里有同一份识别程序，让它传过来；它没回应就算了 */
const wasmFromPhone = () =>
  canPost
    ? new Promise<ArrayBuffer | null>((ok) => {
        onWasm = ok;
        setTimeout(() => ok(null), 5000);
        post({ bagscan: 'need' });
      })
    : Promise.resolve(null);

let native = false;
/** 安卓 Chrome 自带识别（快）；iPhone 等用 zxing */
async function detector(): Promise<Detector> {
  const BD = (window as unknown as { BarcodeDetector?: NativeDetector }).BarcodeDetector;
  try {
    if (BD && (await BD.getSupportedFormats()).includes('qr_code')) {
      const d = new BD({ formats: ['qr_code'] });
      native = true;
      return async (c) => (await d.detect(c)).map((x) => ({ text: x.rawValue, ok: !!x.rawValue, ...place(x.cornerPoints) }));
    }
  } catch {
    // 有这个接口但用不了：用 zxing
  }
  return zxingDetector(wasmFromPhone);
}

// 画布要留在显卡上：放在内存里的话，每次都得把整张 4K 画面搬出来，手机上要两三百毫秒
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: false })!;

/**
 * 要看的一块画面，轮流取：整个框 → 框中间放大 → 整个框 → 框的一角放大。远处的小码靠放大的，近处的靠整个框。
 * 找到过还没读出来的码时，隔一次就只看它那一小块。
 * wide：框里一直没读到，就连框外看得见的地方一起看，不用对得很齐。平时只看框里，旁边那袋的码不会被扫进来
 */
function grab(max: number, step: number, wide: boolean, photo?: ImageBitmap): boolean {
  const { videoWidth: vw, videoHeight: vh } = video;
  if (video.readyState < 2 || !vw) return false;
  const box = video.getBoundingClientRect();
  const f = $('frame').getBoundingClientRect();
  // 照片通常比视频画面高一些（4:3 和 16:9），中心是同一点
  const w = photo?.width ?? vw;
  const h = photo?.height ?? vh;
  const k = Math.min(w / vw, h / vh) / Math.max(box.width / vw, box.height / vh); // 屏幕上 1px 是画面里几像素；object-fit: cover
  const whole = Math.min(f.width * 1.15 * k, w, h);
  const kind = [0, 1, 0, 2][step % 4];
  let sw = whole;
  let sh = whole;
  let dx = 0;
  let dy = 0;
  const target = !photo && spot && Date.now() - spot.at < 1500 && step % 2 ? spot : null;
  const all = !target && wide && step % 4 === 2;
  if (target) {
    sw = sh = Math.min(Math.max(target.size * 1.7, 60) * k, w, h);
    dx = (target.x - f.left - f.width / 2) * k;
    dy = (target.y - f.top - f.height / 2) * k;
  } else if (all) {
    sw = Math.min(innerWidth * k, w);
    sh = Math.min(innerHeight * k, h);
    dy = (innerHeight / 2 - f.top - f.height / 2) * k;
  } else if (kind === 1) sw = sh = Math.min(max / 2, whole);
  else if (kind === 2) {
    const corner = Math.floor(step / 4) % 4;
    sw = sh = whole / 2;
    dx = corner % 2 ? whole / 4 : -whole / 4;
    dy = corner > 1 ? whole / 4 : -whole / 4;
  }
  const x = Math.max(0, Math.min(w - sw, w / 2 + (f.left + f.width / 2 - box.left - box.width / 2) * k + dx - sw / 2));
  const y = Math.max(0, Math.min(h - sh, h / 2 + (f.top + f.height / 2 - box.top - box.height / 2) * k + dy - sh / 2));
  const scale = Math.min(target ? 3 : kind ? 2 : 1, (all ? max * 1.6 : kind ? max : max * 1.3) / Math.max(sw, sh));
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  view.aimed = !!target;
  view.px = 1 / (k * scale);
  view.x = box.left + box.width / 2 + (x - w / 2) / k;
  view.y = box.top + box.height / 2 + (y - h / 2) / k;
  ctx.drawImage(photo ?? video, x, y, sw, sh, 0, 0, canvas.width, canvas.height);
  if (kind) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    sharpen(img.data, img.width, img.height);
    ctx.putImageData(img, 0, 0);
  }
  return true;
}

/** 拍一张来识别；拍不成就不再用拍照 */
async function fromPhoto(detect: Detector, max: number): Promise<Found[]> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(await still!.cam.takePhoto(still!.opts));
  } catch {
    still = null;
    return [];
  }
  try {
    // 整个框、中间、四个角、框外
    for (const step of [0, 1, 3, 7, 11, 15, 2]) {
      if (!scanning || !grab(max, step, true, bmp)) break;
      const found = (await detect(canvas).catch(() => [] as Found[])).filter((x) => x.ok);
      if (found.length) return found;
    }
    return [];
  } finally {
    bmp.close();
  }
}

async function loop() {
  let detect: Detector;
  try {
    detect = await detector();
  } catch {
    return show({ tone: 'err', title: s.noReader, text: s.noReaderText, refs: [] }, s.back, leave, s.close);
  }
  const max = native ? 1200 : 800;
  // 自带的识别读不出来就什么都不说；zxing 能说出“这里有一个，但读不出来”，用来自动放大。没下载下来就不自动放大
  let find: Detector | null = native ? null : detect;
  if (native)
    void zxingDetector(wasmFromPhone).then(
      (d) => (find = d),
      () => undefined,
    );
  let otherUntil = 0;
  let step = 0;
  /** 上次读到东西、或者拍完照的时间 */
  let quiet = Date.now();
  /** 框里从什么时候起一直没读到 */
  let since = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, scanning ? 15 : 200));
    if (!scanning) since = quiet = Date.now();
    if (!scanning || document.hidden || !grab(max, (step = (step + 1) % 16), !!zoomedAt || Date.now() - since > 800)) continue;
    const found = await detect(canvas).catch(() => [] as Found[]);
    let texts = found.filter((x) => x.ok).map((x) => x.text);
    if (texts.length) {
      since = quiet = Date.now();
    } else if (scanning && still && Date.now() - quiet > 1200) {
      texts = (await fromPhoto(detect, max)).map((x) => x.text);
      quiet = Date.now();
    }
    if (!texts.length && scanning && !document.hidden) {
      let part = found.find((x) => !x.ok && x.size);
      if (!part && native && find && (step % 5 === 0 || view.aimed)) part = (await find(canvas).catch(() => [] as Found[])).find((x) => x.size);
      // zxing 自己读出来了更好
      if (part?.ok) texts = [part.text];
      // 刚刚还读得出来的（多半是扫过的那袋）不用放大
      else if (part && scanning && Date.now() - since > 500) await zoomTo(part);
      else if (zoomedAt) {
        if (Date.now() - zoomedAt > 3000) zoomBack();
      } else if (!peeked && base === 1 && Date.now() - since > 3000) {
        // 太远太小，连在哪都看不出来：放大看几秒。每袋只试一次，不来回缩放
        peeked = true;
        zoom = 2;
        zoomedAt = Date.now();
        await applyZoom();
      }
    }
    if (!scanning || !texts.length) {
      if (scanning && otherUntil && Date.now() > otherUntil) {
        otherUntil = 0;
        tip(s.aim);
      }
      continue;
    }
    const now = Date.now();
    const hits = texts.filter((x) => parseLcscQr(x));
    if (hits.includes(last.text) && now - last.seen < 1200) last.seen = now;
    else if (hits.includes(last.text)) last.text = '';
    const hit = hits.find((x) => x !== last.text);
    if (hit) onHit(hit);
    else {
      otherUntil = now + 1500;
      tip(hits.length ? s.same : s.other);
    }
  }
}

function onHit(raw: string) {
  scanning = false;
  last = { text: raw, seen: Date.now() };
  const text = raw.trim();
  document.body.classList.add('is-hit');
  navigator.vibrate?.(40);
  video.pause();
  tip(s.sending);
  if (!canPost) return location.replace(backWithScan(params!.back, text));
  const id = ++msgId;
  post({ bagscan: 'code', id, text });
  // 手机页面没回应（被系统停住了、已经关了）：带着内容跳回去
  waiting = { id, text, timer: window.setTimeout(() => location.replace(backWithScan(params!.back, text)), 2000) };
}

addEventListener('message', (e) => {
  const m = e.data as PhoneToScan | null;
  if (!canPost || e.source !== opener || e.origin !== new URL(params!.back).origin || !m) return;
  if (m.bagscan === 'wasm') return onWasm?.(m.bytes);
  if (!waiting || m.id !== waiting.id) return;
  clearTimeout(waiting.timer);
  if (m.bagscan === 'ack') {
    waiting.timer = window.setTimeout(() => {
      waiting = null;
      show({ tone: 'err', title: s.slow, text: s.slowText, refs: [] }, s.next, resume);
    }, 20000);
  } else if (m.bagscan === 'result') {
    waiting = null;
    navigator.vibrate?.(m.tone === 'ok' ? 60 : [60, 80, 60]);
    show(m, s.next, resume);
  }
});

// 切走再回来：有的手机会把摄像头停掉
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && scanning) resume();
});

$('close').onclick = $('back').onclick = leave;

if (params) {
  if (canPost) post({ bagscan: 'ready' });
  void start();
  void loop();
} else {
  show({ tone: 'none', title: 'BagScan', text: s.alone, refs: [] }, s.close, () => window.close());
  $('back').hidden = $('close').hidden = $('frame').hidden = true;
  tip(s.aloneText);
}

if ('serviceWorker' in navigator)
  void navigator.serviceWorker
    .register('./sw.js')
    // 第一次打开时页面是在 sw 接管之前下载的，补进缓存。已经有的不能动：那可能是 sw 刚取来的新版
    .then(async () => {
      const cache = await caches.open('bagscan-scan-page');
      const url = new URL('.', location.href).href;
      if (!(await cache.match(url))) await cache.put(url, new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    })
    .catch(() => undefined);
