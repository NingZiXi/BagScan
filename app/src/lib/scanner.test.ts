import { describe, expect, it } from 'vitest';
import type { Bag } from '@schema/types';
import { parseLcscQr } from './lcscQr';
import { bagFromQrText, looksGarbled, mergeBags } from './scanner';

const qrBag = (raw: string, extra: Partial<Bag> = {}): Bag => {
  const qr = parseLcscQr(raw)!;
  return { id: `pdi-${qr.pdi}`, photo: 'p1', box: [0, 0, 10, 10], source: 'qr', qr, lcsc: qr.pc, mpn: qr.pm as string, qty: qr.qty, ...extra };
};
const BAD = '{on:SO1,pc:C145988,pm:1.25T-8P��,qty:10,mc:,cc:1,pdi:252136415,hp:null}';
const GOOD = '{on:SO1,pc:C145988,pm:1.25T-8P卧贴,qty:10,mc:,cc:1,pdi:252136415,hp:null}';

describe('mergeBags', () => {
  it('新袋追加，重复袋计数', () => {
    const a = qrBag(GOOD);
    const b = qrBag('{on:SO1,pc:C1525,pm:CL05B104KO5NNNC,qty:100,mc:,cc:1,pdi:1,hp:null}');
    const m = mergeBags([a], [a, b]);
    expect(m.bags.length).toBe(2);
    expect([m.added, m.dup, m.updated]).toEqual([1, 1, 0]);
  });
  it('重扫时用新二维码内容修好乱码，保留人工字段和位置', () => {
    const old = qrBag(BAD, { box: [5, 5, 50, 50], value: '8P', note: '卧式', qty: 3 });
    const m = mergeBags([old], [qrBag(GOOD)]);
    expect(m.updated).toBe(1);
    const b = m.bags[0];
    expect(b.mpn).toBe('1.25T-8P卧贴');
    expect(b.qr?.raw).toBe(GOOD);
    expect(b.box).toEqual([5, 5, 50, 50]);
    expect([b.value, b.note, b.qty]).toEqual(['8P', '卧式', 3]);
  });
});

describe('looksGarbled', () => {
  it('识别旧版乱码', () => {
    expect(looksGarbled(qrBag(BAD))).toBe(true);
    expect(looksGarbled(qrBag('{on:SO1,pc:C479448,pm:MO1WS-470K｡ﾀ5%-2T52,qty:20,mc:,cc:1,pdi:2,hp:null}'))).toBe(true);
    expect(looksGarbled(qrBag('{on:SO1,pc:C1,pm:1.25T-8PÎÔ,qty:1,mc:,cc:1,pdi:3,hp:null}'))).toBe(true);
  });
  it('正常文本不误报', () => {
    expect(looksGarbled(qrBag(GOOD))).toBe(false);
    expect(looksGarbled(qrBag('{on:SO1,pc:C479448,pm:MO1WS-470K±5%-2T52,qty:20,mc:,cc:1,pdi:2,hp:null}'))).toBe(false);
    expect(looksGarbled({ id: 'm-1', photo: 'p', box: [0, 0, 1, 1], source: 'manual', mpn: 'Ω' })).toBe(false);
  });
});

describe('bagFromQrText', () => {
  it('手机扫到的立创二维码变成料袋，放在给定的框里', () => {
    const b = bagFromQrText(GOOD, 'ph', [0.1, 0.2, 0.3, 0.4])!;
    expect(b.lcsc).toBe('C145988');
    expect(b.qty).toBe(10);
    expect(b.photo).toBe('ph');
    expect(b.box).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(b.source).toBe('qr');
  });
  it('不是立创标签返回 null', () => {
    expect(bagFromQrText('https://example.com', 'ph', [0, 0, 1, 1])).toBeNull();
    expect(bagFromQrText('{on:SO1,qty:3}', 'ph', [0, 0, 1, 1])).toBeNull();
  });
});
