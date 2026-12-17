import { render } from 'preact';
import { App } from './App';
import { MobilePage } from './components/MobilePage';
import { desktopIsMac, inDesktop, installDesktopLinks, winShow } from './lib/desktop';
import { initLang } from './lib/i18n';
import { phoneKey } from './lib/lan';
import { applyPrefs, loadPrefs } from './lib/prefs';
import './styles.css';

// 手机扫码打开的地址带 ?m=口令：只显示传照片页面，不加载料袋库
const k = phoneKey();
const desk = inDesktop();
if (desk) {
  installDesktopLinks();
  // 桌面版专属的样式：自绘标题栏、更大的圆角、页面切换动效
  document.documentElement.classList.add('is-desktop');
  // macOS：用系统的红黄绿按钮（叠在顶栏左上角），不画 Windows 样式的按钮
  if (desktopIsMac()) document.documentElement.classList.add('is-mac');
}
// 主题、背景、动效：渲染前套上，不闪（手机页不用，跟着手机系统）
if (!k) applyPrefs(loadPrefs());
// 先定界面语言（嘉立创里要问客户端），再渲染
void initLang().finally(() => {
  render(k ? <MobilePage k={k} /> : <App />, document.getElementById('app')!);
  // 桌面窗口一开始是藏着的：第一帧画好再显示，不闪白屏
  if (desk) requestAnimationFrame(() => requestAnimationFrame(() => void winShow()));
});
