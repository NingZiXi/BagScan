// 桌面版（Electron）桥接：preload 里注入 window.bagScan（授权、无边框窗口控制、版本号）。
// 网页版 / 嘉立创面板里没有这个对象。
import type { DesktopLicenseApi } from './license';

export interface StorageInfo {
  /** 数据目录（照片、料袋、板子、进度、授权记录、证书） */
  dir: string;
  /** 导出文件目录（标签 xlsx、备份 zip 等） */
  exportDir: string;
  /** 默认数据目录（%APPDATA%\BagScan） */
  defaultDir: string;
}

export interface DesktopStorageApi {
  info(): Promise<StorageInfo>;
  choose(): Promise<{ ok: boolean; canceled?: boolean; dir?: string; error?: string }>;
  reset(): Promise<{ ok: boolean; dir?: string }>;
  open(which?: 'data' | 'export'): Promise<string>;
  relaunch(): void;
  /** 导出文件下载完成后回调 { path, name }；返回取消订阅函数 */
  onExportSaved?(cb: (info: { path: string; name: string }) => void): () => void;
}

export interface BagScanBridge {
  license: DesktopLicenseApi;
  window?: {
    minimize(): void;
    toggleMax(): void;
    close(): void;
  };
  version?: string;
  storage?: DesktopStorageApi;
}

declare global {
  interface Window {
    bagScan?: BagScanBridge;
  }
}

export const bridge = (): BagScanBridge | undefined => (typeof window !== 'undefined' ? window.bagScan : undefined);
/** 在桌面版窗口里（能画无边框标题栏、能调窗口按钮） */
export const inDesktop = () => !!(bridge()?.window || bridge()?.license);
export const desktopVersion = () => bridge()?.version ?? '';
export const desktopStorage = (): DesktopStorageApi | undefined => bridge()?.storage;
export const winMinimize = () => bridge()?.window?.minimize();
export const winToggleMax = () => bridge()?.window?.toggleMax();
export const winClose = () => bridge()?.window?.close();
