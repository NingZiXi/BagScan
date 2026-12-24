import { useEffect, useRef, useState } from 'preact/hooks';
import type { Board, Session } from '@schema/types';
import { kicadPcbToBoard } from '../lib/kicadPcb';
import { altiumPosToBoard, alignBoardToOutline, decodeText } from '../lib/altium';
import { liveHost, type HostDoc } from '../lib/host';
import { artFromGerberInputs, artFromGerberZip, modelFromObjZip, type BoardArt } from '../lib/boardArt';
import { uniqueRefs } from '../lib/refs';
import { boardKey, sameBoard, switchSession } from '../lib/boardSwitch';
import { loadBoardProgress, saveBoardProgress } from '../lib/store';
import { t } from '../lib/i18n';

interface Opts {
  board: Board | null;
  art?: BoardArt | null;
  session: Session;
  onBoard: (b: Board) => void;
  onArt: (a: BoardArt | null) => void;
  /** 支持函数式更新：读 PCB 要几秒，期间手机上的勾选不能被旧 session 覆盖 */
  onSession: (s: Session | ((prev: Session) => Session)) => void;
}

export type BoardImport = ReturnType<typeof useBoardImport>;

/**
 * 导入板子、生成真实板图。放在 App 里共用（首页、顶栏、核对匹配页），换页面时“正在生成板图”的进度不会丢。
 * 返回的 inputs 是两个隐藏的文件选择框，App 里渲染一次。
 */
export function useBoardImport({ board, art, session, onBoard, onArt, onSession }: Opts) {
  const host = liveHost();
  const eda = !!host;
  const fileInput = useRef<HTMLInputElement>(null);
  const artInput = useRef<HTMLInputElement>(null);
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

  const makeEdaArt = async (name = board?.name) => {
    if (!host) return;
    // 同一块板的旧 3D 先留着，新板面出来时器件不会闪掉
    const oldModel = art?.board === name ? art?.model : undefined;
    let flat: BoardArt | null = null;
    await runArt(t('正在导出 Gerber 生成板图…'), async () => {
      flat = { ...(await artFromGerberZip(await host.gerberZip(), { board: name, source: host.kind })), model: oldModel };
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
      void makeEdaArt(b.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const text = decodeText(await f.arrayBuffer()).replace(/^﻿/, '');
      const head = text.trimStart();
      let b: Board;
      if (head.startsWith('(kicad_pcb')) b = kicadPcbToBoard(text, f.name);
      else if (head.startsWith('{') || head.startsWith('[')) {
        const j = JSON.parse(text);
        if (j.format !== 'bagscan.board') throw new Error(t('JSON 不是 BagScan 板子格式（format 应为 bagscan.board）'));
        // 旧版本导出的 JSON 可能还有重复位号
        b = { ...j, components: uniqueRefs(j.components ?? [], (c: Board['components'][number]) => c.uid ?? '') };
      } else b = altiumPosToBoard(text, f.name);
      await applyBoard(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /**
   * 选板图文件（Gerber 压缩包，或一次选中的多个 Gerber / 钻孔文件）→ 渲染板图。
   * CSV（Altium）板子还没有板框：用板图的外框重新定原点，让器件和板图对齐（不对齐就不导入，免得画错位置）。
   */
  const importArt = async (files: File[]) => {
    const cur = board;
    await runArt(t('正在渲染板图…'), async () => {
      const a = await artFromGerberInputs(files, { board: cur?.name, source: files.length === 1 ? files[0].name : files.map((f) => f.name).join(', ') });
      if (cur?.source.tool === 'csv' && cur.source.rawOrigin) {
        const nb = alignBoardToOutline(cur, a.viewBox);
        if (!nb) throw new Error(t('板图外框和 Altium 拣料文件的坐标对不上，板图没有导入：确认板图和 CSV 是同一块板，Altium 里用毫米、绝对坐标导出'));
        await applyBoard(nb);
      }
      return a;
    });
  };

  const fromEda = !!host && board?.source.tool === host.kind;
  /** 更新 / 生成板图：EDA 里直接导出，否则选 Gerber 压缩包 */
  const updateArt = () => (fromEda ? makeEdaArt() : artInput.current?.click());
  const artLabel = art ? t('更新板图') : fromEda ? t('生成真实板图') : t('导入 Gerber 板图');

  const inputs = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".kicad_pcb,.json,.csv,.txt"
        hidden
        onChange={(e) => {
          importFile((e.target as HTMLInputElement).files?.[0]);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      <input
        ref={artInput}
        type="file"
        accept=".zip,.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gm1,.gko,.gp1,.gp2,.g1,.g2,.drl,.txt"
        multiple
        hidden
        onChange={(e) => {
          const files = [...((e.target as HTMLInputElement).files ?? [])];
          (e.target as HTMLInputElement).value = '';
          if (files.length) void importArt(files);
        }}
      />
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
    pickFile: () => fileInput.current?.click(),
    pickArt: () => artInput.current?.click(),
    updateArt,
    artLabel,
    inputs,
  };
}
