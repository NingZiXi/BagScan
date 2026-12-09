import { describe, expect, it } from 'vitest';
import type { Bag, Board } from '@schema/types';
import { bagSpec, matchBoard, parseBagValue } from './match';

const bag = (p: Partial<Bag>): Bag => ({ id: p.id ?? 'b', photo: 'p', box: [0, 0, 1, 1], source: 'manual', ...p });

describe('人工填写的料袋规格', () => {
  it('按单位推断种类', () => {
    const c = parseBagValue('100nF 50V')!;
    expect(c).toMatchObject({ kind: 'C', voltage: 50 });
    expect(c.value).toBeCloseTo(1e-7, 15);
    expect(parseBagValue('49.9k 1%')).toMatchObject({ kind: 'R', value: 49900, tolerance: 1 });
    expect(parseBagValue('22Ω')).toMatchObject({ kind: 'R', value: 22 });
    expect(parseBagValue('2.2uH')).toMatchObject({ kind: 'L' });
    expect(parseBagValue('120Ω', '磁珠')).toMatchObject({ kind: 'FB', value: 120 });
    expect(parseBagValue('150uF 16V')).toMatchObject({ kind: 'C', voltage: 16 });
    expect(parseBagValue('150uF 16V')!.value).toBeCloseTo(1.5e-4, 12);
  });

  it('手填值+封装覆盖/补充料号解码', () => {
    expect(bagSpec(bag({ value: '100nF', package: '0603' }))).toMatchObject({ kind: 'C', package: '0603' });
    // 料号能解出封装，只手填了值
    expect(bagSpec(bag({ mpn: 'CL10B104KB8NNNC', value: '100nF' }))).toMatchObject({ kind: 'C', package: '0603', voltage: 50 });
  });

  it('手动补录的料袋参与匹配', () => {
    const board: Board = {
      format: 'bagscan.board',
      version: 1,
      source: { tool: 'kicad' },
      components: [
        { ref: 'R1', value: '49.9k 1%', footprint: 'Resistor_SMD:R_0603_1608Metric', layer: 'top', x: 0, y: 0 },
        { ref: 'C5', value: '150u / 10V', footprint: 'Capacitor_SMD:CP_Elec_6.3x7.7', layer: 'top', x: 0, y: 0 },
        { ref: 'U1', value: 'ESP32', mpn: 'ESP32-S3-WROOM-1-N16', footprint: 'x', layer: 'top', x: 0, y: 0 },
      ],
    };
    const bags = [
      bag({ id: 'r', value: '49.9k 1%', package: '0603' }),
      bag({ id: 'c', value: '150uF 16V', desc: '贴片电解' }),
      bag({ id: 'u', lcsc: 'C2913204', mpn: 'ESP32-S3-WROOM-1-N8R2' }),
    ];
    const m = Object.fromEntries(matchBoard(board, bags).map((r) => [r.ref, r]));
    expect(m.R1).toMatchObject({ status: 'matched', bag: 'r', method: 'value' });
    expect(m.C5).toMatchObject({ status: 'matched', bag: 'c' }); // 电解没有英制封装，不卡封装
    expect(m.U1).toMatchObject({ status: 'review' });
    expect(m.U1.candidates[0].bag).toBe('u');
  });
});
