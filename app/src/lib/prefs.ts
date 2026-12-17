// 界面偏好：主题（跟随系统 / 浅色 / 深色）、启动时自动检查更新（桌面版）。存在本机，启动时渲染前就套上，不闪。
//
// 做法：写到 <html> 上——data-theme="light|dark"（跟随系统时不写，交给 prefers-color-scheme）。样式全在 styles.css。

export type Theme = 'system' | 'light' | 'dark';

export interface Prefs {
  theme: Theme;
  /** 桌面版启动时检查更新（只检查，有新版提示），默认开 */
  autoUpdate: boolean;
}

const KEY = 'bagscan.prefs';

export function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return { theme: v.theme === 'light' || v.theme === 'dark' ? v.theme : 'system', autoUpdate: v.autoUpdate !== false };
  } catch {
    return { theme: 'system', autoUpdate: true };
  }
}

/** 把偏好套到页面上（不存） */
export function applyPrefs(p: Prefs): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  if (p.theme === 'system') delete html.dataset.theme;
  else html.dataset.theme = p.theme;
}

/** 改一项：存下来并立刻生效 */
export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* 存不了也照样生效 */
  }
  applyPrefs(p);
}
