// 极简 S 表达式解析器，够读 KiCad 文件用。
import { t } from './i18n';

export type SNode = string | SNode[];

export function parseSexpr(src: string): SNode {
  let i = 0;
  const n = src.length;
  const stack: SNode[][] = [];
  let root: SNode | undefined;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 40 /* ( */) {
      const list: SNode[] = [];
      if (stack.length) stack[stack.length - 1].push(list);
      stack.push(list);
      i++;
    } else if (c === 41 /* ) */) {
      const done = stack.pop();
      if (!stack.length) root = done;
      i++;
    } else if (c === 34 /* " */) {
      let j = i + 1;
      let s = '';
      while (j < n) {
        const d = src[j];
        if (d === '\\' && j + 1 < n) {
          const e = src[j + 1];
          s += e === 'n' ? '\n' : e;
          j += 2;
        } else if (d === '"') break;
        else {
          s += d;
          j++;
        }
      }
      stack[stack.length - 1]?.push(s);
      i = j + 1;
    } else if (c <= 32) {
      i++;
    } else {
      let j = i;
      while (j < n) {
        const d = src.charCodeAt(j);
        if (d <= 32 || d === 40 || d === 41) break;
        j++;
      }
      stack[stack.length - 1]?.push(src.slice(i, j));
      i = j;
    }
  }
  if (root === undefined) throw new Error(t('不是有效的 S 表达式文件'));
  return root;
}

export const head = (n: SNode): string | undefined => (Array.isArray(n) && typeof n[0] === 'string' ? n[0] : undefined);

export function children(n: SNode, name: string): SNode[][] {
  return Array.isArray(n) ? (n.filter((c) => Array.isArray(c) && c[0] === name) as SNode[][]) : [];
}

export function child(n: SNode, name: string): SNode[] | undefined {
  return children(n, name)[0];
}

export const num = (v: SNode | undefined, d = 0): number => (typeof v === 'string' && v !== '' && !isNaN(+v) ? +v : d);
export const str = (v: SNode | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
