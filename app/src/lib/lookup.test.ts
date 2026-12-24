import { describe, expect, it } from 'vitest';
import type { Bag, Board, Component } from '@schema/types';
import { bagFromInput, lookupBag } from './lookup';

const comp = (ref: string, value: string, footprint: string, extra: Partial<Component> = {}): Component => ({ ref, layer: 'top', x: 0, y: 0, value, footprint, ...extra });
const board: Board = {
  format: 'bagscan.board',
  version: 1,
  source: { tool: 'kicad' },
  components: [
    comp('R10', '10k', 'R_0402_1005Metric'),
    comp('R2', '10k', 'R_0402_1005Metric'),
    comp('R3', '10k', 'R_0603_1608Metric'),
    comp('R4', '1k', 'R_0402_1005Metric'),
    comp('R5', '10k', 'R_0402_1005Metric', { dnp: true }),
    comp('U1', 'ESP32-S3-WROOM-1-N16', 'ESP32-S3-WROOM-1', { mpn: 'ESP32-S3-WROOM-1-N16' }),
    comp('C1', '100n', 'C_0402_1005Metric', { lcsc: 'C1525' }),
  ],
};
const qr = (pc: string, pm: string, qty = 100) => `{on:SO1,pc:${pc},pm:${pm},qty:${qty},mc:,cc:1,pdi:1,hp:1}`;

describe('bagFromInput', () => {
  it('立创二维码原文', () => {
    const b = bagFromInput(qr('C25744', '0402WGF1002TCE'));
    expect(b?.lcsc).toBe('C25744');
    expect(b?.mpn).toBe('0402WGF1002TCE');
    expect(b?.qty).toBe(100);
  });
  it('手输 C 编号（可省略 C、带空格），料袋库里有同编号的借用型号', () => {
    expect(bagFromInput(' c 25744 ')?.lcsc).toBe('C25744');
    const inv: Bag[] = [{ id: 'x', photo: 'p', box: [0, 0, 1, 1], source: 'qr', lcsc: 'C25744', mpn: '0402WGF1002TCE' }];
    expect(bagFromInput('25744', inv)?.mpn).toBe('0402WGF1002TCE');
  });
  it('其他文字返回 null', () => {
    expect(bagFromInput('hello')).toBeNull();
    expect(bagFromInput('C12')).toBeNull();
  });
});

describe('lookupBag', () => {
  it('按规格找位号：同值同封装算，封装不同的算“可能”，DNP 不列，位号自然排序', () => {
    const r = lookupBag(bagFromInput(qr('C25744', '0402WGF1002TCE'))!, board);
    expect(r.refs.map((x) => x.comp.ref)).toEqual(['R2', 'R10']);
    expect(r.maybe.map((x) => x.comp.ref)).toEqual(['R3']);
    expect(r.spec).toContain('10k');
  });
  it('C 编号、型号直接对上', () => {
    expect(lookupBag(bagFromInput(qr('C1525', 'CL05B104KO5NNNC'))!, board).refs.map((x) => x.comp.ref)).toEqual(['C1']);
    expect(lookupBag(bagFromInput(qr('C2913204', 'ESP32-S3-WROOM-1-N16'))!, board).refs.map((x) => x.comp.ref)).toEqual(['U1']);
  });
  it('只输入 C 编号：借板上同编号器件的规格，同规格不同编号的位号也找出来', () => {
    const b2: Board = { ...board, components: [...board.components, comp('C2', '100n', 'C_0402_1005Metric', { lcsc: 'C307331' }), comp('C3', '100n', 'C_0603_1608Metric')] };
    const r = lookupBag(bagFromInput('C1525')!, b2);
    expect(r.refs.map((x) => x.comp.ref)).toEqual(['C1', 'C2']);
    expect(r.maybe.map((x) => x.comp.ref)).toEqual(['C3']);
  });
  it('型号相近的模组算“可能”', () => {
    const r = lookupBag(bagFromInput(qr('C2913206', 'ESP32-S3-WROOM-1-N8R2'))!, board);
    expect(r.refs).toEqual([]);
    expect(r.maybe.map((x) => x.comp.ref)).toEqual(['U1']);
  });
  it('板上用不到：都为空', () => {
    const r = lookupBag(bagFromInput(qr('C6186', 'AMS1117-3.3'))!, board);
    expect(r.refs).toEqual([]);
    expect(r.maybe).toEqual([]);
  });
  it('料袋库里人工指定过的位号算上；指定给别的料的位号不算', () => {
    const inv: Bag[] = [
      { id: 'mine', photo: 'p', box: [0, 0, 1, 1], source: 'qr', lcsc: 'C25744' },
      { id: 'other', photo: 'p', box: [0, 0, 1, 1], source: 'qr', lcsc: 'C99' },
    ];
    const r = lookupBag(bagFromInput(qr('C25744', '0402WGF1002TCE'))!, board, inv, [
      { ref: 'R4', bag: 'mine', method: 'manual' },
      { ref: 'R2', bag: 'other', method: 'manual' },
    ]);
    expect(r.refs.map((x) => x.comp.ref)).toEqual(['R4', 'R10']);
  });
});

describe('扫码枪输入归一化（中文输入法 / 全角标点）', () => {
  it('全角符号和逗号转成半角后能正常解析料单二维码', () => {
    const text = '｛bs:1，pdi:bs-x，val:MICRO-SIM-S0HG-180006-03G，fp:S0HG-180006-03G，qty:1｝';
    const b = bagFromInput(text);
    expect(b).toMatchObject({ source: 'qr', value: 'MICRO-SIM-S0HG-180006-03G', package: 'S0HG-180006-03G', qty: 1 });
  });
  it('被输入法改成中文（not: 偏低）的解析不了，返回 null', () => {
    expect(bagFromInput('{设备:1，偏低:bs-19yc2qfval:MICRO-SIM-S0HG-180006-03Gqty:1}')).toBeNull();
  });
});
