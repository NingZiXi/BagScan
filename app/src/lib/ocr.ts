// 标签文字识别（二维码读不出时读 C 编号）。模型和运行时约 30MB，第一次调用时才下载；Worker 常驻复用已加载的模型。
// 嘉立创扩展构建里本模块换成 ocr.stub.ts（面板暂不带文字识别）。
import type { Box } from '@schema/types';
import type { OcrMessage } from './ocr.worker';

export const ocrAvailable = true;

export interface OcrResult {
  /** 各变体一致时的 C 编号；不一致或没读到为 undefined */
  value?: string;
  /** 各变体读到的不同编号（不一致时给用户参考） */
  candidates: string[];
  /** 原图变体识别出的全部文字行 */
  lines: string[];
  ms: number;
}

let worker: Worker | null = null;
let seq = 0;

export function readCnum(blob: Blob, region: Box, onStage?: (s: string) => void): Promise<OcrResult> {
  worker ??= new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  const id = `o${++seq}`;
  const base = new URL('ocr/', document.baseURI).href;
  return new Promise((resolve, reject) => {
    const onMsg = (ev: MessageEvent<OcrMessage>) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'progress') return onStage?.(m.stage);
      w.removeEventListener('message', onMsg);
      if (m.type === 'error') reject(new Error(m.message));
      else resolve(m);
    };
    w.addEventListener('message', onMsg);
    w.onerror = (e) => {
      worker = null;
      reject(new Error(e.message || '文字识别线程出错'));
    };
    w.postMessage({ id, base, blob, region });
  });
}

/**
 * 由二维码推出的标签框（以二维码为中心）得到整张标签的范围：立创标签的文字在二维码左边。
 * 照片已按二维码方向转正，所以只往左扩。
 */
export function labelTextRegion([x0, y0, x1, y1]: Box): Box {
  const w = x1 - x0;
  const h = y1 - y0;
  return [Math.max(0, x0 - w * 1.25), Math.max(0, y0 - h * 0.15), x1 + w * 0.05, y1 + h * 0.25].map(Math.round) as Box;
}
