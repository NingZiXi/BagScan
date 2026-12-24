// 软件授权页面（桌面版）：试用期结束后全屏弹出（blocking），或点顶栏 Logo 10 次在弹窗里打开。
import { useState } from 'preact/hooks';
import type { LicInfo } from '../lib/license';
import { desktopLicense } from '../lib/license';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

export function LicensePage({ info, blocking, onActivated, onClose }: { info: LicInfo; blocking?: boolean; onActivated: () => void; onClose?: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const clean = code.replace(/[^A-Za-z0-9]/g, '');

  const submit = async () => {
    const api = desktopLicense();
    if (!api || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.activate(code);
      if (r.ok) {
        setDone(true);
        setTimeout(onActivated, 700);
      } else setErr(r.error === 'expired' ? t('这个注册码已经过期了') : t('注册码不对，请核对后重试'));
    } catch {
      setErr(t('激活失败，请重试'));
    } finally {
      setBusy(false);
    }
  };

  const fmtDate = (ms: number) => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const activeNote = () => {
    if (info.expiresAt === null) return t('已授权：永久有效。');
    if (typeof info.expiresAt === 'number') return t('已授权，有效期至 {date}。', { date: fmtDate(info.expiresAt) });
    return t('已激活。');
  };
  const needActivate = blocking || info.state !== 'licensed';
  const title = blocking ? (info.licenseExpired ? t('授权已到期') : t('试用期已结束')) : t('软件授权');

  const body = (
    <div class="lic">
      {done ? (
        <p class="lic-ok">
          <Icon name="check" size={18} /> {t('激活成功，正在进入软件…')}
        </p>
      ) : (
        <>
          <h2>{title}</h2>
          <p class="lic-note">{needActivate ? t('把下面的机器码发给作者获取注册码，填好后点激活。') : activeNote()}</p>
          <label class="lic-label">{t('机器码')}</label>
          <div class="lic-code" title={info.machineCode ?? ''}>
            {info.machineCode ?? ''}
          </div>
          <label class="lic-label" for="lic-input">
            {t('注册码')}
          </label>
          <input
            id="lic-input"
            class="lic-input"
            value={code}
            placeholder={t('粘贴注册码')}
            autoComplete="off"
            spellcheck={false}
            onInput={(e) => setCode((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
            }}
          />
          {err && <div class="lic-err">{err}</div>}
          <div class="lic-btns">
            {!blocking && onClose && (
              <button onClick={onClose} disabled={busy}>
                {t('关闭')}
              </button>
            )}
            <button class="primary" onClick={submit} disabled={busy || clean.length < 64}>
              {busy ? t('激活中…') : info.state === 'licensed' ? t('重新激活') : t('激活')}
            </button>
          </div>
        </>
      )}
    </div>
  );
  if (!blocking) return body;
  return (
    <div class="lic-back">
      <div class="lic-card">
        <div class="lic-brand">
          <b>BagScan</b>
          <span>{t('料带寻位')}</span>
        </div>
        {body}
      </div>
    </div>
  );
}
