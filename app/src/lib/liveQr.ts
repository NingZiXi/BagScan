// 实时扫码：打开摄像头预览，画面里出现料袋二维码就自动识别返回，不用按快门（手机上直接扫袋子上的标签）。
// 调摄像头取流（getUserMedia）要求安全环境（HTTPS 或 localhost）：开发服务器用自签证书，
// 手机打开 HTTPS 地址后可用；普通 http 局域网地址没有摄像头流，退回系统相机拍照（<input capture>）。
import type { PhotoQr } from './photoQr';
import { decodeQrCanvas } from './photoQr';
import { parseLcscQr } from './lcscQr';

/** 当前页面能不能用摄像头实时预览（安全环境 + 浏览器支持 getUserMedia） */
export const canLiveScan = () =>
  typeof navigator === 'object' && !!navigator.mediaDevices?.getUserMedia && (typeof window === 'undefined' || window.isSecureContext !== false);

export interface LiveScanHandle {
  stop(): void;
}

/**
 * 打开后置摄像头开始连续识别：画面里有料袋二维码（立创标签或料单标签）就停掉摄像头、回调 onResult；
 * 画面里是别的二维码（或读不出）继续扫，识别到不认识的码会回调 onOther（同一段文字不重复报）。
 * 投屏/电脑摄像头测试也能用。
 */
export async function startLiveScan(video: HTMLVideoElement, onResult: (hit: PhotoQr) => void, onOther?: (text: string) => void): Promise<LiveScanHandle> {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  video.muted = true;
  video.setAttribute('playsinline', '');
  await video.play().catch(() => undefined);

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };

  // 安卓 Chrome 有自带的 BarcodeDetector（快）；没有的浏览器（iPhone 等）用 zxing-wasm 读缩小的帧
  let detector: { detect(src: CanvasImageSource): Promise<{ rawValue?: string }[]> } | null = null;
  const BD = (globalThis as { BarcodeDetector?: { new (o: { formats: string[] }): { detect(src: CanvasImageSource): Promise<{ rawValue?: string }[]> }; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (BD) {
    try {
      if ((await BD.getSupportedFormats()).includes('qr_code')) detector = new BD({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }
  }
  const canvas = document.createElement('canvas');
  let lastOther = '';
  let lastOtherAt = 0;

  const handleText = (text: string): boolean => {
    const qr = parseLcscQr(text);
    if (qr) {
      stop();
      onResult({ text: qr.raw, qr });
      return true;
    }
    const now = Date.now();
    if (text !== lastOther || now - lastOtherAt > 2500) {
      lastOther = text;
      lastOtherAt = now;
      onOther?.(text);
    }
    return false;
  };

  const tick = async () => {
    if (stopped) return;
    try {
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        if (detector) {
          const codes = await detector.detect(video);
          for (const c of codes) {
            if (c.rawValue && handleText(c.rawValue)) return;
          }
        } else {
          const k = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * k);
          canvas.height = Math.round(video.videoHeight * k);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const hit = await decodeQrCanvas(canvas);
            if (hit && handleText(hit.text)) return;
          }
        }
      }
    } catch {
      /* 这一帧没识别出来，接着下一帧 */
    }
    if (!stopped) timer = setTimeout(() => void tick(), detector ? 120 : 80);
  };
  void tick();
  return { stop };
}
