import { describe, expect, it } from 'vitest';
import { compSpec } from './match';
import { jlcedaToBoard, polygonPoints, type RawBoard } from './jlceda';

// 取自嘉立创EDA 专业版 4.1.126 实测数据（单位 mil，Y 向上）
const OUTLINE = [157.4803, 0, 'ARC', -90, 0, 157.4803, 'L', 0, 5748.0315, 'ARC', -90, 157.4803, 5905.5118, 'L', 4000.63, 5905.5118, 'ARC', -90, 4040, 5866.1418, 'L', 4040, 5704.37, 'ARC', 90, 4079.37, 5665, 'L', 4808.63, 5665, 'ARC', 90, 4848, 5704.37, 'L', 4848, 5866.1418, 'ARC', -90, 4887.37, 5905.5118, 'L', 5748.0315, 5905.5118, 'ARC', -90, 5905.5118, 5748.0315, 'L', 5905.5118, 157.4803, 'ARC', -90, 5748.0315, 0, 'L', 157.4803, 0];

const RAW: RawBoard = {
  name: '测试板',
  outlines: [OUTLINE],
  comps: [
    {
      id: 'df37ae86be11f6c4', designator: 'C27', layer: 1, x: 3368.1102, y: 836.8121, rotation: -90, footprint: 'C0805', name: '={Value}',
      props: { Value: '100nF', Tolerance: '±10%', 'Voltage Rating': '50V' }, mpn: 'CC0805KRX7R9BB104', lcsc: 'C49678', bom: true,
      bbox: { minX: 3329.5352, minY: 756.5051, maxX: 3406.6852, maxY: 917.1191 },
      pins: [
        { num: '2', x: 3368.1, y: 797.4, rotation: -90, pad: ['RECT', 55.5, 53.1, 0], hole: null },
        { num: '1', x: 3368.1, y: 876.2, rotation: -90, pad: ['RECT', 55.5, 53.1, 0], hole: null },
      ],
    },
    {
      id: '508277767f42f287', designator: 'U3', layer: 1, x: 3198.8189, y: 977.3622, rotation: 180, footprint: 'SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL', name: '={Manufacturer Part}',
      props: {}, mpn: 'THVD1406DR', lcsc: 'C5215918', bom: true, bbox: { minX: 3096.3619, minY: 835.9262, maxX: 3315.0244, maxY: 1123.0377 },
      pins: [{ num: '5', x: 3123.8, y: 876.2, rotation: 180, pad: ['OVAL', 23.2, 80.5], hole: null }],
    },
    {
      id: '97afde58f8000372', designator: 'C31', layer: 2, x: 5114.1732, y: 2047.2441, rotation: 90, footprint: 'C0805', name: '={Value}',
      props: { Value: '100nF' }, mpn: 'CC0805KRX7R9BB104', lcsc: 'C49678', bom: true, bbox: null,
      pins: [{ num: '1', x: 5114.2, y: 2007.9, rotation: 90, pad: ['ELLIPSE', 86.6, 86.6], hole: ['ROUND', 39.4] }],
    },
    { id: 'x1', designator: 'R13', layer: 1, x: 100, y: 100, name: '10k', bom: false, pins: [] },
  ],
};

describe('polygonPoints', () => {
  it('圆角矩形板框：圆弧方向正确（角落圆心在板内）', () => {
    const pts = polygonPoints(OUTLINE);
    expect(pts[0]).toEqual([157.4803, 0]);
    // 第一段圆弧的中点应在左下角圆角上：圆心 (157.48,157.48)，半径 157.48，45° 方向往外
    const mid = pts.find((p) => p[0] < 100 && p[1] < 100)!;
    expect(Math.hypot(mid[0] - 157.4803, mid[1] - 157.4803)).toBeCloseTo(157.4803, 2);
    expect(pts[pts.length - 1]).toEqual([157.4803, 0]);
    // 所有点都在 0..5905 内
    expect(Math.min(...pts.map((p) => p[0]))).toBeGreaterThanOrEqual(-0.01);
    expect(Math.max(...pts.map((p) => p[1]))).toBeLessThanOrEqual(5905.52);
  });
});

describe('jlcedaToBoard', () => {
  const b = jlcedaToBoard(RAW);
  const c27 = b.components.find((c) => c.ref === 'C27')!;

  it('板子尺寸：150×150 mm，原点在左上', () => {
    expect(b.size!.w).toBeCloseTo(150, 1);
    expect(b.size!.h).toBeCloseTo(150, 1);
    expect(b.source.tool).toBe('jlceda');
  });
  it('坐标 mil → mm，Y 翻转', () => {
    expect(c27.x).toBeCloseTo(3368.1102 * 0.0254, 3);
    expect(c27.y).toBeCloseTo((5905.5118 - 836.8121) * 0.0254, 2);
    expect(c27.layer).toBe('top');
    expect(c27.uid).toBe('df37ae86be11f6c4');
    // 外接框 y0 < y1（翻转后上下对调）
    expect(c27.bbox![1]).toBeLessThan(c27.bbox![3]);
    expect(c27.bbox![1]).toBeCloseTo((5905.5118 - 917.1191) * 0.0254, 2);
  });
  it('焊盘尺寸与形状', () => {
    expect(c27.pads![0]).toMatchObject({ num: '2', w: 1.41, h: 1.349, rotation: -90, shape: 'rect' });
    const u3 = b.components.find((c) => c.ref === 'U3')!;
    expect(u3.pads![0].shape).toBe('oval');
    expect(u3.smd).toBe(true);
    const c31 = b.components.find((c) => c.ref === 'C31')!;
    expect(c31.layer).toBe('bottom');
    expect(c31.pads![0].shape).toBe('circle');
    expect(c31.smd).toBe(false);
  });
  it('值带上耐压和精度，能解析出规格；没有 Value 用名称；不进 BOM 的算 DNP', () => {
    expect(c27.value).toBe('100nF / 50V ±10%');
    const s = compSpec(c27)!;
    expect(s.value).toBeCloseTo(100e-9, 15);
    expect(s.package).toBe('0805');
    expect(s.voltage).toBe(50);
    expect(b.components.find((c) => c.ref === 'U3')!.value).toBeUndefined();
    const r13 = b.components.find((c) => c.ref === 'R13')!;
    expect(r13.value).toBe('10k');
    expect(r13.dnp).toBe(true);
  });
});
