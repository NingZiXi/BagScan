import { describe, expect, it } from 'vitest';
import { fitBoardToArt } from './artFit';
import { jlcedaToBoard, type RawBoard } from './jlceda';

type RawComp = RawBoard['comps'][number];
const comp = (designator: string, x: number, y: number): RawComp => ({
  id: `id-${designator}`,
  designator,
  layer: 1,
  x,
  y,
  rotation: 0,
  footprint: 'C0603',
  name: '={Value}',
  props: { Value: '100nF' },
  bom: true,
  bbox: { minX: x - 20, minY: y - 10, maxX: x + 20, maxY: y + 10 },
  pins: [{ num: '1', x: x - 15, y, rotation: 0, pad: ['RECT', 20, 20, 0], hole: null }],
});
// 100mm × 100mm 的板子，左下角在 (3000, 3000) mil
const BOARD = [3000, 3000, 'L', 6937.0079, 3000, 'L', 6937.0079, 6937.0079, 'L', 3000, 6937.0079, 'L', 3000, 3000];
// 板框层上一条折线（issue #1：隔离带画在了板框层上），在板子中间偏右
const ZIGZAG = [5052.9594, 6942.0079, 'L', 5052.9594, 6137.0406, 'L', 5775, 4920, 'L', 4660, 3543.308];
const comps = [comp('R1', 3200, 6700), comp('C1', 6700, 3200), comp('U1', 5000, 5000), comp('J1', 3300, 3300)];
// 嘉立创导出的 Gerber：绝对坐标（mm，Y 向上），viewBox 的 y 是 -上边
const ART = { viewBox: [76.2, -176.2, 100, 100] as [number, number, number, number] };

describe('板框和 Gerber 对不上时按 Gerber 改正（issue #1）', () => {
  it('只读到板框层上的一条内部折线：改成 Gerber 板框，器件坐标和读对板框时一样', () => {
    const right = jlcedaToBoard({ name: 'P', outlines: [BOARD], comps });
    const wrong = jlcedaToBoard({ name: 'P', outlines: [ZIGZAG], comps });
    expect(wrong.size!.w).toBeLessThan(30);
    const fixed = fitBoardToArt(wrong, ART)!;
    expect(fixed).not.toBeNull();
    expect(fixed.size).toEqual({ w: 100, h: 100 });
    for (const c of fixed.components) {
      const r = right.components.find((x) => x.ref === c.ref)!;
      expect(c.x).toBeCloseTo(r.x, 2);
      expect(c.y).toBeCloseTo(r.y, 2);
      expect(c.pads![0].x).toBeCloseTo(r.pads![0].x, 2);
      expect(c.bbox![1]).toBeCloseTo(r.bbox![1], 2);
    }
    expect(fixed.source.origin![0]).toBeCloseTo(76.2, 2);
    expect(fixed.source.origin![1]).toBeCloseTo(176.2, 2);
    // 改正后的板子再核对一次就不用改了
    expect(fitBoardToArt(fixed, ART)).toBeNull();
  });

  it('有 Gerber 板框线时用它当板框（Gerber 坐标 → 板子坐标）', () => {
    const wrong = jlcedaToBoard({ name: 'P', outlines: [ZIGZAG], comps });
    const edges: [number, number][][] = [
      [
        [76.2, 76.2],
        [176.2, 76.2],
        [176.2, 176.2],
        [76.2, 176.2],
        [76.2, 76.2],
      ],
    ];
    const fixed = fitBoardToArt(wrong, { ...ART, geometry: { edges } })!;
    // Y 翻过来：Gerber 的左下角是板子坐标的 (0, 100)
    expect(fixed.outline).toEqual([
      [
        [0, 100],
        [100, 100],
        [100, 0],
        [0, 0],
        [0, 100],
      ],
    ]);
  });

  it('板框读对了：不改', () => {
    expect(fitBoardToArt(jlcedaToBoard({ name: 'P', outlines: [BOARD], comps }), ART)).toBeNull();
  });

  it('没有原点信息（旧数据、KiCad、生产文件）：不改', () => {
    const b = jlcedaToBoard({ name: 'P', outlines: [ZIGZAG], comps });
    delete b.source.origin;
    expect(fitBoardToArt(b, ART)).toBeNull();
  });

  it('器件大多不在 Gerber 板框里（板图不是这块板的）：不敢改', () => {
    const b = jlcedaToBoard({ name: 'P', outlines: [ZIGZAG], comps });
    expect(fitBoardToArt(b, { viewBox: [500, -600, 50, 50] })).toBeNull();
  });
});
