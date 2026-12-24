import { describe, expect, it } from 'vitest';
import type { Board } from '@schema/types';
import { alignBoardToOutline, altiumPosToBoard, decodeText, footprintSize, outlineFromViewBox } from './altium';

const HEADER = 'Designator,Comment,Footprint,Layer,Mid X (mm),Mid Y (mm),Rotation,Description\r\n';
const CSV =
  HEADER +
  'C1,100nF,0402,T,10.0mm,20.5mm,90,"CAP CER, 100nF 50V"\r\n' +
  'R1,10k,0603,T,12.5mm,18mm,0,RES 10k 1%\r\n' +
  'U1,C1525,SOT-23-5,T,15mm,22mm,0,"IC, LDO"\r\n' +
  'C2,1uF,0603,B,10.0mm,21.0mm,180,CAP\r\n' +
  'MH1,,,Mechanical,0,0,0,hole\r\n' + // 不认识的层：跳过
  ',no ref,0402,T,1,1,0,empty ref\r\n' + // 没位号：跳过
  '\r\n';

describe('altiumPosToBoard', () => {
  const board = altiumPosToBoard(CSV, 'MyBoard.csv');

  it('读到位号、层、值、封装，原点取器件外接框左上角、Y 向下', () => {
    expect(board.format).toBe('bagscan.board');
    expect(board.name).toBe('MyBoard');
    expect(board.source.tool).toBe('csv');
    expect(board.source.file).toBe('MyBoard.csv');
    expect(board.source.rawOrigin).toEqual([10, 22]); // minX = 10，maxY = 22
    expect(board.size).toBeUndefined();
    expect(board.components.map((c) => c.ref)).toEqual(['C1', 'C2', 'R1', 'U1']);

    const c1 = board.components.find((c) => c.ref === 'C1')!;
    expect(c1).toMatchObject({ layer: 'top', x: 0, y: 1.5, value: '100nF', footprint: '0402', rotation: 90 });
    expect(c1.fields).toEqual({ Description: 'CAP CER, 100nF 50V' }); // 引号里的逗号不算分隔符

    const c2 = board.components.find((c) => c.ref === 'C2')!;
    expect(c2).toMatchObject({ layer: 'bottom', x: 0, y: 1, value: '1uF' });

    const r1 = board.components.find((c) => c.ref === 'R1')!;
    expect(r1).toMatchObject({ x: 2.5, y: 4, rotation: 0 });

    const u1 = board.components.find((c) => c.ref === 'U1')!;
    expect(u1).toMatchObject({ x: 5, y: 0 });
  });

  it('Comment 是 C 编号时认作 LCSC 料号', () => {
    const u1 = board.components.find((c) => c.ref === 'U1')!;
    expect(u1.lcsc).toBe('C1525');
  });

  it('按封装名估计外形，高亮框随旋转转向', () => {
    // 0402 = 1.0 × 0.5，旋转 90° 后竖过来
    expect(board.components.find((c) => c.ref === 'C1')!.bbox).toEqual([-0.25, 1, 0.25, 2]);
    // 0603 = 1.6 × 0.8
    expect(board.components.find((c) => c.ref === 'R1')!.bbox).toEqual([1.7, 3.6, 3.3, 4.4]);
    // SOT-23-5 = 2.9 × 1.6
    expect(board.components.find((c) => c.ref === 'U1')!.bbox).toEqual([3.55, -0.8, 6.45, 0.8]);
  });

  it('Tab 分隔、mil 单位、Top / Bottom 层名都能认', () => {
    const tsv =
      'Designator\tComment\tFootprint\tLayer\tMid X (mil)\tMid Y (mil)\tRotation\tDescription\n' +
      'R1\t1k\t0402\tTop\t1000\t2000\t0\t\n' +
      'R2\t2k\t0402\tBottom\t1200\t2000\t0\t\n';
    const b = altiumPosToBoard(tsv, 'board.txt');
    expect(b.components).toHaveLength(2);
    const r1 = b.components.find((c) => c.ref === 'R1')!;
    const r2 = b.components.find((c) => c.ref === 'R2')!;
    // 1000 mil = 25.4 mm，1200 mil = 30.48 mm
    expect(r1).toMatchObject({ layer: 'top', x: 0, y: 0 });
    expect(r2.layer).toBe('bottom');
    expect(r2.x).toBeCloseTo(5.08, 2);
    expect(r2.y).toBeCloseTo(0, 3);
    expect(b.source.rawOrigin![0]).toBeCloseTo(25.4, 2);
  });

  it('值的单位后缀优先于表头单位；表头没写单位按毫米', () => {
    const csv =
      'Designator,Comment,Footprint,Layer,Mid X,Mid Y,Rotation,Description\n' +
      'R1,1k,0402,T,1000mil,100mm,0,\n' +
      'R2,2k,0402,T,25.4mm,100mm,0,\n';
    const b = altiumPosToBoard(csv, 'b.csv');
    const r1 = b.components.find((c) => c.ref === 'R1')!;
    const r2 = b.components.find((c) => c.ref === 'R2')!;
    expect(r1.y).toBe(0);
    expect(r2.y).toBe(0);
    expect(r1.x).toBeCloseTo(r2.x, 3);
  });

  it('额外的 LCSC / MPN / DNP 列也认；重复位号分开编号', () => {
    const csv =
      'Designator,Comment,Footprint,Layer,Mid X (mm),Mid Y (mm),Rotation,Description,LCSC Part,MPN,DNP\n' +
      'D1,LED,0603,T,5,5,0,LED,C72043,BAS16,1\n' +
      'C1,100nF,0402,T,5,6,0,,,,\n' +
      'C1,1uF,0402,T,5,7,0,,,,\n';
    const b = altiumPosToBoard(csv, 'b.csv');
    expect(b.components.map((c) => c.ref)).toEqual(['C1', 'C1·2', 'D1']);
    const d1 = b.components.find((c) => c.ref === 'D1')!;
    expect(d1).toMatchObject({ lcsc: 'C72043', mpn: 'BAS16', dnp: true });
  });

  it('Altium 中文界面的列名和层名（Center-X(mm)、TopLayer / BottomLayer、BOM_Supplier Part）', () => {
    const csv =
      'Designator,Comment,Layer,Footprint,Center-X(mm),Center-Y(mm),Rotation,Description,BOM_Supplier Part,BOM_Manufacturer Part\n' +
      'RF2,BWIPX-1-001E,BottomLayer,TIANXIAN,-4.6319,-32.5238,0,ANT,C2526817,ANT-868\n' +
      'C1,16V-104X-7R,TopLayer,C_0402,-0.3473,-39.6959,90,CAP,,CL05B104KO5NNNC\n';
    const b = altiumPosToBoard(csv, 'board.csv');
    const rf2 = b.components.find((c) => c.ref === 'RF2')!;
    const c1 = b.components.find((c) => c.ref === 'C1')!;
    expect(rf2).toMatchObject({ layer: 'bottom', lcsc: 'C2526817', mpn: 'ANT-868', footprint: 'TIANXIAN' });
    expect(c1).toMatchObject({ layer: 'top', mpn: 'CL05B104KO5NNNC', footprint: 'C_0402' });
    expect(c1.x).toBeCloseTo(4.2846, 3); // -0.3473 - (-4.6319)，相对最小 X
    expect(b.source.rawOrigin).toEqual([-4.632, -32.524]); // 保留到 0.001 mm
  });

  it('Altium 实际导出：文件头说明 + 带引号的表头 + 逗号小数点 + 中文描述', () => {
    const csv =
      'Altium Designer Pick and Place Locations\r\n' +
      'E:\\Project Outputs for SMOCK\\Pick Place for PCB1.csv\r\n\r\n' +
      '========================================================================================================================\r\n' +
      'File Design Information:\r\n\r\n' +
      'Date:       16/12/26\r\nTime:       17:09\r\nRevision:   061a382a\r\nVariant:    No variations\r\nUnits used: mm\r\n\r\n' +
      '"Designator","Comment","Layer","Footprint","Center-X(mm)","Center-Y(mm)","Rotation","Description"\r\n' +
      '"RF2","BWIPX-1-001E","BottomLayer","TIANXIAN","-4,6319","-32,5238","270",""\r\n' +
      '"C1","16V-104-X7R","TopLayer","C_0402","53,9670","-55,1265","42","电容"\r\n' +
      '"C2","100K,1%","TopLayer","R_0402","-0,3473","-39,6959","270","电阻"\r\n';
    const b = altiumPosToBoard(csv, 'Pick Place for PCB1.csv');
    expect(b.components.map((c) => c.ref)).toEqual(['C1', 'C2', 'RF2']);
    expect(b.name).toBe('Pick Place for PCB1');
    const rf2 = b.components.find((c) => c.ref === 'RF2')!;
    const c1 = b.components.find((c) => c.ref === 'C1')!;
    const c2 = b.components.find((c) => c.ref === 'C2')!;
    expect(rf2.layer).toBe('bottom');
    expect(rf2.rotation).toBe(270);
    expect(c1).toMatchObject({ value: '16V-104-X7R', rotation: 42 });
    expect(c2.value).toBe('100K,1%'); // 引号里的逗号不是分隔符
    expect(c1.x).toBeCloseTo(53.967 - -4.6319, 3); // 原点 = 最小 X（-4.6319）
    expect(c1.y).toBeCloseTo(-32.5238 - -55.1265, 3); // 原点 = 最大 Y（-32.5238）
    expect(c2.x).toBeCloseTo(-0.3473 - -4.6319, 3);
    expect(c2.y).toBeCloseTo(-32.5238 - -39.6959, 3);
    expect(c1.fields?.Description).toBe('电容');
  });

  it('给了板框就以板框左上角为原点并设置尺寸', () => {
    const b = altiumPosToBoard(CSV, 'MyBoard.csv', { x0: 8, yMin: 16, x1: 28, yMax: 26 });
    expect(b.size).toEqual({ w: 20, h: 10 });
    expect(b.source.rawOrigin).toEqual([8, 26]);
    const c1 = b.components.find((c) => c.ref === 'C1')!;
    expect(c1).toMatchObject({ x: 2, y: 5.5 });
    expect(c1.bbox).toEqual([1.75, 5, 2.25, 6]);
    expect(b.components.find((c) => c.ref === 'U1')).toMatchObject({ x: 7, y: 4 });
  });

  it('不是拣料文件、或里面没有器件时报错', () => {
    expect(() => altiumPosToBoard('hello world', 'a.csv')).toThrow('不是 Altium 的拣料文件');
    expect(() => altiumPosToBoard(HEADER, 'a.csv')).toThrow('拣料文件里没有器件');
  });
});

describe('decodeText', () => {
  it('UTF-8 正常解码，GBK 中文自动识别', () => {
    const utf8 = new TextEncoder().encode('电容 100nF').buffer as ArrayBuffer;
    expect(decodeText(utf8)).toBe('电容 100nF');
    // “电容” 的 GBK 字节：B5 E7 C8 DD
    expect(decodeText(new Uint8Array([0xb5, 0xe7, 0xc8, 0xdd]).buffer)).toBe('电容');
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]).buffer)).toBe('A'); // UTF-8 BOM
  });
});

describe('footprintSize', () => {
  it('英制尺寸码、Altium 公制名、常见封装', () => {
    expect(footprintSize('R0402')).toEqual({ w: 1.0, h: 0.5 });
    expect(footprintSize('CAPC1005X55N')).toEqual({ w: 1.0, h: 0.5 }); // 公制 1005 = 英制 0402
    expect(footprintSize('RESC1608X55N')).toEqual({ w: 1.6, h: 0.8 });
    expect(footprintSize('SOT-23')).toEqual({ w: 2.9, h: 1.3 });
    expect(footprintSize('SOT-23-5')).toEqual({ w: 2.9, h: 1.6 });
    expect(footprintSize('SOT-223')).toEqual({ w: 6.5, h: 3.5 });
    expect(footprintSize('SOIC-8')).toEqual({ w: 4.9, h: 3.9 });
    expect(footprintSize('DIP-16')).toEqual({ w: 19.3, h: 6.4 });
  });
  it('认不出的封装返回 undefined', () => {
    expect(footprintSize('BGA-256')).toBeUndefined();
    expect(footprintSize(undefined)).toBeUndefined();
  });
});

describe('outlineFromViewBox / alignBoardToOutline', () => {
  it('viewBox [minX, -maxY, w, h] → 板框外接框', () => {
    expect(outlineFromViewBox([8, -26, 20, 10])).toEqual({ x0: 8, yMin: 16, x1: 28, yMax: 26 });
  });

  const flat = altiumPosToBoard(CSV, 'MyBoard.csv');
  const mmBox: [number, number, number, number] = [8, -26, 20, 10];

  it('用板图外框重新定原点，器件挪到板框坐标系里', () => {
    const b = alignBoardToOutline(flat, mmBox)!;
    expect(b).not.toBeNull();
    expect(b.size).toEqual({ w: 20, h: 10 });
    expect(b.source.rawOrigin).toEqual([8, 26]);
    const c1 = b.components.find((c) => c.ref === 'C1')!;
    expect(c1).toMatchObject({ x: 2, y: 5.5 });
    expect(c1.bbox).toEqual([1.75, 5, 2.25, 6]);
    expect(b.components.find((c) => c.ref === 'U1')).toMatchObject({ x: 7, y: 4 });
    // 和直接带板框导入的结果一致
    const direct = altiumPosToBoard(CSV, 'MyBoard.csv', outlineFromViewBox(mmBox));
    expect(b.components).toEqual(direct.components);
  });

  it('Altium 用英寸导出 Gerber 时也能对上（viewBox 是英寸，×25.4）', () => {
    const inchBox: [number, number, number, number] = [8 / 25.4, -26 / 25.4, 20 / 25.4, 10 / 25.4];
    const b = alignBoardToOutline(flat, inchBox)!;
    expect(b).not.toBeNull();
    expect(b.size!.w).toBeCloseTo(20, 2);
    expect(b.size!.h).toBeCloseTo(10, 2);
    expect(b.components.find((c) => c.ref === 'C1')!.x).toBeCloseTo(2, 2);
    expect(b.components.find((c) => c.ref === 'C1')!.y).toBeCloseTo(5.5, 2);
    expect(b.components.find((c) => c.ref === 'U1')!.x).toBeCloseTo(7, 2);
  });

  it('坐标对不上（换了原点、不是同一块板）时返回 null', () => {
    expect(alignBoardToOutline(flat, [100, -200, 20, 10])).toBeNull();
    expect(alignBoardToOutline(flat, [8, -26, 2, 1])).toBeNull();
  });

  it('不是 CSV 导入的板子（没有 rawOrigin）不动', () => {
    const kicad = { ...flat, source: { tool: 'kicad' as const } } as Board;
    expect(alignBoardToOutline(kicad, mmBox)).toBeNull();
  });
});
