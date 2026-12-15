import { getLang, setLang, t } from '../lib/i18n';

/** 顶栏的中 / EN 切换：显示的是“点了会切到的语言” */
export function LangSwitch({ class: cls = '' }: { class?: string }) {
  const zh = getLang() === 'zh';
  return (
    <button
      class={`lang-switch ${cls}`}
      onClick={() => setLang(zh ? 'en' : 'zh')}
      title={zh ? 'Switch to English' : '切换到中文' /* i18n-ignore：固定用目标语言写 */}
      aria-label={t('切换语言')}
    >
      {zh ? 'EN' : '中' /* i18n-ignore */}
    </button>
  );
}
