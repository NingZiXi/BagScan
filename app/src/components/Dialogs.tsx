// 应用内的确认框、输入框和提示条，替代浏览器自带的 confirm / prompt / alert
// （嘉立创面板里原生对话框样式突兀，有的环境还会被拦掉）。
// 用法：if (!(await ask({ title: '删除？', ok: '删除', danger: true }))) return;
//       const name = await askText({ title: '照片名称', value: '旧名' });
//       toast('已导出', 'ok');
// <DialogHost /> 挂在应用根部一次即可。
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Modal } from './Modal';
import { Icon, type IconName } from './Icon';
import { t } from '../lib/i18n';

interface AskOpts {
  title: string;
  body?: ComponentChildren;
  ok?: string;
  cancel?: string;
  /** 删除、清空这类不可撤销的操作：确认按钮用红色 */
  danger?: boolean;
}
interface TextOpts {
  title: string;
  body?: ComponentChildren;
  value?: string;
  placeholder?: string;
  ok?: string;
}
type Req = ({ kind: 'ask' } & AskOpts & { done: (v: boolean) => void }) | ({ kind: 'text' } & TextOpts & { done: (v: string | null) => void });

export type ToastTone = 'info' | 'ok' | 'err';
interface Toast {
  id: number;
  text: ComponentChildren;
  tone: ToastTone;
}

let queue: Req[] = [];
let toasts: Toast[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function ask(o: AskOpts): Promise<boolean> {
  return new Promise((done) => {
    queue = [...queue, { kind: 'ask', ...o, done }];
    emit();
  });
}

export function askText(o: TextOpts): Promise<string | null> {
  return new Promise((done) => {
    queue = [...queue, { kind: 'text', ...o, done }];
    emit();
  });
}

/** 右下角的提示条，几秒后自动消失（出错的留久一点；ms 指定停留多久） */
export function toast(text: ComponentChildren, tone: ToastTone = 'info', ms?: number) {
  const id = ++seq;
  toasts = [...toasts, { id, text, tone }].slice(-3);
  emit();
  setTimeout(() => dismiss(id), ms ?? (tone === 'err' ? 8000 : 4500));
}

function dismiss(id: number) {
  toasts = toasts.filter((x) => x.id !== id);
  emit();
}

const TOAST_ICON: Record<ToastTone, IconName> = { info: 'info', ok: 'check', err: 'alert' };

export function DialogHost() {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  const req = queue[0];
  const finish = (v: boolean | string | null) => {
    queue = queue.slice(1);
    (req.done as (x: typeof v) => void)(v);
    emit();
  };
  return (
    <>
      {req?.kind === 'ask' && <AskDialog key={queue.length + req.title} req={req} onDone={finish} />}
      {req?.kind === 'text' && <TextDialog key={queue.length + req.title} req={req} onDone={finish} />}
      {toasts.length > 0 && (
        <div class="toasts" role="status">
          {toasts.map((x) => (
            <div key={x.id} class={`toast is-${x.tone}`}>
              <Icon name={TOAST_ICON[x.tone]} />
              <span class="grow">{x.text}</span>
              <button class="ghost icon-btn sm" onClick={() => dismiss(x.id)} title={t('关闭')}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function AskDialog({ req, onDone }: { req: AskOpts; onDone: (v: boolean) => void }) {
  return (
    <Modal
      class="modal-sm"
      icon={req.danger ? 'alert' : undefined}
      title={req.title}
      onClose={() => onDone(false)}
      actions={
        <>
          <button onClick={() => onDone(false)}>{req.cancel ?? t('取消')}</button>
          <button class={req.danger ? 'danger-solid' : 'primary'} onClick={() => onDone(true)}>
            {req.ok ?? t('确定')}
          </button>
        </>
      }
    >
      {req.body && <div class="modal-text">{req.body}</div>}
    </Modal>
  );
}

function TextDialog({ req, onDone }: { req: TextOpts; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(req.value ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const submit = () => onDone(v.trim() || null);
  return (
    <Modal
      class="modal-sm"
      title={req.title}
      onClose={() => onDone(null)}
      actions={
        <>
          <button onClick={() => onDone(null)}>{t('取消')}</button>
          <button class="primary" onClick={submit} disabled={!v.trim()}>
            {req.ok ?? t('确定')}
          </button>
        </>
      }
    >
      {req.body && <div class="modal-text">{req.body}</div>}
      <input
        type="text"
        class="modal-input"
        data-autofocus
        value={v}
        placeholder={req.placeholder}
        onInput={(e) => setV((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !v.trim()) return;
          // 吃掉这次回车：否则弹窗关掉、焦点回到原来的按钮后，同一个回车会再“点”一下那个按钮
          e.preventDefault();
          submit();
        }}
        ref={input}
      />
    </Modal>
  );
}
