import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { winClose, winMinimize, winStartDrag, winToggleMax } from '../lib/desktop';

/** 桌面版无边框窗口：顶栏空白处按住拖动窗口，双击最大化 / 还原（按钮、输入框上不算） */
export function titleBarDrag(e: MouseEvent) {
  if (e.button !== 0) return;
  if ((e.target as Element).closest('button, a, input, select, textarea, label, [data-no-drag]')) return;
  if (e.detail === 2) void winToggleMax();
  else void winStartDrag();
}

/** 顶栏右边的最小化、最大化、关闭（Windows 的样式：方形热区，关闭悬停变红） */
export function WinControls() {
  // 窗口最大化时，中间按钮画成“还原”（大小变了就是最大化 / 还原过）
  const [max, setMax] = useState(false);
  useEffect(() => {
    const check = () => setMax(window.outerWidth >= screen.availWidth && window.outerHeight >= screen.availHeight);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return (
    <span class="win-ctl" data-no-drag>
      <button class="wc" onClick={() => void winMinimize()} title={t('最小化')} aria-label={t('最小化')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5.5h10" />
        </svg>
      </button>
      <button class="wc" onClick={() => void winToggleMax()} title={max ? t('还原') : t('最大化')} aria-label={max ? t('还原') : t('最大化')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          {max ? <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" /> : <path d="M.5.5h9v9h-9z" />}
        </svg>
      </button>
      <button class="wc wc-close" onClick={() => void winClose()} title={t('关闭')} aria-label={t('关闭')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M.5.5l9 9M9.5.5l-9 9" />
        </svg>
      </button>
    </span>
  );
}
