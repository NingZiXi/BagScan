import { useState } from 'preact/hooks';
import { desktopOpenUrl } from '../lib/desktop';
import { t } from '../lib/i18n';
import { loadPrefs } from '../lib/prefs';
import { checkUpdate, installUpdate, parseNotes, percent, releasePage, restartApp, useUpdate, type UpdateState } from '../lib/update';
import { ask } from './Dialogs';
import { Icon } from './Icon';

function Progress({ s }: { s: UpdateState }) {
  const p = percent(s);
  return (
    <i class={`up-bar${p < 0 ? ' is-indet' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p < 0 ? undefined : p}>
      <i style={p < 0 ? undefined : { transform: `scaleX(${p / 100})` }} />
    </i>
  );
}

/** 更新内容：太长先收起，只看前几条 */
function Notes({ md }: { md: string }) {
  const [open, setOpen] = useState(false);
  const blocks = parseNotes(md);
  if (!blocks.length) return null;
  const lines = blocks.reduce((n, b) => n + (b.kind === 'list' ? b.items.length : 1), 0);
  const chars = blocks.reduce((n, b) => n + (b.kind === 'list' ? b.items.join('').length : b.text.length), 0);
  const long = lines > 5 || chars > 240;
  return (
    <section class={`up-notes${long && !open ? ' is-folded' : ''}`}>
      <div class="up-notes-head">
        <span>{t('更新内容')}</span>
        {long && (
          <button class="ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t('收起') : t('展开全部')}
          </button>
        )}
      </div>
      <div class="up-notes-body">
        {blocks.map((b, i) =>
          b.kind === 'list' ? (
            <ul key={i}>
              {b.items.map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ul>
          ) : b.kind === 'heading' ? (
            <h4 key={i}>{b.text}</h4>
          ) : (
            <p key={i}>{b.text}</p>
          ),
        )}
      </div>
    </section>
  );
}

/** 更新并重启：先确认（会关掉软件），再下载、校验、安装 */
async function confirmInstall(v: string) {
  const ok = await ask({
    title: t('更新到 v{v}', { v }),
    body: t('更新时 BagScan 会关闭，装好后自动重新打开。照片、料袋、板子和焊接进度都会保留。现在更新吗？'),
    ok: t('更新并重启'),
    cancel: t('暂不更新'),
  });
  if (ok) await installUpdate();
}

/** 设置 → 关于：软件更新（状态、检查更新、更新并重启、更新内容） */
export function UpdateCard() {
  const s = useUpdate();
  const [details, setDetails] = useState(false);
  const p = percent(s);
  const v = s.version ?? '';
  const busy = s.status === 'checking' || s.status === 'downloading' || s.status === 'installing';
  const hasNew = s.status === 'available' || s.status === 'downloading' || s.status === 'installing';
  const text = s.error
    ? s.failed === 'restart'
      ? t('自动重启失败，请手动重启软件。')
      : s.failed === 'download'
        ? t('更新没完成：下载失败，或者安装包没通过签名校验，没有安装。请检查网络后重试。')
        : t('检查更新失败，请检查网络后重试。')
    : s.status === 'checking'
      ? t('正在检查更新…')
      : s.status === 'latest'
        ? t('当前已是最新版本')
        : s.status === 'available'
          ? t('发现新版本 v{v}', { v })
          : s.status === 'downloading'
            ? p < 0
              ? t('正在下载更新…')
              : t('正在下载更新 {p}%', { p })
            : s.status === 'installing'
              ? t('正在安装更新，请稍候…')
              : s.status === 'ready'
                ? t('更新已安装，请重启软件。')
                : loadPrefs().autoUpdate
                  ? t('每次启动时自动检查新版本')
                  : t('已关闭启动检查，可手动检查新版本');
  const icon = s.error ? 'alert' : s.status === 'latest' || s.status === 'ready' ? 'check' : hasNew ? 'download' : 'refresh';
  return (
    <div class={`st-update${hasNew ? ' is-new' : ''}${s.error ? ' is-err' : ''}`}>
      <div class="su-row">
        <Icon name={icon} size={16} class={busy ? 'spin' : undefined} />
        <span class="su-text" role="status" aria-live="polite">
          <b>{t('软件更新')}</b>
          <small>{text}</small>
          {s.status === 'downloading' && <Progress s={s} />}
        </span>
        {s.status === 'ready' ? (
          <button class="primary sm" onClick={() => void restartApp()}>
            {t('重启软件')}
          </button>
        ) : (
          <>
            <button class="sm" disabled={busy} onClick={() => void checkUpdate()}>
              {t('检查更新')}
            </button>
            {hasNew && (
              <button class="primary sm" disabled={busy} onClick={() => void confirmInstall(v)}>
                {t('更新并重启')}
              </button>
            )}
          </>
        )}
      </div>
      {s.error && (
        <div class="su-err">
          <button class="ghost sm" aria-expanded={details} onClick={() => setDetails(!details)}>
            {t('错误详情')}
          </button>
          <button class="ghost sm" onClick={() => void desktopOpenUrl(releasePage(s.version))}>
            {t('去发布页手动下载')}
          </button>
          {details && <p>{s.error}</p>}
        </div>
      )}
      {hasNew && s.notes && <Notes md={s.notes} />}
    </div>
  );
}
