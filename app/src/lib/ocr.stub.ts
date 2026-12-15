// 嘉立创扩展面板构建用：面板暂不带文字识别（模型和运行时约 30MB，面板只能单文件内联）。
import type { Box } from '@schema/types';
import type { OcrResult } from './ocr';
import { t } from './i18n';

export type { OcrResult };
export const ocrAvailable = false;

export function readCnum(_blob: Blob, _region: Box, _onStage?: (s: string) => void): Promise<OcrResult> {
  return Promise.reject(new Error(t('嘉立创面板里暂不支持文字识别')));
}

export function labelTextRegion(box: Box): Box {
  return box;
}
