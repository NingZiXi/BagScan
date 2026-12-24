import { describe, expect, it } from 'vitest';
import type { Bag, Board, Component } from '@schema/types';
import { labelsFromFile, labelSheetHtml, partsToLabels } from './bomLabels';
import { bagFromInput, lookupBag } from './lookup';
import { matchBoard } from './match';
import { bagFromQrText } from './scanner';
import { parseLcscQr } from './lcscQr';
import { readTable } from './table';
import { makeXlsx } from './xlsx';

const comp = (ref: string, value: string, footprint?: string, more: Partial<Component> = {}): Component => ({ ref, value, footprint, layer: 'top', x: 0, y: 0, ...more });
const board = (...components: Component[]): Board => ({ format: 'bagscan.board', version: 1, source: { tool: 'csv' }, components });
const scan = (text: string): Bag => bagFromQrText(text, 'p', [0, 0, 1, 1])!;
const hits = (b: Board, bag: Bag) => {
  const r = lookupBag(bag, b);
  return { refs: r.refs.map((x) => x.comp.ref), maybe: r.maybe.map((x) => x.comp.ref) };
};

describe('料单标签', () => {
  it('同一种料合成一张，不贴的和没有值的跳过', () => {
    const ls = partsToLabels([
      comp('C10', '100n', 'Capacitor_SMD:C_0402_1005Metric'),
      comp('C2', '100n', 'Capacitor_SMD:C_0402_1005Metric'),
      comp('C3', '100n', 'Capacitor_SMD:C_0603_1608Metric'),
      comp('R1', '10k', 'R0402', { dnp: true }),
      comp('H1', '', 'MountingHole'),
    ]);
    expect(ls.map((l) => l.refs)).toEqual([['C2', 'C10'], ['C3']]);
    expect(ls[0].text).toBe('{bs:1,k:C,val:100n,fp:0402}');
  });

  it('扫标签能找到位号：不带单位的值按种类认，不会拿电容标签去配电阻', () => {
    const b = board(comp('C1', '100nF 50V', 'C0402'), comp('C2', '100n', 'C0603'), comp('R1', '100', 'R0402'), comp('L1', '100n', 'L0402'));
    const [l] = partsToLabels([comp('C9', '100n', 'C_0402')]);
    expect(hits(b, scan(l.text))).toEqual({ refs: ['C1'], maybe: ['C2'] });
  });

  it('换一块板子：只看料对不对，不看位号', () => {
    const [l] = partsToLabels([comp('C1', '100n', 'C0402')]);
    const other = board(comp('C1', '10u', 'C0805'), comp('C7', '100n', 'C0402'));
    expect(hits(other, scan(l.text))).toEqual({ refs: ['C7'], maybe: [] });
  });

  it('芯片、晶振、接插件：值和封装都一样才算，封装不同或没写的要确认', () => {
    const [mcu] = partsToLabels([comp('U1', 'STM32F103C8T6', 'Package_QFP:LQFP-48')]);
    const b = board(comp('U3', 'stm32f103c8t6', 'LQFP-48'), comp('U4', 'STM32F103C8T6', 'QFN-48'), comp('U5', 'STM32F103C8T6'), comp('U6', 'STM32F103CB', 'LQFP-48'));
    const r = hits(b, scan(mcu.text));
    expect(r.refs).toEqual(['U3']);
    expect(r.maybe).toContain('U4');
    expect(r.maybe).toContain('U5');
    // 晶振 8M 不能当成 8MΩ 电阻
    const [x] = partsToLabels([comp('Y1', '8M', 'Crystal_0603')]);
    expect(hits(board(comp('R1', '8M', 'R0603'), comp('Y2', '8M', 'Crystal_0603')), scan(x.text))).toEqual({ refs: ['Y2'], maybe: [] });
  });

  it('封装拿不准的阻容要确认；没有尺寸码的封装比名字；耐压不够的不算', () => {
    const [noFp] = partsToLabels([comp('C1', '100n')]);
    expect(hits(board(comp('C1', '100n', 'C0402')), scan(noFp.text))).toEqual({ refs: [], maybe: ['C1'] });
    const [elec] = partsToLabels([comp('C1', '100uF 10V', 'CP_Elec_6.3x7.7')]);
    const b = board(comp('C1', '100u', 'X:CP_Elec_6.3x7.7'), comp('C2', '100u', 'X:CP_Elec_8x10'), comp('C3', '100uF 25V', 'CP_Elec_6.3x7.7'));
    expect(hits(b, scan(elec.text))).toEqual({ refs: ['C1'], maybe: ['C2', 'C3'] });
  });

  it('值里有逗号、冒号、中文、百分号也能还原，二维码里只有 ASCII', () => {
    const [l] = partsToLabels([comp('J1', '排针 1:2,{5%}', 'HDR-2x5', { mpn: 'A,B' })]);
    expect(l.text).toMatch(/^[\x20-\x7e]+$/);
    expect(scan(l.text)).toMatchObject({ value: '排针 1:2,{5%}', package: 'HDR-2x5', mpn: 'A,B' });
  });

  it('有 C 编号、型号就按编号、型号对', () => {
    const [l] = partsToLabels([comp('U1', 'LDO', 'SOT-23', { lcsc: 'c6186', mpn: 'AMS1117-3.3' })]);
    const bag = bagFromInput(l.text)!;
    expect(bag).toMatchObject({ lcsc: 'C6186', mpn: 'AMS1117-3.3' });
    expect(matchBoard(board(comp('U9', '3.3V', 'SOT-223', { lcsc: 'C6186' })), [bag])[0]).toMatchObject({ status: 'matched', method: 'lcsc' });
  });

  it('立创标签和别的二维码照旧', () => {
    expect(parseLcscQr('{bs:1,fp:0402}')).toBeNull();
    expect(parseLcscQr('{on:SO1,pm:ABC}')).toBeNull();
    const b = scan('{on:SO26112528033,pc:C55513,pm:PCM1808PWR,qty:2,mc:,cc:1,pdi:252136446,hp:21}');
    expect(b).toMatchObject({ id: 'pdi-252136446', lcsc: 'C55513', qty: 2 });
    expect('value' in b).toBe(false);
  });

  it('读料单：CSV 和 Excel 结果一样；不是料单的报错', () => {
    const csv = 'Comment,Designator,Footprint,Quantity,Supplier Part\n100nF,"C1, C2",C0402,2,C1525\nESP32,U1,QFN-48,1,\n';
    const a = labelsFromFile({ name: 'bom.csv', bytes: new TextEncoder().encode(csv) });
    expect(a.map((l) => [l.refs.join(' '), l.value, l.lcsc])).toEqual([
      ['C1 C2', '100nF', 'C1525'],
      ['U1', 'ESP32', undefined],
    ]);
    const xlsx = makeXlsx([
      ['Comment', 'Designator', 'Footprint', 'Quantity', 'Supplier Part'],
      ['100nF', 'C1, C2', 'C0402', '2', 'C1525'],
      ['ESP32', 'U1', 'QFN-48', '1', ''],
    ]);
    expect(labelsFromFile({ name: 'bom.xlsx', bytes: xlsx })).toEqual(a);
    expect(() => labelsFromFile({ name: 'x.csv', bytes: new TextEncoder().encode('a,b,c\n1,2,3\n4,5,6\n') })).toThrow('不像料单');
  });

  it('打印页转义文字；导出的 Excel 能读回来', () => {
    const [l] = partsToLabels([comp('U1', '<b>&"', 'SOT')]);
    expect(labelSheetHtml([l], () => '<svg/>')).toContain('<b>&lt;b&gt;&amp;&quot;</b>');
    expect(
      readTable(
        'a.xlsx',
        makeXlsx([
          ['内容', '名称', '位号'],
          [l.text, '<b>&"', 'U1'],
        ]),
      )[1],
    ).toEqual([l.text, '<b>&"', 'U1']);
  });
});
