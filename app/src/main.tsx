import { useEffect, useState } from 'preact/hooks';
import { render } from 'preact';
import { App } from './App';
import { MobilePage } from './components/MobilePage';
import { LicensePage } from './components/LicensePage';
import { initLang, t } from './lib/i18n';
import { phoneKey } from './lib/lan';
import { desktopLicense, type LicInfo } from './lib/license';
import { inDesktop } from './lib/desktop';
import './styles.css';

/** 桌面版：启动先问主进程试用/授权状态，到期且没注册就只显示授权页（全屏，不能用软件）；网页版直接进 App */
function Root() {
  const api = desktopLicense();
  const [lic, setLic] = useState<LicInfo | null | undefined>(api ? undefined : null);
  useEffect(() => {
    if (!api) return;
    api
      .info()
      .then(setLic)
      .catch(() => setLic({ state: 'trial' }));
  }, []);
  if (lic === undefined) return <div class="boot">{t('加载中…')}</div>;
  if (lic && lic.state === 'expired') return <LicensePage info={lic} blocking onActivated={() => location.reload()} />;
  return <App />;
}

// 手机扫码打开的地址带 ?m=口令：只显示传照片页面，不加载料袋库
const k = phoneKey();
// 桌面版（Electron 无边框窗口）：html 上加 is-desktop，顶栏兼当标题栏、显示自绘窗口按钮
if (inDesktop()) document.documentElement.classList.add('is-desktop');
// 先定界面语言（嘉立创里要问客户端），再渲染
void initLang().finally(() => render(k ? <MobilePage k={k} /> : <Root />, document.getElementById('app')!));
