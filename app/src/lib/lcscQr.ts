import type { LcscQr } from '@schema/types';

/**
 * 解析料袋标签上的二维码文本：立创标签，或自己按料单打的标签（{bs:1,...}，见 bomLabels.ts）。
 * 立创标签实测格式（2026-12）：{on:SO26112528033,pc:C55513,pm:PCM1808PWR,qty:2,mc:,cc:1,pdi:252136446,hp:21}
 * 不是合法 JSON（键值都没引号），型号里可能含空格，但不会含逗号/冒号以外的分隔符。
 * 两种都不是时返回 null。
 */
export function parseLcscQr(text: string): LcscQr | null {
  const t = text.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  const body = t.slice(1, -1);
  const out: LcscQr = { raw: t };
  for (const part of body.split(',')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 'qty') {
      const n = Number(v);
      out.qty = Number.isFinite(n) ? n : undefined;
    } else {
      out[k] = v === '' || v === 'null' ? null : v;
    }
  }
  if (out.bs === '1') {
    for (const k of ['val', 'fp', 'pm']) {
      const v = out[k];
      if (typeof v !== 'string') continue;
      try {
        out[k] = decodeURIComponent(v).trim() || null;
      } catch {
        // 编码不完整：按原样用
      }
    }
    if (typeof out.pc !== 'string' || !/^C\d+$/i.test(out.pc)) out.pc = undefined;
    else out.pc = out.pc.toUpperCase();
    return out.pc || out.pm || out.val ? out : null;
  }
  if (typeof out.pc !== 'string' || !/^C\d+$/.test(out.pc)) return null;
  return out;
}

/** 料袋 id：优先立创明细 id（每袋唯一），否则用原文。 */
export function bagIdFromQr(q: LcscQr): string {
  return typeof q.pdi === 'string' && q.pdi ? `pdi-${q.pdi}` : `qr-${hash(q.raw)}`;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
