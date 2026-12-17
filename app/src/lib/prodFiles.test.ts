import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { GerberGeometry } from './boardArt';
import { alignToGerber, analyzeTable, buildBoard, expandRefs, importProduction, inspectProduction, kindByName, mergeParts, partsFromBom, partsFromCpl, type Part } from './prodFiles';
import { decodeText, readTable, textRows, xlsxRows } from './table';

const u8 = (s: string) => new TextEncoder().encode(s);
const utf16 = (s: string) => {
  const b = new Uint8Array(2 + s.length * 2);
  b[0] = 0xff;
  b[1] = 0xfe;
  for (let i = 0; i < s.length; i++) (b[2 + i * 2] = s.charCodeAt(i) & 0xff), (b[3 + i * 2] = s.charCodeAt(i) >> 8);
  return b;
};

describe('读表格', () => {
  it('CSV：引号里的逗号和换行', () => {
    expect(textRows('a,b,c\n"x,1","y\ny",3\n')).toEqual([
      ['a', 'b', 'c'],
      ['x,1', 'y\ny', '3'],
    ]);
  });
  it('制表符 UTF-16（嘉立创标准版）', () => {
    const rows = readTable('cpl.csv', utf16('Designator\tMid X\tMid Y\r\nR1\t1.5mm\t2mm\r\n'));
    expect(rows).toEqual([
      ['Designator', 'Mid X', 'Mid Y'],
      ['R1', '1.5mm', '2mm'],
    ]);
  });
  it('空格对齐（KiCad .pos，表头以 # 开头）', () => {
    const rows = textRows('### Footprint positions ###\n## Unit = mm\n# Ref  Val  Package  PosX  PosY  Rot  Side\nR1  10k  R0603  1.0  -2.0  90  top\n## End\n');
    expect(rows[2]).toEqual(['Ref', 'Val', 'Package', 'PosX', 'PosY', 'Rot', 'Side']);
    expect(rows[3]).toEqual(['R1', '10k', 'R0603', '1.0', '-2.0', '90', 'top']);
  });
  it('GBK 中文表头', () => {
    const gbk = new Uint8Array([0xce, 0xbb, 0xba, 0xc5, 0x2c, 0x58, 0x0a]); // 位号,X
    expect(decodeText(gbk)).toBe('位号,X\n');
  });
  it('xlsx：共享字符串、跳过的空单元格、行内字符串', () => {
    const sheet =
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Qty</t></is></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>3</v></c><c r="C2"><v>2</v></c></row></sheetData></worksheet>';
    const zip = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Designator</t></si><si><r><t>R1, </t></r><r><t>R2&amp;</t></r></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    expect(xlsxRows(zip)).toEqual([
      ['Designator', '', 'Qty'],
      ['R1, R2&', '3', '2'],
    ]);
  });
});

describe('认列', () => {
  it('Altium 坐标文件：表头前有说明行，单位写在表头里', () => {
    const rows = textRows('Altium Designer Pick and Place Locations\nUnits used:  mm\n\n"Designator","Comment","Layer","Footprint","Center-X(mm)","Center-Y(mm)","Rotation"\n"R1","10k","BottomLayer","0603","1.0","2.0","90"\n');
    const info = analyzeTable('pnp.txt', rows);
    expect(info.kind).toBe('cpl');
    expect(info.unit).toBe('mm');
    expect(partsFromCpl(info)).toEqual([{ ref: 'R1', x: 1, y: 2, layer: 'bottom', rot: 90, value: '10k', footprint: '0603', lcsc: undefined, mpn: undefined }]);
  });
  it('嘉立创 CPL：Mid X 优先于 Ref X / Pad X，数值带 mm', () => {
    const info = analyzeTable('cpl.csv', [
      ['Designator', 'Ref X', 'Ref Y', 'Mid X', 'Mid Y', 'Pad X', 'Pad Y', 'Layer'],
      ['C1', '0mm', '0mm', '5mm', '6mm', '9mm', '9mm', 'T'],
    ]);
    expect(info.unit).toBe('mm');
    expect(partsFromCpl(info)[0]).toMatchObject({ x: 5, y: 6, layer: 'top' });
  });
  it('Eagle .mnb：没有表头，整个文件是底面', () => {
    const info = analyzeTable('board.mnb', textRows('R1   10.16  5.08  90  10k  R0603\nC2   12.70  5.08  180  100n  C0603\n'));
    expect(info.kind).toBe('cpl');
    expect(partsFromCpl(info)[1]).toMatchObject({ ref: 'C2', x: 12.7, y: 5.08, rot: 180, value: '100n', footprint: 'C0603', layer: 'bottom' });
  });
  it('BOM：位号列表展开，C 编号列按内容认出，不贴', () => {
    const info = analyzeTable('bom.csv', [
      ['Comment', 'Designator', 'Footprint', 'Qty', '供应商'],
      ['10k', 'R1-R3, R7', '0603', '4', 'C25804'],
      ['DNP', 'R9', '0603', '1', ''],
      ['100nF', 'C1', '0402', '1', 'C1525'],
    ]);
    expect(info.kind).toBe('bom');
    const parts = partsFromBom(info);
    expect(parts.map((p) => p.ref)).toEqual(['R1', 'R2', 'R3', 'R7', 'R9', 'C1']);
    expect(parts[0].lcsc).toBe('C25804');
    expect(parts[4].dnp).toBe(true);
  });
  it('位号写法', () => {
    expect(expandRefs('R1-R3,R5 R8~R9；C1')).toEqual(['R1', 'R2', 'R3', 'R5', 'R8', 'R9', 'C1']);
  });
  it('坐标文件为主，BOM 补 C 编号', () => {
    const m = mergeParts([{ ref: 'R1', x: 1, y: 2, layer: 'top', value: '10k' }], [{ ref: 'r1', lcsc: 'C25804', value: '10K 1%' }, { ref: 'R2', lcsc: 'C1' }]);
    expect(m).toEqual([{ ref: 'R1', x: 1, y: 2, layer: 'top', value: '10k', lcsc: 'C25804', mpn: undefined, footprint: undefined, dnp: undefined }]);
  });
});

/** 一块假板：两脚器件（焊盘在中心两侧）+ 一个四脚 IC + 测试点，Gerber 坐标 Y 向上 */
function fakeBoard() {
  const comps = [
    { ref: 'R1', x: 110, y: -90, pads: [[-0.5, 0], [0.5, 0]], w: 0.6, h: 0.5 },
    { ref: 'R2', x: 113.2, y: -91.4, pads: [[0, -0.5], [0, 0.5]], w: 0.5, h: 0.6 },
    { ref: 'C1', x: 117, y: -95, pads: [[-0.75, 0], [0.75, 0]], w: 0.9, h: 0.95 },
    { ref: 'C2', x: 104.3, y: -99.1, pads: [[-0.75, 0], [0.75, 0]], w: 0.9, h: 0.95 },
    { ref: 'U1', x: 108, y: -97, pads: [[-2, -1], [-2, 1], [2, -1], [2, 1]], w: 1.2, h: 0.5 },
    { ref: 'TP1', x: 119, y: -99, pads: [[0, 0]], w: 1, h: 1 },
  ];
  const geo: GerberGeometry = {
    pads: { top: comps.flatMap((c) => c.pads.map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy, w: c.w, h: c.h }))), bottom: [] },
    outline: [100, -102, 122, -86],
    edges: [],
  };
  return { comps, geo };
}

describe('和 Gerber 对齐', () => {
  it('坐标文件原点不同、Y 向下、单位 mil：自动找回', () => {
    const { comps, geo } = fakeBoard();
    // 坐标文件：原点在 (100, -86)，Y 向下，mil
    const parts: Part[] = comps.map((c) => ({ ref: c.ref, x: (c.x - 100) / 0.0254, y: -(c.y + 86) / 0.0254, layer: 'top' }));
    const a = alignToGerber(parts, geo);
    expect(a.method).toBe('pads');
    expect(a.s).toBeCloseTo(0.0254);
    expect(a.fy).toBe(-1);
    expect(a.dx).toBeCloseTo(100, 1);
    expect(a.dy).toBeCloseTo(-86, 1);
    expect(a.score).toBe(1);
  });
  it('板子坐标：原点在板框左上角、Y 向下，焊盘配到器件上', () => {
    const { comps, geo } = fakeBoard();
    const parts: Part[] = comps.map((c) => ({ ref: c.ref, x: c.x + 3, y: c.y - 7, layer: 'top' }));
    const { board, withPads } = buildBoard(parts, { geo, unit: 'mm' });
    const r1 = board.components.find((c) => c.ref === 'R1')!;
    expect(r1.x).toBeCloseTo(10, 2);
    expect(r1.y).toBeCloseTo(4, 2);
    expect(r1.pads).toHaveLength(2);
    expect(board.components.find((c) => c.ref === 'U1')!.pads).toHaveLength(4);
    expect(board.size).toEqual({ w: 22, h: 16 });
    expect(board.source.tool).toBe('csv');
    expect(withPads).toBe(6);
  });
});

describe('导入一堆文件', () => {
  it('只有坐标文件 + BOM（压缩包里），没有 Gerber', async () => {
    const zip = zipSync({
      'out/proj-pos.csv': u8('Ref,PosX,PosY,Rot,Side\nR1,10,20,0,top\nR2,12,20,0,bottom\n'),
      'out/proj-bom.csv': u8('Reference,Value,LCSC\n"R1,R2",10k,C25804\nR3,1k,C21190\n'),
      'out/readme.txt': u8('请勿修改'),
    });
    const r = await importProduction([{ name: 'proj.zip', bytes: zip }]);
    expect(r.board.name).toBe('proj');
    expect(r.art).toBeNull();
    expect(r.report.cpl).toEqual(['proj-pos.csv']);
    expect(r.report.bom).toEqual(['proj-bom.csv']);
    const [r1, r2] = r.board.components;
    expect(r1).toMatchObject({ ref: 'R1', lcsc: 'C25804', layer: 'top', x: 3, y: 3 });
    expect(r2).toMatchObject({ ref: 'R2', layer: 'bottom', x: 5, y: 3 });
    expect(r.report.warnings.some((w) => w.includes('1 个位号'))).toBe(true);
  });
  it('只有 BOM：位号排在一起，也能扫码', async () => {
    const r = await importProduction([{ name: 'bom.csv', bytes: u8('Designator,Comment,LCSC Part #\n"C1,C2",100nF,C1525\n') }]);
    expect(r.board.components.map((c) => c.ref)).toEqual(['C1', 'C2']);
    expect(r.board.components[0].lcsc).toBe('C1525');
  });
  it('认不出列：交给界面手动指定', async () => {
    await expect(importProduction([{ name: 'a.csv', bytes: u8('foo,bar\n1,2\n3,4\n') }])).rejects.toMatchObject({ tables: [{ name: 'a.csv' }] });
  });
});

describe('认文件：三样各有没有', () => {
  it('按文件名预览（拖着还没松手）', () => {
    expect(kindByName('Gerber_TopLayer.GTL')).toBe('gerber');
    expect(kindByName('C:/x/PickAndPlace_PCB1.csv')).toBe('cpl');
    expect(kindByName('proj-top-pos.csv')).toBe('cpl');
    expect(kindByName('BOM_Board.xlsx')).toBe('bom');
    expect(kindByName('Gerber.zip')).toBe('zip');
    expect(kindByName('notes.csv')).toBe('unknown');
    expect(kindByName('board.step')).toBeNull();
  });
  it('按内容认：压缩包里的 Gerber、坐标文件、BOM', () => {
    const gbr = '%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX100000Y0D01*\nM02*\n';
    const zip = zipSync({ 'Gerber_TopLayer.GTL': u8(gbr), 'Gerber_BoardOutlineLayer.GKO': u8(gbr) });
    const { slots, kinds } = inspectProduction([
      { name: 'Gerber.zip', bytes: zip },
      { name: 'a.csv', bytes: u8('Designator,Mid X,Mid Y,Layer\nR1,1mm,2mm,T\n') },
      { name: 'b.csv', bytes: u8('Designator,Comment,LCSC\nR1,10k,C25804\n') },
    ]);
    expect(slots).toMatchObject({ gerber: 2, gerberFrom: ['Gerber.zip'], cpl: ['a.csv'], bom: ['b.csv'], unknown: [] });
    expect(kinds.get('Gerber.zip')).toEqual(['gerber']);
  });
  it('压缩包里的说明文字不当表格', () => {
    const zip = zipSync({ 'PCB下单必读.txt': u8('如何进行PCB下单\n请查看：\nhttps://example.com/\n') });
    expect(inspectProduction([{ name: 'Gerber.zip', bytes: zip }]).slots.unknown).toEqual([]);
  });
});
