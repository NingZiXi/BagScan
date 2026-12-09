import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Bag } from '@schema/types';
import { kicadPcbToBoard } from './kicadPcb';
import { parseLcscQr, bagIdFromQr } from './lcscQr';
import { matchBoard } from './match';

const L = new URL('../../../_local/', import.meta.url);
const pcb = new URL('test-boards/soundjoy_rev_a.kicad_pcb', L);
const qr = new URL('m0-data/qr_found.json', L);
const have = existsSync(pcb) && existsSync(qr);

describe.skipIf(!have)('SoundJoy 板 × M0 识别出的料袋', () => {
  const board = have ? kicadPcbToBoard(readFileSync(pcb, 'utf8')) : null!;
  const found: Record<string, { pm: string } & Record<string, string>> = have ? JSON.parse(readFileSync(qr, 'utf8')) : {};
  const bags: Bag[] = Object.values(found).map((d) => {
    const raw = '{' + Object.entries(d).map(([k, v]) => `${k}:${v ?? ''}`).join(',') + '}';
    const q = parseLcscQr(raw)!;
    return { id: bagIdFromQr(q), photo: 'p', box: [0, 0, 1, 1], source: 'qr', qr: q, lcsc: q.pc as string, mpn: q.pm as string, qty: q.qty };
  });
  const res = have ? matchBoard(board, bags) : [];
  const get = (ref: string) => res.find((r) => r.ref === ref)!;
  const bagOf = (ref: string) => bags.find((b) => b.id === get(ref).bag);

  it('型号精确匹配', () => {
    expect(get('U5')).toMatchObject({ status: 'matched', method: 'mpn' });
    expect(bagOf('U5')!.lcsc).toBe('C55513');
    expect(bagOf('U4')!.lcsc).toBe('C7519');
  });

  it('阻容按值+封装匹配', () => {
    expect(get('R2')).toMatchObject({ status: 'matched', method: 'value' }); // 10k 0603
    expect(bagOf('R2')!.mpn).toMatch(/1002/);
    expect(bagOf('R8')!.mpn).toBe('0603WAF1502T5E'); // 15k
    expect(bagOf('C10')!.mpn).toBe('CL21B105KBFNNNE'); // 1u/16V 0805，50V 料满足耐压
    expect(bagOf('C7')!.mpn).toBe('CL31A226KPHNNNE'); // 22u 1206
  });

  it('不确定的给候选，不自动定', () => {
    // 0603 的 100nF 那袋 M0 没扫到，只有 0402 → 待确认而不是硬配
    expect(get('C12')).toMatchObject({ status: 'review' });
    expect(get('C12').candidates[0].reason).toMatch(/封装 0402≠0603/);
    // 磁珠阻抗不同 → 候选替代
    expect(get('FB1')).toMatchObject({ status: 'review' });
    expect(get('FB1').candidates[0].substitute).toBe(true);
    // ESP32 那袋 M0 没扫到
    expect(get('U1').status).toBe('missing');
  });

  it('型号相近给候选', () => {
    const extra: Bag = { id: 'x', photo: 'p', box: [0, 0, 1, 1], source: 'manual', mpn: 'ESP32-S3-WROOM-1-N8R2' };
    const r = matchBoard(board, [...bags, extra]).find((m) => m.ref === 'U1')!;
    expect(r.status).toBe('review');
    expect(r.candidates[0].reason).toMatch(/型号相近/);
  });

  it('人工指定优先', () => {
    const r = matchBoard(board, bags, [{ ref: 'C12', bag: get('C12').candidates[0].bag, method: 'manual', substitute: true }]);
    expect(r.find((m) => m.ref === 'C12')).toMatchObject({ status: 'matched', method: 'manual', substitute: true });
  });

  it('统计', () => {
    const c = (s: string) => res.filter((r) => r.status === s).length;
    // 打印出来方便人工核对
    if (process.env.SHOW) console.log(
      res.map((r) => `${r.ref.padEnd(4)} ${r.status.padEnd(8)} ${(r.comp.value ?? '').padEnd(16)} → ${bags.find((b) => b.id === r.bag)?.mpn ?? r.candidates[0]?.reason ?? r.reason ?? ''}`).join('\n'),
    );
    expect(c('matched') + c('review') + c('missing') + c('dnp')).toBe(board.components.length);
  });
});
