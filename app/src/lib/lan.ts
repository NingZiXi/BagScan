// 手机扫码传照片：和电脑上的局域网中转（lan/relay.mjs）通信。
// 电脑端：找中转 → 生成给手机扫的地址 → 轮询收照片、推送待补拍列表、把识别结果回给手机。
// 手机端：同源访问中转，口令 k 来自二维码里的地址。

import { t } from './i18n';
import { desktopRelayBase, inDesktop } from './desktop';
import { inEda, openExternalUrl } from './jlceda';

export interface LanInfo {
  /** 中转的地址前缀：同源为 ''，否则如 http://localhost:5190 */
  base: string;
  key: string;
  port: number;
  ips: { address: string; name: string }[];
  /** 手机上次来访距今毫秒数，没来过为 null（旧版助手没有这项） */
  phoneAgo?: number | null;
  /** 打包的 BagScan 助手的自检结果（开发脚本、旧版助手没有） */
  diag?: LanDiag | null;
}

export interface LanDiag {
  version: string;
  /** 助手自己的防火墙放行规则：ok / missing（没加上）/ dev（开发运行，不检查） */
  firewall: 'ok' | 'missing' | 'unknown' | 'dev';
  /** 电脑连着的网络：name 是 Wi-Fi 名称（网线时是网络名），alias 是网卡名 */
  networks: { name: string; alias: string; category: string }[];
}

/**
 * 插件需要的最低助手版本：中转协议有变化（加了新接口）时改成那一版。
 * 插件里带的安装程序和插件同一版本，所以连上的助手比这个旧就提示用户下载插件里的新版安装。
 */
export const HELPER_MIN = '1.0.8'; // 1.0.8：手机页面认自己打的料单标签

const verNum = (v: string) => v.split('.').map((x) => parseInt(x, 10) || 0);

/** a < b（按 x.y.z 逐段比） */
export function verLess(a: string, b: string): boolean {
  const x = verNum(a);
  const y = verNum(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/** 连着的是太旧的 BagScan 助手（返回它的版本；最早的 Node 版没有版本号，记为“旧版”）。开发服务器同源中转不算 */
export function helperOutdated(info: LanInfo | null | undefined): string | null {
  if (!info || info.base === '') return null;
  const v = info.diag?.version;
  if (!v) return '旧版'; // i18n-ignore：标记值，App 里比较后再显示 t('旧版')
  return verLess(v, HELPER_MIN) ? v : null;
}

/** 这台电脑是什么系统（决定下载哪个 BagScan 助手）；手机、平板等没有助手的返回 null */
export type HelperOs = 'windows' | 'mac' | 'linux';
export function helperOs(): HelperOs | null {
  if (typeof navigator !== 'object') return 'windows';
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return 'windows';
  if (/Android|iPhone|iPad/i.test(ua)) return null;
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Linux|X11/.test(ua)) return 'linux';
  return null;
}

/** 这台电脑能不能装 BagScan 助手（Windows、macOS、Linux 都有）；桌面版自带中转，不用助手 */
export const helperSupported = () => inDesktop() || helperOs() !== null;

/** 桌面版安装程序：最新发布里的附件（文件名固定，CI 里改的名） */
/** Windows 桌面版安装程序（防火墙放行没加上时让用户重装） */
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/NingZiXi/BagScan/releases/latest/download/BagScan-Desktop-Setup.exe';

/** BagScan 助手安装程序：最新发布里的附件（Windows 版在嘉立创里不用它，直接从插件包保存）。macOS 是压缩的 .app，Linux 是程序文件 */
export const HELPER_DOWNLOAD_URL = 'https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper.exe';
export function helperDownloadUrl(): string {
  const os = helperOs();
  if (os === 'mac') return 'https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper-macOS.zip';
  if (os === 'linux') return 'https://github.com/NingZiXi/BagScan/releases/latest/download/BagScanHelper-Linux';
  return HELPER_DOWNLOAD_URL;
}

export interface InboxItem {
  seq: number;
  /** 空 = 普通照片；否则是补拍任务 id */
  task: string;
  name: string;
  type: string;
  size: number;
}

export interface LanTask {
  id: string;
  title: string;
  hint?: string;
  /** 小图（data URL），手机上照着找那袋 */
  thumb?: string;
  /** 所在照片 id 和标签位置（相对照片宽高的 0–1 坐标），手机在整张照片上标出来 */
  photo?: string;
  box?: [number, number, number, number];
}

/** 整张照片的预览（手机上看“这袋在桌上哪儿”） */
export interface LanPreview {
  name: string;
  /** JPEG data URL，最长边约 1200px */
  url: string;
  w: number;
  h: number;
  /** 已识别的料袋（0–1 坐标） */
  bags: { box: [number, number, number, number]; label: string }[];
}

/** 手机实时扫到的二维码，用这个类型上传（请求体是二维码原文） */
export const QR_TYPE = 'text/x-bagscan-qr';

export interface LanNote {
  n: number;
  seq?: number;
  text: string;
  tone?: 'ok' | 'err';
}

/** 默认的独立局域网助手端口（lan/serve.mjs） */
export const LAN_PORT = 5190;

async function getJson<T>(url: string, init?: RequestInit, timeout = 4000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, {
      ...init,
      signal: ctl.signal,
      cache: 'no-store',
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
    return body as T;
  } finally {
    clearTimeout(t);
  }
}

/** 找电脑上的中转：先试当前网页所在的服务器，再试本机的局域网助手 */
export async function findRelay(): Promise<LanInfo | null> {
  // 桌面版：只认自己带的中转（不能连到插件的 BagScan 助手上）
  const desktop = inDesktop() ? await desktopRelayBase().catch(() => null) : null;
  if (inDesktop() && !desktop) return null;
  const bases = desktop ? [desktop] : location.protocol.startsWith('http') ? ['', `http://localhost:${LAN_PORT}`] : [`http://localhost:${LAN_PORT}`];
  for (const base of bases) {
    try {
      const info = await getJson<Omit<LanInfo, 'base'>>(`${base}/api/lan/info`, undefined, 2500);
      if (info?.key) return { ...info, base };
    } catch {
      /* 试下一个 */
    }
  }
  return null;
}

/** 这台电脑上见过 BagScan 助手（装过）：插件打开时才去拉起它，没装过不拉（否则 Windows 会弹“找不到应用打开此链接”） */
const HELPER_SEEN = 'bagscan.helperSeen';

export const helperSeen = () => inEda() && !!localStorage.getItem(HELPER_SEEN);

/**
 * 找助手；在嘉立创里没找到、但以前装过时，用 bagscan:// 在后台把它拉起来再等它就绪（助手不开机自启，嘉立创关掉后自己退出）。
 * 拉不起来（可能卸载了）就忘掉“装过”，下次不再拉。
 */
export async function ensureHelper(): Promise<LanInfo | null> {
  const found = await findRelay();
  if (found) {
    if (inEda() && found.base !== '') localStorage.setItem(HELPER_SEEN, '1');
    return found;
  }
  if (!helperSeen() || !(await openExternalUrl('bagscan://start'))) return null;
  for (let i = 0; i < 16; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const info = await findRelay();
    if (info) return info;
  }
  localStorage.removeItem(HELPER_SEEN);
  return null;
}

/** 刷新助手状态（手机连没连上、自检结果） */
export async function lanStatus(info: LanInfo): Promise<LanInfo> {
  const s = await getJson<Omit<LanInfo, 'base'>>(`${info.base}/api/lan/info`, undefined, 2500);
  return { ...s, base: info.base };
}

/** 手机要打开的地址：同源时用当前网页的路径，否则用助手托管的网页 */
export function phoneUrl(info: LanInfo, ip: string): string {
  const path = info.base === '' ? location.pathname : '/';
  return `http://${ip}:${info.port}${path}?m=${encodeURIComponent(info.key)}`;
}

const q = (info: Pick<LanInfo, 'base' | 'key'>, route: string, params: Record<string, string | number> = {}) =>
  `${info.base}/api/lan/${route}?${new URLSearchParams({ k: info.key, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) })}`;

/** wait > 0：新助手没有新的就等到有新上传再回（长轮询）；旧助手照样马上回 */
export const lanInbox = (info: LanInfo, after: number, wait = 0) => getJson<InboxItem[]>(q(info, 'inbox', wait ? { after, wait } : { after }), undefined, wait + 4000);

export async function lanFile(info: LanInfo, item: InboxItem): Promise<File> {
  const r = await fetch(q(info, 'file', { seq: item.seq }), {
    cache: 'no-store',
  });
  if (!r.ok) throw new Error(t('取照片失败：HTTP {status}', { status: r.status }));
  return new File([await r.blob()], item.name, {
    type: item.type || 'image/jpeg',
  });
}

/** 处理完这张再让中转删掉 */
export const lanAck = (info: LanInfo, seq: number) => getJson(q(info, 'ack', { seq }), { method: 'POST' }).catch(() => undefined);

/**
 * 电脑往助手写的东西（state / tasks / previews）：同一项按顺序一次只写一个，写的时候又有新的就只留最新的，
 * 免得两次 PUT 并发时旧的后到、把新的盖掉；和上次写成功的一模一样就不再写。
 */
const puts = new Map<string, { busy: boolean; last?: string; next?: { body: string; timeout: number; done: Array<(ok: boolean) => void> } }>();
function putLatest(url: string, body: string, timeout: number): Promise<boolean> {
  let slot = puts.get(url);
  if (!slot) puts.set(url, (slot = { busy: false }));
  const s = slot;
  return new Promise((resolve) => {
    if (s.next) s.next = { body, timeout, done: [...s.next.done, resolve] };
    else s.next = { body, timeout, done: [resolve] };
    if (s.busy) return;
    s.busy = true;
    void (async () => {
      while (s.next) {
        const job = s.next;
        s.next = undefined;
        let ok = true;
        if (job.body !== s.last) {
          try {
            await getJson(url, { method: 'PUT', body: job.body, headers: { 'Content-Type': 'application/json' } }, job.timeout);
            s.last = job.body;
          } catch {
            ok = false;
            s.last = undefined;
          }
        }
        job.done.forEach((f) => f(ok));
      }
      s.busy = false;
    })();
  });
}

export const lanPutTasks = (info: LanInfo, tasks: LanTask[]) => putLatest(q(info, 'tasks'), JSON.stringify(tasks), 15000);

export const lanPutPreviews = (info: LanInfo, previews: Record<string, LanPreview>) => putLatest(q(info, 'previews'), JSON.stringify(previews), 30000);

export const lanNote = (info: LanInfo, note: Omit<LanNote, 'n'>) =>
  getJson(q(info, 'note'), {
    method: 'POST',
    body: JSON.stringify(note),
    headers: { 'Content-Type': 'application/json' },
  }).catch(() => undefined);

/** 通用共享状态（电脑写，手机读） */
export const lanPutState = (info: LanInfo, name: string, value: unknown) => putLatest(q(info, 'state', { name }), JSON.stringify(value), 30000);

// ---- 扫码焊接：电脑 ↔ 手机 ----

/** 手机拍到标签后上传的任务名：内容是二维码原文（QR_TYPE）或照片（手机没读出来时让电脑识别） */
export const SOLDER_TASK = 'solder';
/** 手机上点“焊好了”：内容是 JSON {refs: string[], on: boolean} */
export const SOLDER_DONE_TASK = 'solder-done';
/** 手机上点“读取电脑上的 PCB”：电脑从嘉立创当前打开的 PCB 读位号、接着生成板图（内容为空） */
export const READ_PCB_TASK = 'read-pcb';

export interface SolderRef {
  ref: string;
  layer: 'top' | 'bottom';
  value?: string;
  reason: string;
  done: boolean;
}

/** state?name=solder：当前扫到的那袋（电脑每次扫码、勾选后更新） */
export interface SolderState {
  /** 每次变化 +1，手机据此判断要不要刷新 */
  rev: number;
  /** 板子数据的版本（换板子、更新板图时变），手机据此重新取 state?name=board */
  boardRev: string;
  boardName?: string;
  /** 已焊 / 总位号数（不含不贴） */
  progress: { done: number; total: number };
  current: null | {
    /** 对应手机上传的 seq（手机据此知道是不是自己刚扫的那袋） */
    seq?: number;
    id: number;
    lcsc?: string;
    mpn?: string;
    qty?: number;
    spec?: string;
    /** 不是扫到的袋，而是按位号查到的缺料 / 待确认那组时的说明 */
    note?: string;
    refs: SolderRef[];
    maybe: SolderRef[];
  };
  /** 扫码出错时给手机的提示（不是立创标签、电脑上还没导入板子等） */
  error?: { seq?: number; text: string };
  /** 电脑页面的情况：在不在嘉立创里（能不能读 PCB）、正在读 / 生成板图、上次读取的错误；旧电脑页没有这项 */
  /** doc：电脑上嘉立创当前打开的板子（不是 PCB 页面时 isPcb=false），手机点“读取”前告诉用户会读哪块 */
  /** edaName：电脑上的 EDA 叫什么（嘉立创 / KiCad），旧版没有这个字段 */
  pc?: { eda: boolean; edaName?: string; busy: string | null; error: string | null; doc?: { isPcb: boolean; board?: string } | null };
}

// ---- 取料焊接：电脑算好推给手机，手机照着取、勾选 ----

/** 手机上取料 / 焊接勾选：内容是 JSON {bags?: string[]（料袋 id）, refs?: string[]（位号）, on: boolean} */
export const PICK_DONE_TASK = 'pick-done';
/** 手机上换了组 / 换了只看哪面，内容是 JSON { key, side } */
export const PICK_FOCUS_TASK = 'pick-focus';
/** 手机上点“先跳过 / 取消跳过”，内容是 JSON { key, on } */
export const PICK_SKIP_TASK = 'pick-skip';

export type PickSide = 'all' | 'top' | 'bottom';
/**
 * 照片找料第 3 步电脑和手机共用的位置：正在焊哪组、只看哪面。电脑上存着，谁改了都推给对方。
 * n 每改一次加 1；by 是谁改的，自己改的推回来时不用再跟。
 */
export interface PickFocus {
  key: string | null;
  side: PickSide;
  by: 'pc' | 'phone';
  n: number;
}

/** 只看一面：每组只留这一面的位号，这一面没有位号的组不列 */
export function filterPickSide<T extends { refs: { layer: 'top' | 'bottom' }[] }>(groups: T[], side: PickSide): T[] {
  return side === 'all' ? groups : groups.map((g) => ({ ...g, refs: g.refs.filter((r) => r.layer === side) })).filter((g) => g.refs.length);
}

export interface PickGroup {
  key: string;
  /** 料袋 id；没对上料袋的位号（待确认 / 缺料）没有 */
  bag?: string;
  status: 'matched' | 'review' | 'missing';
  /** 标题：规格（值 · 封装），没有就用 C 编号 / 型号 */
  title: string;
  lcsc?: string;
  qty?: number;
  /** 料袋在哪张照片、照片上哪里（0–1 坐标），对应 previews 里的同名照片 */
  photo?: string;
  box?: [number, number, number, number];
  picked: boolean;
  /** 先跳过了：排在最后 */
  skipped?: boolean;
  refs: { ref: string; layer: 'top' | 'bottom'; value?: string; done: boolean }[];
}

/** 手机上的各种操作（改匹配、编辑 / 删除料袋、删除 / 旋转照片、清空焊接进度），内容是 JSON PhoneOp */
export const OP_TASK = 'op';

export type BagPatch = { lcsc?: string; mpn?: string; qty?: number; value?: string; package?: string; desc?: string; note?: string };

export type PhoneOp =
  /** 指定料袋（bag 为 '' = 标成缺料），和电脑“核对匹配”里的采用 / 改为 / 标记为缺料一样 */
  | { op: 'match'; items: { refs: string[]; bag: string; substitute?: boolean; note?: string }[] }
  /** 撤销人工决定，恢复自动匹配 */
  | { op: 'unmatch'; refs: string[] }
  | { op: 'bag'; id: string; patch: BagPatch }
  | { op: 'bagDel'; id: string }
  | { op: 'photoDel'; id: string }
  /** 顺时针转 turns×90° */
  | { op: 'photoRot'; id: string; turns: number }
  /** 清空焊接进度（取料、焊接的勾选） */
  | { op: 'resetSolder' }
  /** 扫码焊接时在板子图上点了别的位号：当作扫了它用的那袋（结果按这条消息的 seq 回给手机） */
  | { op: 'scanRef'; ref: string }
  /** 补拍清单里这袋没有立创标签（淘宝等）：电脑去掉未读框，在那里建一袋手动料袋，之后在电脑上填规格 */
  | { op: 'noLabel'; task: string };

/** 料袋库里的一袋（手机“建库”页） */
export interface LibBag {
  id: string;
  photo: string;
  /** 在照片上的位置（0–1 坐标） */
  box: [number, number, number, number];
  source: 'qr' | 'manual';
  lcsc?: string;
  mpn?: string;
  qty?: number;
  value?: string;
  package?: string;
  desc?: string;
  note?: string;
  /** 解析出的规格（值 · 封装 · 耐压） */
  spec?: string;
  /** 对上了几个位号 */
  refs: number;
}

/** state?name=lib：料袋库和照片（手机“建库”“核对”页用） */
export interface LibState {
  rev: number;
  photos: { id: string; name: string; w: number; h: number; bags: number; unread: number }[];
  bags: LibBag[];
  /** 核对匹配的统计（位号数） */
  count: { matched: number; review: number; missing: number; dnp: number };
  /** 有人工决定的位号（可以撤销） */
  manual: string[];
  /** 电脑上正在处理照片（旋转等） */
  busy?: string | null;
}

/** 待确认的一组的候选料袋 */
export interface ReviewCand {
  bag: string;
  lcsc?: string;
  mpn?: string;
  /** 料袋规格（值 · 封装 · 耐压） */
  spec?: string;
  qty?: number;
  reason: string;
  substitute: boolean;
  photo?: string;
  box?: [number, number, number, number];
}

/** 核对匹配里“待确认”的一组：同值同封装的位号放一起，候选按推荐度排 */
export interface ReviewGroup {
  key: string;
  /** 板子要的：值 · 封装 */
  title: string;
  /** 板子上写的 C 编号 / 型号 */
  part?: string;
  refs: { ref: string; layer: 'top' | 'bottom' }[];
  cands: ReviewCand[];
}

/** state?name=pick：取料单（照片找料第 3 步），顺序和电脑上一致：一袋一组，先取先焊 */
export interface PickState {
  rev: number;
  boardRev: string;
  groups: PickGroup[];
  /** 核对匹配里还要人看的：待确认、缺料的位号数 */
  review: number;
  missing: number;
  /** 待确认的组（手机上逐组确认）；旧电脑页没有这项 */
  reviews?: ReviewGroup[];
  /** 电脑和手机共用的：正在焊哪组、只看哪面；旧电脑页没有这项 */
  focus?: PickFocus;
  /** 电脑上开着哪页：扫码焊接 / 照片找料的取料焊接 / 别的（配合电脑时手机首页据此显示“电脑上正在焊”） */
  view?: 'scan' | 'work' | 'other';
}

/**
 * state?name=focus：正在焊哪组、电脑开着哪页。单独一小块，换组时只推它，不用把整张取料单重算重推；
 * 手机取到后并进 PickState（focus、view 两项）
 */
export interface FocusState {
  focus: PickFocus;
  view: 'scan' | 'work' | 'other';
}

// ---- 手机端（同源） ----

export const phoneKey = () => new URLSearchParams(location.search).get('m');

/**
 * 手机反复轮询的内容按 ETag 缓存：没变时助手回 304（不传内容），这里返回上次解析好的同一个对象，
 * 界面也就不用重算重画。旧助手不回 ETag，就和以前一样每次都拿全量。
 */
const etags = new Map<string, { tag: string; value: unknown }>();
async function getCached<T>(url: string, timeout = 4000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const old = etags.get(url);
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store', headers: old ? { 'If-None-Match': old.tag } : undefined });
    if (r.status === 304 && old) return old.value as T;
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
    const tag = r.headers.get('ETag');
    if (tag) etags.set(url, { tag, value: body });
    return body as T;
  } finally {
    clearTimeout(t);
  }
}

export const phoneTasks = (key: string) => getCached<LanTask[]>(q({ base: '', key }, 'tasks'));
export const phoneNotes = (key: string, after: number) => getJson<LanNote[]>(q({ base: '', key }, 'notes', { after }));
export const phonePreviews = (key: string) => getCached<Record<string, LanPreview>>(q({ base: '', key }, 'previews'), 20000);
export const phoneState = <T>(key: string, name: string, timeout = 8000) => getCached<T | null>(q({ base: '', key }, 'state', { name }), timeout);
/**
 * 手机上“取一次 → 等电脑那边有变化 → 再取”的循环。新助手有 changes 接口（长轮询），电脑一改手机马上取到；
 * 旧助手没有这个接口，退回每 interval() 毫秒问一次。返回停止函数（顺带掐掉正在等的请求）。
 */
export function phoneLoop(key: string, fetchOnce: () => Promise<void>, interval: () => number): () => void {
  let stop = false;
  let legacy = false;
  let ver = 0;
  let ctl: AbortController | null = null;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    while (!stop) {
      await fetchOnce().catch(() => undefined);
      if (stop) return;
      if (!legacy) {
        ctl = new AbortController();
        const timer = setTimeout(() => ctl?.abort(), 25_000);
        try {
          const r = await fetch(q({ base: '', key }, 'changes', { after: ver, wait: 20_000 }), { signal: ctl.signal, cache: 'no-store' });
          if (r.status === 404) legacy = true;
          else if (r.ok) {
            ver = ((await r.json()) as { ver: number }).ver;
            continue;
          }
        } catch {
          /* 断了一下：歇一会儿再取 */
        } finally {
          clearTimeout(timer);
        }
        if (stop) return;
      }
      await sleep(interval());
    }
  })();
  return () => {
    stop = true;
    ctl?.abort();
  };
}

/** 手机发给电脑的消息失败时重试几次（Wi-Fi 抖一下常见）；这些消息重复到达也没关系（设成同样的值） */
export async function retry<T>(f: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      // 口令失效（电脑上的助手重启过）重试也没用
      if (i >= tries - 1 || isKeyError(e)) throw e;
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
}
/** 重试也没发出去时给人看的话 */
export const SEND_FAIL = '没发到电脑，刚才的操作已撤回。看看手机 Wi-Fi，再点一次'; // i18n-ignore：中文原文，显示时 t(SEND_FAIL)
/** 口令不对：电脑上的助手重启过（或换了电脑），手机要重新扫码 */
export const isKeyError = (e: unknown) => String(e instanceof Error ? e.message : e).includes('口令'); // i18n-ignore：助手返回的原文
export const KEY_FAIL = '电脑上的助手重启过：在电脑上点“连接手机”，用手机重新扫二维码'; // i18n-ignore：中文原文，显示时 t(KEY_FAIL)
/** 发送失败给人看的话：口令失效要重新扫码，其他按网络问题说 */
export const sendFailText = (e: unknown) => (isKeyError(e) ? t(KEY_FAIL) : t(SEND_FAIL));

/** 上次发操作的时间：之后十秒手机问得勤一点，结果马上显示出来 */
export const opClock = { at: 0 };
/** 手机上的操作发给电脑（见 PhoneOp） */
export const sendOp = (key: string, op: PhoneOp) => {
  opClock.at = Date.now();
  return phoneUpload(key, new Blob([JSON.stringify(op)], { type: 'application/json' }), OP_TASK);
};
export const phonePing =(key: string) => getJson<{ pcOnline: boolean; pending: number }>(q({ base: '', key }, 'ping'));

/** 上传一张照片，带进度（fetch 拿不到上传进度，用 XHR） */
export function phoneUpload(key: string, file: File | Blob, task: string, onProgress?: (p: number) => void): Promise<{ seq: number; pcOnline: boolean }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(
      'POST',
      q({ base: '', key }, 'upload', {
        task,
        name: (file instanceof File && file.name) || 'photo.jpg',
      }),
    );
    x.setRequestHeader('Content-Type', file.type || 'image/jpeg');
    // 文字、操作几秒就该到；照片给足时间。没有超时的话 Wi-Fi 断了会一直卡着，后面排队的也发不出去
    x.timeout = file.size < 64 * 1024 ? 20000 : 120000;
    x.ontimeout = () => reject(new Error(t('发送超时：手机和电脑还在同一个 Wi-Fi / 热点下吗？')));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let body: { seq?: number; pcOnline?: boolean; error?: string } = {};
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* 非 JSON */
      }
      if (x.status === 200 && body.seq) resolve({ seq: body.seq, pcOnline: !!body.pcOnline });
      else reject(new Error(body.error ?? `HTTP ${x.status}`));
    };
    x.onerror = () => reject(new Error(t('网络断了：手机和电脑还在同一个 Wi-Fi / 热点下吗？')));
    x.send(file);
  });
}

/** 补拍任务 id：照片 id + 未读框坐标（下标会随补录变化，坐标不会） */
export const unreadTaskId = (photo: string, box: readonly number[]) => `u|${photo}|${box.join(',')}`;
export function parseUnreadTask(id: string): { photo: string; box: [number, number, number, number] } | null {
  const m = /^u\|([^|]+)\|(-?\d+),(-?\d+),(-?\d+),(-?\d+)$/.exec(id);
  return m ? { photo: m[1], box: [+m[2], +m[3], +m[4], +m[5]] } : null;
}
