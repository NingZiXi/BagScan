import { useEffect, useRef, useState } from 'preact/hooks';
import type { Board, Session } from '@schema/types';
import { kicadPcbToBoard } from '../lib/kicadPcb';
import { artFromProduction, importProduction, inspectProduction, kindByName, NeedMapping, type FileSlots, type ImportReport, type InFile, type TableInfo } from '../lib/prodFiles';
import { ProdMapDialog, type MapResult } from './ProdMapDialog';
import { DropOverlay } from './ImportSlots';
import { liveHost, type HostDoc } from '../lib/host';
import { artFromGerberZip, modelFromObjZip, type BoardArt } from '../lib/boardArt';
import { uniqueRefs } from '../lib/refs';
import { boardKey, sameBoard, switchSession } from '../lib/boardSwitch';
import { loadBoardProgress, saveBoardProgress } from '../lib/store';
import { t } from '../lib/i18n';
import { toast } from './Dialogs';
import { fitBoardToArt } from '../lib/artFit';
import { desktopFolderStamp, desktopListPaths, desktopPickFiles, desktopReadFolder, desktopReadPaths, inDesktop, onDesktopDrop } from '../lib/desktop';

/** 桌面版：上次导入生产文件的文件夹和它当时的指纹 */
const FOLDER_KEY = 'bagscan.prodFolder';

interface Opts {
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  onBoard: (b: Board) => void;
  onArt: (a: BoardArt | null) => void;
  /** 支持函数式更新：读 PCB 要几秒，期间手机上的勾选不能被旧 session 覆盖 */
  onSession: (s: Session | ((prev: Session) => Session)) => void;
  /** 有文件拖进窗口导入了（在别的页面时切回首页看结果） */
  onDropped?: () => void;
}

/** 拖着文件还没松手时的预览：只看文件名猜的 */
export interface DragPreview {
  gerber: number;
  /** 名字看得出是 Gerber 的压缩包 */
  gerberZip: string[];
  cpl: string[];
  bom: string[];
  /** 压缩包：松手后才知道里面是什么 */
  zip: string[];
  /** 拖进来的是一个文件夹 / 几个文件 */
  label?: string;
  /** 单个 KiCad / BagScan 板子文件 */
  boardFile?: string;
}

function previewOf(names: string[]): DragPreview {
  const p: DragPreview = { gerber: 0, gerberZip: [], cpl: [], bom: [], zip: [] };
  for (const n of names) {
    const k = kindByName(n);
    const base = n.split('/').pop()!;
    if (k === 'gerber') p.gerber++;
    else if (k === 'cpl') p.cpl.push(base);
    else if (k === 'bom') p.bom.push(base);
    else if (k === 'zip') (/gerber|gbr|制板|制版|光绘/i.test(base) ? p.gerberZip : p.zip).push(base);
  }
  if (names.length === 1 && /\.(kicad_pcb|json)$/i.test(names[0])) p.boardFile = names[0].split(/[\\/]/).pop();
  return p;
}

export type BoardImport = ReturnType<typeof useBoardImport>;

/**
 * 导入板子、生成真实板图。放在 App 里共用（首页、顶栏、核对匹配页），换页面时“正在生成板图”的进度不会丢。
 * 返回的 inputs 是两个隐藏的文件选择框，App 里渲染一次。
 */
/** 选文件对话框里列出的类型：生产文件、压缩包、KiCad 板、BagScan 的 board.json */
const PICK_EXTS = ['zip', 'csv', 'tsv', 'txt', 'xlsx', 'xls', 'pos', 'mnt', 'mnb', 'gbr', 'ger', 'gtl', 'gbl', 'gto', 'gbo', 'gts', 'gbs', 'gtp', 'gbp', 'gko', 'gm1', 'drl', 'xln', 'kicad_pcb', 'json'];

export function useBoardImport({ board, art, session, onBoard, onArt, onSession, onDropped }: Opts) {
  const host = liveHost();
  const eda = !!host;
  const fileInput = useRef<HTMLInputElement>(null);
  /** 生产文件导入：认不出列的表格等用户指定；导入结果的说明 */
  const [mapping, setMapping] = useState<{ tables: TableInfo[]; files: InFile[]; dir?: string } | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [loading, setLoading] = useState(false);
  /** EDA 里当前打开的是哪块板（每 2 秒看一次，切标签页后按钮旁的说明跟着变） */
  const [edaDoc, setEdaDoc] = useState<HostDoc | null>(null);
  useEffect(() => {
    if (!host) return;
    let stop = false;
    const tick = async () => {
      const d = await host.doc();
      if (!stop) setEdaDoc((o) => (o && d && o.isPcb === d.isPcb && o.board === d.board && o.pcb === d.pcb && o.offline === d.offline ? o : d));
    };
    void tick();
    const t = setInterval(tick, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [host]);
  const [artBusy, setArtBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * 换板子：同一块板重新读取保留进度；换成另一块板时旧板的进度（人工匹配、已取、已焊）存起来，
   * 新板用它自己存过的进度——两块板都有 R1 时，不会把旧板的“已焊”带到新板上
   */
  const applyBoard = async (b: Board) => {
    const prev = board;
    const saved = sameBoard(prev, b) ? null : await loadBoardProgress(boardKey(b)).catch(() => undefined);
    onBoard(b);
    onSession((cur) => {
      const r = switchSession(cur, prev, b, saved);
      if (r.archive && prev) void saveBoardProgress(boardKey(prev), r.archive);
      return r.session;
    });
  };

  const runArt = async (label: string, make: () => Promise<BoardArt>, fail = t('板图生成失败')) => {
    setArtBusy(label);
    setError(null);
    try {
      onArt(await make());
    } catch (e) {
      setError(t('{fail}：{error}', { fail, error: e instanceof Error ? e.message : String(e) }));
      console.error('[bagscan] board art', e);
    } finally {
      setArtBusy(null);
    }
  };

  /** b = 刚读到的板子（读取后马上生成时 board 状态还没更新），默认当前板子 */
  const makeEdaArt = async (b = board) => {
    if (!host) return;
    const name = b?.name;
    // 同一块板的旧 3D 先留着，新板面出来时器件不会闪掉
    const oldModel = art?.board === name ? art?.model : undefined;
    let flat: BoardArt | null = null;
    await runArt(t('正在导出 Gerber 生成板图…'), async () => {
      const { geometry, ...a } = await artFromGerberZip(await host.gerberZip(), { board: name, source: host.kind, withGeometry: true });
      // 读到的板框和 Gerber 板框对不上（板框层上有别的线、板框不是折线等）：按 Gerber 改正板子，板图才和器件对得上
      const fixed = b && fitBoardToArt(b, { viewBox: a.viewBox, geometry });
      if (fixed) onBoard(fixed);
      flat = { ...a, model: oldModel };
      return flat;
    });
    if (!flat || !host.model3dZip) return;
    const base: BoardArt = flat;
    const get3d = host.model3dZip;
    // 3D 器件随后补上（导出要十几秒）
    await runArt(t('正在导出 3D 器件模型…'), async () => ({ ...base, model: modelFromObjZip(await get3d()) }), t('板图已生成，3D 器件没导出来（可以稍后点“更新板图”重试）'));
  };

  /** 从 EDA 当前打开的 PCB 读取，接着自动生成板图 */
  const readCurrentPcb = async () => {
    if (!host) return;
    setError(null);
    setLoading(true);
    try {
      const b = await host.readBoard();
      await applyBoard(b);
      void makeEdaArt(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  /** 单个板子文件：KiCad 的 .kicad_pcb，或 BagScan 导出的 board.json */
  const boardFromText = (text: string, name: string): Board | null => {
    if (text.trimStart().startsWith('(kicad_pcb')) return kicadPcbToBoard(text, name);
    if (!/\.json$/i.test(name)) return null;
    const j = JSON.parse(text);
    if (j.format !== 'bagscan.board') throw new Error(t('JSON 不是 BagScan 板子格式（format 应为 bagscan.board）'));
    // 旧版本导出的 JSON 可能还有重复位号
    return { ...j, components: uniqueRefs(j.components ?? [], (c: Board['components'][number]) => c.uid ?? '') };
  };

  /** 生产文件（Gerber + BOM + 坐标文件）；mapping 是用户手动指定的列 */
  const runProduction = async (files: InFile[], map?: MapResult, from?: { path: string; stamp: string | null }, dirName?: string): Promise<boolean> => {
    setLoading(true);
    try {
      const src = from ?? pendingFolder.current;
      const r = await importProduction(files, { mapping: map, folder: dirName ?? src?.path.split(/[\\/]/).filter(Boolean).pop() });
      await applyBoard(r.board);
      if (r.art) onArt(r.art);
      setReport(r.report);
      setMapping(null);
      setStaged(null);
      // 桌面版从文件夹导入：记下文件夹，之后它里面的文件变了（EDA 里重新导出）就提示重新导入；别的方式导入就不再盯着
      const f = from ?? pendingFolder.current;
      pendingFolder.current = null;
      setFolder(f ? { ...f, changed: false } : null);
      if (inDesktop()) f ? localStorage.setItem(FOLDER_KEY, JSON.stringify(f)) : localStorage.removeItem(FOLDER_KEY);
      return true;
    } catch (e) {
      if (e instanceof NeedMapping) {
        pendingFolder.current = from ?? null;
        setMapping({ tables: e.tables, files, dir: dirName });
        return false;
      }
      throw e;
    } finally {
      setLoading(false);
    }
  };

  /** 桌面版：盯着的文件夹；changed = 里面的文件和导入时不一样了 */
  const [folder, setFolder] = useState<{ path: string; stamp: string | null; changed: boolean } | null>(() => {
    if (!inDesktop()) return null;
    try {
      const f = JSON.parse(localStorage.getItem(FOLDER_KEY) ?? 'null');
      return f?.path ? { path: f.path, stamp: f.stamp ?? null, changed: false } : null;
    } catch {
      return null;
    }
  });
  /** 等用户指定列的那次导入是从哪个文件夹来的 */
  const pendingFolder = useRef<{ path: string; stamp: string | null } | null>(null);
  const importFolder = async (path: string) => {
    setError(null);
    setReport(null);
    try {
      const stamp = await desktopFolderStamp(path);
      const files = await desktopReadFolder(path);
      if (!files.length) throw new Error(t('文件夹里没有找到生产文件'));
      await importAny(files, path.split(/[\\/]/).filter(Boolean).pop(), { path, stamp });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const watching = !!folder && board?.source.tool === 'csv';
  useEffect(() => {
    if (!watching || !folder || folder.changed) return;
    let stop = false;
    const tick = async () => {
      const s = await desktopFolderStamp(folder.path).catch(() => null);
      if (!stop && s && s !== folder.stamp) setFolder((f) => (f ? { ...f, changed: true } : f));
    };
    const id = setInterval(tick, 3000);
    void tick();
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [watching, folder?.path, folder?.stamp, folder?.changed]);

  /**
   * 还没凑齐的生产文件：只拖进来 Gerber 时先留着，等坐标文件、BOM 拖进来再一起导入。
   * 界面上按这个显示三样文件哪些有了、哪些还缺
   */
  const [staged, setStaged] = useState<{ files: InFile[]; slots: FileSlots; dir?: string } | null>(null);

  /** 一批文件：一个 .kicad_pcb 或 board.json 直接读；其余当生产文件，和先前留着的合起来，有坐标文件就导入 */
  const importAny = async (files: InFile[], dirName?: string, from?: { path: string; stamp: string | null }) => {
    if (files.length === 1 && /\.(kicad_pcb|json)$/i.test(files[0].name)) {
      const b = boardFromText(new TextDecoder().decode(files[0].bytes), files[0].name);
      if (b) {
        setFolder(null);
        setStaged(null);
        if (inDesktop()) localStorage.removeItem(FOLDER_KEY);
        return void (await applyBoard(b));
      }
    }
    let all = files;
    let dir = dirName;
    // 先前留着的：同一种文件以新拖进来的为准（重新导出了 Gerber 就换掉旧的）
    if (staged && !from) {
      const fresh = new Set([...inspectProduction(files).kinds.values()].flat());
      const prev = inspectProduction(staged.files).kinds;
      const keep = staged.files.filter((f) => !files.some((n) => n.name === f.name) && !(prev.get(f.name) ?? []).some((k) => fresh.has(k)));
      all = [...keep, ...files];
      dir = dirName ?? staged.dir;
    }
    const { slots } = inspectProduction(all);
    // 只有 Gerber：先留着等表格（只有 BOM 也导入：位号排成一排，照样能扫码）
    if (!slots.cpl.length && !slots.bom.length && !slots.unknown.length) {
      if (!slots.gerber) throw new Error(t('没认出生产文件：要 Gerber、坐标文件（贴片坐标）和 BOM，或 KiCad 的 .kicad_pcb'));
      // 已经有板子、这批 Gerber 的板框和它一样大：就是这块板重新导出的 Gerber，只换板图，位号和焊接进度不动
      // 板子当初没有 Gerber（只导了表格）：补上的 Gerber 就是它的
      const noGerber = board?.source.tool === 'csv' && !art && !board.source.files?.gerber;
      if (board && (board.size || noGerber) && !staged && !fromEda) {
        setArtBusy(t('正在渲染板图…'));
        const a = await artFromProduction(all, board.name).catch(() => null);
        setArtBusy(null);
        const [, , w, h] = a?.viewBox ?? [0, 0, 0, 0];
        const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(1, y * 0.02);
        const sz = board.size;
        const same = !!sz && ((near(w, sz.w) && near(h, sz.h)) || (near(w, sz.h) && near(h, sz.w)));
        if (a && (noGerber || same)) {
          onArt(a);
          toast(noGerber ? t('板图已加上。器件位置没按焊盘校准：要校准就把三样文件一起重新导入') : t('板图已更新：位号和焊接进度不变'), 'ok');
          return;
        }
      }
      setStaged({ files: all, slots, dir });
      return;
    }
    await runProduction(all, undefined, from, dir);
  };

  /** 选中 / 拖进来的文件（网页里的 File） */
  const importFiles = async (list: File[], dirName?: string) => {
    if (!list.length) return;
    setError(null);
    setReport(null);
    try {
      const files: InFile[] = await Promise.all(list.map(async (f) => ({ name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      // 选的是文件夹（或拖进来的是文件夹）：文件夹名也拿来猜板名
      await importAny(files, dirName ?? (files[0]?.name.includes('/') ? files[0].name.split('/')[0] : undefined));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 桌面版拖进来的路径：一个文件夹就按文件夹导入（之后盯着它的变化），否则读出文件 */
  const importPaths = async (paths: string[]) => {
    if (!paths.length) return;
    setError(null);
    setReport(null);
    try {
      const stamp = paths.length === 1 ? await desktopFolderStamp(paths[0]) : null;
      if (stamp) return void (await importFolder(paths[0]));
      const files = await desktopReadPaths(paths);
      if (!files.length) throw new Error(t('拖进来的文件里没有生产文件'));
      // 几个文件来自同一个文件夹：文件夹名拿来猜板名（嘉立创导出的文件名不带板名）
      const parents = [...new Set(paths.map((p) => p.split(/[\\/]/).filter(Boolean).slice(-2, -1)[0]))];
      await importAny(files, parents.length === 1 ? parents[0] : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 文件拖进窗口：整个窗口都能放。dragging 非空时显示浮层（桌面版能先按文件名预览有哪几样） */
  const [dragging, setDragging] = useState<DragPreview | null>(null);
  const dropRef = useRef({ onDropped, importPaths, dropFiles: (_: DataTransfer) => Promise.resolve() });
  useEffect(() => {
    if (inDesktop()) {
      let seq = 0;
      return onDesktopDrop((e) => {
        const n = ++seq;
        if (e.type === 'leave') return setDragging(null);
        if (e.type === 'drop') {
          setDragging(null);
          dropRef.current.onDropped?.();
          return void dropRef.current.importPaths(e.paths);
        }
        const one = e.paths.length === 1 ? e.paths[0].split(/[\\/]/).filter(Boolean).pop() : undefined;
        setDragging({ ...previewOf(e.paths), label: one });
        void desktopListPaths(e.paths).then((names) => n === seq && setDragging({ ...previewOf(names.length ? names : e.paths), label: one }));
      });
    }
    // 网页：dragleave 在子元素之间也会触发，按进出次数算
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      if (depth++ === 0) setDragging({ gerber: 0, gerberZip: [], cpl: [], bom: [], zip: [] });
    };
    const over = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!has(e)) return;
      if (--depth <= 0) ((depth = 0), setDragging(null));
    };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(null);
      dropRef.current.onDropped?.();
      if (e.dataTransfer) void dropRef.current.dropFiles(e.dataTransfer);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  /** 拖进来的东西：文件和文件夹（文件夹里的文件全部读出来） */
  const dropFiles = async (dt: DataTransfer) => {
    const items = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
    if (!items.length) return importFiles([...dt.files]);
    const out: File[] = [];
    const walk = async (e: FileSystemEntry, dir: string): Promise<void> => {
      if (e.isFile) {
        const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
        out.push(new File([f], dir + f.name, { type: f.type }));
      } else if (e.isDirectory) {
        const reader = (e as FileSystemDirectoryEntry).createReader();
        // readEntries 一次最多给 100 个，读到空为止
        for (;;) {
          const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          for (const c of batch) await walk(c, dir + e.name + '/');
        }
      }
    };
    for (const e of items) await walk(e, '');
    // 文件夹里的单个 .kicad_pcb 不当板子文件读（多半是带着工程一起拖进来的）
    const dir = items.length === 1 && items[0].isDirectory ? items[0].name : undefined;
    await importFiles(
      out.map((f) => (f.name.includes('/') ? new File([f], f.name.split('/').pop()!, { type: f.type }) : f)),
      dir,
    );
  };

  dropRef.current = { onDropped, importPaths, dropFiles };

  /** 桌面版选文件：一个文件夹里的生产文件全选了，就按文件夹导入（之后 EDA 里重新导出会提示） */
  const pickDesktop = async () => {
    const paths = await desktopPickFiles(t('生产文件'), PICK_EXTS);
    if (!paths.length) return;
    const dirs = new Set(paths.map((p) => p.replace(/[\/][^\/]*$/, '')));
    if (paths.length > 1 && dirs.size === 1) {
      const dir = [...dirs][0];
      const names = new Set(paths.map((p) => p.split(/[\/]/).pop()));
      const inDir = await desktopListPaths([dir]).catch(() => [] as string[]);
      if (inDir.length && inDir.every((n) => names.has(n))) return void (await importFolder(dir));
    }
    await importPaths(paths);
  };

  const fromEda = !!host && board?.source.tool === host.kind;
  /** 板子从 EDA 里读的：板图由 EDA 直接导出（文件导入的板子重新选 Gerber 就换板图） */
  const updateArt = () => void makeEdaArt();
  const artLabel = art ? t('更新板图') : t('生成真实板图');

  const inputs = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept={PICK_EXTS.map((e) => '.' + e).join(',')}
        multiple
        hidden
        onChange={(e) => {
          void importFiles([...((e.target as HTMLInputElement).files ?? [])]);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      {dragging && <DropOverlay preview={dragging} staged={staged?.slots ?? null} board={board} eda={eda} />}
      {mapping && (
        <ProdMapDialog
          tables={mapping.tables}
          onCancel={() => setMapping(null)}
          onApply={(m) => void runProduction(mapping.files, m, undefined, mapping.dir).catch((e) => setError(e instanceof Error ? e.message : String(e)))}
        />
      )}
    </>
  );

  /** EDA 里打开的板子和这里已读的不是同一块（换板子了） */
  const edaOther = !!(edaDoc?.isPcb && edaDoc.board && board?.name && edaDoc.board !== board.name);

  return {
    eda,
    /** EDA 的名字（嘉立创 / KiCad），给按钮和提示用 */
    edaName: host?.name ?? '',
    edaDoc,
    edaOther,
    loading,
    artBusy,
    error,
    clearError: () => setError(null),
    readCurrentPcb,
    /** 选文件：桌面版用系统对话框（拿得到路径：选的是一个文件夹里的全部文件，就当选了这个文件夹，之后盯着它） */
    pickFile: () => (inDesktop() ? void pickDesktop() : fileInput.current?.click()),
    /** 桌面版：生产文件来自的文件夹（板子还是从它导入的时候才有） */
    folder: watching ? folder : null,
    reloadFolder: () => folder && importFolder(folder.path),
    importFiles,
    dropFiles,
    /** 文件正拖在窗口上（预览） */
    dragging,
    /** 还没凑齐、先留着的生产文件 */
    staged: staged ? { slots: staged.slots, dir: staged.dir } : null,
    clearStaged: () => setStaged(null),
    /** 生产文件导入：认不出的表格，等用户指定列 */
    mapping,
    /** 上次生产文件导入的结果说明 */
    report,
    clearReport: () => setReport(null),
    updateArt,
    artLabel,
    /** 板子是从 EDA 里读的：板图由 EDA 直接导出（单独一个按钮），否则重新选 Gerber 就会换板图 */
    fromEda,
    inputs,
  };
}
