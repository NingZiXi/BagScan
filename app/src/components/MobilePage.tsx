import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { PhotoLocator, PhotoViewer } from './PhotoLocator';
import { TaskSheet, type SheetState } from './TaskSheet';
import { SolderSheet } from './SolderSheet';
import { PickSheet } from './PickSheet';
import { ReviewSheet } from './ReviewSheet';
import { CompanionHome, LibTab, MatchTab, ModeChooser, MODES, PickTab, ScanTab, type PhoneMode } from './MTabs';
import { BagSheet, GroupSheet, PhotoSheet, type MatchGroup } from './MSheets';
import { HeroArt } from './HomePage';
import { RetakeAnim } from './ModeAnim';
import { isKeyError, phoneLoop, phoneNotes, phonePing, phonePreviews, phoneState, phoneTasks, phoneUpload, QR_TYPE, READ_PCB_TASK, retry as lanRetry, sendFailText, sendOp, opClock, type FocusState, type LanNote, type LanPreview, type LanTask, type LibState, type PickState, type SolderState } from '../lib/lan';
import { decodePhotoQr, qrLabel, warmUpPhotoQr } from '../lib/photoQr';
import { canLiveScan } from '../lib/liveQr';
import { LangSwitch } from './LangSwitch';
import { errText, t } from '../lib/i18n';

interface Upload {
  id: number;
  name: string;
  task: string;
  taskTitle?: string;
  /** 手机上识别出的二维码原文（不是照片） */
  qr?: boolean;
  progress: number;
  state: 'queued' | 'uploading' | 'sent' | 'error';
  seq?: number;
  error?: string;
  thumb?: string;
}

let uid = 0;

/** 上传列表最多留几条（已发完的旧记录从末尾去掉，免得连拍几十张后占着内存） */
const MAX_UPLOADS = 30;

/**
 * 上传列表用的小缩略图（长边 200 像素）。直接拿原图（几 MB、上千万像素）当缩略图，
 * 每张都要解码整张图常驻内存，连拍几十张手机浏览器会被系统杀掉。
 */
async function smallThumb(f: Blob): Promise<string | undefined> {
  try {
    const bm = await createImageBitmap(f);
    const k = Math.min(1, 200 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bm.width * k));
    c.height = Math.max(1, Math.round(bm.height * k));
    c.getContext('2d')?.drawImage(bm, 0, 0, c.width, c.height);
    bm.close();
    const b = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.75));
    return b ? URL.createObjectURL(b) : undefined;
  } catch {
    return undefined;
  }
}

/** 手机扫码打开的页面：电脑的相机 / 扫码枪——扫一袋看焊哪、拍料袋发给电脑建库、按电脑给的清单补拍标签 */
/** 手机独立的两个工具，和电脑上一样 */
type Tool = 'scan' | 'photo';
/** 照片找料的三步 */
type Step = 'lib' | 'match' | 'pick';

export function MobilePage({ k }: { k: string }) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [tasks, setTasks] = useState<LanTask[]>([]);
  const [notes, setNotes] = useState<LanNote[]>([]);
  const [previews, setPreviews] = useState<Record<string, LanPreview>>({});
  const [online, setOnline] = useState<boolean | null>(null);
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState>({ kind: 'idle' });
  const lastShot = useRef<File | null>(null);
  const [view, setView] = useState<LanTask | null>(null);
  const [solderOpen, setSolderOpen] = useState(false);
  /** 首页“扫一袋”拍回来的照片，交给扫码焊接页去读 */
  const [solderShot, setSolderShot] = useState<File | null>(null);
  /** 扫一袋直接从“输入 C 编号”开始（标签二维码糊了） */
  const [solderManual, setSolderManual] = useState(false);
  /** 扫一袋：打开扫码焊接页时直接开实时扫码（摄像头预览） */
  const [solderAuto, setSolderAuto] = useState(false);
  const typeCode = () => {
    setSolderAuto(false);
    setSolderManual(true);
    setSolderOpen(true);
  };
  /** “扫一袋”：能用实时扫码就打开扫码焊接页自动开摄像头，否则用系统相机拍照（不按安全环境） */
  const scanBag = () => {
    if (!hasBoard) return setSolderOpen(true);
    if (canLiveScan()) {
      setSolderManual(false);
      setSolderShot(null);
      setSolderAuto(true);
      setSolderOpen(true);
    } else solderCam.current?.click();
  };
  const solderCam = useRef<HTMLInputElement>(null);
  /** 补拍清单页 */
  const [listOpen, setListOpen] = useState(false);
  const files = useRef<Record<number, File | Blob>>({});
  const busy = useRef(false);
  const queue = useRef<Upload[]>([]);
  const cam = useRef<HTMLInputElement>(null);
  /**
   * 连拍：系统相机拍一张就回到网页，页面自己不能再打开相机（要用户点一下）。
   * 拍料袋回来后底部出一条“已拍 N 张 · 再拍一张 / 拍完了”，一点就接着拍。
   */
  const [burst, setBurst] = useState<{ n: number; thumb: string } | null>(null);
  const shootBags = () => cam.current?.click();
  const endBurst = () =>
    setBurst((b) => {
      if (b) URL.revokeObjectURL(b.thumb);
      return null;
    });
  const onCamFiles = (e: Event) => {
    const el = e.target as HTMLInputElement;
    const fs = el.files;
    if (fs?.length) {
      const thumb = URL.createObjectURL(fs[fs.length - 1]);
      const n = fs.length;
      setBurst((b) => {
        if (b) URL.revokeObjectURL(b.thumb);
        return { n: (b?.n ?? 0) + n, thumb };
      });
    }
    enqueue(fs);
    el.value = '';
  };
  const album = useRef<HTMLInputElement>(null);
  const taskCam = useRef<HTMLInputElement>(null);
  const taskFor = useRef<LanTask | null>(null);
  const prevAt = useRef(0);
  /** 电脑上的板子和焊接进度（首页顶上显示；扫码焊接打开时它自己会更勤地问） */
  const [solder, setSolder] = useState<SolderState | null>(null);
  /** 电脑上的取料单（照片找料第 3 步）：首页显示进度，点进去在手机上取料焊接 */
  const [pick, setPick] = useState<PickState | null>(null);
  /** 打开的取料焊接 / 待确认页：值是从哪组开始（'' = 默认），null = 没打开 */
  const [pickOpen, setPickOpen] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState<string | null>(null);
  /** 电脑上的料袋库、照片和匹配统计（建库、核对页） */
  const [lib, setLib] = useState<LibState | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [bagId, setBagId] = useState<string | null>(null);
  const [group, setGroup] = useState<MatchGroup | null>(null);
  /** 两种用法：电脑在旁边（手机当相机）/ 手机独立（扫码焊接、照片找料都在手机上）；记在本机 */
  const [mode, setModeState] = useState<PhoneMode | null>(() => (localStorage.getItem('bagscan.mmode') as PhoneMode | null) ?? null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const setMode = (m: PhoneMode) => {
    setModeState(m);
    localStorage.setItem('bagscan.mmode', m);
    scrollTo(0, 0);
  };
  /**
   * 手机独立时和电脑上一样分两个工具：扫码焊接 / 照片找料；照片找料再分三步（底部）。
   * 都记在 sessionStorage 里，从相机回来（有的手机会重载页面）还在原来那页
   */
  const [tool, setTool] = useState<Tool | null>(() => (sessionStorage.getItem('bagscan.mtool') as Tool | null) ?? null);
  const pickTool = (t: Tool) => {
    setTool(t);
    sessionStorage.setItem('bagscan.mtool', t);
    scrollTo(0, 0);
  };
  const [tab, setTab] = useState<Step | null>(() => {
    const v = sessionStorage.getItem('bagscan.mtab');
    return v === 'solder' ? 'pick' : (v as Step | null);
  });
  const pickTab = (t: Step) => {
    setTab(t);
    sessionStorage.setItem('bagscan.mtab', t);
    scrollTo(0, 0);
  };
  /** 点了“读取电脑上的 PCB”的时间：之后一分钟问得勤一点，好及时显示进度 */
  const [readAt, setReadAt] = useState(0);
  const readAtRef = useRef(0);
  useEffect(() => {
    if (solderOpen || pickOpen !== null || reviewOpen !== null) return;
    let stop = false;
    let lastPick: [unknown, unknown] = [undefined, undefined];
    // 电脑上一有变化就取（新助手长轮询）；旧助手退回定时问
    const end = phoneLoop(
      k,
      async () => {
        try {
          const [s, p, l, f] = await Promise.all([
            phoneState<SolderState>(k, 'solder'),
            phoneState<PickState>(k, 'pick').catch(() => null),
            phoneState<LibState>(k, 'lib').catch(() => null),
            phoneState<FocusState>(k, 'focus').catch(() => null),
          ]);
          if (stop) return;
          setSolder(s);
          if (p !== lastPick[0] || f !== lastPick[1]) {
            lastPick = [p, f];
            setPick(p && f ? { ...p, ...f } : p);
          }
          setLib(l);
        } catch {
          /* 旧版助手没有这个接口，或暂时连不上 */
        }
      },
      () => (Date.now() - readAtRef.current < 60000 || Date.now() - opClock.at < 10000 ? 1000 : modeRef.current === 'pc' ? 1500 : 4000),
    );
    return () => {
      stop = true;
      end();
    };
  }, [k, solderOpen, pickOpen, reviewOpen]);

  // 第一次拿到数据时选一页：工具跟着电脑上开着的那个；照片找料里 还没料袋 → 拍照建库；有待确认 → 核对匹配；否则 → 取料焊接
  useEffect(() => {
    if (!lib) return;
    if (!tool) setTool(pick?.view === 'scan' ? 'scan' : 'photo');
    if (!tab) setTab(!lib.bags.length ? 'lib' : pick?.reviews?.length ? 'match' : 'pick');
  }, [lib, pick]);

  // 轮询电脑状态、补拍清单和识别结果
  useEffect(() => {
    let stop = false;
    let after = 0;
    const tick = async () => {
      try {
        const [p, t, n] = await Promise.all([phonePing(k), phoneTasks(k), phoneNotes(k, after)]);
        if (stop) return;
        setOnline(p.pcOnline);
        setTasks(t);
        setLinkErr(null);
        loadPreviews(); // 电脑先推清单、后推预览：隔一会儿再问一次（没变时 304）
        if (n.length) {
          after = n[n.length - 1].n;
          setNotes((old) => [...old, ...n].slice(-80));
        }
      } catch (e) {
        if (!stop) setLinkErr(e instanceof Error ? e.message : String(e));
      }
      if (!stop) setTimeout(tick, 2500);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [k]);

  /**
   * 取整张照片的预览（补拍、取料、建库都用）。助手按内容版本回 304，没变时几乎不花流量、拿到的还是同一个对象，
   * 所以照片清单或补拍清单一变就去问一次，转过的照片也能马上换成新预览。
   */
  const loadPreviews = () => {
    if (prevAt.current) return; // 上一次还没回来（第一次可能要传几百 KB）
    prevAt.current = 1;
    phonePreviews(k)
      .then((p) => p && setPreviews(p))
      .catch(() => undefined)
      .finally(() => (prevAt.current = 0));
  };
  useEffect(loadPreviews, [tasks, lib, k]);

  const patch = (id: number, p: Partial<Upload>) => setUploads((us) => us.map((u) => (u.id === id ? { ...u, ...p } : u)));

  /** 逐个上传（并发会让热点更慢，还可能打乱顺序） */
  const pump = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (;;) {
        const next = queue.current.shift();
        if (!next) break;
        patch(next.id, { state: 'uploading' });
        try {
          const res = await phoneUpload(k, files.current[next.id], next.task, (p) => patch(next.id, { progress: p }));
          patch(next.id, { state: 'sent', seq: res.seq, progress: 1 });
          delete files.current[next.id];
        } catch (e) {
          patch(next.id, {
            state: 'error',
            error: errText(e),
          });
        }
      }
    } finally {
      busy.current = false;
    }
  };

  /** 自己生成的缩略图地址（任务自带的缩略图不归这里管），删记录时一起释放 */
  const ownThumbs = useRef(new Set<string>());

  const push = (add: Upload[], blobs: (File | Blob)[]) => {
    add.forEach((u, i) => (files.current[u.id] = blobs[i]));
    queue.current.push(...add);
    setUploads((us) => {
      const all = [...[...add].reverse(), ...us];
      if (all.length <= MAX_UPLOADS) return all;
      // 超出的只去掉已经发完的旧记录；还在排队、出错待重试的留着
      const keep: Upload[] = [];
      for (const u of all) {
        if (keep.length >= MAX_UPLOADS && u.state === 'sent') {
          if (u.thumb && ownThumbs.current.delete(u.thumb)) URL.revokeObjectURL(u.thumb);
          continue;
        }
        keep.push(u);
      }
      return keep;
    });
    // 照片记录先不带缩略图，小图生成好再补上
    add.forEach((u, i) => {
      if (u.thumb || u.qr) return;
      void smallThumb(blobs[i]).then((t) => {
        if (!t) return;
        ownThumbs.current.add(t);
        patch(u.id, { thumb: t });
      });
    });
    setTimeout(pump, 0);
  };

  const enqueue = (list: FileList | null, task?: LanTask) => {
    if (!list?.length) return;
    const fs = Array.from(list);
    push(
      fs.map((f) => ({
        id: ++uid,
        name: f.name,
        task: task?.id ?? '',
        taskTitle: task?.title,
        progress: 0,
        state: 'queued',
      })),
      fs,
    );
  };

  const sendQr = (task: LanTask, text: string) => {
    push(
      [
        {
          id: ++uid,
          name: text,
          task: task.id,
          taskTitle: task.title,
          qr: true,
          progress: 0,
          state: 'queued',
          thumb: task.thumb,
        },
      ],
      [new Blob([text], { type: QR_TYPE })],
    );
  };

  const retry = (u: Upload) => {
    if (!files.current[u.id]) return;
    patch(u.id, { state: 'queued', error: undefined, progress: 0 });
    queue.current.push(u);
    setTimeout(pump, 0);
  };

  const noteOf = (seq?: number) => (seq ? notes.filter((n) => n.seq === seq).at(-1) : undefined);
  const general = notes.filter((n) => !n.seq).slice(-3);
  // 发出去、而且电脑没拒收（“扫错袋了”“不是立创标签”）的才算补好
  const sentTasks = useMemo(() => new Set(uploads.filter((u) => u.task && u.state !== 'error' && noteOf(u.seq)?.tone !== 'err').map((u) => u.task)), [uploads, notes]);
  /** 补过、但电脑没收（拍错袋、读错）的：清单里提示“没补上” */
  const rejectedTasks = useMemo(() => new Set(uploads.filter((u) => u.task && u.state !== 'error' && noteOf(u.seq)?.tone === 'err').map((u) => u.task)), [uploads, notes]);
  const pending = tasks.filter((t) => !sentTasks.has(t.id));

  // 补标签页：当前这袋
  const sheetIdx = sheetId ? tasks.findIndex((t) => t.id === sheetId) : -1;
  // 补录成功后电脑把这项从清单里拿掉：页面留着（用打开时的那份），好看到“补录成功”、点“下一袋”
  const sheetSnap = useRef<LanTask | null>(null);
  if (sheetIdx >= 0) sheetSnap.current = tasks[sheetIdx];
  else if (!sheetId || sheetSnap.current?.id !== sheetId) sheetSnap.current = null;
  const sheetTask = sheetSnap.current;
  const sheetUp = sheetTask ? uploads.find((u) => u.task === sheetTask.id && u.qr) : undefined;
  const sheetNote = sheetUp && (sheetUp.state === 'error' ? { text: t('没发出去：{err}', { err: sheetUp.error ?? '' }), tone: 'err' as const } : noteOf(sheetUp.seq));

  /** 下一袋还没补的（从 id 之后往后找，绕一圈） */
  const nextPending = (id: string) => {
    const i = tasks.findIndex((t) => t.id === id);
    for (let d = i < 0 ? 0 : 1; d < tasks.length; d++) {
      const t = tasks[(Math.max(i, 0) + d) % tasks.length];
      if (!sentTasks.has(t.id)) return t;
    }
    return null;
  };

  /** 打开系统相机拍这袋（必须在点击事件里同步调用） */
  const shoot = (t: LanTask) => {
    taskFor.current = t;
    taskCam.current?.click();
  };

  /** 打开某袋的补标签页，并直接打开相机 */
  const openSheet = (t: LanTask, camera = false) => {
    warmUpPhotoQr();
    setSheetId(t.id);
    setSheet({ kind: 'idle' });
    if (camera) shoot(t);
  };

  /** 相机拍回来：在手机上读二维码，读到就发给电脑 */
  const onShot = async (f: File | undefined) => {
    const t = taskFor.current;
    if (!f || !t) return;
    lastShot.current = f;
    setSheetId(t.id);
    setSheet({ kind: 'decoding' });
    try {
      const r = await decodePhotoQr(f);
      if (taskFor.current !== t) return;
      if (r.hit) {
        navigator.vibrate?.(60);
        sendQr(t, r.hit.text);
        setSheet({ kind: 'ok', label: qrLabel(r.hit.qr) });
      } else setSheet({ kind: 'fail', other: r.other });
    } catch (e) {
      setSheet({
        kind: 'fail',
        other: false,
        error: errText(e),
      });
    }
  };

  const status = linkErr
    ? isKeyError(linkErr)
      ? { tone: 'err', short: t('要重新扫码'), long: t('{err}。', { err: t(linkErr) }) }
      : {
          tone: 'err',
          short: t('连不上电脑'),
          long: t('连不上电脑：{err}。确认手机还连着和电脑同一个 Wi-Fi，电脑开着。', { err: t(linkErr) }),
        }
    : online === null
      ? { tone: 'warn', short: t('正在连接…'), long: '' }
      : online
        ? { tone: 'ok', short: t('已连上电脑'), long: '' }
        : {
            tone: 'warn',
            short: t('电脑页面没开'),
            long: t('已连上助手，但电脑上的 BagScan 页面没开着。照片会先存着，打开后自动取走。'),
          };

  const total = solder?.progress.total ?? 0;
  const doneN = solder?.progress.done ?? 0;
  const hasBoard = !!solder?.boardRev;
  const pc = solder?.pc;
  const en = pc?.edaName || t('嘉立创');
  /** 已经发出去、电脑还没开始读（电脑页面在后台时要等它下一次取消息） */
  const readWaiting = readAt > 0 && !pc?.busy && Date.now() - readAt < 6000;
  const readBusy = pc?.busy ?? (readWaiting ? t('已发给电脑，等它开始读…') : null);
  const readErr = readAt > 0 && !readBusy ? pc?.error : null;
  const readPcb = () => {
    if (readBusy) return;
    const doc = pc?.doc;
    if (doc && !doc.isPcb) {
      alert(t('电脑上 {eda} 当前打开的不是 PCB。先在电脑上切到要焊的那块板的 PCB 页面，再点读取。', { eda: en }));
      return;
    }
    const board = doc?.board;
    const other = hasBoard && board && solder?.boardName && board !== solder.boardName;
    const msg = !hasBoard
      ? board
        ? t('读取电脑上 {eda} 当前打开的板子“{board}”？', { eda: en, board })
        : t('读取电脑上 {eda} 当前打开的 PCB？', { eda: en })
      : other
        ? t('电脑上 {eda} 当前打开的是“{board}”，和手机上的“{cur}”不是同一块。', { eda: en, board, cur: solder?.boardName ?? '' }) +
          '\n' +
          t('读取后换成它；原来那块的焊接进度会保存，换回来时恢复。')
        : (board ? t('重新读取电脑上 {eda} 当前打开的“{board}”？', { eda: en, board }) : t('重新读取电脑上 {eda} 当前打开的 PCB？', { eda: en })) +
          '\n' +
          t('焊接进度和人工确认会保留，只去掉板子上已经没有的位号。');
    if (!confirm(msg)) return;
    readAtRef.current = Date.now();
    setReadAt(Date.now());
    phoneUpload(k, new Blob(['{}'], { type: 'application/json' }), READ_PCB_TASK).catch(() => setReadAt(0));
  };
  /** 发出去的照片张数（扫码补标签只发二维码文字，不算照片） */
  const sentN = uploads.filter((u) => u.state === 'sent' && !u.qr).length;
  const upBusy = uploads.some((u) => u.state === 'queued' || u.state === 'uploading');
  const upErr = uploads.some((u) => u.state === 'error');
  // 从相机/相册回来：把焦点从按钮上拿掉，免得按钮停在“按下”的样子
  useEffect(() => {
    const blur = () => (document.activeElement as HTMLElement | null)?.blur?.();
    addEventListener('focus', blur);
    document.addEventListener('visibilitychange', blur);
    return () => {
      removeEventListener('focus', blur);
      document.removeEventListener('visibilitychange', blur);
    };
  }, []);
  const onFiles = (e: Event) => {
    const el = e.target as HTMLInputElement;
    enqueue(el.files);
    el.value = '';
  };

  /** 底部的三步只在 手机独立 → 照片找料 里有 */
  const steps = mode === 'solo' && tool === 'photo';
  const pill = <span class={`m-pill is-${status.tone}`}>{status.short}</span>;
  const recent = uploads.slice(0, 4);
  // 取料单包括没对上料袋的组（料可能在别处），剩几组和取料单页一致
  const pickLeft = (pick?.groups ?? []).filter((g) => !g.refs.every((r) => r.done)).length;
  const reviewN = pick?.reviews?.length ?? 0;
  const missN = pick?.groups.filter((g) => g.status === 'missing').length ?? 0;

  /** 待确认全部用推荐的那袋 */
  const adoptAll = () => {
    const rs = pick?.reviews ?? [];
    const subs = rs.filter((g) => g.cands[0]?.substitute).length;
    const msg =
      t('{n} 组都用推荐的料袋？', { n: rs.length }) +
      (subs ? '\n' + t('其中 {n} 组是替代料（参数相近但不完全一样），建议先点开看一眼。', { n: subs }) : '') +
      '\n' +
      t('之后可以逐组撤销。');
    if (!rs.length || !confirm(msg)) return;
    sendOp(k, {
      op: 'match',
      items: rs.filter((g) => g.cands[0]).map((g) => ({ refs: g.refs.map((r) => r.ref), bag: g.cands[0].bag, substitute: g.cands[0].substitute, note: g.cands[0].reason })),
    }).catch(() => alert(t('没发出去，确认手机还连着电脑再试一次')));
  };
  const resetSolder = () => {
    if (!confirm(t('清空这块板子的焊接进度（已取、已焊的勾选全部去掉）？') + '\n' + t('料袋库和匹配不受影响。'))) return;
    sendOp(k, { op: 'resetSolder' }).catch(() => alert(t('没发出去，确认手机还连着电脑再试一次')));
  };

  const feed = (uploads.length > 0 || general.length > 0) && (
    <section class="m-card m-feed">
      <h3>
        {t('发给电脑的')}
        {uploads.length > 0 && <span class={`m-count${upErr ? ' is-err' : ''}`}>{upErr ? t('有失败的') : upBusy ? t('发送中…') : t('{n} 张', { n: sentN })}</span>}
      </h3>
      {general.map((n) => (
        <div key={n.n} class={`m-note ${n.tone ? `is-${n.tone}` : ''}`}>
          {n.text}
        </div>
      ))}
      {recent.length > 0 && (
        <ul class="m-uploads">
          {recent.map((u) => {
            const n = noteOf(u.seq);
            return (
              <li key={u.id}>
                {u.thumb ? (
                  <img src={u.thumb} alt="" />
                ) : (
                  <span class="m-up-ic">
                    <Icon name={u.qr ? 'scan' : 'photo'} size={22} />
                  </span>
                )}
                <div>
                  <div class="m-sub">{u.qr ? t('扫码：{title}', { title: u.taskTitle ?? '' }) : u.taskTitle ? t('补拍：{title}', { title: u.taskTitle }) : u.name}</div>
                  {u.state === 'uploading' || u.state === 'queued' ? (
                    <progress max={1} value={u.progress} />
                  ) : u.state === 'error' ? (
                    <div class="m-note is-err">
                      {t('发送失败：{err}', { err: u.error ?? '' })} <button onClick={() => retry(u)}>{t('重试')}</button>
                    </div>
                  ) : n ? (
                    <div class={`m-note ${n.tone ? `is-${n.tone}` : ''}`}>{n.text}</div>
                  ) : (
                    <div class="m-note">{t('已发送，电脑正在处理…')}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const photoSel = photoId ? lib?.photos.find((p) => p.id === photoId) : undefined;
  const bagSel = bagId ? lib?.bags.find((b) => b.id === bagId) : undefined;

  return (
    <div class={`m-page${steps ? ' has-tabs' : ''}${mode === 'solo' ? ' is-solo' : ''}${burst ? ' has-burst' : ''}`}>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={onCamFiles} />
      <input ref={album} type="file" accept="image/*" multiple hidden onChange={onFiles} />
      <input
        ref={taskCam}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          onShot((e.target as HTMLInputElement).files?.[0]);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      <input
        ref={solderCam}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          (e.target as HTMLInputElement).value = '';
          if (!f) return;
          setSolderShot(f);
          setSolderOpen(true);
        }}
      />

      <header class="m-hero">
        <HeroArt />
        <div class="m-hero-top">
          <Logo size={32} />
          <div class="m-hero-t">
            <b>BagScan</b>
            <span>{mode ? t(MODES[mode].name) : t('手机端')}</span>
          </div>
          {pill}
          <LangSwitch class="on-dark" />
        </div>
        {mode && (
          <div class="m-mode" role="tablist" aria-label={t('手机怎么用')}>
            {(['pc', 'solo'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} class={mode === m ? 'is-on' : ''} onClick={() => setMode(m)}>
                <Icon name={MODES[m].icon} size={14} /> {t(MODES[m].name)}
              </button>
            ))}
          </div>
        )}
        <div class="m-hero-board">
          {hasBoard ? (
            <>
              <div class="m-hb-name">
                <Icon name="board" size={15} />
                <b>{solder?.boardName ?? t('电脑上的板子')}</b>
                {pc?.eda && !readBusy && (
                  <button class="m-hb-read" onClick={readPcb} title={t('读取电脑上 {eda} 当前打开的 PCB', { eda: en })}>
                    <Icon name="refresh" size={13} /> {t('读取')}
                  </button>
                )}
              </div>
              {readBusy && (
                <div class="m-hb-busy">
                  <Icon name="refresh" size={13} class="spin" /> {readBusy}
                </div>
              )}
              {readErr && <div class="m-hb-err">{readErr}</div>}
              {total > 0 && !readBusy && (
                <div class="m-hb-prog">
                  <span class="m-hb-bar">
                    <i style={{ width: `${Math.round((doneN / total) * 100)}%` }} />
                  </span>
                  <span class="m-hb-num">
                    <b>{doneN}</b>/{total} {t('已焊')}
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              <div class="m-hb-name is-empty">
                <Icon name="board" size={15} />
                <span>{pc?.eda ? t('电脑上还没导入板子') : t('电脑上还没导入板子，请在电脑上导入')}</span>
              </div>
              {pc?.eda &&
                (readBusy ? (
                  <div class="m-hb-busy">
                    <Icon name="refresh" size={13} class="spin" /> {readBusy}
                  </div>
                ) : (
                  <button class="m-hb-load" onClick={readPcb}>
                    <Icon name="board" size={16} /> {t('读取电脑上 {eda} 打开的 PCB', { eda: en })}
                  </button>
                ))}
              {readErr && <div class="m-hb-err">{readErr}</div>}
            </>
          )}
        </div>
      </header>
      {status.long && <div class={`m-banner is-${status.tone}`}>{status.long}</div>}

      {!mode ? (
        <ModeChooser onPick={setMode} />
      ) : mode === 'pc' ? (
        <CompanionHome
          pick={pick}
          solder={solder}
          onPick={(key) => setPickOpen(key)}
          onSolder={() => {
            setSolderAuto(false);
            setSolderOpen(true);
          }}
          tasks={tasks}
          pendingN={pending.length}
          feed={feed}
          onScan={scanBag}
          onType={typeCode}
          onShoot={shootBags}
          onAlbum={() => album.current?.click()}
          onTasks={() => setListOpen(true)}
        />
      ) : (
        <>
          {/* 和电脑上一样的两个工具：料在料盒里 → 扫码焊接；新到一整单 → 照片找料 */}
          <nav class="m-tool" role="tablist" aria-label={t('工具')}>
            <button role="tab" aria-selected={tool === 'scan'} class={tool === 'scan' ? 'is-on' : ''} onClick={() => pickTool('scan')}>
              <Icon name="scan" size={16} /> {t('扫码焊接')}
            </button>
            <button role="tab" aria-selected={tool === 'photo'} class={tool === 'photo' ? 'is-on' : ''} onClick={() => pickTool('photo')}>
              <Icon name="photo" size={16} /> {t('照片找料')}
            </button>
          </nav>
          {tool === 'scan' ? (
            <ScanTab hasBoard={hasBoard} onScan={scanBag} onType={typeCode} onByRef={() => { setSolderAuto(false); setSolderOpen(true); }} />
          ) : tool === null || tab === null ? null : tab === 'lib' ? (
            <LibTab
              lib={lib}
              previews={previews}
              tasks={tasks}
              pendingN={pending.length}
              feed={feed}
              onShoot={shootBags}
              onAlbum={() => album.current?.click()}
              onTasks={() => setListOpen(true)}
              onPhoto={setPhotoId}
              onBag={(b) => setBagId(b.id)}
            />
          ) : tab === 'match' ? (
            <MatchTab
              lib={lib}
              pick={pick}
              hasBoard={hasBoard}
              onReview={(key) => setReviewOpen(key ?? '')}
              onGroup={setGroup}
              onAdoptAll={adoptAll}
              onGoLib={() => pickTab('lib')}
            />
          ) : (
            <PickTab pick={pick} hasBoard={hasBoard} onPick={(key) => setPickOpen(key ?? '')} onReset={resetSolder} />
          )}
        </>
      )}

      {steps && (
        <nav class="m-tabs" aria-label={t('照片找料的三步')}>
          <button class={tab === 'lib' ? 'is-on' : ''} onClick={() => pickTab('lib')}>
            <Icon name="photo" size={21} />
            <span>
              <i class="m-tab-n">1</i>
              {t('拍照建库')}
            </span>
            {pending.length > 0 && <i class="m-badge is-warn">{pending.length}</i>}
          </button>
          <button class={tab === 'match' ? 'is-on' : ''} onClick={() => pickTab('match')}>
            <Icon name="columns" size={21} />
            <span>
              <i class="m-tab-n">2</i>
              {t('核对匹配')}
            </span>
            {reviewN > 0 ? <i class="m-badge is-warn">{reviewN}</i> : missN > 0 ? <i class="m-badge is-dot" /> : null}
          </button>
          <button class={tab === 'pick' ? 'is-on' : ''} onClick={() => pickTab('pick')}>
            <Icon name="target" size={21} />
            <span>
              <i class="m-tab-n">3</i>
              {t('取料焊接')}
            </span>
            {pickLeft > 0 && <i class="m-badge">{pickLeft}</i>}
          </button>
        </nav>
      )}

      {listOpen && (
        <div class="ts tl">
          <header class="ts-head">
            <div class="ts-t">
              <span>{t('补拍标签')}</span>
              <b>{pending.length ? t('还有 {n} 袋没补', { n: pending.length }) : t('都补好了')}</b>
            </div>
            <button class="ts-x" aria-label={t('关闭')} onClick={() => setListOpen(false)}>
              <Icon name="x" size={20} />
            </button>
          </header>
          <div class="ts-body">
            <RetakeAnim />
            <ul class="m-tasks">
              {[...pending, ...tasks.filter((x) => sentTasks.has(x.id))].map((task) => {
                const pv = task.photo ? previews[task.photo] : undefined;
                const done = sentTasks.has(task.id);
                return (
                  <li key={task.id} class={done ? 'is-sent' : ''}>
                    <div class="m-task-map">
                      {pv ? (
                        <PhotoLocator preview={pv} box={task.box} onClick={() => setView(task)} />
                      ) : task.thumb ? (
                        <img class="m-task-solo" src={task.thumb} alt="" />
                      ) : null}
                      {pv && task.thumb && <img class="m-task-thumb" src={task.thumb} alt="" onClick={() => setView(task)} />}
                      {pv && (
                        <button class="m-task-zoom" onClick={() => setView(task)} aria-label={t('放大看')}>
                          <Icon name="search" size={15} />
                        </button>
                      )}
                    </div>
                    <div class="m-task-body">
                      <b>{task.title}</b>
                      {done ? (
                        <button class="m-task-btn" onClick={() => openSheet(task)}>
                          <Icon name="check" size={15} /> {t('已补 · 重拍')}
                        </button>
                      ) : (
                        <button class="m-task-btn primary" onClick={() => openSheet(task)}>
                          <Icon name="camera" size={15} /> {rejectedTasks.has(task.id) ? t('没补上 · 再拍') : t('补拍')}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {sheetTask && (
        <TaskSheet
          task={sheetTask}
          index={Math.max(sheetIdx, 0)}
          total={tasks.length}
          preview={sheetTask.photo ? previews[sheetTask.photo] : undefined}
          state={sheet}
          note={sheet.kind === 'ok' ? sheetNote : undefined}
          hasNext={!!nextPending(sheetTask.id)}
          onShoot={() => shoot(sheetTask)}
          onNext={(cam) => {
            const n = nextPending(sheetTask.id);
            if (n) openSheet(n, cam);
          }}
          onSendPhoto={
            lastShot.current
              ? () => {
                  const f = lastShot.current!;
                  push(
                    [
                      {
                        id: ++uid,
                        name: f.name,
                        task: sheetTask.id,
                        taskTitle: sheetTask.title,
                        progress: 0,
                        state: 'queued',
                      },
                    ],
                    [f],
                  );
                  lastShot.current = null;
                  setSheet({ kind: 'ok', label: t('照片已发给电脑识别') });
                }
              : undefined
          }
          onRetry={sheetUp?.state === 'error' && sheet.kind === 'ok' ? () => retry(sheetUp) : undefined}
          onCode={(code) => {
            sendQr(sheetTask, code);
            setSheet({ kind: 'ok', label: code });
          }}
          onNoLabel={() => {
            const task = sheetTask;
            setSheet({ kind: 'decoding' });
            lanRetry(() => sendOp(k, { op: 'noLabel', task: task.id }))
              .then(() => setSheet({ kind: 'ok', label: t('没有立创标签：电脑上已加成手动料袋，记得在电脑上填规格和封装') }))
              .catch((e) => setSheet({ kind: 'fail', other: false, error: sendFailText(e) }));
          }}
          onView={() => setView(sheetTask)}
          onClose={() => setSheetId(null)}
        />
      )}
      {reviewOpen !== null && <ReviewSheet k={k} previews={previews} onNeedPreviews={loadPreviews} startKey={reviewOpen || undefined} onClose={() => setReviewOpen(null)} />}
      {pickOpen !== null && <PickSheet k={k} previews={previews} onNeedPreviews={loadPreviews} startKey={pickOpen || undefined} onClose={() => setPickOpen(null)} />}
      {photoSel && <PhotoSheet k={k} photo={photoSel} preview={previews[photoSel.id]} busy={lib?.busy} onClose={() => setPhotoId(null)} />}
      {bagSel && <BagSheet key={bagSel.id} k={k} bag={bagSel} preview={previews[bagSel.photo]} onClose={() => setBagId(null)} />}
      {group && lib && (
        <GroupSheet
          k={k}
          g={group}
          lib={lib}
          previews={previews}
          onShootBag={() => {
            setGroup(null);
            pickTool('photo');
            pickTab('lib');
            shootBags();
          }}
          onClose={() => setGroup(null)}
        />
      )}
      {solderOpen && (
        <SolderSheet
          k={k}
          shot={solderShot}
          manual={solderManual}
          autoScan={solderAuto}
          onClose={() => {
            setSolderOpen(false);
            setSolderShot(null);
            setSolderManual(false);
            setSolderAuto(false);
          }}
        />
      )}
      {view && view.photo && previews[view.photo] && (
        <PhotoViewer preview={previews[view.photo]} box={view.box} title={view.title} onClose={() => setView(null)} />
      )}
      {burst && !view && !solderOpen && !group && (
        <div class={`m-burst${steps ? ' over-tabs' : ''}`} role="status">
          <img src={burst.thumb} alt="" />
          <span class="m-burst-t">
            <b>{t('已拍 {n} 张', { n: burst.n })}</b>
            <small>{upErr ? t('有张没发出去') : upBusy ? t('正在发给电脑…') : t('都发给电脑了')}</small>
          </span>
          <button class="m-burst-done" onClick={endBurst}>
            {t('拍完了')}
          </button>
          <button class="m-burst-go" onClick={shootBags}>
            <Icon name="camera" size={18} /> {t('再拍一张')}
          </button>
        </div>
      )}
    </div>
  );
}
