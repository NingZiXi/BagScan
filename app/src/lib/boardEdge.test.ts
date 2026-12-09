// 各种“非典型”板子走一遍完整流程（转换 → 匹配 → 焊接分组），确保不崩、结果合理
import { describe, expect, it } from 'vitest';
import type { Bag } from '@schema/types';
import { jlcedaToBoard, type RawBoard } from './jlceda';
import { matchBoard } from './match';
import { solderGroups } from './solder';

type RawComp = RawBoard['comps'][number];
const comp = (designator: string, o: Partial<RawComp> = {}): RawComp => ({
  id: `id-${designator}-${Math.round((o.x ?? 0) * 7)}`,
  designator,
  layer: 1,
  x: 100,
  y: 100,
  rotation: 0,
  footprint: 'C0603',
  name: '={Value}',
  props: { Value: '100nF' },
  lcsc: 'C14663',
  bom: true,
  bbox: null,
  pins: [{ num: '1', x: 100, y: 100, rotation: 0, pad: ['RECT', 30, 30, 0], hole: null }],
  ...o,
});
const RECT = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, 'L', x1, y0, 'L', x1, y1, 'L', x0, y1, 'L', x0, y0];
const bag = (lcsc: string): Bag => ({ id: `b-${lcsc}`, photo: 'p', box: [0, 0, 1, 1], source: 'qr', lcsc, qty: 100 });
const run = (raw: RawBoard, bags: Bag[]) => {
  const board = jlcedaToBoard(raw);
  const ms = matchBoard(board, bags);
  return { board, ms, groups: solderGroups(ms, bags, []) };
};

describe('非典型板子', () => {
  it('没画板框：用器件外接框定原点，坐标不为负', () => {
    const { board, groups } = run({ name: 'A', outlines: [], comps: [comp('C1', { x: 500, y: 800 }), comp('C2', { x: 900, y: 300 })] }, [bag('C14663')]);
    expect(board.size).toBeUndefined();
    for (const c of board.components) expect(c.x! >= 0 && c.y! >= 0).toBe(true);
    expect(groups[0].comps.map((c) => c.ref).sort()).toEqual(['C1', 'C2']);
  });

  it('拼板：多个板框合起来算尺寸；重复的位号改成 U1、U1·2，进度互不影响', () => {
    const raw: RawBoard = {
      name: '拼板',
      outlines: [RECT(0, 0, 1000, 1000), RECT(1100, 0, 2100, 1000)],
      comps: [comp('U1', { x: 500, y: 500, lcsc: 'C1' }), comp('U1', { x: 1600, y: 500, lcsc: 'C1' }), comp('R1', { x: 200, y: 200, lcsc: 'C2' })],
    };
    const { board, groups } = run(raw, [bag('C1')]);
    expect(board.size!.w).toBeCloseTo(2100 * 0.0254, 2);
    const refs = board.components.map((c) => c.ref);
    expect(new Set(refs).size).toBe(refs.length);
    // 重复位号按器件 id 排先后（id-U1-11200 < id-U1-3500），和 EDA 返回的顺序无关
    expect(refs).toEqual(['U1·2', 'U1', 'R1']);
    // 两个 U1 都还认得出是同一种料
    expect(groups.find((g) => g.bag?.lcsc === 'C1')!.comps.map((c) => c.ref)).toEqual(['U1', 'U1·2']);
  });

  it('器件全在底面', () => {
    const { board } = run({ name: 'B', outlines: [RECT(0, 0, 1000, 1000)], comps: [comp('C1', { layer: 2, rotation: 90 }), comp('C2', { layer: 2 })] }, []);
    expect(board.components.every((c) => c.layer === 'bottom')).toBe(true);
  });

  it('全部不进 BOM：没有要焊的，也不崩', () => {
    const { board, ms, groups } = run({ name: 'C', outlines: [RECT(0, 0, 1000, 1000)], comps: [comp('C1', { bom: false }), comp('C2', { bom: false })] }, [bag('C14663')]);
    expect(board.components.every((c) => c.dnp)).toBe(true);
    expect(ms.every((m) => m.status === 'dnp')).toBe(true);
    expect(groups.filter((g) => g.comps.length && g.status === 'matched')).toEqual([]);
  });

  it('没有焊盘的位号（LOGO、测试点）和没有位号的图元', () => {
    const { board } = run({ name: 'D', outlines: [RECT(0, 0, 1000, 1000)], comps: [comp('LOGO1', { pins: [], lcsc: undefined, props: {}, bom: false }), comp('', {}), comp('C1')] }, []);
    expect(board.components.map((c) => c.ref)).toEqual(['LOGO1', 'C1']);
    expect(board.components[0].pads).toBeUndefined();
  });

  it('没有 C 编号也没有型号：留给值+封装匹配，不会误配', () => {
    const { ms } = run({ name: 'E', outlines: [RECT(0, 0, 1000, 1000)], comps: [comp('C1', { lcsc: undefined, mpn: undefined })] }, [bag('C99999')]);
    expect(ms[0].status).not.toBe('matched');
  });
});
