// 实时扫码界面：全屏摄像头预览，画面里出现料袋二维码就自动返回（LiveScanner）。
// 摄像头打不开（没给权限等）时给“改用拍照”，退回系统相机拍照的老路子。
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PhotoQr } from '../lib/photoQr';
import { startLiveScan, type LiveScanHandle } from '../lib/liveQr';
import { errText, t } from '../lib/i18n';
import { Icon } from './Icon';

interface Props {
  onDetect: (hit: PhotoQr) => void;
  /** 摄像头用不了 / 用户想按快门拍：改用系统相机拍照 */
  onFallback: () => void;
  onClose: () => void;
}

function camErr(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('没有摄像头权限：在浏览器里允许使用摄像头后再试');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('没找到可用的摄像头');
  if (name === 'NotReadableError' || name === 'AbortError') return t('摄像头被别的程序占用了，关掉它再试');
  return t('打不开摄像头：{err}', { err: errText(e) });
}

export function LiveScanner({ onDetect, onFallback, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [otherAt, setOtherAt] = useState(0);
  const alive = useRef(true);
  const cb = useRef({ onDetect, onOther: undefined as undefined | ((text: string) => void) });

  useEffect(() => {
    alive.current = true;
    cb.current.onOther = () => setOtherAt(Date.now());
    let handle: LiveScanHandle | null = null;
    const video = videoRef.current;
    if (!video) return;
    startLiveScan(
      video,
      (hit) => {
        alive.current = false;
        cb.current.onDetect(hit);
      },
      (text) => cb.current.onOther?.(text),
    )
      .then((h) => {
        if (alive.current) handle = h;
        else h.stop();
      })
      .catch((e) => {
        if (alive.current) setErr(camErr(e));
      });
    return () => {
      alive.current = false;
      handle?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!otherAt) return;
    const tm = setTimeout(() => setOtherAt(0), 2200);
    return () => clearTimeout(tm);
  }, [otherAt]);

  const other = otherAt > 0 && Date.now() - otherAt < 2200;

  return (
    <div class="live-scan" role="dialog" aria-modal="true" aria-label={t('扫一袋')}>
      <video ref={videoRef} class="ls-video" playsinline muted autoPlay />
      {err ? (
        <div class="ls-err">
          <Icon name="alert" size={30} />
          <b>{err}</b>
          <div class="ls-acts">
            <button class="primary" onClick={onFallback}>
              <Icon name="camera" size={16} /> {t('改用拍照')}
            </button>
            <button onClick={onClose}>{t('关闭')}</button>
          </div>
        </div>
      ) : (
        <>
          <div class="ls-frame" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <button class="ls-x" onClick={onClose} aria-label={t('关闭')} title={t('关闭')}>
            <Icon name="x" size={22} />
          </button>
          <div class="ls-tip">{other ? t('扫到的不是料袋标签的二维码') : t('把料袋上的二维码放进框里，自动识别')}</div>
          <button class="ls-photo" onClick={onFallback}>
            <Icon name="camera" size={15} /> {t('改用拍照')}
          </button>
        </>
      )}
    </div>
  );
}
