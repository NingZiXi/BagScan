import { describe, expect, it } from 'vitest';
import { bomToLabels } from './bomLabels';
import { parseLcscQr } from './lcscQr';
import { bagFromQr } from './scanner';

const BOM =
  'References,Value,Footprint,Quantity\r\n' +
  '"C1 C2 C5",100nF,0402,10\r\n' +
  '"R1, R2",10k,0603,20\r\n' +
  '"U1","NANO SIM 7P, H1.37",SIM-SMD_NANO-SIM,1\r\n' +
  '"D1",,SOD-123,5\r\n' +
  ',unused,0402,\r\n';

describe('bomToLabels', () => {
  const labels = bomToLabels(BOM);

  it('一行一袋：位号、值、封装、数量', () => {
    expect(labels).toHaveLength(4);
    expect(labels[0]).toMatchObject({ refs: ['C1', 'C2', 'C5'], value: '100nF', footprint: '0402', qty: 10 });
    expect(labels[1]).toMatchObject({ refs: ['R1', 'R2'], value: '10k', footprint: '0603', qty: 20 });
    // 值里的逗号（CSV 引号里的和料单值本身的逗号）都保留
    expect(labels[2]).toMatchObject({ refs: ['U1'], value: 'NANO SIM 7P, H1.37', footprint: 'SIM-SMD_NANO-SIM', qty: 1 });
    // 只有位号 + 封装也行
    expect(labels[3]).toMatchObject({ refs: ['D1'], value: undefined, footprint: 'SOD-123', qty: 5 });
  });

  it('二维码能被 BagScan 当料袋标签解析，位号/值/封装都还原', () => {
    for (const l of labels) {
      expect(l.text.startsWith('{bs:1,')).toBe(true);
      const q = parseLcscQr(l.text);
      expect(q, l.text).not.toBeNull();
      const bag = bagFromQr(q!, 'p', [0, 0, 1, 1]);
      expect(bag.source).toBe('qr');
      expect(bag.id).toBe(`pdi-${l.id}`);
      expect(bag.value).toBe(l.value);
      expect(bag.refs).toEqual(l.refs);
      expect(bag.qty).toBe(l.qty);
      expect(bag.package).toBe(l.footprint);
    }
    // 值里带逗号、百分号也能原样还原
    const q = parseLcscQr(bomToLabels('References,Value,Footprint,Quantity\nC1,"100K,1%",0402,1\n')[0].text)!;
    expect(q.val).toBe('100K,1%');
  });

  it('封装带英制尺寸码时按规格里的封装名归一（C_0402 → 0402），否则保留原名', () => {
    const ls = bomToLabels('References,Value,Footprint,Quantity\nC1,100nF,C_0402,2\nU1,IC,SOT-23-5,1\n');
    expect(bagFromQr(parseLcscQr(ls[0].text)! , 'p', [0, 0, 1, 1]).package).toBe('0402');
    expect(bagFromQr(parseLcscQr(ls[1].text)! , 'p', [0, 0, 1, 1]).package).toBe('SOT-23-5');
  });

  it('带 C 编号 / 型号列时写进二维码，按 C 编号、型号也能匹配', () => {
    const ls = bomToLabels(
      'References,Value,Footprint,Quantity,BOM_Supplier Part,BOM_Manufacturer Part\n' +
        'C1,100nF,0402,2,C1525,CL05B104KO5NNNC\n',
    );
    expect(ls[0]).toMatchObject({ lcsc: 'C1525', mpn: 'CL05B104KO5NNNC' });
    const q = parseLcscQr(ls[0].text)!;
    expect(q).toMatchObject({ pc: 'C1525', pm: 'CL05B104KO5NNNC' });
  });

  it('内容相同的两行也给出不同的 id（两袋料不会并成一袋）', () => {
    const ls = bomToLabels('References,Value,Footprint,Quantity\nC1,100nF,0402,2\nC1,100nF,0402,2\n');
    expect(ls).toHaveLength(2);
    expect(ls[0].id).not.toBe(ls[1].id);
    expect(ls[0].text).not.toBe(ls[1].text);
  });

  it('同一份料单重复生成，id 和二维码不变（重打标签结果一致）', () => {
    const a = bomToLabels(BOM);
    const b = bomToLabels(BOM);
    expect(a.map((l) => l.text)).toEqual(b.map((l) => l.text));
  });

  it('Tab 分隔、带说明行的导出也认', () => {
    const tsv =
      'Bill of Materials for PCB1\r\n\r\n' +
      'References\tValue\tFootprint\tQuantity\r\n' +
      '"C1 C2"\t100nF\t0402\t4\r\n';
    const ls = bomToLabels(tsv);
    expect(ls).toHaveLength(1);
    expect(ls[0]).toMatchObject({ refs: ['C1', 'C2'], value: '100nF', qty: 4 });
  });

  it('includeRefs: false：二维码不带位号（换项目还能用），标签上照样显示位号；默认带位号', () => {
    const ls = bomToLabels(BOM, { includeRefs: false });
    for (const l of ls) {
      expect(l.text).not.toContain('refs:');
      const q = parseLcscQr(l.text)!;
      expect(q.refs).toBeUndefined();
      const bag = bagFromQr(q, 'p', [0, 0, 1, 1]);
      expect(bag.refs).toBeUndefined();
      expect(bag.value).toBe(l.value);
      expect(bag.qty).toBe(l.qty);
      expect(l.refs.length).toBeGreaterThan(0); // 印在标签上的位号还在
    }
    // 同一种料在不同项目里（位号不同）生成的二维码完全一样
    const a = bomToLabels('References,Value,Footprint,Quantity\nC1,100nF,0402,2\n', { includeRefs: false })[0];
    const b = bomToLabels('References,Value,Footprint,Quantity\nC9 C10,100nF,0402,2\n', { includeRefs: false })[0];
    expect(a.text).toBe(b.text);
    // 不传选项时仍带位号（老行为不变）
    expect(bomToLabels('References,Value,Footprint,Quantity\nC1,100nF,0402,2\n')[0].text).toContain('refs:');
  });

  it('不是料单或没有可用行时报错', () => {
    expect(() => bomToLabels('hello world')).toThrow('不是料单');
    expect(() => bomToLabels('References,Value,Footprint\n')).toThrow('料单里没有可用的行');
  });
});
