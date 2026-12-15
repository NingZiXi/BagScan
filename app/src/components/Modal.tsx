import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Icon, type IconName } from './Icon';
import { t } from '../lib/i18n';

interface Props {
  title: ComponentChildren;
  icon?: IconName;
  /** 额外的类名（控制宽度等） */
  class?: string;
  /** 关闭（右上角 ×、Esc、点遮罩）；忙的时候传 undefined 就关不掉 */
  onClose?: () => void;
  /** 底部按钮，靠右排列，主按钮放最后 */
  actions?: ComponentChildren;
  children?: ComponentChildren;
}

/** 打开着的弹窗，按打开先后排；最后一个在最上面（确认框可能挂在页面更前面，不能按 DOM 顺序判断） */
const stack: HTMLElement[] = [];
/** 最上面那个弹窗 */
export const topModal = (): HTMLElement | undefined => stack[stack.length - 1];

/** 统一的弹窗外壳：标题栏（图标 + 标题 + ×）、内容、底部按钮 */
export function Modal({ title, icon, class: cls, onClose, actions, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const me = box.current!;
    stack.push(me);
    // 焦点放到主按钮，回车直接确认；删除这类危险操作不自动聚焦红色按钮（免得误按回车），焦点放在弹窗本身
    const main = box.current?.querySelector<HTMLElement>('[data-autofocus], .modal-actions .primary');
    (main ?? box.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      // 弹窗上面又弹了一个（例如确认框）：Esc 只关最上面那个
      if (topModal() !== me) return;
      if (e.key === 'Escape' && closeRef.current) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(me), 1);
      prev?.focus?.();
    };
  }, []);

  return (
    <div class="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div class={`modal${cls ? ` ${cls}` : ''}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true">
        <header class="modal-head">
          <b>
            {icon && <Icon name={icon} size={18} />}
            {title}
          </b>
          {onClose && (
            <button class="ghost icon-btn" onClick={onClose} title={t('关闭（Esc）')}>
              <Icon name="x" />
            </button>
          )}
        </header>
        <div class="modal-body">{children}</div>
        {actions && <footer class="modal-actions">{actions}</footer>}
      </div>
    </div>
  );
}
