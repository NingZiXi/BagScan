// 实时扫码页：发布在官网 /scan/，由手机上的 BagScan 页面打开（为什么要单独一页，见 src/lib/scanLink.ts）。
// 画面只在手机上识别，不保存、不上传。
import { parseLcscQr } from '../src/lib/lcscQr';
import { backWithScan, readScanParams, type PhoneToScan, type ScanResult, type ScanToPhone } from '../src/lib/scanLink';
import { CACHE, zxingDetector } from './decoder';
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
  scanning = true;
}

// 标签上的码很小：画面要得细一点，再放大一些，不用把手机贴到袋子上（贴太近也对不上焦）
const SIZE = { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } };
const ZOOMS = [1, 2, 3];
const ZOOM_KEY = 'bagscan.zoom';
let zoom = 2;
try {
  const z = Number(localStorage.getItem(ZOOM_KEY));
  if (ZOOMS.includes(z)) zoom = z;
} catch {
  // 存不了就每次从 2 倍开始
}

type Caps = { zoom?: { min: number; max: number }; focusMode?: string[] };
const capsOf = (track: MediaStreamTrack) => (track.getCapabilities?.() ?? {}) as Caps;
const focus = (track: MediaStreamTrack) => (capsOf(track).focusMode?.includes('continuous') ? { focusMode: 'continuous' } : {});

/** 先用摄像头自己的变焦（细节更多），不支持或倍数不够的部分放大画面 */
async function applyZoom() {
  $('zoom').textContent = `${zoom}×`;
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  const range = capsOf(track).zoom;
  let real = 1;
  if (range && range.max > 1) {
    const want = Math.max(range.min, Math.min(range.max, zoom));
    const set = { zoom: want, ...focus(track) } as object;
    const before = track.getSettings().width ?? 0;
    try {
      await track.applyConstraints({ advanced: [set] });
      real = want;
      // 有的浏览器只设变焦会把画面尺寸丢回默认的
      if ((track.getSettings().width ?? 0) < before) await track.applyConstraints({ ...SIZE, advanced: [set] });
    } catch {
      // 设不了：全靠放大画面
    }
  }
  video.style.transform = `scale(${Math.max(1, zoom / real)})`;
}

$('zoom').onclick = () => {
  zoom = ZOOMS[(ZOOMS.indexOf(zoom) + 1) % ZOOMS.length];
  try {
    localStorage.setItem(ZOOM_KEY, String(zoom));
  } catch {
    // 同上
  }
  void applyZoom();
};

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

/** 能拍照的话，视频里读不出来时拍一张：分辨率和原相机一样，比视频画面细得多 */
async function prepareStill() {
  still = null;
  const IC = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => Still }).ImageCapture;
  const track = stream?.getVideoTracks()[0];
  if (!IC || !track) return;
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

type Detector = (c: HTMLCanvasElement) => Promise<string[]>;
type NativeDetector = { new (o: { formats: string[] }): { detect(c: HTMLCanvasElement): Promise<{ rawValue: string }[]> }; getSupportedFormats(): Promise<string[]> };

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
      return async (c) => (await d.detect(c)).map((x) => x.rawValue);
    }
  } catch {
    // 有这个接口但用不了：用 zxing
  }
  return zxingDetector(wasmFromPhone);
}

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

/**
 * 取景框里的画面（四周多留一点）：旁边那袋的码不会被扫进来。
 * 轮流取三种：整个框、框中间不缩小、框中间放大一倍再锐化，远处的小码靠后两种。photo 是同一时刻拍的照片，没有就用视频画面
 */
function grab(max: number, pass: number, photo?: ImageBitmap): boolean {
  const { videoWidth: vw, videoHeight: vh } = video;
  if (video.readyState < 2 || !vw) return false;
  const box = video.getBoundingClientRect();
  const f = $('frame').getBoundingClientRect();
  const k = Math.max(box.width / vw, box.height / vh); // object-fit: cover
  // 照片通常比视频画面高一些（4:3 和 16:9），中心是同一点
  const w = photo?.width ?? vw;
  const h = photo?.height ?? vh;
  const m = Math.min(w / vw, h / vh);
  const whole = Math.min((f.width * 1.15 * m) / k, w, h);
  const side = pass === 0 ? whole : Math.min(pass === 1 ? max : max / 2, whole);
  const cx = w / 2 + ((f.left + f.width / 2 - box.left - box.width / 2) * m) / k;
  const cy = h / 2 + ((f.top + f.height / 2 - box.top - box.height / 2) * m) / k;
  const x = Math.max(0, Math.min(w - side, cx - side / 2));
  const y = Math.max(0, Math.min(h - side, cy - side / 2));
  canvas.width = canvas.height = Math.round(Math.min(max, pass === 2 ? side * 2 : side));
  ctx.drawImage(photo ?? video, x, y, side, side, 0, 0, canvas.width, canvas.height);
  if (pass === 2) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    sharpen(img.data, img.width, img.height);
    ctx.putImageData(img, 0, 0);
  }
  return true;
}

/** 拍一张来识别；拍不成就不再用拍照 */
async function fromPhoto(detect: Detector, max: number): Promise<string[]> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(await still!.cam.takePhoto(still!.opts));
  } catch {
    still = null;
    return [];
  }
  try {
    for (let pass = 0; pass < 3; pass++) {
      if (!scanning || !grab(max, pass, bmp)) break;
      const texts = await detect(canvas).catch(() => [] as string[]);
      if (texts.length) return texts;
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
  let otherUntil = 0;
  let pass = 0;
  /** 上次读到东西、或者拍完照的时间 */
  let quiet = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, scanning ? 60 : 200));
    if (!scanning) quiet = Date.now();
    if (!scanning || document.hidden || !grab(max, (pass = (pass + 1) % 3))) continue;
    let texts = await detect(canvas).catch(() => [] as string[]);
    if (texts.length) quiet = Date.now();
    else if (scanning && still && Date.now() - quiet > 1200) {
      texts = await fromPhoto(detect, max);
      quiet = Date.now();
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
    // 第一次打开时页面是在 sw 接管之前下载的，补进缓存
    .then(async () => (await caches.open(CACHE)).put(new URL('.', location.href).href, new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    .catch(() => undefined);
