import { useLayoutEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

/**
 * 选中标记跟着当前项滑过去（顶栏页签的下划线、照片找料三步的底色）。
 * 容器里放一个 <i class="slide-mark">，可选的项带 data-mark；当前项带 is-active。
 * 位置写成容器上的 CSS 变量 --mk-x/--mk-y/--mk-w/--mk-h，过渡交给样式；第一次定位不播动画。
 */
export function useSlideMark(host: RefObject<HTMLElement>, key: unknown): void {
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const place = () => {
      const a = el.querySelector<HTMLElement>(':scope > [data-mark].is-active');
      if (!a) {
        el.style.setProperty('--mk-o', '0');
        return;
      }
      el.style.setProperty('--mk-x', `${a.offsetLeft}px`);
      el.style.setProperty('--mk-y', `${a.offsetTop}px`);
      el.style.setProperty('--mk-w', `${a.offsetWidth}px`);
      el.style.setProperty('--mk-h', `${a.offsetHeight}px`);
      el.style.setProperty('--mk-o', '1');
    };
    place();
    let raf = 0;
    if (!el.dataset.markReady) raf = requestAnimationFrame(() => (el.dataset.markReady = '1'));
    // 文字变了（料袋数、待确认数）、窗口缩放、字体加载完：重新量
    const ro = new ResizeObserver(place);
    ro.observe(el);
    el.querySelectorAll(':scope > [data-mark]').forEach((n) => ro.observe(n));
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [key]);
}
