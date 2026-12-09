// 创建 Worker。普通网页构建：Worker 是单独的 JS 文件。
// 嘉立创扩展构建（--mode eda）会把本模块换成 workers.inline.ts，Worker 内联进 HTML。
export function createScanWorker(): Worker {
  return new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
}

export function createWarpWorker(): Worker {
  return new Worker(new URL('./warp.worker.ts', import.meta.url), { type: 'module' });
}
