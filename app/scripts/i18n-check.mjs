// 检查界面翻译：
//   1. 代码里 t('中文') 的中文在 src/i18n/en/*.json 里有没有英文；
//   2. 还有没有没包 t() 的中文（字符串和 JSX 文本里的；注释、console、带 i18n-ignore 的行不算）。
// 用法：node scripts/i18n-check.mjs [文件...]   不给文件就查整个 src/。有问题时退出码 1。
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dictDir = path.join(root, 'src/i18n/en');
const EN = {};
for (const f of fs.readdirSync(dictDir)) if (f.endsWith('.json')) Object.assign(EN, JSON.parse(fs.readFileSync(path.join(dictDir, f), 'utf8')));

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !p.includes(`${path.sep}i18n${path.sep}`)) out.push(p);
  }
  return out;
}

const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => path.resolve(f)) : walk(path.join(root, 'src'));
const CJK = /[一-鿿]/;
// t( 后面紧跟的字符串字面量（单引号、双引号、不带 ${} 的反引号）
const T_CALL = /\bt\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
// 不在 t() 里的中文字符串字面量
const STR = /(['"`])((?:\\.|(?!\1)[^\\])*?[一-鿿](?:\\.|(?!\1)[^\\])*?)\1/g;
// JSX 里的中文文本：>文字<
const JSX_TEXT = />([^<>{}]*[一-鿿][^<>{}]*)</g;

// 把注释换成空格（换行保留，行号不变）。字符串里的 // 和 /* 不算（accept="image/*"、http://）。
// 单双引号字符串遇到换行就算结束，这样 JSX 文本里的 don't 之类最多影响一行。
function stripComments(src) {
  let out = '';
  let q = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      out += c;
      if (c === '\\') out += src[++i] ?? '';
      else if (c === q || (c === '\n' && q !== '`')) q = null;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const body = src.slice(i, end < 0 ? src.length : end + 2);
      out += body.replace(/[^\n]/g, ' ');
      i += body.length - 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') q = c;
    out += c;
  }
  return out;
}

const unescape = (s) => s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');
let missing = 0;
let raw = 0;
for (const f of files) {
  const rel = path.relative(root, f);
  const src = fs.readFileSync(f, 'utf8');
  const orig = src.split(/\r?\n/);
  stripComments(src).split(/\r?\n/).forEach((code, i) => {
    const line = orig[i] ?? '';
    if (!CJK.test(code) || /i18n-ignore|console\.(log|warn|error|debug|info)/.test(line)) return;
    const covered = [];
    for (const m of code.matchAll(T_CALL)) {
      covered.push([m.index, m.index + m[0].length]);
      const key = unescape(m[2]);
      if (CJK.test(key) && !(key in EN)) {
        missing++;
        console.log(`${rel}:${i + 1}  缺英文  ${key}`);
      }
    }
    const inT = (at) => covered.some(([a, b]) => at >= a && at < b);
    for (const re of [STR, JSX_TEXT]) {
      for (const m of code.matchAll(re)) {
        // 两个 JSX 属性的引号之间夹着 {t(...)}（如 <Icon name="x" /> {t('全部')} <span class="n">）会被当成一个字符串，跳过
        if (inT(m.index) || m[0].includes('{t(')) continue;
        raw++;
        console.log(`${rel}:${i + 1}  没包 t()  ${m[0].trim().slice(0, 60)}`);
      }
    }
  });
}
console.log(`\n${files.length} 个文件；缺英文 ${missing} 处，没包 t() ${raw} 处`);
process.exit(missing || raw ? 1 : 0);
