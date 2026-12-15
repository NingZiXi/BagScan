import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { t } from '../lib/i18n';

export interface MenuItem {
  label: ComponentChildren;
  icon?: Parameters<typeof Icon>[0]['name'];
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  title?: string;
}

/** “更多”下拉：不常用、或者危险的操作收在这里，免得和主流程的按钮挤在一起 */
export function Menu({ items, label = t('更多操作') }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !host.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div class="menu" ref={host}>
      <button class={`ghost icon-btn${open ? ' is-on' : ''}`} title={label} aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="more" />
      </button>
      {open && (
        <div class="menu-pop" role="menu">
          {items.map((it, i) => (
            <button
              key={i}
              role="menuitem"
              class={it.danger ? 'danger' : ''}
              disabled={it.disabled}
              title={it.title}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              {it.icon && <Icon name={it.icon} size={16} />}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
