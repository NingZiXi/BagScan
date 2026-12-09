import { useEffect, useRef, useState } from 'preact/hooks';
import type { Board, Session } from '@schema/types';
import { kicadPcbToBoard } from '../lib/kicadPcb';
import { currentEdaDoc, fetchEda3dZip, fetchEdaGerberZip, inEda, readEdaBoard, type EdaDoc } from '../lib/jlceda';
import { artFromGerberZip, modelFromObjZip, type BoardArt } from '../lib/boardArt';
import { uniqueRefs } from '../lib/refs';
import { boardKey, sameBoard, switchSession } from '../lib/boardSwitch';
import { loadBoardProgress, saveBoardProgress } from '../lib/store';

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
  const eda = inEda();
  const fileInput = useRef<HTMLInputElement>(null);
  const artInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  /** 嘉立创里当前打开的是哪块板（每 2 秒看一次，切标签页后按钮旁的说明跟着变） */
  const [edaDoc, setEdaDoc] = useState<EdaDoc | null>(null);
  useEffect(() => {
    if (!eda) return;
    let stop = false;
    const tick = async () => {
      const d = await currentEdaDoc();
      if (!stop) setEdaDoc((o) => (o && d && o.isPcb === d.isPcb && o.board === d.board && o.pcb === d.pcb ? o : d));
    };
    void tick();
    const t = setInterval(tick, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [eda]);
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

  const runArt = async (label: string, make: () => Promise<BoardArt>, fail = '板图生成失败') => {
    setArtBusy(label);
    setError(null);
    try {
      onArt(await make());
    } catch (e) {
      setError(`${fail}：${e instanceof Error ? e.message : String(e)}`);
      console.error('[bagscan] board art', e);
    } finally {
      setArtBusy(null);
    }
  };

  const makeEdaArt = async (name = board?.name) => {
    // 同一块板的旧 3D 先留着，新板面出来时器件不会闪掉
    const oldModel = art?.board === name ? art?.model : undefined;
    let flat: BoardArt | null = null;
    await runArt('正在导出 Gerber 生成板图…', async () => {
      flat = { ...(await artFromGerberZip(await fetchEdaGerberZip(), { board: name, source: 'jlceda' })), model: oldModel };
      return flat;
    });
    if (!flat) return;
    const base: BoardArt = flat;
    // 3D 器件随后补上（导出要十几秒）
    await runArt('正在导出 3D 器件模型…', async () => ({ ...base, model: modelFromObjZip(await fetchEda3dZip()) }), '板图已生成，3D 器件没导出来（可以稍后点“更新板图”重试）');
  };

  /** 从嘉立创当前打开的 PCB 读取，接着自动生成板图 */
  const readCurrentPcb = async () => {
    setError(null);
    setLoading(true);
    try {
      const b = await readEdaBoard();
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
      const text = await f.text();
      let b: Board;
      if (text.trimStart().startsWith('(kicad_pcb')) b = kicadPcbToBoard(text, f.name);
      else {
        const j = JSON.parse(text);
        if (j.format !== 'bagscan.board') throw new Error('JSON 不是 BagScan 板子格式（format 应为 bagscan.board）');
        // 旧版本导出的 JSON 可能还有重复位号
        b = { ...j, components: uniqueRefs(j.components ?? [], (c: Board['components'][number]) => c.uid ?? '') };
      }
      await applyBoard(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const fromEda = eda && board?.source.tool === 'jlceda';
  /** 更新 / 生成板图：嘉立创里直接导出，否则选 Gerber 压缩包 */
  const updateArt = () => (fromEda ? makeEdaArt() : artInput.current?.click());
  const artLabel = art ? '更新板图' : fromEda ? '生成真实板图' : '导入 Gerber 板图';

  const inputs = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".kicad_pcb,.json"
        hidden
        onChange={(e) => {
          importFile((e.target as HTMLInputElement).files?.[0]);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      <input
        ref={artInput}
        type="file"
        accept=".zip"
        hidden
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) runArt('正在渲染板图…', async () => artFromGerberZip(await f.arrayBuffer(), { board: board?.name, source: f.name }));
          (e.target as HTMLInputElement).value = '';
        }}
      />
    </>
  );

  /** 嘉立创里打开的板子和这里已读的不是同一块（换板子了） */
  const edaOther = !!(edaDoc?.isPcb && edaDoc.board && board?.name && edaDoc.board !== board.name);

  return {
    eda,
    edaDoc,
    edaOther,
    loading,
    artBusy,
    error,
    clearError: () => setError(null),
    readCurrentPcb,
    pickFile: () => fileInput.current?.click(),
    updateArt,
    artLabel,
    inputs,
  };
}
