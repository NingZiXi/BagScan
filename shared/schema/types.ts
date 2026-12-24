// 与 *.schema.json 保持一致的 TypeScript 类型。改 schema 时同步改这里。

export type Box = [number, number, number, number]; // x0, y0, x1, y1

export interface LcscQr {
  raw: string;
  on?: string;
  pc?: string;
  pm?: string;
  qty?: number;
  pdi?: string;
  /** 自己按料单打的标签：bs 为 1，k 种类（R / C / L / FB），val 值，fp 封装 */
  bs?: string;
  k?: string;
  val?: string | null;
  fp?: string | null;
  [k: string]: string | number | null | undefined;
}

/** 照片里识别到的一个二维码：原文和四个角（左上、右上、右下、左下，原图像素） */
export interface QrMark {
  text: string;
  corners: [number, number][];
}

export interface Photo {
  id: string;
  name?: string;
  file?: string;
  width: number;
  height: number;
  /** 识别到的全部二维码及角点。用于照片转正和多张照片拼接配准 */
  codes?: QrMark[];
  /** 定位到了但读不出的标签（框，原图像素），界面上标出来让用户补录 */
  unread?: Box[];
}

export interface Bag {
  id: string;
  photo: string;
  box: Box;
  source: 'qr' | 'manual';
  qr?: LcscQr;
  lcsc?: string;
  mpn?: string;
  qty?: number;
  value?: string;
  package?: string;
  desc?: string;
  slot?: string;
  note?: string;
}

export interface Inventory {
  format: 'bagscan.inventory';
  version: 1;
  name?: string;
  photos: Photo[];
  bags: Bag[];
}

export interface Pad {
  num?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  rotation?: number;
  shape?: 'rect' | 'roundrect' | 'circle' | 'oval' | 'custom';
}

export interface Component {
  ref: string;
  value?: string;
  footprint?: string;
  layer: 'top' | 'bottom';
  x: number;
  y: number;
  rotation?: number;
  lcsc?: string;
  mpn?: string;
  dnp?: boolean;
  smd?: boolean;
  bbox?: Box;
  pads?: Pad[];
  fields?: Record<string, string>;
  /** 源工具里的对象 ID（嘉立创 primitiveId / KiCad UUID），用于回到 EDA 里选中 */
  uid?: string;
}

export interface Board {
  format: 'bagscan.board';
  version: 1;
  name?: string;
  source: {
    tool: 'kicad' | 'jlceda' | 'csv';
    toolVersion?: string;
    file?: string;
    exportedAt?: string;
    /** 生产文件导入（csv）：用到了哪几样文件，首页据此显示还缺什么 */
    files?: { gerber: number; gerberFrom?: string[]; cpl: string[]; bom: string[] };
    /** 嘉立创：板子坐标 (0,0) 在 EDA 里的位置（mm，Y 向上）。生成板图时用它把 Gerber 和器件对齐、核对板框 */
    origin?: [number, number];
  };
  size?: { w: number; h: number };
  outline?: [number, number][][];
  components: Component[];
}

export type MatchMethod = 'lcsc' | 'mpn' | 'value' | 'manual';

export interface Match {
  ref: string;
  bag: string;
  method: MatchMethod;
  substitute?: boolean;
  confirmed?: boolean;
  note?: string;
}

export interface Session {
  format: 'bagscan.session';
  version: 1;
  board?: string;
  inventory?: string;
  matches: Match[];
  picked: string[];
  soldered: string[];
  /** 先不焊、排到最后的组（照片找料第 3 步一组的 key：料袋组是 b:料袋 id） */
  skipped?: string[];
}
