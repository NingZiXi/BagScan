import { render } from 'preact';
import { App } from './App';
import { MobilePage } from './components/MobilePage';
import { initLang } from './lib/i18n';
import { phoneKey } from './lib/lan';
import './styles.css';

// 手机扫码打开的地址带 ?m=口令：只显示传照片页面，不加载料袋库
const k = phoneKey();
// 先定界面语言（嘉立创里要问客户端），再渲染
void initLang().finally(() => render(k ? <MobilePage k={k} /> : <App />, document.getElementById('app')!));
