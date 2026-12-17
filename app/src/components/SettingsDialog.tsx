import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { getLang, setLang, t, type Lang } from '../lib/i18n';
import { inDesktop } from '../lib/desktop';
import { inEda, openExternalUrl } from '../lib/jlceda';
import { loadPrefs, savePrefs, type Prefs, type Theme } from '../lib/prefs';
import { Icon, type IconName } from './Icon';
import { Logo } from './Logo';
import { Modal } from './Modal';
import { UpdateCard } from './UpdateUI';

const REPO = 'https://github.com/NingZiXi/BagScan';
const ISSUES = 'https://github.com/NingZiXi/BagScan/issues';
const AUTHOR = 'https://github.com/NingZiXi';

/** 用到的开源项目（随应用一起分发的） */
const OSS: { name: string; license: string; url: string }[] = [
  { name: 'Tauri', license: 'MIT / Apache-2.0', url: 'https://tauri.app' },
  { name: 'Preact', license: 'MIT', url: 'https://preactjs.com' },
  { name: 'zxing-wasm', license: 'MIT', url: 'https://github.com/Sec-ant/zxing-wasm' },
  { name: 'ONNX Runtime Web', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime' },
  { name: 'PaddleOCR', license: 'Apache-2.0', url: 'https://github.com/PaddlePaddle/PaddleOCR' },
  { name: '@tracespace/core', license: 'MIT', url: 'https://github.com/tracespace/tracespace' },
  { name: 'fflate', license: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { name: 'idb-keyval', license: 'Apache-2.0', url: 'https://github.com/jakearchibald/idb-keyval' },
  { name: 'uqr', license: 'MIT', url: 'https://github.com/unjs/uqr' },
  { name: 'Tabler Icons', license: 'MIT', url: 'https://tabler.io/icons' },
];

type Pane = 'general' | 'about';
let themeTimer: ReturnType<typeof setTimeout> | undefined;

/** 嘉立创面板里链接打不开：走客户端的打开网址接口；桌面版由 installDesktopLinks 接管；网页就是新标签页 */
function onLink(e: MouseEvent) {
  if (!inEda()) return;
  const a = (e.currentTarget as HTMLAnchorElement).href;
  e.preventDefault();
  void openExternalUrl(a);
}

/** 分段选择：选中块滑过去（参考 Mason 的设置页） */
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

/** 设置：通用（主题、语言、自动更新）+ 关于（版本、检查更新、开源信息） */
export function SettingsDialog({ onClose, pane: initial = 'general' }: { onClose: () => void; pane?: Pane }) {
  const [pane, setPane] = useState<Pane>(initial);
  const [p, setP] = useState<Prefs>(loadPrefs);
  const [leaving, setLeaving] = useState(false);
  const set = (patch: Partial<Prefs>) => {
    const n = { ...p, ...patch };
    // 换主题：整页颜色过渡 0.3 秒，不是一下子跳过去
    const html = document.documentElement;
    if (n.theme !== p.theme) {
      html.classList.add('theme-anim');
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => html.classList.remove('theme-anim'), 360);
    }
    setP(n);
    savePrefs(n);
  };
  // 关的时候先播收起动画，再卸掉
  const close = () => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(onClose, 170);
  };
  const lang = getLang();
  const where = inDesktop() ? t('桌面版') : inEda() ? t('嘉立创EDA 扩展') : t('网页版');
  const desk = inDesktop();

  return (
    <Modal title={t('设置')} icon="settings" class={`settings-modal${leaving ? ' is-leaving' : ''}`} onClose={close}>
      <div class="st">
        <nav class="st-nav" style={{ '--i': pane === 'general' ? 0 : 1 }}>
          <i class="st-nav-mark" aria-hidden="true" />
          <button class={`st-nav-item${pane === 'general' ? ' is-active' : ''}`} aria-current={pane === 'general' ? 'page' : undefined} onClick={() => setPane('general')}>
            <Icon name="sliders" size={16} />
            {t('通用')}
          </button>
          <button class={`st-nav-item${pane === 'about' ? ' is-active' : ''}`} aria-current={pane === 'about' ? 'page' : undefined} onClick={() => setPane('about')}>
            <Icon name="info" size={16} />
            {t('关于')}
          </button>
        </nav>

        <div class="st-panes">
          <section class={`st-pane st-general${pane === 'general' ? ' is-active' : ''}`} inert={pane !== 'general'}>
            <h3>{t('外观')}</h3>
            <Row label={t('主题')}>
              <Seg<Theme>
                label={t('主题')}
                value={p.theme}
                onChange={(theme) => set({ theme })}
                options={[
                  { value: 'system', label: t('跟随系统'), icon: 'monitor' },
                  { value: 'light', label: t('浅色'), icon: 'sun' },
                  { value: 'dark', label: t('深色'), icon: 'moon' },
                ]}
              />
            </Row>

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

            {desk && (
              <>
                <h3>{t('更新')}</h3>
                <Row label={t('启动时检查更新')} hint={t('有新版本会在右下角提示，在“关于”里查看更新内容、更新并重启')}>
                  <button class={`st-switch${p.autoUpdate ? ' is-on' : ''}`} role="switch" aria-checked={p.autoUpdate} aria-label={t('启动时检查更新')} onClick={() => set({ autoUpdate: !p.autoUpdate })}>
                    <i />
                  </button>
                </Row>
              </>
            )}
            <p class="st-saved">{t('设置自动保存在这台电脑上')}</p>
          </section>

          <section class={`st-pane st-about${pane === 'about' ? ' is-active' : ''}`} inert={pane !== 'about'}>
            <div class="st-hero">
              <Logo size={48} />
              <span>
                <b>
                  BagScan
                  {lang === 'zh' && <small>料袋助手</small> /* i18n-ignore：英文里不重复 */}
                </b>
                <span class="st-ver">
                  v{__APP_VERSION__} · {where}
                </span>
              </span>
            </div>
            {desk && <UpdateCard />}
            <p class="st-desc">{t('随手拿一袋料，扫一下就知道焊在哪。开源、免费，照片、料袋、板子和焊接进度都只存在这台电脑上。')}</p>
            <div class="st-links">
              <a class="st-link" href={REPO} target="_blank" rel="noreferrer" onClick={onLink}>
                <span>{t('源代码')}</span>
                <em>
                  GitHub · NingZiXi/BagScan <Icon name="external" size={13} />
                </em>
              </a>
              <a class="st-link" href={ISSUES} target="_blank" rel="noreferrer" onClick={onLink}>
                <span>{t('问题反馈')}</span>
                <em>
                  {t('提交 Issue')} <Icon name="external" size={13} />
                </em>
              </a>
              <a class="st-link" href={AUTHOR} target="_blank" rel="noreferrer" onClick={onLink}>
                <span>{t('作者')}</span>
                <em>
                  {'宁子希' /* 作者名字，不翻译 i18n-ignore */} <Icon name="external" size={13} />
                </em>
              </a>
              <div class="st-link">
                <span>{t('许可证')}</span>
                <em>Apache-2.0</em>
              </div>
            </div>
            <h3>{t('用到的开源项目')}</h3>
            <ul class="st-oss">
              {OSS.map((o) => (
                <li key={o.name}>
                  <a href={o.url} target="_blank" rel="noreferrer" onClick={onLink}>
                    {o.name}
                  </a>
                  <small>{o.license}</small>
                </li>
              ))}
            </ul>
            <p class="st-saved">{t('感谢这些项目的作者。')}</p>
          </section>
        </div>
      </div>
    </Modal>
  );
}
