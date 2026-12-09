// 嘉立创扩展面板只加载 HTML 本身及其直接引用的文件（不递归），所以 Worker 和 wasm 都内联。
import ScanWorker from './scan.worker.ts?worker&inline';
import WarpWorker from './warp.worker.ts?worker&inline';

export function createScanWorker(): Worker {
  return new ScanWorker();
}

export function createWarpWorker(): Worker {
  return new WarpWorker();
}
