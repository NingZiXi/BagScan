// 界面语言：简体中文 / English。
//
// 写法：界面文字照旧写中文，外面包一层 t()：t('扫码焊接')、t('已焊 {n} 个', { n })。
// 中文原文就是键，英文在 src/i18n/en/*.ts 里按原文查；查不到就显示中文（开发时控制台提示）。
// 注意：t() 要在渲染时调用，不要在模块顶层调用（那时语言还没定）。常量里放中文原文，用的地方再 t(常量)。
//
// 语言怎么定：用户在顶栏切换过就用切换的（存在本机）；否则嘉立创里跟着客户端语言，
// 其他地方（KiCad 窗口、浏览器、手机）跟着系统 / 浏览器语言。中文以外都用英文。

import { EN } from '../i18n/en';

export type Lang = 'zh' | 'en';

const KEY = 'bagscan.lang';
let lang: Lang = detect();

function saved(): Lang | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'zh' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

function fromTag(tag: string | undefined | null): Lang {
  return !tag || /^zh/i.test(tag) ? 'zh' : 'en';
}

function detect(): Lang {
  const s = saved();
  if (s) return s;
  // 没有页面（单元测试跑在 Node 里）：用中文。Node 也有 navigator，CI 上是英文，不能拿它判断
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return 'zh';
  return fromTag(navigator.languages?.[0] ?? navigator.language);
}

declare const eda: any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 启动时调用一次（渲染前）：嘉立创里没切换过时跟着客户端语言 */
export async function initLang(): Promise<void> {
  if (!saved() && typeof eda !== 'undefined') {
    try {
      const v = await Promise.race([
        eda.sys_I18n.getCurrentLanguage() as Promise<string>,
        new Promise<string>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
      ]);
      lang = fromTag(v);
    } catch {
      /* 拿不到就用浏览器语言 */
    }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

export const getLang = (): Lang => lang;

/** 切换语言：记住选择，重新加载页面（数据都在本机库里，不会丢） */
export function setLang(l: Lang): void {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* 存不了也照样切 */
  }
  location.reload();
}

const missing = new Set<string>();

/** 翻译：zh 是中文原文；{name} 换成 params 里的值 */
export function t(zh: string, params?: Record<string, string | number>): string {
  let s = zh;
  if (lang === 'en') {
    const en = EN[zh];
    // 英文单复数：值写成 "{n} bag||{n} bags"，按 params.n 是不是 1 选
    if (en !== undefined) s = en.includes('||') ? en.split('||')[Number(params?.n) === 1 ? 0 : 1] : en;
    else if (import.meta.env?.DEV && !missing.has(zh)) {
      missing.add(zh);
      console.warn('[i18n] 缺英文：', zh);
    }
  }
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  return s;
}

/** 把错误显示给用户：助手、Worker 等传回来的固定中文报错也能翻译 */
export const errText = (e: unknown): string => t(e instanceof Error ? e.message : String(e));

/** 测试用 */
export function _setLangForTest(l: Lang): void {
  lang = l;
}
