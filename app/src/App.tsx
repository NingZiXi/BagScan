import { desktopIsMac, inDesktop } from './lib/desktop';
import { checkUpdate, getUpdateVersion, useUpdate } from './lib/update';
import { loadPrefs } from './lib/prefs';
import { titleBarDrag, WinControls } from './components/WinControls';
import { sameBoard } from './lib/boardSwitch';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Bag, Board, Box, Inventory, Match, Photo, Session } from '@schema/types';
import type { BoardArt } from './lib/boardArt';
import { BagEditor } from './components/BagEditor';
import { BoardPage } from './components/BoardPage';
import { HomePage } from './components/HomePage';
import { useBoardImport } from './components/useBoardImport';
import { warmBoardArt } from './components/BoardView';
import { ShootAnim } from './components/ModeAnim';
import { bagSpec, matchBoard } from './lib/match';
import { deferSkipped, solderGroups } from './lib/solder';
import { formatValue, packageFromFootprint } from './lib/parts';
import { PhotoView } from './components/PhotoView';
import { Icon } from './components/Icon';
import { Menu } from './components/Menu';
import { Logo } from './components/Logo';
import { HelperDownload, PhoneDialog } from './components/PhoneDialog';
import { ask, askText, DialogHost, toast } from './components/Dialogs';
import { StitchDialog } from './components/StitchDialog';
import { PhotoManager } from './components/PhotoManager';
import { WorkPage } from './components/WorkPage';
import { ScanPage, type ScanEntry } from './components/ScanPage';
import { bagFromInput, lookupBag, type LookupResult } from './lib/lookup';
import { refKey } from './lib/kicadPcb';
import { hostKind } from './lib/host';
import { rotation } from './lib/geometry';
import { autoTurns, dropUnread, isUnreadBox, newPhotoId, pruneUnread, replacePhotos, warp } from './lib/photoOps';
import { bagFromQrText, looksGarbled, mergeBags, newManualBag, scanPhoto, scanRegion } from './lib/scanner';
import { labelTextRegion, ocrAvailable, readCnum, type OcrResult } from './lib/ocr';
import {
  ensureHelper,
  helperOutdated,
  HELPER_MIN,
  helperSeen,
  lanAck,
  lanStatus,
  lanFile,
  lanInbox,
  lanNote,
  lanPutPreviews,
  lanPutState,
  lanPutTasks,
  parseUnreadTask,
  QR_TYPE,
  SOLDER_DONE_TASK,
  PICK_DONE_TASK,
  PICK_FOCUS_TASK,
  PICK_SKIP_TASK,
  type PickFocus,
  type PickSide,
  type PickState,
  type FocusState,
  OP_TASK,
  type PhoneOp,
  type LibState,
  type ReviewGroup,
  READ_PCB_TASK,
  SOLDER_TASK,
  unreadTaskId,
  type InboxItem,
  type LanInfo,
  type LanPreview,
  type LanTask,
  type SolderRef,
  type SolderState,
} from './lib/lan';
import { planStitch, suggestStitch } from './lib/stitch';
import { saveBlob } from './lib/saveFile';
import { buildBackup, describeBackup, parseBackup } from './lib/backup';
import { BomLabelsDialog } from './components/BomLabels';
import { SettingsDialog } from './components/SettingsDialog';
import { useSlideMark } from './components/useSlideMark';
import { errText, getLang, t } from './lib/i18n';
import {
  allEntries,
  replaceAll,
  clearAll,
  deletePhoto,
  emptyInventory,
  emptySession,
  loadBoard,
  loadInventory,
  loadPhotoBlob,
  loadSession,
  saveBoard,
  loadBoardArt,
  saveBoardArt,
  clearBoardArt,
  saveInventory,
  savePhotoBlob,
  saveSession,
} from './lib/store';

type Tab = 'home' | 'inventory' | 'board' | 'work' | 'scan';
/** 照片找料的三步 */
const PHOTO_TABS: Tab[] = ['inventory', 'board', 'work'];
const TAB_KEY = 'bagscan.tab';
/** 助手安装程序存下来的文件名（和 lib/saveFile.ts 里存的一致） */
const HELPER_FILE = 'BagScan助手安装程序.exe'; // i18n-ignore：显示时 t(HELPER_FILE)，和 lib/saveFile.ts 存的文件名一致
/** 列举时的分隔符：中文用顿号 / 逗号，英文用逗号 */
const listSep = (cn = '，', en = ', ') => (getLang() === 'zh' ? cn : en);
/** 一袋料的简短说明：C 编号 型号 ×数量 */
const bagLine = (b: Bag) => `${b.lcsc ?? ''} ${b.mpn ?? (b.lcsc ? '' : b.value ?? '')}${b.qty ? ` ×${b.qty}` : ''}`.trim();
const savedTab = (): Tab => {
  const t = localStorage.getItem(TAB_KEY) as Tab | null;
  return t && ['home', 'scan', ...PHOTO_TABS].includes(t) ? t : 'home';
};

interface Job {
  photo: string;
  name: string;
  done: number;
  total: number;
  found: number;
  state: 'running' | 'done' | 'error';
  message?: string;
}

export function App() {
  const [inv, setInv] = useState<Inventory | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [jobs, setJobs] = useState<Job[]>([]);
  /** 侧栏的识别结果列表展开着没有（照片多了收起来，别把搜索框挤下去） */
  const [jobsOpen, setJobsOpen] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState<'backup' | 'restore' | null>(null);
  const [tab, setTabState] = useState<Tab>(savedTab);
  /** 照片找料里上次停在哪一步，从首页/顶栏回来时接着那一步 */
  const lastPhotoTab = useRef<Tab>(PHOTO_TABS.includes(savedTab()) ? savedTab() : 'inventory');
  const setTab = (t: Tab) => {
    setTabState(t);
    localStorage.setItem(TAB_KEY, t);
    if (PHOTO_TABS.includes(t)) lastPhotoTab.current = t;
  };
  const [editing, setEditing] = useState<{ bag: Bag; isNew: boolean } | null>(null);
  const [draw, setDraw] = useState<'new' | 'rebox' | null>(null);
  // 框选时按 Esc 退出
  useEffect(() => {
    if (!draw) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDraw(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draw]);
  const [edMsg, setEdMsg] = useState<{ text: string; tone?: 'ok' | 'err' } | undefined>();
  const [edBusy, setEdBusy] = useState(false);
  /** 补录 / 编辑表单里有没保存的修改（切到别的料袋前要问一下） */
  const edDirty = useRef(false);
  const [board, setBoardState] = useState<Board | null>(null);
  const [session, setSessionState] = useState<Session>(emptySession());
  /** 照片处理（旋转、拼接、识别定位点）进行中的提示；null 表示空闲 */
  const [photoOp, setPhotoOp] = useState<string | null>(null);
  const [opMsg, setOpMsg] = useState<{ text: string; tone?: 'ok' | 'err' } | null>(null);
  const [stitchOpen, setStitchOpen] = useState(false);
  /** 照片总览（多选删除、改名） */
  const [photosOpen, setPhotosOpen] = useState(false);
  /** 用户点过“不用拼”的照片组（组内照片 id 排序后用逗号连起来） */
  const [stitchSkip, setStitchSkip] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('bagscan.stitchSkip') ?? '[]');
    } catch {
      return [];
    }
  });
  /** 最新的料袋库（异步流程里读，避免闭包拿到旧值） */
  const invRef = useRef<Inventory | null>(null);
  /** 真实板图（Gerber 渲染），没有就用简图 */
  const [art, setArtState] = useState<BoardArt | null>(null);
  // 板图一到手就在空闲时准备好位图：之后切到扫码焊接 / 照片找料，板图组件直接拿现成的
  useEffect(() => warmBoardArt(art), [art]);
  const setBoard = (b: Board, a?: BoardArt | null) => {
    setBoardState(b);
    saveBoard(b);
    // 换了一块板，旧板图作废；同一块板重新读取则先留着旧板图，等新的生成好再替换
    if (a !== undefined) setArt(a);
    else if (!art || art.board !== b.name || (board && !sameBoard(board, b))) setArt(null);
  };
  const setArt = (a: BoardArt | null) => {
    setArtState(a);
    if (a) saveBoardArt(a);
    else clearBoardArt();
  };
  /** 最新的 session：异步流程（手机消息、读 PCB）里用函数式更新，不会拿旧值覆盖掉期间的改动 */
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const setSession = (s: Session | ((prev: Session) => Session)) => {
    const next = typeof s === 'function' ? s(sessionRef.current) : s;
    sessionRef.current = next;
    setSessionState(next);
    saveSession(next);
  };
  const bi = useBoardImport({ board, art, session, onBoard: setBoard, onArt: setArt, onSession: setSession, onDropped: () => setTab('home') });

  /** 打印料袋标签弹窗 */
  const [labelsOpen, setLabelsOpen] = useState(false);

  // ---- 扫码焊接：扫码枪 / 手输 / 手机拍标签 → 板子上标出位号 ----
  const [scans, setScans] = useState<ScanEntry[]>([]);
  const [scanCur, setScanCur] = useState<number | null>(null);
  const scanSeq = useRef(0);
  /** 扫一袋：成功返回 null，失败返回给人看的原因 */
  const runLookup = (input: string | Bag, from: ScanEntry['from'], phoneSeq?: number): string | null => {
    const bag = typeof input === 'string' ? bagFromInput(input, inv?.bags ?? []) : input;
    if (!bag) return typeof input === 'string' && input.trim().startsWith('{') ? t('这不是料袋标签的二维码') : t('没认出来：扫立创料袋标签，或输入 C 编号（如 C25744）');
    if (!board) return t('电脑上还没导入板子：先在首页第 1 步导入板子');
    return pushScan(lookupBag(bag, board, inv?.bags ?? [], session.matches), from, phoneSeq);
  };
  /** 把一次查找结果记成“当前这袋”（电脑扫码页和手机都显示它） */
  const pushScan = (result: LookupResult, from: ScanEntry['from'], phoneSeq?: number): null => {
    const bag = result.bag;
    // id 带上时间：开发时热更新会把计数器清零，旧记录还在，纯计数会撞 key
    const entry: ScanEntry = { id: Date.now() * 1000 + (++scanSeq.current % 1000), time: Date.now(), from, result, phoneSeq };
    setScans((l) => [entry, ...l.filter((x) => (bag.lcsc ? x.result.bag.lcsc !== bag.lcsc : x.result.bag.id !== bag.id))].slice(0, 50));
    setScanCur(entry.id);
    return null;
  };

  /** 板子图上点了一个位号：找它用的那袋料，当作扫了这一袋。成功返回 null，否则返回给人看的原因 */
  const lookupRef = (ref: string, from: ScanEntry['from'], phoneSeq?: number): string | null => {
    if (!board) return t('电脑上还没导入板子：先在首页第 1 步导入板子');
    const m = matchBoard(board, inv?.bags ?? [], session.matches).find((x) => x.ref === ref);
    if (!m) return t('板子上没有 {ref}', { ref });
    const bag = m.bag ? inv?.bags.find((b) => b.id === m.bag) : undefined;
    if (bag) return runLookup(bag, from, phoneSeq);
    if (m.status === 'dnp') return t('{ref} 标了不贴', { ref });
    // 缺料 / 还没确定用哪袋：照样把同规格的这一组位号列出来，手头有料（比如淘宝买的、没立创标签）就能照着焊、勾焊好
    const c = m.comp;
    const pkg = packageFromFootprint(c.footprint) ?? c.footprint;
    const same = matchBoard(board, inv?.bags ?? [], session.matches).filter(
      (x) => x.status === m.status && x.comp.value === c.value && (packageFromFootprint(x.comp.footprint) ?? x.comp.footprint) === pkg && x.comp.mpn === c.mpn && x.comp.lcsc === c.lcsc,
    );
    const reason = m.status === 'review' ? t('还没确定用哪袋（核对匹配里确认）') : t('料袋库里没有这料：手头有就照样焊');
    return pushScan(
      {
        bag: { id: `ref-${ref}`, photo: '', box: [0, 0, 0, 0], source: 'manual', lcsc: c.lcsc, mpn: c.mpn, value: c.value, package: pkg },
        refs: same.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref))).map((x) => ({ comp: x.comp, reason })),
        maybe: [],
        spec: [c.value, pkg].filter(Boolean).join(' ') || undefined,
      },
      from,
      phoneSeq,
    );
  };

  // ---- 连接手机（局域网中转见 lan/relay.mjs）----
  /** undefined = 正在找 / 没开；null = 没找到局域网助手 */
  const [lan, setLan] = useState<LanInfo | null | undefined>(undefined);
  const [lanOpen, setLanOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPane, setSettingsPane] = useState<'general' | 'about'>('general');
  // 桌面版：启动后过一会儿检查更新（只检查，不下载）；有新版在右下角提示，点开是设置 → 关于
  const upd = useUpdate();
  const appUpdate = upd.status === 'available' || upd.status === 'downloading' || upd.status === 'installing' ? upd.version : undefined;
  useEffect(() => {
    if (!inDesktop() || !loadPrefs().autoUpdate) return;
    const timer = setTimeout(async () => {
      if (!(await checkUpdate(true))) return;
      const open = () => {
        setSettingsPane('about');
        setSettingsOpen(true);
      };
      toast(
        <button class="toast-link" onClick={open}>
          <b>{t('发现新版本 v{v}', { v: getUpdateVersion() })}</b>
          <span>{t('点击这里查看更新内容并安装。')}</span>
        </button>,
        'info',
        8000,
      );
    }, 3000);
    return () => clearTimeout(timer);
  }, []);
  const [lanGot, setLanGot] = useState(0);
  const [lanTaskN, setLanTaskN] = useState(0);
  /** 手机最近 15 秒内来过（手机页面每 2.5 秒问一次） */
  const [phoneOn, setPhoneOn] = useState(false);
  /** 照片找料第 3 步：正在焊哪组、只看哪面，电脑和手机共用（谁改了都同步给对方） */
  const [pickFocus, setPickFocus] = useState<PickFocus>(() => ({ key: null, side: (localStorage.getItem('bagscan.workSide') as PickSide) || 'all', by: 'pc', n: 0 }));
  const focusPick = (key: string | null, side: PickSide, by: PickFocus['by']) => {
    localStorage.setItem('bagscan.workSide', side);
    setPickFocus((cur) => (cur.key === key && cur.side === side ? cur : { key, side, by, n: cur.n + 1 }));
  };
  const lanHandle = useRef<(info: LanInfo, item: InboxItem, file: File) => Promise<void>>(async () => {});
  const thumbs = useRef(new Map<string, string>());
  const oldHelper = helperOutdated(lan);
  const oldHelperLegacy = oldHelper === '旧版'; // i18n-ignore：helperOutdated() 返回的标记值（最早的助手没有版本号）
  const [oldHelperHidden, setOldHelperHidden] = useState(false);
  const [helperSaved, setHelperSaved] = useState(false);
  const connectLan = async () => {
    setLan(undefined);
    const info = await ensureHelper();
    setLan(info);
    if (info) localStorage.setItem('bagscan.lan', '1');
  };
  // 上次连过手机 / 装过助手：插件打开时悄悄重连，助手没在运行就在后台拉起它（不弹窗）
  useEffect(() => {
    // KiCad 的页面就是助手提供的，助手一定在，直接连上
    if (localStorage.getItem('bagscan.lan') || helperSeen() || hostKind() === 'kicad' || inDesktop()) ensureHelper().then((info) => info && setLan(info));
  }, []);
  /** 已经开始处理的最后一条（按助手口令区分）：重连时会起新的收件循环，旧循环手上那批不能再处理一遍 */
  const lanDone = useRef({ key: '', seq: 0 });
  // 连上后每秒看一次有没有手机传来的照片和操作，逐条处理
  useEffect(() => {
    if (!lan) return;
    let stop = false;
    let after = 0;
    const claimed = (seq: number) => lanDone.current.key === lan.key && seq <= lanDone.current.seq;
    const tick = async () => {
      let wait = 1000;
      try {
        const t0 = Date.now();
        const items = await lanInbox(lan, after, 20_000);
        // 新助手没新东西会等满才回、有新东西马上回：接着等就行；旧助手马上回空的，歇一秒再问
        if (items.length || Date.now() - t0 > 500) wait = 0;
        // 手机上连着翻了好几组：只跟到最后那组，前面的直接确认掉（不取内容、不切过去再切回来）
        const lastFocus = Math.max(0, ...items.filter((x) => x.task === PICK_FOCUS_TASK).map((x) => x.seq));
        for (const item of items) {
          if (stop) return;
          if (claimed(item.seq)) {
            after = Math.max(after, item.seq);
            continue;
          }
          if (item.task === PICK_FOCUS_TASK && item.seq < lastFocus) {
            after = Math.max(after, item.seq);
            lanDone.current = { key: lan.key, seq: item.seq };
            await lanAck(lan, item.seq);
            continue;
          }
          // 取内容失败就停在这条，下次重试（不能跳过：跳过了它永远不会被确认，一直占着助手内存）
          const file = await lanFile(lan, item);
          if (stop) return;
          after = Math.max(after, item.seq);
          if (claimed(item.seq)) continue;
          lanDone.current = { key: lan.key, seq: item.seq };
          setLanGot((n) => n + 1);
          await lanHandle.current(lan, item, file).catch(() => undefined);
          await lanAck(lan, item.seq);
        }
      } catch {
        /* 中转暂时连不上：下次再试 */
        wait = 1000;
      }
      if (!stop) setTimeout(tick, wait);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [lan]);
  // 看手机是不是真的连着（顶栏“手机已连接”只在手机真的在线时显示）
  useEffect(() => {
    if (!lan) return setPhoneOn(false);
    let stop = false;
    const tick = async () => {
      try {
        const s = await lanStatus(lan);
        if (stop) return;
        // 助手重启过（重装、被关掉后又拉起）：口令换了，换成新连接，板子、待补拍等会重新推过去
        if (s.key !== lan.key) return setLan(s);
        setPhoneOn(s.phoneAgo != null && s.phoneAgo < 15_000);
      } catch {
        if (stop) return;
        setPhoneOn(false);
        // 助手没了：在嘉立创里试着重新拉起（以前装过才拉）
        const info = await ensureHelper().catch(() => null);
        if (stop) return;
        if (info && info.key !== lan.key) return setLan(info);
      }
      if (!stop) setTimeout(tick, 4000);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [lan]);
  // 没读出的标签发到手机“补拍标签”清单（带小图和邻袋位置，方便在桌上找到那袋）
  // 照片、未读框、料袋位置和标签有变就重推；pvRev 在照片内容变了（旋转）时加 1，转 180° 宽高不变也能发现
  const [pvRev, setPvRev] = useState(0);
  const unreadSig =
    pvRev +
    '#' +
    (inv?.photos.map((p) => `${p.id}:${p.width}x${p.height}:${(p.unread ?? []).map((b) => b.join(',')).join(';')}`).join('|') ?? '') +
    '#' +
    (inv?.bags.map((b) => `${b.photo}:${b.box.join(',')}:${b.lcsc ?? b.mpn ?? ''}`).join('|') ?? '');
  useEffect(() => {
    if (!lan || !inv) return;
    let stop = false;
    (async () => {
      const tasks = await buildTasks(inv, thumbs.current);
      if (stop) return;
      setLanTaskN(tasks.length);
      await lanPutTasks(lan, tasks).catch(() => undefined);
      const previews = await buildPreviews(inv, thumbs.current);
      if (!stop) await lanPutPreviews(lan, previews).catch(() => undefined);
    })();
    return () => {
      stop = true;
    };
  }, [lan, unreadSig]);

  // 扫码焊接：板子和板图给手机（换板子、更新板图时才推，内容大）
  const [scanErr, setScanErr] = useState<SolderState['error']>();
  // 按内容算：改了位号、位置、值，器件数不变也要重推
  const boardRev = useMemo(() => {
    if (!board) return '';
    const comps = board.components.map((c) => `${c.ref},${c.value},${c.footprint},${c.layer},${c.x},${c.y},${c.rotation}`).join(';');
    return `${board.name ?? ''}|${board.components.length}|${hash36(comps)}|${art ? `${art.viewBox.join(',')}|${art.top.length}|${art.bottom.length}` : 'noart'}`;
  }, [board, art]);
  useEffect(() => {
    if (!lan || !board) return;
    const a = art && { ...art, model: undefined };
    lanPutState(lan, 'board', { rev: boardRev, board, art: a }).catch(() => undefined);
  }, [lan, boardRev]);
  // 当前扫到的那袋和进度（每次扫码、勾选都推，手机 1 秒左右看到）
  const solderRev = useRef(0);
  useEffect(() => {
    if (!lan) return;
    const done = new Set(session.soldered);
    const cur = scans.find((x) => x.id === scanCur) ?? scans[0];
    const ref = (x: { comp: Board['components'][number]; reason: string }): SolderRef => ({ ref: x.comp.ref, layer: x.comp.layer, value: x.comp.value, reason: x.reason, done: done.has(x.comp.ref) });
    const live = board?.components.filter((c) => !c.dnp) ?? [];
    const st: SolderState = {
      rev: ++solderRev.current,
      boardRev,
      boardName: board?.name,
      progress: { done: live.filter((c) => done.has(c.ref)).length, total: live.length },
      current: cur
        ? {
            seq: cur.phoneSeq,
            id: cur.id,
            lcsc: cur.result.bag.lcsc,
            mpn: cur.result.bag.mpn,
            qty: cur.result.bag.qty,
            spec: cur.result.spec,
            // 按位号查到的缺料 / 待确认组：告诉手机这组不在料袋库里
            note: cur.result.bag.id.startsWith('ref-') ? cur.result.refs[0]?.reason : undefined,
            refs: cur.result.refs.map(ref),
            maybe: cur.result.maybe.map(ref),
          }
        : null,
      error: scanErr,
      pc: { eda: bi.eda, edaName: bi.edaName, busy: bi.loading ? t('正在读取 PCB…') : bi.artBusy, error: bi.error, doc: bi.edaDoc && { isPcb: bi.edaDoc.isPcb, board: bi.edaDoc.board } },
    };
    lanPutState(lan, 'solder', st).catch(() => undefined);
  }, [lan, scans, scanCur, session.soldered, boardRev, scanErr, bi.loading, bi.artBusy, bi.error]);
  // 料袋库、照片、匹配统计（手机“建库”“核对”页）
  const libRev = useRef(0);
  useEffect(() => {
    if (!lan || !inv) return;
    const ms = board ? matchBoard(board, inv.bags, session.matches) : [];
    const used = new Map<string, number>();
    ms.forEach((m) => m.status === 'matched' && m.bag && used.set(m.bag, (used.get(m.bag) ?? 0) + 1));
    const n = (s: string) => ms.filter((m) => m.status === s).length;
    const st: LibState = {
      rev: ++libRev.current,
      photos: inv.photos.map((p) => ({ id: p.id, name: p.name ?? p.id, w: p.width, h: p.height, bags: inv.bags.filter((b) => b.photo === p.id).length, unread: p.unread?.length ?? 0 })),
      bags: inv.bags.map((b) => {
        const sp = bagSpec(b);
        const ph = inv.photos.find((p) => p.id === b.photo);
        return {
          id: b.id,
          photo: b.photo,
          box: (ph ? [b.box[0] / ph.width, b.box[1] / ph.height, b.box[2] / ph.width, b.box[3] / ph.height].map((x) => Math.round(x * 10000) / 10000) : [0, 0, 0, 0]) as [number, number, number, number],
          source: b.source,
          lcsc: b.lcsc,
          mpn: b.mpn,
          qty: b.qty,
          value: b.value,
          package: b.package,
          desc: b.desc,
          note: b.note,
          spec: sp ? [formatValue(sp), sp.package, sp.voltage ? `${sp.voltage}V` : ''].filter(Boolean).join(' · ') : undefined,
          refs: used.get(b.id) ?? 0,
        };
      }),
      count: { matched: n('matched'), review: n('review'), missing: n('missing'), dnp: n('dnp') },
      manual: session.matches.filter((m) => m.method === 'manual' || m.confirmed).map((m) => m.ref),
      busy: photoOp,
    };
    lanPutState(lan, 'lib', st).catch(() => undefined);
  }, [lan, inv?.bags, inv?.photos, board, session.matches, photoOp]);
  // 取料单（照片找料第 3 步）：手机上照着取料、焊接；取料 / 焊接勾选后都重推
  const pickRev = useRef(0);
  useEffect(() => {
    if (!lan || !inv) return;
    const done = new Set(session.soldered);
    const picked = new Set(session.picked);
    const ms = board ? matchBoard(board, inv.bags, session.matches) : [];
    const groups = board && inv.bags.length ? deferSkipped(solderGroups(ms, inv.bags, inv.photos), session.skipped) : [];
    const skipped = new Set(session.skipped ?? []);
    const bagById = new Map(inv.bags.map((b) => [b.id, b]));
    /** 料袋在照片上的位置（0–1 坐标） */
    const where = (b: Bag | undefined) => {
      const ph = b && inv.photos.find((p) => p.id === b.photo);
      if (!ph || !b) return {};
      const box = [b.box[0] / ph.width, b.box[1] / ph.height, b.box[2] / ph.width, b.box[3] / ph.height].map((x) => Math.round(x * 10000) / 10000);
      return { photo: ph.id, box: box as [number, number, number, number] };
    };
    // 待确认：和“核对匹配”一样按 值 | 封装 | 型号 | C 编号 分组
    const rmap = new Map<string, ReviewGroup>();
    for (const m of ms) {
      if (m.status !== 'review' || !m.candidates.length) continue;
      const c = m.comp;
      const pkg = packageFromFootprint(c.footprint) ?? c.footprint?.split(':').pop();
      const key = `${c.value ?? ''}|${pkg ?? ''}|${c.mpn ?? ''}|${c.lcsc ?? ''}`;
      const g = rmap.get(key);
      if (g) {
        g.refs.push({ ref: c.ref, layer: c.layer });
        continue;
      }
      rmap.set(key, {
        key,
        title: [c.value, pkg].filter(Boolean).join(' · ') || c.mpn || c.lcsc || c.ref,
        part: [c.lcsc, c.mpn].filter(Boolean).join(' ') || undefined,
        refs: [{ ref: c.ref, layer: c.layer }],
        cands: m.candidates.slice(0, 5).map((x) => {
          const b = bagById.get(x.bag);
          const sp = b && bagSpec(b);
          return {
            bag: x.bag,
            lcsc: b?.lcsc,
            mpn: b?.mpn,
            spec: sp ? [formatValue(sp), sp.package, sp.voltage ? `${sp.voltage}V` : ''].filter(Boolean).join(' · ') : undefined,
            qty: b?.qty,
            reason: x.reason,
            substitute: x.substitute,
            ...where(b),
          };
        }),
      });
    }
    const reviews = [...rmap.values()];
    reviews.forEach((g) => g.refs.sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true })));
    const st: PickState = {
      rev: ++pickRev.current,
      boardRev,
      review: ms.filter((m) => m.status === 'review').length,
      missing: ms.filter((m) => m.status === 'missing').length,
      reviews,
      groups: groups.map((g) => {
        const b = g.bag;
        const spec = b && bagSpec(b);
        return {
          key: g.key,
          bag: b?.id,
          status: g.status,
          title: b ? [spec && formatValue(spec), spec?.package].filter(Boolean).join(' · ') || b.mpn || b.lcsc || t('料袋') : (g.title ?? ''),
          lcsc: b ? b.lcsc : g.part,
          qty: b?.qty,
          ...where(b),
          picked: !!b && picked.has(b.id),
          skipped: skipped.has(g.key) || undefined,
          refs: g.comps.map((c) => ({ ref: c.ref, layer: c.layer, value: c.value, done: done.has(c.ref) })),
        };
      }),
    };
    lanPutState(lan, 'pick', st).catch(() => undefined);
  }, [lan, inv?.bags, inv?.photos, board, boardRev, session.matches, session.picked, session.soldered, session.skipped]);
  // 正在焊哪组、电脑开着哪页：单独一小块，换组只推这个（手机长轮询，几乎马上看到）
  useEffect(() => {
    if (!lan) return;
    const st: FocusState = { focus: pickFocus, view: tab === 'scan' ? 'scan' : tab === 'work' ? 'work' : 'other' };
    lanPutState(lan, 'focus', st).catch(() => undefined);
  }, [lan, pickFocus, tab]);

  // 启动：从 IndexedDB 恢复
  useEffect(() => {
    (async () => {
      // 板子和板图一起读出来再显示，免得先画一下简图
      const [b, a] = await Promise.all([loadBoard(), loadBoardArt()]);
      setArtState(a ?? null);
      setBoardState(b ?? null);
      setSessionState(await loadSession());
      const loaded = await loadInventory();
      const u: Record<string, string> = {};
      for (const p of loaded.photos) {
        const b = await loadPhotoBlob(p.id);
        if (b) u[p.id] = URL.createObjectURL(b);
      }
      setUrls(u);
      invRef.current = loaded;
      setInv(loaded);
      setCurrent(loaded.photos[0]?.id ?? null);
      repairGarbled(loaded.bags.filter(looksGarbled));
    })();
  }, []);

  // 旧版本把二维码里的 GBK 中文解成了乱码：启动时对这些料袋的框重新识别一次，修好就写回
  const repairGarbled = async (bad: Bag[]) => {
    for (const b of bad) {
      const blob = await loadPhotoBlob(b.photo);
      if (!blob) continue;
      try {
        const fixed = await scanRegion(b.photo, blob, b.box);
        if (fixed?.id === b.id && !looksGarbled(fixed)) update((i) => ({ ...i, bags: mergeBags(i.bags, [fixed]).bags }));
      } catch {
        /* 修不好就保持原样 */
      }
    }
  };

  const update = (fn: (i: Inventory) => Inventory) =>
    setInv((prev) => {
      const next = pruneUnread(fn(prev ?? emptyInventory()));
      saveInventory(next);
      invRef.current = next;
      return next;
    });

  const setPhotoUrl = (id: string, blob: Blob) =>
    setUrls((u) => {
      if (u[id]) URL.revokeObjectURL(u[id]);
      return { ...u, [id]: URL.createObjectURL(blob) };
    });

  /** 照片顺时针转 turns×90°：重新生成图片，料袋框和二维码角点跟着转 */
  const rotatePhoto = async (p: Photo, turns: number) => {
    const blob = await loadPhotoBlob(p.id);
    if (!blob) return setOpMsg({ text: t('找不到照片原图'), tone: 'err' });
    const r = rotation(turns, p.width, p.height);
    setPhotoOp(t('正在旋转照片…'));
    try {
      const out = await warp([{ blob, M: r.M }], r.width, r.height);
      await savePhotoBlob(p.id, out);
      // 这张照片的预览、补拍小图都作废（转 180° 后宽高不变，缓存键会撞上旧图）
      for (const key of [...thumbs.current.keys()]) if (key.includes(p.id)) thumbs.current.delete(key);
      setPvRev((n) => n + 1);
      update((i) => replacePhotos(i, { [p.id]: r.M }, { id: p.id, name: p.name, width: r.width, height: r.height }));
      setPhotoUrl(p.id, out);
      setOpMsg(null);
    } catch (e) {
      setOpMsg({ text: t('旋转失败：{err}', { err: errText(e) }), tone: 'err' });
    } finally {
      setPhotoOp(null);
    }
  };

  /** 旧版本添加的照片没存二维码角点：整图重扫一次补上（顺带把新找到的料袋并进库） */
  const ensureCodes = async (ids: string[]) => {
    for (let k = 0; k < ids.length; k++) {
      const p = invRef.current?.photos.find((x) => x.id === ids[k]);
      const blob = p && (await loadPhotoBlob(p.id));
      if (!p || !blob) continue;
      const label = t('识别定位点 {i}/{total}：{name}', { i: k + 1, total: ids.length, name: p.name ?? p.id });
      setPhotoOp(label);
      try {
        const res = await scanPhoto(p.id, blob, (done, total) => setPhotoOp(`${label} ${Math.round((done / total) * 100)}%`));
        update((i) => ({
          ...i,
          // 未读框合并而不是替换：手动标的“未读出”不能被重新识别冲掉（重复的由 pruneUnread 去掉）
          photos: i.photos.map((x) => (x.id === p.id ? { ...x, codes: res.codes, unread: [...(x.unread ?? []), ...res.unread] } : x)),
          bags: mergeBags(i.bags, res.bags).bags,
        }));
      } catch (e) {
        setOpMsg({ text: t('{name} 识别失败：{err}', { name: p.name ?? p.id, err: errText(e) }), tone: 'err' });
      }
    }
    setPhotoOp(null);
  };

  /**
   * 拼好后把全景整张再扫一遍：原照片边缘被裁掉一半、或拍得太斜的标签，在全景里往往是完整的，
   * 补扫能找回来。已有料袋不动，只补新找到的；返回一句结果。
   */
  const rescanPanoramas = async (panos: { id: string; blob: Blob; name: string }[]): Promise<string> => {
    let added = 0;
    let failed = 0;
    for (const [k, p] of panos.entries()) {
      const label = panos.length > 1 ? t('补扫全景 {i}/{total}，找原照片边缘漏掉的料袋', { i: k + 1, total: panos.length }) : t('补扫全景，找原照片边缘漏掉的料袋');
      setPhotoOp(label);
      try {
        const res = await scanPhoto(p.id, p.blob, (d, total) => setPhotoOp(`${label} ${Math.round((d / total) * 100)}%`));
        added += mergeBags(invRef.current?.bags ?? [], res.bags).added;
        update((i) => {
          return {
            ...i,
            bags: mergeBags(i.bags, res.bags).bags,
            photos: i.photos.map((x) => {
              if (x.id !== p.id) return x;
              const have = new Set((x.codes ?? []).map((c) => c.text));
              return { ...x, codes: [...(x.codes ?? []), ...res.codes.filter((c) => !have.has(c.text))], unread: [...(x.unread ?? []), ...res.unread] };
            }),
          };
        });
      } catch {
        failed++;
      }
    }
    setPhotoOp(null);
    const fail = failed ? t('（{n} 张全景补扫失败，不影响已有料袋）', { n: failed }) : '';
    return (added ? t('补扫全景又找到 {n} 袋', { n: added }) : t('补扫全景没有发现漏掉的料袋')) + fail;
  };

  /** 按组拼接：每组拼成一张全景，原照片换成全景，料袋框换算过去 */
  const runStitch = async (groups: string[][]) => {
    const done: string[] = [];
    const panos: { id: string; blob: Blob; name: string }[] = [];
    let last: string | null = null;
    let failed: string | null = null;
    for (const [gi, ids] of groups.entries()) {
      const tag = groups.length > 1 ? t('第 {n} 组：', { n: gi + 1 }) : '';
      try {
        const inv0 = invRef.current;
        if (!inv0) break;
        const chosen = inv0.photos.filter((p) => ids.includes(p.id) && p.codes) as (Photo & { codes: NonNullable<Photo['codes']> })[];
        const plan = planStitch(chosen);
        setPhotoOp(t('{tag}读取照片…', { tag }));
        const sources = [];
        for (const p of chosen) {
          const blob = await loadPhotoBlob(p.id);
          if (!blob) throw new Error(t('找不到照片 {name} 的原图', { name: p.name ?? p.id }));
          sources.push({ blob, M: plan.transforms[p.id] });
        }
        const out = await warp(sources, plan.width, plan.height, (d, total) => setPhotoOp(t('{tag}生成全景 {pct}%', { tag, pct: Math.round((d / total) * 100) })));
        const id = newPhotoId();
        await savePhotoBlob(id, out);
        const name = t('全景（{n} 张）', { n: chosen.length });
        update((i) => replacePhotos(i, plan.transforms, { id, name, width: plan.width, height: plan.height }));
        setPhotoUrl(id, out);
        // 全景已经进库：先记下来，后面删原图出错也算这组拼好了
        last = id;
        panos.push({ id, blob: out, name });
        done.push(t('“{name}” {w}×{h}', { name, w: plan.width, h: plan.height }));
        for (const p of chosen) {
          // 原图已经不在照片列表里了，删不掉只是多占点空间，不影响结果
          await deletePhoto(p.id).catch(() => undefined);
          setUrls((u) => {
            if (u[p.id]) URL.revokeObjectURL(u[p.id]);
            const { [p.id]: _, ...rest } = u;
            return rest;
          });
        }
      } catch (e) {
        failed = t('{tag}拼接失败：{err}', { tag, err: errText(e) });
        break;
      }
    }
    // 关掉弹窗，结果（包括失败原因）显示在照片上方的提示条里；拼好的全景（哪怕后面某组失败了）照样补扫
    setStitchOpen(false);
    if (last) setCurrent(last);
    const found = panos.length ? await rescanPanoramas(panos) : '';
    setPhotoOp(null);
    const ok = done.length ? t('已拼好 {n} 张全景：{list}。{found}', { n: done.length, list: done.join(listSep()), found }) : '';
    if (failed) setOpMsg({ text: [ok, failed, done.length && groups.length > done.length ? t('剩下 {n} 组没拼，可以再打开拼接重试', { n: groups.length - done.length }) : ''].filter(Boolean).join(' '), tone: 'err' });
    else setOpMsg({ text: ok, tone: 'ok' });
  };

  /** 添加照片并识别；返回每张的结果（手机上传时回给手机看） */
  const addPhotos = async (files: FileList | File[] | null): Promise<{ text: string; tone?: 'ok' | 'err' }[]> => {
    const out: { text: string; tone?: 'ok' | 'err' }[] = [];
    if (!files?.length) return out;
    setTab('inventory');
    for (const file of Array.from(files)) {
      const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      await savePhotoBlob(id, file);
      setUrls((u) => ({ ...u, [id]: URL.createObjectURL(file) }));
      setJobs((j) => [...j, { photo: id, name: file.name, done: 0, total: 1, found: 0, state: 'running' }]);
      const patchJob = (p: Partial<Job>) => setJobs((js) => js.map((j) => (j.photo === id ? { ...j, ...p } : j)));
      try {
        const res = await scanPhoto(id, file, (done, total, found) => patchJob({ done, total, found }));
        let photo: Photo = { id, name: file.name.replace(/\.[^.]+$/, ''), width: res.width, height: res.height, codes: res.codes, unread: res.unread };
        let found = res.bags;
        // 按二维码方向自动转正（标签文字朝上），料袋框跟着转
        const turns = autoTurns(photo);
        let turned = false;
        if (turns) {
          try {
            patchJob({ done: 1, total: 1, found: found.length });
            const r = rotation(turns, photo.width, photo.height);
            const out = await warp([{ blob: file, M: r.M }], r.width, r.height);
            await savePhotoBlob(id, out);
            setPhotoUrl(id, out);
            const t = replacePhotos({ ...emptyInventory(), photos: [photo], bags: found }, { [id]: r.M }, { id, name: photo.name, width: r.width, height: r.height });
            photo = t.photos[0];
            found = t.bags;
            turned = true;
          } catch {
            /* 转不了就保持原方向 */
          }
        }
        let added = 0;
        let dup = 0;
        let fixed = 0;
        update((i) => {
          const m = mergeBags(i.bags, found);
          added = m.added;
          dup = m.dup;
          fixed = m.updated;
          return { ...i, photos: [...i.photos, photo], bags: m.bags };
        });
        setCurrent(id);
        // 一句话分几段拼：每段各自翻译（段数组合太多，没法写成一整句）
        const message =
          t('识别 {n} 袋', { n: res.bags.length }) +
          (dup ? (fixed ? t('（{n} 袋在其他照片里已有，其中 {fixed} 袋更新了二维码内容）', { n: dup, fixed }) : t('（{n} 袋在其他照片里已有）', { n: dup })) : '') +
          (res.others.length ? t('，另有 {n} 个非立创码', { n: res.others.length }) : '') +
          (turned ? t('，已自动转正') : '') +
          (res.unread.length ? t('，另有 {n} 个标签没读出来（橙色虚线框：点框补录，或用手机近拍补录）', { n: res.unread.length }) : '') +
          (res.qrSize && res.qrSize < 140 ? t('。二维码在照片里只有约 {px} 像素，靠近些拍（≥150 像素）能读出更多', { px: res.qrSize }) : '') +
          (res.failed ? t('。注意：{failed}/{total} 块识别出错（{err}），结果可能偏少', { failed: res.failed, total: res.total, err: res.firstError ?? t('未知错误') }) : '');
        patchJob({ state: 'done', found: res.bags.length, message });
        out.push({ text: message, tone: 'ok' });
        void added;
      } catch (e) {
        const message = errText(e);
        patchJob({ state: 'error', message });
        out.push({ text: t('识别失败：{err}', { err: message }), tone: 'err' });
      }
    }
    return out;
  };

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = useMemo(() => {
    if (!inv) return [];
    if (!terms.length) return inv.bags;
    return inv.bags.filter((b) => {
      const hay = [b.lcsc, b.mpn, b.value, b.package, b.desc, b.slot, b.note].filter(Boolean).join(' ').toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [inv, query]);
  const hitSet = useMemo(() => new Set(terms.length ? hits.map((b) => b.id) : []), [hits]);
  /** 照片找料的匹配统计（子导航上显示“待确认”几个） */
  const matchStat = useMemo(() => {
    if (!board || !inv?.bags.length) return { review: 0, matched: 0 };
    const ms = matchBoard(board, inv.bags, session.matches);
    return { review: ms.filter((m) => m.status === 'review').length, matched: ms.filter((m) => m.status === 'matched').length };
  }, [board, inv?.bags, session.matches]);
  /** 焊接进度：照片找料、扫码焊接共用一份 */
  const progress = useMemo(() => {
    const live = board?.components.filter((c) => !c.dnp) ?? [];
    const done = new Set(session.soldered);
    return { done: live.filter((c) => done.has(c.ref)).length, total: live.length };
  }, [board, session.soldered]);

  if (!inv) return <div class="boot">{t('加载中…')}</div>;

  const photo = inv.photos.find((p) => p.id === current) ?? null;
  /** 表单里有没保存的修改时先问一句；返回 true 表示可以继续（放弃修改） */
  const discardOk = async () => !editing || !edDirty.current || (await ask({ title: t('放弃没保存的修改？'), body: t('补录表单里填的内容还没保存，切走就没了。'), ok: t('放弃修改'), danger: true }));
  const select = async (b: Bag) => {
    if (editing && editing.bag.id !== b.id && !(await discardOk())) return;
    setCurrent(b.photo);
    setSelected(b.id);
    openEditor(b);
  };
  const running = jobs.some((j) => j.state === 'running');

  const clearEverything = async () => {
    const ok = await ask({ title: t('清空所有数据？'), body: t('本地所有照片、料袋、板子和匹配记录都会删除，不能撤销。需要的话先点“备份全部数据”存一份。'), ok: t('全部清空'), danger: true });
    if (!ok) return;
    await clearAll();
    Object.values(urls).forEach(URL.revokeObjectURL);
    setUrls({});
    invRef.current = emptyInventory();
    setInv(invRef.current);
    setJobs([]);
    setCurrent(null);
    setBoardState(null);
    setArtState(null);
    setSessionState(emptySession());
  };

  /** 完整备份：照片原图、料袋、板子、板图、进度全部打成一个 zip */
  const backupAll = async () => {
    setBackupBusy('backup');
    try {
      const zip = await buildBackup(await allEntries());
      await saveBlob(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), t('BagScan备份-{date}.zip', { date: new Date().toISOString().slice(0, 10) }));
    } catch (e) {
      toast(t('备份失败：{err}', { err: errText(e) }), 'err');
    } finally {
      setBackupBusy(null);
    }
  };
  /** 从备份恢复：先说清楚备份里有什么、会替换掉当前数据，确认后整体替换再重新载入 */
  const restoreFrom = async (f: File) => {
    setBackupBusy('restore');
    try {
      const items = parseBackup(new Uint8Array(await f.arrayBuffer()));
      const d = describeBackup(items);
      const ok = await ask({
        title: t('用这个备份替换当前数据？'),
        body: d.board
          ? t('备份里有 {bags} 袋料、{photos} 张照片，板子“{board}”。当前的照片、料袋、板子和进度都会被替换，不能撤销；需要的话先点“备份”存一份当前的。', { bags: d.bags, photos: d.photos, board: d.board })
          : t('备份里有 {bags} 袋料、{photos} 张照片，没有板子。当前的照片、料袋、板子和进度都会被替换，不能撤销；需要的话先点“备份”存一份当前的。', { bags: d.bags, photos: d.photos }),
        ok: t('恢复'),
        danger: true,
      });
      if (!ok) return;
      await replaceAll(items);
      location.reload();
    } catch (e) {
      toast(t('恢复失败：{err}。原来的数据没有改动。', { err: errText(e) }), 'err');
    } finally {
      setBackupBusy(null);
    }
  };

  // ---- 手动补录 / 编辑 ----
  const openEditor = (b: Bag, isNew = false, msg?: { text: string; tone?: 'ok' | 'err' }) => {
    edDirty.current = false;
    setEditing({ bag: b, isNew });
    setEdMsg(msg);
    setDraw(null);
  };
  const closeEditor = () => {
    setEditing(null);
    setEdMsg(undefined);
    setDraw(null);
  };

  /**
   * 二维码读不出时读标签上的文字（只读 C 编号，多种放大一致才预填），打开补录表单。
   * blob/region 是要读的图和范围（可以是原照片，也可以是手机补拍的近照）。返回一句给手机看的结果。
   */
  const ocrPrefill = async (draft: Bag, isNew: boolean, blob: Blob, region: Box): Promise<string> => {
    const manual = t('请手动填写（照着标签上的 C 编号、型号、数量）');
    if (!ocrAvailable || draft.lcsc) {
      openEditor(draft, isNew, { text: t('没识别出立创二维码，{manual}', { manual }), tone: 'err' });
      return t('二维码没读出来，请在电脑上手动填写');
    }
    let r: OcrResult;
    try {
      r = await readCnum(blob, region, (stage) => setEdMsg({ text: t('二维码读不出，正在识别标签文字：{stage}', { stage }) }));
    } catch (e) {
      openEditor(draft, isNew, { text: t('没识别出立创二维码，文字识别也失败（{err}），{manual}', { err: errText(e), manual }), tone: 'err' });
      return t('二维码和文字都没读出来，请在电脑上手动填写');
    }
    if (!r.value) {
      const hint =
        r.candidates.length > 1
          ? t('文字识别结果不一致（{list}），', { list: r.candidates.join(' / ') })
          : r.candidates.length
            ? t('文字识别没把握（只在部分放大下读出 {c}，可能有错），', { c: r.candidates[0] })
            : t('文字识别也没读到 C 编号，');
      openEditor(draft, isNew, { text: t('二维码读不出，{hint}{manual}', { hint, manual }), tone: 'err' });
      return t('二维码没读出来，{hint}请在电脑上手动填写', { hint });
    }
    const cur = invRef.current ?? inv;
    const dup = cur.bags.find((b) => b.lcsc === r.value && b.id !== draft.id);
    // BOM 大多没填 C 编号时“不在 BOM 里”没有意义，只说核对不了
    const withLcsc = board?.components.filter((c) => c.lcsc).length ?? 0;
    const inBom = board?.components.some((c) => c.lcsc === r.value);
    const notInBom = !!board && !inBom && withLcsc >= board.components.length * 0.8;
    const bomNote = !board ? '' : inBom ? t('在板子 BOM 里') : notInBom ? t('不在板子 BOM 里') : t('板子 BOM 只有 {n}/{total} 个器件填了 C 编号，没法核对', { n: withLcsc, total: board.components.length });
    const notes = [bomNote, dup ? t('库里已有一袋 {part}，确认不是同一袋', { part: `${r.value}${dup.mpn ? ` ${dup.mpn}` : ''}` }) : ''].filter(Boolean);
    openEditor({ ...draft, lcsc: r.value }, isNew, {
      text: notes.length
        ? t('文字识别出 {v}（{notes}），请对照标签核对，并补上型号和数量后保存', { v: r.value, notes: notes.join(listSep('；', '; ')) })
        : t('文字识别出 {v}，请对照标签核对，并补上型号和数量后保存', { v: r.value }),
      tone: notInBom || dup ? 'err' : undefined,
    });
    return t('二维码没读出来，文字识别为 {v}，已在电脑上预填，请在电脑上核对保存', { v: r.value });
  };

  /** 补录读不出的框先标成“未读出”（橙色虚线框），手机“补拍”列表里会出现，之后统一近拍补上 */
  const markUnread = (draft: Bag) => {
    const box = draft.box.map(Math.round) as Box;
    const cur = invRef.current ?? inv;
    const ph = cur.photos.find((p) => p.id === draft.photo);
    const center = (b: Box): [number, number] => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    const inBox = ([x, y]: [number, number], b: Box) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
    // 和已有料袋重叠的框会被当成重复的去掉，这里先说清楚，别让用户以为标上了
    const hit = cur.bags.find((b) => b.photo === draft.photo && (inBox(center(box), b.box) || inBox(center(b.box), box)));
    if (hit) {
      setEdMsg({
        text: inBox(center(box), hit.box)
          ? t('这里已经是料袋 {name} 了，不用再标。', { name: hit.lcsc ?? hit.mpn ?? '' })
          : t('框太大，把旁边已经认出的 {name} 也圈进去了。点“重新框选”，只圈住看不清的那个标签。', { name: hit.lcsc ?? hit.mpn ?? t('料袋') }),
        tone: 'err',
      });
      return;
    }
    const already = ph?.unread?.some((u) => inBox(center(box), u));
    if (!already) update((i) => ({ ...i, photos: i.photos.map((p) => (p.id === draft.photo ? { ...p, unread: [...(p.unread ?? []), box] } : p)) }));
    closeEditor();
    setSelected(null);
    setOpMsg({
      text: already
        ? t('这里本来就标着“未读出”。手机连上电脑后，在“补拍标签”里统一近拍补上，或之后点这个框再补录。')
        : t('已标成“未读出”（橙色虚线框）。手机连上电脑后，在“补拍标签”里统一近拍补上，或之后点这个框再补录。'),
      tone: 'ok',
    });
  };

  /** 认错了的“未读出”框（桌面反光、空白处）：直接删掉，手机“补拍标签”里也不再出现 */
  const removeUnread = (draft: Bag) => {
    update((i) => dropUnread(i, draft.photo, draft.box));
    closeEditor();
    setSelected(null);
    setOpMsg({ text: t('已删掉这个“未读出”框。'), tone: 'ok' });
  };

  /** 对框内区域识别二维码：识别到就用二维码内容，否则保持手动 */
  const tryRegion = async (draft: Bag, isNew: boolean, ocrRegion?: Box) => {
    const blob = await loadPhotoBlob(draft.photo);
    if (!blob) return openEditor(draft, isNew, { text: t('找不到照片原图'), tone: 'err' });
    setEdBusy(true);
    openEditor(draft, isNew, { text: t('正在放大识别框内二维码…') });
    try {
      const found = await scanRegion(draft.photo, blob, draft.box);
      if (!found) {
        await ocrPrefill(draft, isNew, blob, ocrRegion ?? padBox(draft.box, 0.1));
        return;
      }
      const existing = inv.bags.find((b) => b.id === found.id && b.id !== draft.id);
      if (existing) {
        const ph = inv.photos.find((p) => p.id === existing.photo)?.name ?? existing.photo;
        closeEditor();
        select(existing);
        toast(t('这袋（{part}）已经在库里了，位于照片“{photo}”，已为你定位过去。', { part: `${existing.lcsc} ${existing.mpn ?? ''}`.trim(), photo: ph }));
        return;
      }
      // 识别成功：换成二维码料袋（保留用户已填的规格/备注）
      const merged: Bag = { ...found, value: draft.value, package: draft.package, desc: draft.desc, note: draft.note };
      if (!isNew) {
        update((i) => ({ ...i, bags: i.bags.map((b) => (b.id === draft.id ? merged : b)) }));
        setSelected(merged.id);
        openEditor(merged, false, { text: t('识别成功：{part}，已保存', { part: `${found.lcsc} ${found.mpn ?? ''}`.trim() }), tone: 'ok' });
      } else openEditor(merged, true, { text: t('识别成功：{part}', { part: `${found.lcsc} ${found.mpn ?? ''}`.trim() }), tone: 'ok' });
    } catch (e) {
      openEditor(draft, isNew, { text: t('识别出错：{err}', { err: errText(e) }), tone: 'err' });
    } finally {
      setEdBusy(false);
    }
  };

  /** 处理手机传来的一张照片：普通照片照常添加识别；补拍照片读出后放到原照片的未读框位置 */
  lanHandle.current = async (info, item, file) => {
    if (item.task === READ_PCB_TASK) {
      // 和电脑上点“读取当前 PCB”一样；正在读 / 正在生成板图时不重复读
      if (bi.eda && !bi.loading && !bi.artBusy) void bi.readCurrentPcb();
      return;
    }
    if (item.task === SOLDER_TASK) {
      let input: string | Bag | null = null;
      let fail: string | null = null;
      try {
        if (item.type.startsWith(QR_TYPE)) input = await file.text();
        else {
          // 手机没读出来，把照片发过来了：电脑再认一次，取最靠画面中间的那袋
          const bm = await createImageBitmap(file);
          const full: Box = [0, 0, bm.width, bm.height];
          bm.close();
          const res = await scanPhoto('phone', file, undefined, full);
          const d = (b: Bag) => Math.hypot((b.box[0] + b.box[2] - full[2]) / 2, (b.box[1] + b.box[3] - full[3]) / 2);
          input = [...res.bags].sort((a, b) => d(a) - d(b))[0] ?? null;
        }
      } catch (e) {
        // 出错也要回话，不然手机一直等
        fail = t('电脑没能识别这张照片（{err}），换个角度再拍', { err: errText(e) });
      }
      const err = fail ?? (input ? runLookup(input, 'phone', item.seq) : t('照片里没找到立创料袋标签的二维码，靠近一点再拍'));
      setTab('scan');
      setScanErr(err ? { seq: item.seq, text: err } : undefined);
      return;
    }
    if (item.task === PICK_DONE_TASK) {
      // 一条消息里同时带料袋和位号（“这袋焊好了”），免得两条先后到时后一条用旧的 session 覆盖前一条
      const { bags = [], refs = [], on } = JSON.parse(await file.text()) as { bags?: string[]; refs?: string[]; on: boolean };
      setSession((cur) => {
        const p2 = new Set(cur.picked);
        const s2 = new Set(cur.soldered);
        bags.forEach((b) => (on ? p2.add(b) : p2.delete(b)));
        refs.forEach((r) => (on ? s2.add(r) : s2.delete(r)));
        return { ...cur, picked: [...p2], soldered: [...s2] };
      });
      return;
    }
    if (item.task === PICK_SKIP_TASK) {
      const { key, on } = JSON.parse(await file.text()) as { key: string; on: boolean };
      setSession((cur) => {
        const s = new Set(cur.skipped ?? []);
        if (on) s.add(key);
        else s.delete(key);
        return { ...cur, skipped: [...s] };
      });
      return;
    }
    if (item.task === PICK_FOCUS_TASK) {
      const { key, side } = JSON.parse(await file.text()) as { key: string | null; side: PickSide };
      focusPick(key, side, 'phone');
      // 手机上在取料焊接：电脑这边没在改料袋库 / 核对匹配的话，跟着切到“取料焊接”对照着看
      if (board && !editing && tab !== 'inventory' && tab !== 'board') setTab('work');
      return;
    }
    if (item.task === OP_TASK) {
      await phoneOp(JSON.parse(await file.text()) as PhoneOp, item.seq);
      return;
    }
    if (item.task === SOLDER_DONE_TASK) {
      const { refs, on } = JSON.parse(await file.text()) as { refs: string[]; on: boolean };
      setSession((cur) => {
        const s2 = new Set(cur.soldered);
        refs.forEach((r) => (on ? s2.add(r) : s2.delete(r)));
        return { ...cur, soldered: [...s2] };
      });
      return;
    }
    if (!item.task) {
      for (const r of await addPhotos([file])) await lanNote(info, { seq: item.seq, ...r });
      return;
    }
    const task = parseUnreadTask(item.task);
    const cur = invRef.current;
    const ph = task && cur?.photos.find((p) => p.id === task.photo);
    if (!task || !cur || !ph) {
      await lanNote(info, { seq: item.seq, text: t('电脑上找不到这张大照片了（可能删了或拼接过），请按新的待补拍列表拍'), tone: 'err' });
      return;
    }
    // 手机实时扫码：直接是二维码原文，不用再识别图片
    if (item.type.startsWith(QR_TYPE)) {
      const qrText = (await file.text()).trim();
      // 二维码糊了，手机上手动输入的 C 编号：只有编号，型号、数量之后可以在电脑上补
      const typed = /^C\d{3,9}$/i.test(qrText) ? qrText.toUpperCase() : null;
      const bag = typed ? { ...newManualBag(ph.id, task.box), lcsc: typed } : bagFromQrText(qrText, ph.id, task.box);
      if (!bag) {
        await lanNote(info, { seq: item.seq, text: t('扫到的不是料袋标签的二维码'), tone: 'err' });
        return;
      }
      const dup = cur.bags.find((b) => b.id === bag.id);
      if (dup) {
        const where = cur.photos.find((p) => p.id === dup.photo)?.name ?? '';
        const text = t('扫到的是 {lcsc}，它已经在库里了（{where}）。是不是扫错袋了？', { lcsc: bagLine(dup), where });
        setOpMsg({ text: t('手机补扫：{text}', { text }), tone: 'err' });
        await lanNote(info, { seq: item.seq, text, tone: 'err' });
        return;
      }
      const key = task.box.join(',');
      update((i) => ({
        ...i,
        bags: [...i.bags, bag],
        photos: i.photos.map((p) => (p.id === ph.id ? { ...p, unread: p.unread?.filter((b) => b.join(',') !== key) } : p)),
      }));
      setTab('inventory');
      setCurrent(ph.id);
      setSelected(bag.id);
      const same = typed && cur.bags.find((b) => b.lcsc === typed);
      const text = typed
        ? same
          ? t('补录成功：{c}（手动输入，型号、数量可以在电脑上点这袋补上）。库里已经有一袋 {c}，确认没输错', { c: typed })
          : t('补录成功：{c}（手动输入，型号、数量可以在电脑上点这袋补上）', { c: typed })
        : t('补录成功：{part}', { part: bagLine(bag) });
      setOpMsg({ text: t('手机{text}', { text }), tone: same ? 'err' : 'ok' });
      await lanNote(info, { seq: item.seq, text, tone: same ? 'err' : 'ok' });
      return;
    }
    setTab('inventory');
    setCurrent(ph.id);
    setPhotoOp(t('正在识别手机补拍的标签…'));
    try {
      const bm = await createImageBitmap(file);
      const full: Box = [0, 0, bm.width, bm.height];
      bm.close();
      const res = await scanPhoto('phone', file, undefined, full);
      const known = new Set(cur.bags.map((b) => b.id));
      const fresh = res.bags.filter((b) => !known.has(b.id));
      if (fresh.length) {
        // 近照里可能拍进了邻袋：取离画面中心最近的那袋
        const d = (b: Bag) => Math.hypot((b.box[0] + b.box[2] - full[2]) / 2, (b.box[1] + b.box[3] - full[3]) / 2);
        const pick = [...fresh].sort((a, b) => d(a) - d(b))[0];
        const bag: Bag = { ...pick, photo: ph.id, box: task.box };
        const key = task.box.join(',');
        update((i) => ({
          ...i,
          bags: [...i.bags, bag],
          photos: i.photos.map((p) => (p.id === ph.id ? { ...p, unread: p.unread?.filter((b) => b.join(',') !== key) } : p)),
        }));
        setSelected(bag.id);
        const text = t('补录成功：{part}', { part: bagLine(bag) });
        setOpMsg({ text: t('手机{text}', { text }), tone: 'ok' });
        await lanNote(info, { seq: item.seq, text, tone: 'ok' });
        return;
      }
      if (res.bags.length) {
        const b = cur.bags.find((x) => x.id === res.bags[0].id);
        const where = cur.photos.find((p) => p.id === b?.photo)?.name ?? '';
        const text = t('拍到的是 {lcsc}，它已经在库里了（{where}）。是不是拍错袋了？', { lcsc: b?.lcsc ?? res.bags[0].lcsc ?? '', where });
        setOpMsg({ text: t('手机补拍：{text}', { text }), tone: 'err' });
        await lanNote(info, { seq: item.seq, text, tone: 'err' });
        return;
      }
      // 近照里二维码还是读不出：读文字，在电脑上打开补录表单
      setPhotoOp(null);
      const draft = newManualBag(ph.id, task.box);
      setEdBusy(true);
      openEditor(draft, true, { text: t('手机补拍的照片里也没读出二维码，正在识别标签文字…') });
      const text = await ocrPrefill(draft, true, file, full).finally(() => setEdBusy(false));
      await lanNote(info, { seq: item.seq, text: t('{text}。也可以再靠近些、对准二维码重拍', { text }), tone: 'err' });
    } catch (e) {
      const text = t('识别出错：{err}', { err: errText(e) });
      setOpMsg({ text: t('手机补拍：{text}', { text }), tone: 'err' });
      await lanNote(info, { seq: item.seq, text, tone: 'err' });
    } finally {
      setPhotoOp(null);
    }
  };

  const onDraw = (box: Box) => {
    if (!current) return;
    if (draw === 'rebox' && editing) {
      const b = { ...editing.bag, box };
      if (!editing.isNew) update((i) => ({ ...i, bags: i.bags.map((x) => (x.id === b.id ? b : x)) }));
      openEditor(b, editing.isNew, { text: editing.isNew ? t('框已更新') : t('框已更新并保存'), tone: 'ok' });
      return;
    }
    tryRegion(newManualBag(current, box), true);
  };

  const saveBag = (b: Bag) => {
    update((i) => {
      const exists = i.bags.some((x) => x.id === b.id);
      return { ...i, bags: exists ? i.bags.map((x) => (x.id === b.id ? b : x)) : [...i.bags, b] };
    });
    setSelected(b.id);
    openEditor(b, false, { text: t('已保存'), tone: 'ok' });
  };

  const deleteBag = async (b: Bag) => {
    const name = b.lcsc ?? b.mpn;
    const title = name ? t('从料袋库删除 {name}？', { name }) : t('从料袋库删除这袋？');
    if (!(await ask({ title, body: t('匹配和取料记录里对应的也会清掉。'), ok: t('删除'), danger: true }))) return;
    dropBag(b.id);
  };
  /** 删除料袋（不问）：匹配和取料记录里对应的也清掉 */
  const dropBag = (id: string) => {
    update((i) => ({ ...i, bags: i.bags.filter((x) => x.id !== id) }));
    setSession((cur) => ({ ...cur, picked: cur.picked.filter((x) => x !== id), matches: cur.matches.filter((m) => m.bag !== id) }));
    if (selected === id) setSelected(null);
    if (editing?.bag.id === id) closeEditor();
  };

  const renamePhoto = async (ph: Photo) => {
    const name = await askText({ title: t('重命名照片'), body: t('起个好认的名字，例如“电阻电容一盘”。'), value: ph.name ?? '', ok: t('保存') });
    if (!name || name === ph.name) return;
    update((i) => ({ ...i, photos: i.photos.map((x) => (x.id === ph.id ? { ...x, name } : x)) }));
  };

  /** 识别完自动找出的、可以拼成全景的照片组（去掉用户点过“不用拼”的） */
  const stitchHint = useMemo(() => suggestStitch(inv.photos).filter((g) => !stitchSkip.includes([...g].sort().join(','))), [inv.photos, stitchSkip]);
  const photoName = (id: string) => {
    const n = inv.photos.find((p) => p.id === id)?.name ?? id;
    return n.length > 12 ? `${n.slice(0, 5)}…${n.slice(-4)}` : n;
  };
  const skipStitch = (groups: string[][]) => {
    const next = [...stitchSkip, ...groups.map((g) => [...g].sort().join(','))].slice(-30);
    setStitchSkip(next);
    localStorage.setItem('bagscan.stitchSkip', JSON.stringify(next));
  };

  /** 删除照片（先问）：连同从这些照片识别出的料袋一起删（料袋离不开照片定位）；返回是否删了 */
  const removePhotos = async (ids: string[]): Promise<boolean> => {
    const phs = inv.photos.filter((p) => ids.includes(p.id));
    if (!phs.length) return false;
    const bagIds = new Set(inv.bags.filter((b) => ids.includes(b.photo)).map((b) => b.id));
    const refs = session.matches.filter((m) => m.bag && bagIds.has(m.bag)).length;
    const what = [
      bagIds.size ? (phs.length > 1 ? t('从这些照片认出的 {n} 袋料也会一起删掉', { n: bagIds.size }) : t('从这张照片认出的 {n} 袋料也会一起删掉', { n: bagIds.size })) : '',
      refs ? t('已经对上的 {n} 个位号要重新匹配', { n: refs }) : '',
    ]
      .filter(Boolean)
      .join(listSep());
    const ok = await ask({
      title: phs.length > 1 ? t('删除 {n} 张照片？', { n: phs.length }) : t('删除照片“{name}”？', { name: phs[0].name ?? phs[0].id }),
      body: what ? t('{what}。删除后不能撤销。', { what }) : t('删除后不能撤销。'),
      ok: phs.length > 1 ? t('删除 {n} 张', { n: phs.length }) : t('删除'),
      danger: true,
    });
    if (!ok) return false;
    await dropPhotos(phs);
    return true;
  };
  const removePhoto = (ph: Photo) => removePhotos([ph.id]);
  /** 删除照片（不问）：连同从它们识别出的料袋 */
  const dropPhotos = async (phs: Photo[]) => {
    const gone = new Set(phs.map((p) => p.id));
    const ids = new Set(inv.bags.filter((b) => gone.has(b.photo)).map((b) => b.id));
    const rest = inv.photos.filter((x) => !gone.has(x.id));
    update((i) => ({ ...i, photos: i.photos.filter((x) => !gone.has(x.id)), bags: i.bags.filter((b) => !gone.has(b.photo)) }));
    if (ids.size) setSession((cur) => ({ ...cur, picked: cur.picked.filter((id) => !ids.has(id)), matches: cur.matches.filter((m) => !m.bag || !ids.has(m.bag)) }));
    for (const id of gone) await deletePhoto(id).catch(() => undefined);
    setUrls((u) => {
      const r = { ...u };
      for (const id of gone) {
        if (r[id]) URL.revokeObjectURL(r[id]);
        delete r[id];
      }
      return r;
    });
    if (selected && ids.has(selected)) setSelected(null);
    if (editing && ids.has(editing.bag.id)) closeEditor();
    // 正在看的那张还在就接着看，删掉了换成剩下的第一张
    setCurrent((c) => (c && !gone.has(c) ? c : (rest[0]?.id ?? null)));
    const text =
      phs.length > 1
        ? ids.size
          ? t('已删除 {photos} 张照片和 {n} 袋料', { photos: phs.length, n: ids.size })
          : t('已删除 {n} 张照片', { n: phs.length })
        : ids.size
          ? t('已删除照片和 {n} 袋料', { n: ids.size })
          : t('已删除照片');
    setOpMsg({ text, tone: 'ok' });
  };
  const dropPhoto = (ph: Photo) => dropPhotos([ph]);

  /** 手机上的操作：和电脑上对应按钮做的事一样，只是不再弹确认（手机上已经确认过） */
  const phoneOp = async (o: PhoneOp, seq = 0) => {
    const cur = invRef.current;
    switch (o.op) {
      case 'match': {
        const ok = o.items.filter((x) => !x.bag || cur?.bags.some((b) => b.id === x.bag));
        const refs = new Set(ok.flatMap((x) => x.refs));
        const add: Match[] = ok.flatMap((x) =>
          x.refs.map(
            (ref): Match =>
              x.bag
                ? { ref, bag: x.bag, method: 'manual', confirmed: true, substitute: !!x.substitute, note: x.note ?? '手机上指定' } // i18n-ignore：存进 session 的数据（手机发来的也是这句）
                : { ref, bag: '', method: 'manual', note: '手机上标记缺料' }, // i18n-ignore：存进 session 的数据
          ),
        );
        setSession((cur) => ({ ...cur, matches: [...cur.matches.filter((m) => !refs.has(m.ref)), ...add] }));
        return;
      }
      case 'unmatch':
        setSession((cur) => ({ ...cur, matches: cur.matches.filter((m) => !o.refs.includes(m.ref)) }));
        return;
      case 'bag': {
        const b = cur?.bags.find((x) => x.id === o.id);
        if (!b) return;
        const p: Record<string, unknown> = { ...o.patch };
        // 二维码读出来的 C 编号、型号是准的，和电脑上一样不让改
        if (b.source === 'qr') {
          delete p.lcsc;
          delete p.mpn;
        }
        for (const [key, v] of Object.entries(p)) p[key] = typeof v === 'string' ? v.trim() || undefined : typeof v === 'number' && Number.isFinite(v) ? v : undefined;
        update((i) => ({ ...i, bags: i.bags.map((x) => (x.id === o.id ? ({ ...x, ...p } as Bag) : x)) }));
        return;
      }
      case 'bagDel':
        dropBag(o.id);
        return;
      case 'photoDel': {
        const ph = cur?.photos.find((x) => x.id === o.id);
        if (ph) await dropPhoto(ph);
        return;
      }
      case 'photoRot': {
        const ph = cur?.photos.find((x) => x.id === o.id);
        const t = ((o.turns % 4) + 4) % 4;
        if (ph && t && !photoOp) await rotatePhoto(ph, t);
        return;
      }
      case 'scanRef': {
        const err = lookupRef(o.ref, 'phone', seq);
        setTab('scan');
        setScanErr(err ? { seq, text: err } : undefined);
        return;
      }
      case 'resetSolder':
        setSession((cur) => ({ ...cur, picked: [], soldered: [], skipped: [] }));
        return;
      case 'noLabel': {
        const task = parseUnreadTask(o.task);
        const ph = task && cur?.photos.find((p) => p.id === task.photo);
        if (!task || !ph) return;
        const key = task.box.join(',');
        const bag: Bag = { ...newManualBag(ph.id, task.box), desc: '没有立创标签' }; // i18n-ignore：存进料袋库的数据
        update((i) => ({
          ...i,
          bags: [...i.bags, bag],
          photos: i.photos.map((p) => (p.id === ph.id ? { ...p, unread: p.unread?.filter((b) => b.join(',') !== key) } : p)),
        }));
        setOpMsg({ text: t('手机标了一袋没有立创标签的料（{photo}），已加成手动料袋：点它填上规格和封装，才能对上位号', { photo: ph.name ?? t('照片') }), tone: 'ok' });
        return;
      }
    }
  };

  const locate = (bagId: string) => {
    const b = inv.bags.find((x) => x.id === bagId);
    if (!b) return;
    setQuery('');
    select(b);
    setTab('inventory');
  };

  /** 桌面版：无边框窗口，顶栏兼当标题栏（拖动窗口、右上角窗口按钮） */
  const desk = inDesktop();

  const topRef = useRef<HTMLElement>(null);
  const subRef = useRef<HTMLElement>(null);
  useSlideMark(topRef, tab);
  useSlideMark(subRef, `${tab}|${PHOTO_TABS.includes(tab)}|${inv.bags.length}|${matchStat.review}|${getLang()}`);

  return (
    <div class="shell">
      <nav class="topbar" ref={topRef} onMouseDown={desk ? titleBarDrag : undefined}>
        <i class="slide-mark" aria-hidden="true" />
        <button class="logo" onClick={() => setTab('home')} title={t('回到首页')}>
          <Logo size={26} /> <span class="word">BagScan</span>
        </button>
        <button
          class={`board-chip${tab === 'home' ? ' is-active' : ''}${board ? '' : ' is-empty'}`}
          onClick={() => setTab('home')}
          title={board ? t('这块板子（点开可重新读取、换板子、更新板图）') : t('先导入要焊的板子')}
        >
          {bi.artBusy ? <Icon name="refresh" size={15} class="spin" /> : <Icon name="board" size={15} />}
          <span class="nm">{board ? (board.name ?? t('未命名板子')) : t('导入板子')}</span>
        </button>
        <span class="tab-sep" />
        <button data-mark class={`tab${tab === 'scan' ? ' is-active' : ''}`} onClick={() => setTab('scan')} title={t('从料盒随手拿一袋扫标签，板子上标出它焊在哪')}>
          <Icon name="scan" size={16} />
          {t('扫码焊接')}
        </button>
        <button data-mark class={`tab${PHOTO_TABS.includes(tab) ? ' is-active' : ''}`} onClick={() => setTab(lastPhotoTab.current)} title={t('料袋摊在桌上拍照，焊哪个位号，照片上圈出要拿的那袋')}>
          <Icon name="photo" size={16} />
          {t('照片找料')}
        </button>
        <span class="topbar-right">
          {progress.total > 0 && (
            <span class="prog" title={t('已焊位号 / 全部位号（不贴的不算）。照片找料、扫码焊接共用这份进度')}>
              {t('已焊')} <b>{progress.done}</b>/{progress.total}
              <i class="prog-bar">
                <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </i>
            </span>
          )}
          <button
            class="ghost icon-btn set-btn"
            onClick={() => {
              setSettingsPane(appUpdate ? 'about' : 'general');
              setSettingsOpen(true);
            }}
            title={appUpdate ? t('发现新版本 v{v}，在设置 → 关于里更新', { v: appUpdate }) : t('设置：主题、语言、检查更新，关于和开源信息')}
            aria-label={t('设置')}
          >
            <Icon name="settings" size={18} />
            {appUpdate && <i class="set-dot" />}
          </button>
          <button
            class={`phone-btn${phoneOn ? ' is-on' : ''}`}
            onClick={() => {
              setLanOpen(true);
              if (!lan) connectLan();
            }}
            title={t('手机和电脑连同一个 Wi-Fi / 热点，扫码后手机可以扫料袋、拍照建库')}
          >
            <Icon name="phone" />
            <span class="hide-sm">
              {phoneOn ? t('手机已连接') : t('连接手机')}
              {lan && lanGot ? ' · ' + t('收到 {n}', { n: lanGot }) : ''}
            </span>
            {phoneOn && <i class="dot" />}
          </button>
          {desk && !desktopIsMac() && <WinControls />}
        </span>
      </nav>
      <div class="bars">
        {PHOTO_TABS.includes(tab) && (
          <nav class="subnav" ref={subRef}>
            <i class="slide-mark" aria-hidden="true" />
            <button data-mark class={tab === 'inventory' ? 'is-active' : ''} onClick={() => setTab('inventory')}>
              <Step n={1} done={inv.bags.length > 0} />
              {t('拍照建库')} {inv.bags.length > 0 && <span class="n">{t('{n} 袋', { n: inv.bags.length })}</span>}
            </button>
            <Icon name="next" size={14} class="sn-arrow" />
            <button data-mark class={tab === 'board' ? 'is-active' : ''} onClick={() => setTab('board')}>
              <Step n={2} done={!!board && inv.bags.length > 0 && !matchStat.review} />
              {t('核对匹配')} {matchStat.review > 0 && <span class="n is-warn">{t('{n} 待确认', { n: matchStat.review })}</span>}
            </button>
            <Icon name="next" size={14} class="sn-arrow" />
            <button data-mark class={tab === 'work' ? 'is-active' : ''} onClick={() => setTab('work')} disabled={!board} title={board ? t('照片和板子并排：照着照片取料、照着板子焊接') : t('先导入板子')}>
              <Step n={3} />
              {t('取料焊接')}
            </button>
            <span class="sn-hint">
              {tab === 'inventory' ? t('把这单的料袋摊在桌上拍照，电脑自动读标签建库') : tab === 'board' ? t('料袋自动对上位号，只看待确认和缺料') : t('左边照片圈出要拿的袋，右边板子标出焊在哪')}
            </span>
          </nav>
        )}
        {oldHelper && !oldHelperHidden && (
          <div class={`update-bar${helperSaved ? ' is-done' : ''}`}>
            <Icon name={helperSaved ? 'check' : 'alert'} size={16} />
            {helperSaved ? (
              <span class="ub-text">
                <b>{t('安装程序已保存')}</b>
                <span>{t('到保存的位置双击“{file}”，会自动替换旧版，装好后插件自动重连。', { file: t(HELPER_FILE) })}</span>
              </span>
            ) : (
              <span class="ub-text">
                <b>{t('BagScan 助手需要升级')}</b>
                <span>
                  {oldHelperLegacy
                    ? t('电脑上装的是旧版，至少要 {min} 版，扫码焊接等新功能才能用。', { min: HELPER_MIN })
                    : t('电脑上装的是 {v} 版，至少要 {min} 版，扫码焊接等新功能才能用。', { v: oldHelper, min: HELPER_MIN })}
                </span>
              </span>
            )}
            <HelperDownload label={t('下载新版助手')} onSaved={() => setHelperSaved(true)} />
            <button class="ghost sm" onClick={() => setOldHelperHidden(true)}>
              {t('稍后')}
            </button>
          </div>
        )}
      </div>
      {labelsOpen && <BomLabelsDialog board={board} onClose={() => setLabelsOpen(false)} />}
      {settingsOpen && <SettingsDialog pane={settingsPane} onClose={() => setSettingsOpen(false)} />}
      {lanOpen && <PhoneDialog info={lan} received={lanGot} tasks={lanTaskN} onRetry={connectLan} onClose={() => setLanOpen(false)} />}
      {bi.inputs}
      {/* 恢复备份的文件框放在最外层：首页和拍照建库页都要用 */}
      <input
        ref={restoreInput}
        type="file"
        accept=".zip"
        hidden
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          (e.target as HTMLInputElement).value = '';
          if (f) void restoreFrom(f);
        }}
      />
      {tab === 'home' ? (
        <HomePage
          board={board}
          art={art}
          bags={inv.bags.length}
          photos={inv.photos.length}
          progress={progress}
          bi={bi}
          onMode={(m) => setTab(m === 'scan' ? 'scan' : lastPhotoTab.current)}
          phoneOn={phoneOn}
          onPhone={() => {
            setLanOpen(true);
            if (!lan) connectLan();
          }}
          backupBusy={backupBusy}
          onBackup={backupAll}
          onRestore={() => restoreInput.current?.click()}
          onLabels={() => setLabelsOpen(true)}
        />
      ) : tab === 'board' ? (
        <BoardPage inv={inv} board={board} art={art} session={session} onSession={setSession} onLocate={locate} onGoWork={() => setTab('work')} onGoInventory={() => setTab('inventory')} bi={bi} />
      ) : tab === 'scan' ? (
        <ScanPage
          board={board}
          art={art}
          session={session}
          scans={scans}
          current={scanCur}
          onCurrent={setScanCur}
          onInput={(t) => {
            const e = runLookup(t, 'input');
            if (!e) setScanErr(undefined);
            return e;
          }}
          onSession={setSession}
          onPickRef={(ref) => {
            const e = lookupRef(ref, 'input');
            if (!e) setScanErr(undefined);
            return e;
          }}
          onGoBoard={() => setTab('home')}
          onPhone={() => {
            setLanOpen(true);
            if (!lan) connectLan();
          }}
          phoneOn={phoneOn}
        />
      ) : tab === 'work' ? (
        <WorkPage
          inv={inv}
          board={board}
          art={art}
          session={session}
          urls={urls}
          onSession={setSession}
          onGoMatch={() => setTab('board')}
          focus={pickFocus}
          onFocus={(key, side) => focusPick(key, side, 'pc')}
          phoneOn={phoneOn}
        />
      ) : (
        <div class="app">
          <aside class="side">
            <header class="side-head">
              <div class="side-title">
                <h2>{t('料袋库')}</h2>
                <span class="meta">
                  {t('{n} 袋', { n: inv.bags.length })} ·{' '}
                  {inv.photos.length ? (
                    <button class="link" onClick={() => setPhotosOpen(true)} title={t('看全部照片，多选删除、改名')}>
                      {t('{n} 张照片', { n: inv.photos.length })}
                    </button>
                  ) : (
                    t('{n} 张照片', { n: 0 })
                  )}
                </span>
                <Menu
                  items={[
                    {
                      label: backupBusy === 'backup' ? t('备份中…') : t('备份全部数据'),
                      icon: 'download',
                      onClick: backupAll,
                      disabled: !!backupBusy || running || (!inv.photos.length && !board),
                      title: t('把照片、料袋、板子和焊接进度全部存成一个 zip，换电脑、重装插件后可以恢复'),
                    },
                    {
                      label: backupBusy === 'restore' ? t('恢复中…') : t('从备份恢复'),
                      icon: 'upload',
                      onClick: () => restoreInput.current?.click(),
                      disabled: !!backupBusy || running,
                      title: t('从备份 zip 恢复（会替换当前所有数据）'),
                    },
                    {
                      label: t('清空全部'),
                      icon: 'trash',
                      danger: true,
                      onClick: () => void clearEverything(),
                      disabled: running || (!inv.photos.length && !board),
                      title: t('清空本地所有照片、料袋、板子和匹配数据'),
                    },
                  ]}
                />
              </div>
              <div class="side-actions">
                <button class="primary" onClick={() => fileInput.current?.click()} disabled={running}>
                  {!running && <Icon name="plus" />}
                  {running ? t('识别中…') : t('添加照片')}
                </button>
                <button
                  onClick={() => {
                    setLanOpen(true);
                    if (!lan) connectLan();
                  }}
                  title={t('用手机扫码拍照上传')}
                >
                  <Icon name="phone" /> {t('手机拍')}
                </button>
                <button
                  class={draw === 'new' ? 'is-on' : ''}
                  onClick={async () => {
                    if (draw === 'new') return setDraw(null);
                    if (!(await discardOk())) return;
                    setEditing(null);
                    setDraw('new');
                  }}
                  disabled={running || !photo}
                  title={t('在照片上框出漏扫的标签，自动放大识别，识别不出就手动填写')}
                >
                  <Icon name="scan" />
                  {draw === 'new' ? t('取消框选') : t('框选补录')}
                </button>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  addPhotos((e.target as HTMLInputElement).files);
                  (e.target as HTMLInputElement).value = '';
                }}
              />
              {inv.bags.length > 0 && !running && (
                <div class="next-step">
                  <span class="grow">{board ? t('下一步：核对料袋和板子位号') : t('下一步：导入要焊的板子')}</span>
                  <button class="sm soft" onClick={() => setTab(board ? 'board' : 'home')}>
                    {board ? t('核对匹配') : t('导入板子')} <Icon name="next" size={14} />
                  </button>
                </div>
              )}
            </header>

            {jobs.length > 0 &&
              (() => {
                const left = jobs.filter((j) => j.state !== 'running').length;
                const live = jobs.find((j) => j.state === 'running');
                const err = jobs.filter((j) => j.state === 'error').length;
                const unread = jobs.filter((j) => inv.photos.find((p) => p.id === j.photo)?.unread?.length).length;
                const sum = [err ? t('{n} 张出错', { n: err }) : '', unread ? t('{n} 张有没读出的标签', { n: unread }) : ''].filter(Boolean).join(' · ');
                return (
                  <section class={`jobs-box${jobsOpen ? ' is-open' : ''}`}>
                    <div class="jobs-head">
                      <button class="jobs-toggle" onClick={() => setJobsOpen((o) => !o)} aria-expanded={jobsOpen} title={jobsOpen ? t('收起识别结果') : t('展开识别结果')}>
                        <Icon name="next" size={14} />
                        <span class="jobs-title">{live ? (left ? t('正在识别（已完成 {n} 张）', { n: left }) : t('正在识别…')) : t('识别结果 · {n} 张', { n: jobs.length })}</span>
                        {!live && sum && <span class={`jobs-sum${err ? ' is-err' : ''}`}>{sum}</span>}
                      </button>
                      {!live && (
                        <button class="icon-btn sm job-x" title={t('清掉这些识别结果')} onClick={() => setJobs([])}>
                          <Icon name="x" size={12} />
                        </button>
                      )}
                    </div>
                    {!jobsOpen && live && <progress class="jobs-bar" max={live.total} value={live.done} />}
                    {jobsOpen && (
                      <ul class="jobs">
                        {jobs.map((j) => {
                          const ph = inv.photos.find((p) => p.id === j.photo);
                          return (
                            <li key={j.photo} class={`job is-${j.state}${j.photo === current ? ' is-current' : ''}`}>
                              {ph ? (
                                <button class="job-name link" title={t('打开这张照片')} onClick={() => setCurrent(ph.id)}>
                                  {ph.name ?? j.name}
                                </button>
                              ) : (
                                <span class="job-name">{j.name}</span>
                              )}
                              {j.state !== 'running' && (
                                <button class="icon-btn sm job-x" title={t('去掉这条')} onClick={() => setJobs((js) => js.filter((x) => x.photo !== j.photo))}>
                                  <Icon name="x" size={12} />
                                </button>
                              )}
                              {j.state === 'running' ? (
                                <>
                                  <progress max={j.total} value={j.done} />
                                  <span class="job-msg">{t('已找到 {n}', { n: j.found })}</span>
                                </>
                              ) : (
                                <span class="job-msg" title={j.message}>
                                  {j.message}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })()}

            {editing && (
              <BagEditor
                bag={editing.bag}
                isNew={editing.isNew}
                message={edMsg}
                busy={edBusy}
                onSave={saveBag}
                onCancel={() => {
                  closeEditor();
                  if (editing.isNew) setSelected(null);
                }}
                onDelete={() => deleteBag(editing.bag)}
                onRebox={() => {
                  setCurrent(editing.bag.photo);
                  setDraw('rebox');
                  setEdMsg({ text: t('在照片上重新拖一个框') });
                }}
                onRescan={() => tryRegion(editing.bag, editing.isNew)}
                onMarkUnread={() => markUnread(editing.bag)}
                onDropUnread={editing.isNew && isUnreadBox(inv, editing.bag.photo, editing.bag.box) ? () => removeUnread(editing.bag) : undefined}
                onDirty={(d) => (edDirty.current = d)}
              />
            )}

            <div class="search-wrap">
              <Icon name="search" size={14} />
              <input class="search" type="search" placeholder={t('搜 C 编号 / 型号，空格分隔多个词')} value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
            </div>

            <ul class="bag-list">
              {hits.map((b) => {
                const sp = bagSpec(b);
                const spec = sp ? [formatValue(sp), sp.package].filter(Boolean).join(' · ') : '';
                return (
                  <li
                    key={b.id}
                    class={b.id === selected ? 'is-selected' : ''}
                    onClick={() => select(b)}
                    ref={(el) => {
                      if (el && b.id === selected && !el.dataset.shown) {
                        el.dataset.shown = '1';
                        el.scrollIntoView({ block: 'nearest' });
                      } else if (el && b.id !== selected) delete el.dataset.shown;
                    }}
                  >
                    <div class="row1">
                      <b>
                        {b.lcsc ?? b.mpn ?? b.value ?? t('未命名')}
                        {b.source === 'manual' && <span class="src-m">{t('手动')}</span>}
                      </b>
                      {spec && <span class="spec">{spec}</span>}
                      <span class="qty">×{b.qty ?? '?'}</span>
                    </div>
                    <div class="row2">{b.mpn ?? b.desc ?? '—'}</div>
                    {inv.photos.length > 1 && <div class="row3">{inv.photos.find((p) => p.id === b.photo)?.name}</div>}
                  </li>
                );
              })}
              {!inv.bags.length && (
                <li class="empty">
                  <b>{t('还没有料袋')}</b>
                  <p>{t('一张拍 10～20 袋，袋子多就分几张拍，之后可以拼成一张全景。')}</p>
                </li>
              )}
            </ul>
          </aside>

          <main class="main">
            {inv.photos.length > 0 && (
              <nav class="photo-tabs">
                <button class="pt-all" onClick={() => setPhotosOpen(true)} title={t('全部照片排开看：多选删除、改名')}>
                  <Icon name="grid" /> {t('全部')} <span class="n">{inv.photos.length}</span>
                </button>
                <button class="pt-all" onClick={() => setStitchOpen(true)} disabled={!!photoOp || running || inv.photos.length < 2} title={t('同一张桌面分几次拍的照片拼成一张全景（自动找出能拼的）')}>
                  <Icon name="stitch" /> {t('拼接')}
                </button>
                <i class="sep" />
                {inv.photos.map((p) => (
                  <button
                    key={p.id}
                    class={p.id === current ? 'is-active' : ''}
                    onClick={() => setCurrent(p.id)}
                    onDblClick={() => renamePhoto(p)}
                    title={t('{name}（双击改名）', { name: p.name ?? p.id })}
                    ref={(el) => {
                      if (el && p.id === current) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    }}
                  >
                    <span class="nm">{p.name ?? p.id}</span> <span class="n">{inv.bags.filter((b) => b.photo === p.id).length}</span>
                    {!!p.unread?.length && (
                      <span class="warn" title={t('没读出来的标签')}>
                        {' '}
                        +{p.unread.length}?
                      </span>
                    )}
                  </button>
                ))}
              </nav>
            )}
            {(opMsg || (photoOp && !stitchOpen)) && (
              <div class={`op-msg ${opMsg?.tone ? `is-${opMsg.tone}` : ''}`}>
                <Icon name={opMsg?.tone === 'ok' ? 'check' : opMsg?.tone === 'err' ? 'alert' : 'refresh'} />
                <span class="grow">{photoOp && !stitchOpen ? photoOp : opMsg?.text}</span>
                {!photoOp && (
                  <button class="ghost icon-btn sm" onClick={() => setOpMsg(null)} title={t('关闭')}>
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
            )}
            {stitchHint.length > 0 && !photoOp && !running && !stitchOpen && (
              <div class="op-msg is-tip">
                <Icon name="stitch" />
                <span class="grow">
                  <b>{stitchHint.map((g) => g.map(photoName).join(listSep('、'))).join(listSep('；', '; '))}</b>{' '}
                  {stitchHint.some((g) => photo && g.includes(photo.id) && photo.unread?.length)
                    ? t('有相同的料袋，像是同一张桌面分几次拍的。先拼成一张全景：重复的料袋只留一份，照片边缘没读出的标签多半能补回来，拼完再补录剩下的。')
                    : t('有相同的料袋，像是同一张桌面分几次拍的。先拼成一张全景：重复的料袋只留一份，照片边缘没读出的标签多半能补回来。')}
                </span>
                <button class="primary sm" onClick={() => setStitchOpen(true)}>
                  {t('拼接…')}
                </button>
                <button class="ghost sm" onClick={() => skipStitch(stitchHint)} title={t('这几张不是同一张桌面，或者就想分开放')}>
                  {t('不用拼')}
                </button>
              </div>
            )}
            {!opMsg && !photoOp && !!photo?.unread?.length && !draw && !stitchHint.some((g) => g.includes(photo.id)) && (
              <div class="op-msg is-warn">
                <Icon name="alert" />
                <span class="grow">
                  <b>{t('{n} 个标签没读出来', { n: photo.unread.length })}</b>
                  {lan ? t('（橙色虚线框）：点框就地补录，或用手机近拍补上，已发到手机“补拍标签”清单。') : t('（橙色虚线框）：点框就地补录，或用手机近拍补上。')}
                </span>
                <button
                  onClick={() => {
                    setLanOpen(true);
                    if (!lan) connectLan();
                  }}
                >
                  <Icon name="phone" size={14} /> {t('用手机补拍')}
                </button>
              </div>
            )}
            {photosOpen && (
              <PhotoManager
                photos={inv.photos}
                urls={urls}
                current={current}
                bagCount={(id) => inv.bags.filter((b) => b.photo === id).length}
                busy={photoOp ?? (running ? t('正在识别照片…') : null)}
                onOpen={(id) => {
                  setCurrent(id);
                  setPhotosOpen(false);
                }}
                onRename={renamePhoto}
                onDelete={removePhotos}
                onClose={() => setPhotosOpen(false)}
              />
            )}
            {stitchOpen && (
              <StitchDialog
                photos={inv.photos}
                urls={urls}
                bagCount={(id) => inv.bags.filter((b) => b.photo === id).length}
                busy={photoOp}
                onEnsureCodes={ensureCodes}
                onRun={runStitch}
                onClose={() => setStitchOpen(false)}
              />
            )}
            {photo && urls[photo.id] ? (
              <div class="photo-stage">
                <PhotoView
                  photo={photo}
                  url={urls[photo.id]}
                  bags={[...inv.bags, ...(editing?.isNew ? [editing.bag] : [])].filter((b) => b.photo === photo.id)}
                  selected={selected}
                  highlight={hitSet}
                  onSelect={(id) => {
                    const b = inv.bags.find((x) => x.id === id);
                    if (b) select(b);
                  }}
                  drawing={draw ?? false}
                  onDraw={onDraw}
                  unread={photo.unread}
                  onUnread={(box) => {
                    setDraw(null);
                    tryRegion(newManualBag(photo.id, box), true, labelTextRegion(box));
                  }}
                />
                {/* 只对这一张照片的操作，放在照片左上角 */}
                <div class="photo-float" role="toolbar" aria-label={t('这张照片')}>
                  <button class="ghost icon-btn" title={t('逆时针转 90°')} onClick={() => rotatePhoto(photo, 3)} disabled={!!photoOp || running}>
                    <Icon name="rotL" />
                  </button>
                  <button class="ghost icon-btn" title={t('顺时针转 90°')} onClick={() => rotatePhoto(photo, 1)} disabled={!!photoOp || running}>
                    <Icon name="rotR" />
                  </button>
                  <button
                    class="ghost"
                    title={photo.codes ? t('按标签二维码方向转正') : t('这张照片没有记录二维码位置，请用旋转按钮')}
                    onClick={() => {
                      const turns = autoTurns(photo);
                      if (turns) rotatePhoto(photo, turns);
                      else setOpMsg({ text: t('这张照片已经是正的'), tone: 'ok' });
                    }}
                    disabled={!!photoOp || running || !photo.codes?.length}
                  >
                    <Icon name="wand" /> {t('转正')}
                  </button>
                  <i class="sep" />
                  <button class="ghost icon-btn" title={t('给这张照片改名')} onClick={() => renamePhoto(photo)} disabled={!!photoOp || running}>
                    <Icon name="edit" />
                  </button>
                  <button class="ghost icon-btn danger" title={t('删除这张照片（连同从它识别出的料袋）')} onClick={() => removePhoto(photo)} disabled={!!photoOp || running}>
                    <Icon name="trash" />
                  </button>
                </div>
              </div>
            ) : (
              <div class="placeholder">
                <div class="hero">
                  <ShootAnim />
                  <b>{t('把这单的料袋摊在桌上，拍几张照片')}</b>
                  <span class="hero-btns">
                    <button class="primary" onClick={() => fileInput.current?.click()} disabled={running}>
                      <Icon name="plus" /> {t('添加照片')}
                    </button>
                    <button
                      onClick={() => {
                        setLanOpen(true);
                        if (!lan) connectLan();
                      }}
                    >
                      <Icon name="phone" /> {t('用手机拍')}
                    </button>
                  </span>
                </div>
              </div>
            )}
          </main>
        </div>
      )}
      <DialogHost />
    </div>
  );
}

/** 字符串的短哈希（FNV-1a），用来判断内容变没变 */
function hash36(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 顶栏步骤序号：做完的步骤显示对勾 */
function Step({ n, done }: { n: number; done?: boolean }) {
  return <i class={`step${done ? ' is-done' : ''}`}>{done ? <Icon name="check" size={11} /> : n}</i>;
}

/** 手机“待补拍”列表：每个未读框一项，小图里用橙框标出那个标签，并说明挨着哪袋 */
async function buildTasks(inv: Inventory, cache: Map<string, string>): Promise<LanTask[]> {
  const out: LanTask[] = [];
  let n = 0;
  for (const p of inv.photos) {
    if (!p.unread?.length) continue;
    const blob = await loadPhotoBlob(p.id);
    const near = inv.bags.filter((b) => b.photo === p.id && b.lcsc);
    for (const box of p.unread) {
      n++;
      const id = unreadTaskId(p.id, box);
      if (!cache.has(id) && blob) cache.set(id, await cropThumb(blob, box, p.width, p.height).catch(() => ''));
      const cx = (box[0] + box[2]) / 2;
      const cy = (box[1] + box[3]) / 2;
      const nb = near.sort((a, b) => Math.hypot((a.box[0] + a.box[2]) / 2 - cx, (a.box[1] + a.box[3]) / 2 - cy) - Math.hypot((b.box[0] + b.box[2]) / 2 - cx, (b.box[1] + b.box[3]) / 2 - cy))[0];
      const where = { photo: p.name ?? p.id, area: area(cx / p.width, cy / p.height), lcsc: nb?.lcsc ?? '' };
      let hint = t('在照片“{photo}”的{area}', where);
      if (nb) {
        const dx = cx - (nb.box[0] + nb.box[2]) / 2;
        const dy = cy - (nb.box[1] + nb.box[3]) / 2;
        hint =
          Math.abs(dx) > Math.abs(dy)
            ? dx > 0
              ? t('在照片“{photo}”的{area}，挨着 {lcsc} 的右边', where)
              : t('在照片“{photo}”的{area}，挨着 {lcsc} 的左边', where)
            : dy > 0
              ? t('在照片“{photo}”的{area}，挨着 {lcsc} 的下边', where)
              : t('在照片“{photo}”的{area}，挨着 {lcsc} 的上边', where);
      }
      const nb4 = (v: number[]) => v.map((x, i) => Math.round((x / (i % 2 ? p.height : p.width)) * 10000) / 10000) as [number, number, number, number];
      out.push({ id, title: t('没读出的标签 {i}', { i: n }), hint, thumb: cache.get(id) || undefined, photo: p.id, box: nb4(box) });
    }
  }
  return out;
}

/** 每张照片整张缩成预览图，带上已识别料袋的位置（手机上看“这袋在桌上哪儿”：补拍、取料、建库都用） */
async function buildPreviews(inv: Inventory, cache: Map<string, string>): Promise<Record<string, LanPreview>> {
  const out: Record<string, LanPreview> = {};
  for (const p of inv.photos) {
    const key = `pv|${p.id}|${p.width}x${p.height}`;
    if (!cache.has(key)) {
      const blob = await loadPhotoBlob(p.id);
      if (!blob) continue;
      const k = Math.min(1, 1200 / Math.max(p.width, p.height));
      const bmp = await createImageBitmap(blob, { resizeWidth: Math.round(p.width * k), resizeHeight: Math.round(p.height * k), resizeQuality: 'medium' });
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      cache.set(key, c.toDataURL('image/jpeg', 0.72));
    }
    const nb = (b: Box) => [b[0] / p.width, b[1] / p.height, b[2] / p.width, b[3] / p.height].map((x) => Math.round(x * 10000) / 10000) as [number, number, number, number];
    out[p.id] = {
      name: p.name ?? p.id,
      url: cache.get(key)!,
      w: p.width,
      h: p.height,
      bags: inv.bags.filter((b) => b.photo === p.id).map((b) => ({ box: nb(b.box), label: b.lcsc ?? b.mpn ?? '' })),
    };
  }
  return out;
}

/** 照片九宫格位置的说法（行：上中下，列：左中右） */
const AREAS = [
  ['左上角', '上方中间', '右上角'], // i18n-ignore：在 area() 里 t()
  ['左侧中部', '正中间', '右侧中部'], // i18n-ignore
  ['左下角', '下方中间', '右下角'], // i18n-ignore
];
const third = (u: number) => (u < 1 / 3 ? 0 : u < 2 / 3 ? 1 : 2);
const area = (x: number, y: number) => t(AREAS[third(y)][third(x)]);

/** 以标签为中心截一块周围区域做小图，橙框标出标签 */
async function cropThumb(blob: Blob, [x0, y0, x1, y1]: Box, W: number, H: number): Promise<string> {
  const s = Math.max(x1 - x0, y1 - y0) * 1.6;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const sx = Math.max(0, Math.round(cx - s));
  const sy = Math.max(0, Math.round(cy - s));
  const sw = Math.min(W, Math.round(cx + s)) - sx;
  const sh = Math.min(H, Math.round(cy + s)) - sy;
  const out = 240;
  const k = out / Math.max(sw, sh);
  const bmp = await createImageBitmap(blob, sx, sy, sw, sh, { resizeWidth: Math.round(sw * k), resizeHeight: Math.round(sh * k), resizeQuality: 'medium' });
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  g.strokeStyle = '#ff9500';
  g.lineWidth = 3;
  g.strokeRect((x0 - sx) * k, (y0 - sy) * k, (x1 - x0) * k, (y1 - y0) * k);
  return c.toDataURL('image/jpeg', 0.75);
}

/** 框四周各扩 k 倍边长（手画的框常常贴着文字） */
function padBox([x0, y0, x1, y1]: Box, k: number): Box {
  const dx = (x1 - x0) * k;
  const dy = (y1 - y0) * k;
  return [Math.max(0, x0 - dx), Math.max(0, y0 - dy), x1 + dx, y1 + dy].map(Math.round) as Box;
}
