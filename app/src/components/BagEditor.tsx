import { useEffect, useState } from 'preact/hooks';
import type { Bag } from '@schema/types';
import { bagSpec } from '../lib/match';
import { formatValue } from '../lib/parts';
import { t } from '../lib/i18n';

interface Props {
  bag: Bag;
  isNew: boolean;
  /** 框内识别状态提示 */
  message?: { text: string; tone?: 'ok' | 'err' };
  busy?: boolean;
  onSave: (b: Bag) => void;
  onCancel: () => void;
  onDelete: () => void;
  onRebox: () => void;
  onRescan: () => void;
  /** 补录时读不出：先不填，把这个框标成“未读出”，稍后用手机统一补拍 */
  onMarkUnread?: () => void;
  /** 从“未读出”框点进来时才有：这里其实不是标签，删掉这个框 */
  onDropUnread?: () => void;
  /** 表单内容和打开时不一样了（有没保存的修改） */
  onDirty?: (dirty: boolean) => void;
}

const FIELDS: { k: keyof Bag; label: string; ph: string; qrLocked?: boolean }[] = [
  { k: 'lcsc', label: 'C 编号', ph: 'C12345', qrLocked: true }, // i18n-ignore
  { k: 'mpn', label: '型号', ph: '厂家料号，如 0603WAF4992T5E', qrLocked: true }, // i18n-ignore
  { k: 'value', label: '规格', ph: '如 49.9k 1%、100nF 50V、120Ω' }, // i18n-ignore
  { k: 'package', label: '封装', ph: '如 0603、SOT-23-5' }, // i18n-ignore
  { k: 'desc', label: '描述', ph: '如 贴片电解电容、磁珠' }, // i18n-ignore
  { k: 'note', label: '备注', ph: '' }, // i18n-ignore
];

export function BagEditor({ bag, isNew, message, busy, onSave, onCancel, onDelete, onRebox, onRescan, onMarkUnread, onDropUnread, onDirty }: Props) {
  const [draft, setDraft] = useState<Bag>(bag);
  useEffect(() => setDraft(bag), [bag]);
  useEffect(() => onDirty?.(JSON.stringify(draft) !== JSON.stringify(bag)), [draft, bag]);

  const set = (k: keyof Bag, v: string) =>
    setDraft((d) => {
      const n = { ...d } as Record<string, unknown>;
      if (k === 'qty') n.qty = v === '' ? undefined : Math.max(0, Math.round(+v));
      else if (k === 'lcsc') n.lcsc = v.trim().toUpperCase() || undefined;
      else n[k] = v.trim() === '' ? undefined : v;
      return n as unknown as Bag;
    });

  const spec = bagSpec(draft);
  const lcscBad = draft.lcsc !== undefined && !/^C\d+$/.test(draft.lcsc);
  const empty = !draft.lcsc && !draft.mpn && !draft.value && !draft.desc;
  const isQr = draft.source === 'qr';

  const canSave = !empty && !lcscBad && !busy;
  return (
    // 输入框里按回车 = 保存
    <div class="editor" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && canSave && onSave(draft)}>
      <h3>
        {isNew ? t('补录料袋') : draft.lcsc ?? draft.mpn ?? t('料袋')}
        <span class="src">{isQr ? t('来自二维码') : t('手动录入')}</span>
      </h3>
      {message && <div class={`msg ${message.tone ?? ''}`}>{message.text}</div>}
      {FIELDS.map((f) => (
        <label key={f.k}>
          {t(f.label)}
          <input
            value={(draft[f.k] as string | undefined) ?? ''}
            placeholder={f.ph && t(f.ph)}
            readOnly={isQr && f.qrLocked}
            title={isQr && f.qrLocked ? t('来自二维码，不能改') : undefined}
            onInput={(e) => set(f.k, (e.target as HTMLInputElement).value)}
          />
        </label>
      ))}
      <label>
        {t('数量')}
        <input type="number" min={0} inputMode="numeric" value={draft.qty ?? ''} onInput={(e) => set('qty', (e.target as HTMLInputElement).value)} />
      </label>
      {spec ? (
        <div class="spec">
          {t('匹配用规格：{spec}', { spec: formatValue(spec) })}
          {spec.package ? ` · ${spec.package}` : ''}
          {spec.voltage ? ` · ${spec.voltage}V` : ''}
          {spec.tolerance ? ` · ${spec.tolerance}%` : ''}
        </div>
      ) : (
        draft.value && <div class="msg err">{t('规格写法没认出来，阻容请写成 “10k”“100nF 50V”“120Ω” 这样')}</div>
      )}
      {lcscBad && <div class="msg err">{t('C 编号格式应为 C 加数字')}</div>}
      {isNew && !isQr && onMarkUnread && !busy && empty && <div class="msg">{t('标签看不清、现在不想填？点“标成未读出”，之后用手机“补拍标签”统一近拍补上。')}</div>}
      <div class="btns">
        <button class="primary" disabled={!canSave} onClick={() => onSave(draft)}>
          {isNew ? t('加入料袋库') : t('保存')}
        </button>
        <button onClick={onCancel} disabled={busy}>
          {isNew ? t('放弃') : t('关闭')}
        </button>
        <button onClick={onRebox} disabled={busy} title={t('在照片上重新拖一个框')}>{t('重新框选')}</button>
        {!isQr && (
          <button onClick={onRescan} disabled={busy} title={t('对框内区域放大、增强对比度后再识别二维码')}>
            {busy ? t('识别中…') : t('识别框内二维码')}
          </button>
        )}
        {isNew && !isQr && onMarkUnread && (
          <button onClick={onMarkUnread} disabled={busy} title={t('先不填，标成橙色虚线的“未读出”框；手机连上后在“补拍标签”里统一近拍补上')}>
            {t('标成未读出')}
          </button>
        )}
        {onDropUnread && (
          <button class="ghost danger" onClick={onDropUnread} disabled={busy} title={t('这里其实不是料袋标签（反光、空白处），删掉这个橙色虚线框')}>
            {t('不是标签，删掉这个框')}
          </button>
        )}
        {!isNew && (
          <button class="ghost danger" onClick={onDelete} disabled={busy}>
            {t('删除')}
          </button>
        )}
      </div>
    </div>
  );
}
