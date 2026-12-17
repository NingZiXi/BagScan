// 英文翻译：键是界面上的中文原文（t() 的第一个参数），值是英文。按界面分文件，这里合在一起。
// 检查有没有漏翻：node scripts/i18n-check.mjs
import app from './en/app.json';
import common from './en/common.json';
import dialogs from './en/dialogs.json';
import imp from './en/import.json';
import lib from './en/lib.json';
import phone from './en/phone.json';
import settings from './en/settings.json';
import work from './en/work.json';

export const EN: Record<string, string> = { ...common, ...lib, ...dialogs, ...work, ...phone, ...app, ...imp, ...settings };
