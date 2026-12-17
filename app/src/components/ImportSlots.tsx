import type { Board } from '@schema/types';
import { kindByName, type FileSlots } from '../lib/prodFiles';
import { t } from '../lib/i18n';
import { FileKit } from './FileKit';
import { Icon } from './Icon';
import type { DragPreview } from './useBoardImport';

type Kind = 'gerber' | 'cpl' | 'bom';
/** have = 已经有了；new = 正拖进来的；maybe = 压缩包里可能有，松手才知道；need = 还没有（还没开始导入）；missing = 导入了但缺它；optional = 缺但不要紧 */
export type SlotState = 'have' | 'new' | 'maybe' | 'need' | 'missing' | 'optional';
export interface Slot {
  kind: Kind;
  state: SlotState;
  detail?: string;
}

const KINDS: Kind[] = ['gerber', 'cpl', 'bom'];
/** 缺了会怎样 */
const lacks = (k: Kind) => (k === 'gerber' ? t('没有真实板图，位置没按焊盘校准') : k === 'cpl' ? t('没有器件位置：位号排成一排，只能扫码列出') : t('没有立创 C 编号，扫码对不上料袋'));

const names = (list: string[]) => (list.length > 1 ? t('{name} 等 {n} 个', { name: list[0], n: list.length }) : list[0]);
const gerberDetail = (n: number, from: string[]) => (from.length ? names(from) : t('{n} 个文件', { n }));

/** 已有的文件 → 三格（todo = 还没导入，缺的显示“需要”而不是警告） */
export function slotsOf(f: FileSlots | null, opts: { todo?: boolean; lcsc?: number } = {}): Slot[] {
  const miss = (k: Kind): Slot => ({ kind: k, state: opts.todo ? 'need' : k === 'bom' && opts.lcsc ? 'optional' : 'missing' });
  return KINDS.map((k) => {
    if (!f) return miss(k);
    if (k === 'gerber') return f.gerber ? { kind: k, state: 'have', detail: gerberDetail(f.gerber, f.gerberFrom) } : miss(k);
    return f[k].length ? { kind: k, state: 'have', detail: names(f[k]) } : miss(k);
  });
}

/** 已经导入的板子（生产文件导入的）：当时用了哪几样文件，缺的写明缺了会怎样；EDA / KiCad 板子不用这三样，返回 null */
export function boardSlots(board: Board, hasArt: boolean): Slot[] | null {
  if (board.source.tool !== 'csv') return null;
  let f = board.source.files;
  if (!f) {
    // 早先导入的板子没记哪样是哪样：按文件名猜，猜不出的当 BOM；有板图就算有 Gerber
    const list = (board.source.file ?? '').split(', ').filter(Boolean);
    const cpl = list.filter((n) => kindByName(n) === 'cpl');
    f = { gerber: 0, cpl, bom: list.filter((n) => !cpl.includes(n)) };
  }
  const lcsc = board.components.filter((c) => c.lcsc).length;
  return slotsOf({ gerber: f.gerber, gerberFrom: f.gerberFrom ?? [], cpl: f.cpl, bom: f.bom, unknown: [] }, { lcsc }).map((s) =>
    s.kind === 'gerber' && s.state === 'missing' && hasArt ? { kind: s.kind, state: 'have', detail: t('真实板图') } : s.state === 'missing' ? { ...s, detail: lacks(s.kind) } : s,
  );
}

/** 拖着还没松手：拖进来的（按文件名猜）+ 先前留着的 */
function slotsWhileDragging(p: DragPreview, staged: FileSlots | null, known: boolean): Slot[] {
  return KINDS.map((k) => {
    const got = k === 'gerber' ? p.gerber + p.gerberZip.length : p[k].length;
    if (got) return { kind: k, state: 'new', detail: k === 'gerber' ? (p.gerberZip.length ? names(p.gerberZip) : t('{n} 个文件', { n: p.gerber })) : names(p[k]) };
    const had = staged && (k === 'gerber' ? staged.gerber : staged[k].length);
    if (had) return slotsOf(staged).find((s) => s.kind === k)!;
    if (p.zip.length || !known) return { kind: k, state: 'maybe', detail: p.zip.length ? names(p.zip) : undefined };
    return { kind: k, state: 'need' };
  });
}

/** 文件拖在窗口上时盖住整个窗口：松开导入，预先告诉用户这批文件凑没凑齐 */
/** 拖着文件时三张纸的样子 + 一句说明（首页那组文件图弹起来时、和别的页面上的拖放卡片共用） */
export function dropState(p: DragPreview, staged: FileSlots | null, board: Board | null, eda: boolean) {
  const known = !!(p.label || p.gerber || p.gerberZip.length || p.cpl.length || p.bom.length || p.zip.length || p.boardFile);
  const slots = slotsWhileDragging(p, staged, known);
  const need = (k: Kind) => slots.find((s) => s.kind === k)!.state === 'need';
  const note =
    need('cpl') && need('bom')
      ? t('只有 Gerber：先收下，拖进坐标文件和 BOM 后一起导入')
      : board
        ? t('会换掉现在的“{name}”，它的焊接进度会保存', { name: board.name ?? t('未命名板子') })
        : eda
          ? t('不用 EDA 里打开的板子，改用这些文件')
          : null;
  return { slots, note };
}

function DropKit({ preview, staged, board, eda }: { preview: DragPreview; staged: FileSlots | null; board: Board | null; eda: boolean }) {
  const { slots, note } = dropState(preview, staged, board, eda);
  return (
    <>
      <FileKit slots={slots} drop />
      {note && <span class="drop-note">{note}</span>}
    </>
  );
}

/** 首页那组文件图在不在：在就让它自己弹起来接文件，不再另外弹一张卡片 */
export const homeKit = () => document.querySelector<HTMLElement>('[data-drop-kit]');

/** 文件拖在窗口上时盖住整个窗口：松开导入，预先告诉用户这批文件凑没凑齐。
 *  首页有那组文件图时只铺一层底（它自己弹起来），其余页面弹一张卡片 */
export function DropOverlay({ preview: p, staged, board, eda }: { preview: DragPreview; staged: FileSlots | null; board: Board | null; eda: boolean }) {
  if (!p.boardFile && homeKit()) return <div class="drop-ov is-inline" aria-hidden="true" />;
  return (
    <div class="drop-ov" aria-live="polite">
      <div class="drop-card">
        <span class="drop-icon">
          <Icon name={p.boardFile ? 'board' : p.label ? 'folder' : 'upload'} size={26} />
        </span>
        <b class="drop-title">{p.boardFile ? t('松开读取 {name}', { name: p.boardFile }) : t('松开导入板子')}</b>
        {p.label && !p.boardFile && <span class="drop-sub">{t('文件夹“{name}”', { name: p.label })}</span>}
        {!p.boardFile && <DropKit preview={p} staged={staged} board={board} eda={eda} />}
      </div>
    </div>
  );
}
