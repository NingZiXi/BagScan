// 首页“要焊的板子”里那三张纸（Gerber / 坐标文件 / BOM）的状态：
// 还没导入时三张都缺；导入 Altium 拣料 CSV（board.source.tool = 'csv'）的板子按实际导入了什么显示。
// 其它来源（KiCad .kicad_pcb、EDA 读取、board.json）不用这三样文件，返回 null 不显示这组图。
import type { Board } from '@schema/types';
import type { BoardArt } from '../lib/boardArt';
import { t } from '../lib/i18n';

export type Kind = 'gerber' | 'cpl' | 'bom';
/** have = 已经有了；need = 还没有（还没开始导入）；missing = 导入了但缺它；optional = 缺但不要紧 */
export type SlotState = 'have' | 'need' | 'missing' | 'optional' | 'new' | 'maybe';
export interface Slot {
  kind: Kind;
  state: SlotState;
  detail?: string;
}

const KINDS: Kind[] = ['gerber', 'cpl', 'bom'];
const names = (list: string[]) => (list.length > 1 ? t('{name} 等 {n} 个', { name: list[0], n: list.length }) : list[0]);
const splitNames = (s?: string) => (s ?? '').split(/\s*,\s*/).filter(Boolean);

/** 还没导入板子：三张都等着放进来（虚线空位 + 提示动画） */
export function emptySlots(): Slot[] {
  return KINDS.map((kind) => ({ kind, state: 'need' }));
}

/** 已经导入的 Altium 拣料板子：Gerber 看有没有板图；坐标文件是 CSV 文件名；BOM 看有没有带 C 编号 */
export function boardSlots(board: Board, art: BoardArt | null | undefined): Slot[] | null {
  if (board.source.tool !== 'csv') return null;
  const lcsc = board.components.filter((c) => c.lcsc).length;
  const gerber = splitNames(art?.source);
  const cpl = board.source.file ? [board.source.file] : [];
  return KINDS.map((kind): Slot => {
    if (kind === 'gerber') {
      return art
        ? { kind, state: 'have', detail: gerber.length ? names(gerber) : t('真实板图') }
        : { kind, state: 'missing', detail: t('没有真实板图，位置没按焊盘校准') };
    }
    if (kind === 'cpl') {
      return cpl.length ? { kind, state: 'have', detail: names(cpl) } : { kind, state: 'missing', detail: t('没有器件位置：位号排成一排，只能扫码列出') };
    }
    return lcsc
      ? { kind, state: 'have', detail: t('坐标文件里带了 C 编号') }
      : { kind, state: 'optional', detail: t('坐标文件里没带 C 编号，按规格/位号匹配') };
  });
}
