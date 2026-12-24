import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Bag } from '@schema/types';
import { kicadPcbToBoard } from './kicadPcb';
import { parseLcscQr, bagIdFromQr } from './lcscQr';
import { matchBoard } from './match';

import type { Board } from '@schema/types';
import { bomToLabels } from './bomLabels';
import { bagFromQr } from './scanner';

describe('料单标签（bag.refs）直接对上位号', () => {
  const board: Board = {
    format: 'bagscan.board',
    version: 1,
    source: { tool: 'csv' },
    components: [
      { ref: 'C1', layer: 'top', x: 0, y: 0, value: '16V-104-X7R', footprint: 'C_0402' },
      { ref: 'C2', layer: 'top', x: 1, y: 0, value: '16V-104-X7R', footprint: 'C_0402' },
      { ref: 'R1', layer: 'top', x: 2, y: 0, value: '10K-1%', footprint: 'R_0402' },
      { ref: 'D1', layer: 'top', x: 3, y: 0, value: '16V-104-X7R', footprint: 'C_0402', dnp: true },
    ],
  };
  const labels = bomToLabels('References,Value,Footprint,Quantity\n"C1,C2",16V-104-X7R,C_0402,4\nR1,10K-1%,R_0402,1\nD1,x,C_0402,1\n');
  const bags = labels.map((l) => bagFromQr(parseLcscQr(l.text)!, 'p', [0, 0, 1, 1]));
  const res = matchBoard(board, bags);
  const get = (ref: string) => res.find((r) => r.ref === ref)!;

  it('料单上的位号归那袋（注释是 Altium 写法、规格解不出来也对得上）', () => {
    expect(get('C1')).toMatchObject({ status: 'matched', bag: bags[0].id, method: 'bom' });
    expect(get('C2')).toMatchObject({ status: 'matched', bag: bags[0].id, method: 'bom' });
    expect(get('R1')).toMatchObject({ status: 'matched', bag: bags[1].id, method: 'bom' });
  });

  it('DNP 位号仍然是 DNP', () => {
    expect(get('D1').status).toBe('dnp');
  });
});

describe('不带位号的料单标签（换项目也能用）按 Value + 封装匹配', () => {
  const board: Board = {
    format: 'bagscan.board',
    version: 1,
    source: { tool: 'csv' },
    components: [
      { ref: 'C1', layer: 'top', x: 0, y: 0, value: '16V-104-X7R', footprint: 'C_0402' },
      { ref: 'C2', layer: 'top', x: 1, y: 0, value: '16V-104-X7R', footprint: 'C_0402' },
      { ref: 'R1', layer: 'top', x: 2, y: 0, value: '10K-1%', footprint: 'R_0402' },
      { ref: 'C3', layer: 'top', x: 3, y: 0, value: '16V-104-X7R', footprint: 'C_0603' },
    ],
  };
  const ls = bomToLabels('References,Value,Footprint,Quantity\nC1 C2,16V-104-X7R,C_0402,4\nR1,10K-1%,R_0402,1\n', { includeRefs: false });
  const bags = ls.map((l) => bagFromQr(parseLcscQr(l.text)!, 'p', [0, 0, 1, 1]));
  const res = matchBoard(board, bags);
  const get = (ref: string) => res.find((r) => r.ref === ref)!;
  it('值（Comment 原样）和封装都对上就匹配，即使解析不出规格', () => {
    expect(get('C1')).toMatchObject({ status: 'matched', bag: bags[0].id, method: 'value' });
    expect(get('C2')).toMatchObject({ status: 'matched', bag: bags[0].id, method: 'value' });
    expect(get('R1')).toMatchObject({ status: 'matched', bag: bags[1].id, method: 'value' });
  });
  it('封装不同不算（C_0603 ≠ 0402）', () => {
    expect(get('C3').status).not.toBe('matched');
  });
});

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
