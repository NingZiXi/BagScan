import { describe, expect, it } from 'vitest';
import { bagIdFromQr, parseLcscQr } from './lcscQr';

describe('parseLcscQr', () => {
  it('解析真实标签', () => {
    const q = parseLcscQr('{on:SO26112528033,pc:C55513,pm:PCM1808PWR,qty:2,mc:,cc:1,pdi:252136446,hp:21}');
    expect(q).toMatchObject({ on: 'SO26112528033', pc: 'C55513', pm: 'PCM1808PWR', qty: 2, mc: null, pdi: '252136446' });
    expect(bagIdFromQr(q!)).toBe('pdi-252136446');
  });
  it('型号带空格、hp 为 null', () => {
    const q = parseLcscQr('{on:SO1,pc:C2907326,pm:FRC0805J472 TS,qty:100,mc:,cc:1,pdi:1,hp:null}');
    expect(q?.pm).toBe('FRC0805J472 TS');
    expect(q?.hp).toBeNull();
  });
  it('非立创二维码返回 null', () => {
    expect(parseLcscQr('https://example.com')).toBeNull();
    expect(parseLcscQr('{a:1}')).toBeNull();
  });
});
