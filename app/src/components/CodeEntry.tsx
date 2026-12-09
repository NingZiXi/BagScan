import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * 手动输入：
 * - kind='lcsc'（默认）：二维码读不出时输立创编号。前面固定一个“C”，只敲数字（手机弹数字键盘）；粘贴“C25744”也行，非数字会被去掉。
 * - kind='ref'：输位号（R12、U1），查它用哪袋。
 */
export function CodeEntry({
  onSubmit,
  onCancel,
  kind = 'lcsc',
  title = kind === 'ref' ? '输入位号' : '输入标签上的 C 编号',
}: {
  onSubmit: (code: string) => void;
  onCancel: () => void;
  kind?: 'lcsc' | 'ref';
  title?: string;
}) {
  const [digits, setDigits] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const isRef = kind === 'ref';
  const ok = isRef ? /^[A-Z]+\d+/.test(digits) : digits.length >= 3;
  return (
    <form
      class="code-entry"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(isRef ? digits : `C${digits}`);
      }}
    >
      <b>{title}</b>
      <label class="ce-field">
        {!isRef && <span>C</span>}
        <input
          ref={input}
          inputMode={isRef ? 'text' : 'numeric'}
          pattern={isRef ? undefined : '[0-9]*'}
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="characters"
          spellcheck={false}
          placeholder={isRef ? 'R12' : '25744'}
          aria-label={isRef ? '位号' : 'C 编号的数字部分'}
          value={digits}
          onInput={(e) => {
            const v = (e.target as HTMLInputElement).value;
            setDigits(isRef ? v.toUpperCase().replace(/[^A-Z0-9_.·-]/g, '').slice(0, 12) : v.replace(/\D/g, '').slice(0, 9));
          }}
        />
      </label>
      <small>{isRef ? '板子上印的位号，比如 R12、C5、U1' : '在标签“商品编号”那一栏，C 开头的一串数字'}</small>
      <div class="ce-btns">
        <button type="button" onClick={onCancel}>
          取消
        </button>
        <button class="primary" type="submit" disabled={!ok}>
          确定
        </button>
      </div>
    </form>
  );
}
