// BagScan 运行在哪个 EDA 旁边：嘉立创扩展面板里、KiCad 插件打开的浏览器页面里，或者只是普通网页。
// 页面只认这一个接口（读当前板子、选中器件、导出板图），不再到处判断“是不是在嘉立创里”。
//
// - 嘉立创：直接调扩展的 eda 全局对象（jlceda.ts）。
// - KiCad：KiCad 插件不能嵌网页，页面由 BagScan 助手（127.0.0.1:5190）提供；插件在 KiCad 里常驻一个小进程，
//   页面通过助手的 /api/kicad/call 把请求转给它（见 helper/kicad.go、plugins/kicad/bagscan_bridge.py）。
// - 网页：没有可读的 EDA，只能导入文件。
import type { Board } from '@schema/types';
import { currentEdaDoc, fetchEda3dZip, fetchEdaGerberZip, inEda, readEdaBoard, selectInEda } from './jlceda';
import { kicadPcbToBoard } from './kicadPcb';
import { t } from './i18n';

export type HostKind = 'jlceda' | 'kicad' | 'web';

/** EDA 里当前打开的文档 */
export interface HostDoc {
  /** 当前标签页是不是 PCB（原理图、封装、首页等都不是） */
  isPcb: boolean;
  /** 板名 */
  board?: string;
  /** PCB 文档名 / 文件名 */
  pcb?: string;
  /** KiCad：插件没连上（KiCad 关了，或者还没在 PCB 编辑器里点 BagScan 按钮） */
  offline?: boolean;
}

export interface Host {
  kind: Exclude<HostKind, 'web'>;
  /** 给用户看的名字：“嘉立创”“KiCad” */
  name: string;
  /** 选中器件时能不能顺便缩放过去（KiCad 没有这个接口） */
  canZoom: boolean;
  doc(): Promise<HostDoc | null>;
  readBoard(): Promise<Board>;
  select(uids: string[], zoom?: boolean): Promise<void>;
  /** 导出当前 PCB 的 Gerber（zip），给真实板图用 */
  gerberZip(): Promise<ArrayBuffer>;
  /** 导出 3D 器件模型（OBJ zip）；没有就不生成 3D */
  model3dZip?: () => Promise<ArrayBuffer>;
}

const jlcedaHost: Host = {
  kind: 'jlceda',
  get name() {
    return t('嘉立创');
  },
  canZoom: true,
  doc: currentEdaDoc,
  readBoard: readEdaBoard,
  select: selectInEda,
  gerberZip: fetchEdaGerberZip,
  model3dZip: fetchEda3dZip,
};

// ---------------- KiCad：经过 BagScan 助手转给 KiCad 里的插件 ----------------

/** KiCad 插件打开页面时带的参数；同一个标签页刷新后还认得（sessionStorage） */
const KICAD_PARAM = 'kicad';
const HOST_KEY = 'bagscan.host';

function kicadPage(): boolean {
  if (typeof location !== 'object' || !location.protocol.startsWith('http')) return false;
  try {
    if (new URLSearchParams(location.search).get('host') === KICAD_PARAM) sessionStorage.setItem(HOST_KEY, KICAD_PARAM);
    return sessionStorage.getItem(HOST_KEY) === KICAD_PARAM;
  } catch {
    return false;
  }
}

/** 助手转给 KiCad 插件时的错误；offline = 插件没连上 */
export class KicadError extends Error {
  constructor(
    message: string,
    readonly offline = false,
  ) {
    super(message);
  }
}

/** 中文原文（和助手返回的一样），显示时用 t(KICAD_OFFLINE_MSG) */
export const KICAD_OFFLINE_MSG = 'KiCad 插件没连上：在 KiCad 的 PCB 编辑器里点工具栏上的 BagScan 按钮'; // i18n-ignore

/** 调用 KiCad 插件：POST /api/kicad/call?op=…，JSON 参数；binary 时返回原始字节（Gerber zip） */
async function kicadCall<T>(op: string, args: unknown = {}, opts: { binary?: boolean; timeout?: number } = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout ?? 20000);
  try {
    const r = await fetch(`/api/kicad/call?op=${encodeURIComponent(op)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: ctl.signal,
    });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      // 助手、插件的错误是中文（插件按 KiCad 语言给英文），这里翻成界面语言
      throw new KicadError(j?.error ? t(j.error) : t('KiCad 插件出错（{status}）', { status: r.status }), j?.code === 'offline');
    }
    return (opts.binary ? await r.arrayBuffer() : await r.json()) as T;
  } catch (e) {
    if (e instanceof KicadError) throw e;
    if (ctl.signal.aborted) throw new KicadError(t('KiCad 没有回应，可能正忙；稍后再试'));
    throw new KicadError(t('连不上 BagScan 助手：KiCad 插件打开的页面需要助手在运行'), true);
  } finally {
    clearTimeout(timer);
  }
}

/** 插件 read 的返回：当前板子的 .kicad_pcb 内容（含没保存的修改） */
interface KicadRead {
  /** .kicad_pcb 全文（kipy Board.get_as_string） */
  pcb: string;
  /** 文件名，如 demo.kicad_pcb */
  file?: string;
  /** KiCad 版本 */
  version?: string;
}

const kicadHost: Host = {
  kind: 'kicad',
  name: 'KiCad',
  canZoom: false,
  async doc() {
    try {
      const d = await kicadCall<{ file?: string }>('doc', {}, { timeout: 6000 });
      return { isPcb: true, board: d.file?.replace(/\.kicad_pcb$/i, ''), pcb: d.file };
    } catch (e) {
      return e instanceof KicadError && e.offline ? { isPcb: false, offline: true } : null;
    }
  },
  async readBoard() {
    const r = await kicadCall<KicadRead>('read', {}, { timeout: 30000 });
    const b = kicadPcbToBoard(r.pcb, r.file);
    return { ...b, source: { ...b.source, toolVersion: r.version ?? b.source.toolVersion } };
  },
  async select(uids) {
    if (!uids.length) return;
    await kicadCall('select', { uids }, { timeout: 6000 }).catch(() => undefined);
  },
  gerberZip: () => kicadCall<ArrayBuffer>('gerber', {}, { binary: true, timeout: 60000 }),
  // kicad-cli 导出 GLB，插件转成 OBJ（大板要几十秒）
  model3dZip: () => kicadCall<ArrayBuffer>('model3d', {}, { binary: true, timeout: 300000 }),
};

// ---------------- 当前用哪个 ----------------

let cached: Host | null | undefined;

/** 当前页面旁边的 EDA；普通网页返回 null */
export function liveHost(): Host | null {
  if (cached !== undefined) return cached;
  // 嘉立创的 eda 对象在面板脚本里一开始就有；KiCad 看打开页面时的参数
  cached = inEda() ? jlcedaHost : kicadPage() ? kicadHost : null;
  return cached;
}

export const hostKind = (): HostKind => liveHost()?.kind ?? 'web';

/** 只给测试用 */
export function _resetHost() {
  cached = undefined;
}

/** 这块板就是从当前 EDA 读来的：器件 uid 在 EDA 里有效，能在画布上选中 */
export function boardHost(board: Pick<Board, 'source'> | null | undefined): Host | null {
  const h = liveHost();
  return h && board?.source.tool === h.kind ? h : null;
}

/** “画布定位”按钮的说明 */
export const locateTitle = (h: Host, what = t('这些位号')) =>
  h.canZoom ? t('在 {name} 画布上选中{what}并缩放过去', { name: h.name, what }) : t('在 {name} 画布上选中{what}', { name: h.name, what });
