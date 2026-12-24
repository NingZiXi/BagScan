// 设置弹窗：通用（界面语言、导出说明）+ 关于（版本、开源信息）。
// 桌面版点顶栏的齿轮按钮打开；侧边选中块会滑过去。
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { getLang, setLang, t, type Lang } from '../lib/i18n';
import { desktopStorage, desktopVersion, inDesktop, type StorageInfo } from '../lib/desktop';
import { ask, toast } from './Dialogs';
import { ExportHelp } from './ExportHelp';
import { Icon, type IconName } from './Icon';
import { Logo } from './Logo';
import { Modal } from './Modal';

/** 用到的开源项目（随应用一起分发的） */
const OSS: { name: string; license: string }[] = [
  { name: 'Electron', license: 'MIT' },
  { name: 'Preact', license: 'MIT' },
  { name: 'zxing-wasm', license: 'MIT' },
  { name: 'ONNX Runtime Web', license: 'MIT' },
  { name: 'PaddleOCR', license: 'Apache-2.0' },
  { name: '@tracespace/core', license: 'MIT' },
  { name: 'fflate', license: 'MIT' },
  { name: 'idb-keyval', license: 'Apache-2.0' },
  { name: 'uqr', license: 'MIT' },
  { name: 'node-forge', license: 'BSD-3-Clause' },
  { name: 'Tabler Icons', license: 'MIT' },
];

type Pane = 'general' | 'about';

/** 分段选择：选中块滑过去 */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: IconName }[]; onChange: (v: T) => void; label: string }) {
  const i = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div class="seg" role="group" aria-label={label} style={{ '--n': options.length, '--i': i }}>
      <i class="seg-mark" aria-hidden="true" />
      {options.map((o) => (
        <button key={o.value} class={`seg-btn${o.value === value ? ' is-active' : ''}`} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }) {
  return (
    <div class="st-row">
      <span class="st-label">
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [pane, setPane] = useState<Pane>('general');
  const [help, setHelp] = useState(false);
  const lang = getLang();
  const ver = desktopVersion();
  const where = inDesktop() ? t('桌面版') : t('网页版');
  const storeApi = desktopStorage();
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const refreshStorage = () => {
    if (!storeApi) return;
    storeApi
      .info()
      .then(setStorage)
      .catch(() => undefined);
  };
  useEffect(refreshStorage, []);
  /** 改数据存储位置：选目录 → 写设置 → 问要不要现在重启（旧数据不会自动搬，需要备份/恢复） */
  const changeStorage = async () => {
    if (!storeApi) return;
    const r = await storeApi.choose();
    if (r.canceled) return;
    if (!r.ok) {
      toast(t('更改失败：{err}', { err: r.error ?? '' }), 'err');
      return;
    }
    const ok = await ask({
      title: t('数据存储位置已更改'),
      body: t('新位置：{dir}。重启后生效。旧位置里的数据不会自动搬过去：请先在首页“备份”，重启后在新位置“恢复”。以后导出的文件存到新位置下的“导出”文件夹；手机证书也会重新生成，手机需要重新装一次证书。现在就重启吗？', { dir: r.dir ?? '' }),
      ok: t('立即重启'),
      cancel: t('稍后'),
    });
    if (ok) storeApi.relaunch();
    else refreshStorage();
  };
  const resetStorage = async () => {
    if (!storeApi) return;
    const ok = await ask({
      title: t('恢复默认数据存储位置？'),
      body: t('重启后数据回到默认位置（{dir}）。当前位置里的数据不会自动搬过去，需要的话先“备份”。', { dir: storage?.defaultDir ?? '' }),
      ok: t('恢复并重启'),
      cancel: t('取消'),
    });
    if (!ok) return;
    const r = await storeApi.reset();
    if (r.ok) storeApi.relaunch();
  };

  return (
    <>
      <Modal title={t('设置')} icon="settings" class="settings-modal" onClose={onClose}>
        <div class="st">
          <nav class="st-nav" style={{ '--i': pane === 'general' ? 0 : 1 }}>
            <i class="st-nav-mark" aria-hidden="true" />
            <button class={`st-nav-item${pane === 'general' ? ' is-active' : ''}`} aria-current={pane === 'general' ? 'page' : undefined} onClick={() => setPane('general')}>
              <Icon name="settings" size={16} />
              {t('通用')}
            </button>
            <button class={`st-nav-item${pane === 'about' ? ' is-active' : ''}`} aria-current={pane === 'about' ? 'page' : undefined} onClick={() => setPane('about')}>
              <Icon name="info" size={16} />
              {t('关于')}
            </button>
          </nav>

          <div class="st-panes">
            <section class={`st-pane st-general${pane === 'general' ? ' is-active' : ''}`} inert={pane !== 'general'}>
              <h3>{t('语言')}</h3>
              <Row label={t('界面语言')} hint={t('切换后界面会重新载入，数据不受影响')}>
                <Seg<Lang>
                  label={t('界面语言')}
                  value={lang}
                  onChange={(l) => l !== lang && setLang(l)}
                  options={[
                    { value: 'zh', label: '简体中文' /* i18n-ignore：语言名用它自己的文字写 */ },
                    { value: 'en', label: 'English' /* i18n-ignore */ },
                  ]}
                />
              </Row>
              {storeApi && storage && (
                <>
                  <h3>{t('数据存储')}</h3>
                  <Row label={t('数据存储位置')} hint={t('照片、料袋、板子、焊接进度、授权记录和证书都存在这里；改位置后要重启生效')}>
                    <div class="st-store">
                      <code class="st-path" title={storage.dir}>
                        {storage.dir}
                      </code>
                      <div class="st-store-btns">
                        <button onClick={() => void storeApi.open('data')}>{t('打开')}</button>
                        <button onClick={() => void changeStorage()}>{t('更改位置…')}</button>
                        {storage.dir !== storage.defaultDir && (
                          <button class="ghost" onClick={() => void resetStorage()}>
                            {t('恢复默认')}
                          </button>
                        )}
                      </div>
                    </div>
                  </Row>
                  <Row label={t('导出文件保存位置')} hint={t('打印标签时同时导出的 xlsx、备份 zip 等文件都存到这里（重名自动加序号）')}>
                    <div class="st-store">
                      <code class="st-path" title={storage.exportDir}>
                        {storage.exportDir}
                      </code>
                      <div class="st-store-btns">
                        <button onClick={() => void storeApi.open('export')}>{t('打开')}</button>
                      </div>
                    </div>
                  </Row>
                </>
              )}
              <h3>{t('帮助')}</h3>
              <Row label={t('导出说明')} hint={t('Gerber、坐标文件、BOM 在 Altium / KiCad 等软件里从哪导出')}>
                <button onClick={() => setHelp(true)}>
                  <Icon name="help" size={15} /> {t('查看导出说明')}
                </button>
              </Row>
              <p class="st-saved">{t('设置自动保存在这台电脑上')}</p>
            </section>

            <section class={`st-pane st-about${pane === 'about' ? ' is-active' : ''}`} inert={pane !== 'about'}>
              <div class="st-hero">
                <Logo size={48} />
                <span>
                  <b>
                    BagScan
                    {lang === 'zh' && <small>料带寻位</small> /* i18n-ignore：英文里不重复 */}
                  </b>
                  <span class="st-ver">
                    {ver ? `v${ver} · ` : ''}
                    {where}
                  </span>
                </span>
              </div>
              <p class="st-desc">{t('随手拿一袋料，扫一下就知道焊在哪。照片、料袋、板子和焊接进度都只存在这台电脑上。')}</p>
              <div class="st-links">
                <div class="st-link">
                  <span>{t('作者')}</span>
                  <em>Lsq</em>
                </div>
                <div class="st-link">
                  <span>{t('许可证')}</span>
                  <em>Apache-2.0</em>
                </div>
              </div>
              <h3>{t('用到的开源项目')}</h3>
              <ul class="st-oss">
                {OSS.map((o) => (
                  <li key={o.name}>
                    <span>{o.name}</span>
                    <small>{o.license}</small>
                  </li>
                ))}
              </ul>
              <p class="st-saved">{t('感谢这些项目的作者。')}</p>
            </section>
          </div>
        </div>
      </Modal>
      {help && <ExportHelp onClose={() => setHelp(false)} />}
    </>
  );
}
