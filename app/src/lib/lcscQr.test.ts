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
  it('自己从料单打的标签（bs:1）：URL 编码的字段解码还原，没有 pc 也认', () => {
    const q = parseLcscQr('{bs:1,pdi:bs-abc,val:100K%2C1%25,fp:0402,qty:5,refs:C1%20C2,pc:c1525,pm:CL05%20B104}')!;
    expect(q).toMatchObject({ bs: '1', pdi: 'bs-abc', val: '100K,1%', fp: '0402', qty: 5, refs: 'C1 C2', pc: 'C1525', pm: 'CL05 B104' });
    expect(bagIdFromQr(q)).toBe('pdi-bs-abc');
    const q2 = parseLcscQr('{bs:1,pdi:bs-x,val:10k,fp:0603,qty:2,refs:R1}')!;
    expect(q2.pc).toBeUndefined();
    expect(q2.val).toBe('10k');
  });
  it('bs:1 但什么内容都没有的码不算', () => {
    expect(parseLcscQr('{bs:1,pdi:bs-x}')).toBeNull();
  });
});
