import { render } from 'preact';
import { App } from './App';
import { MobilePage } from './components/MobilePage';
import { phoneKey } from './lib/lan';
import './styles.css';

// 手机扫码打开的地址带 ?m=口令：只显示传照片页面，不加载料袋库
const k = phoneKey();
render(k ? <MobilePage k={k} /> : <App />, document.getElementById('app')!);
