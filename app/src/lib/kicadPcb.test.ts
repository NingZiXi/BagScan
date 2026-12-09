import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kicadPcbToBoard } from './kicadPcb';

// 真实板子与 KiCad pcbnew 导出的标准答案（_local/ 不进仓库，没有就跳过）
const DIR = new URL('../../../_local/test-boards/', import.meta.url);
const pcb = new URL('soundjoy_rev_a.kicad_pcb', DIR);
const truthFile = new URL('truth.json', DIR);
const have = existsSync(pcb) && existsSync(truthFile);

describe.skipIf(!have)('kicadPcbToBoard（SoundJoy 板对照 pcbnew）', () => {
  const board = have ? kicadPcbToBoard(readFileSync(pcb, 'utf8'), 'soundjoy_rev_a.kicad_pcb') : null!;
  const truth = have ? JSON.parse(readFileSync(truthFile, 'utf8')) : null;

  it('封装数量、板子尺寸', () => {
    expect(board.components).toHaveLength(Object.keys(truth.fps).length);
    expect(board.size!.w).toBeCloseTo(50, 1);
    expect(board.size!.h).toBeCloseTo(24, 1);
  });

  it('每个封装的层、角度、焊盘相对位置与 pcbnew 一致', () => {
    for (const c of board.components) {
      const t = truth.fps[c.ref];
      expect(t, c.ref).toBeTruthy();
      expect(c.layer, c.ref).toBe(t.layer);
      const tp = Object.values(t.pads) as [number, number][];
      expect(c.pads!.length, c.ref).toBe(tp.length);
      c.pads!.forEach((p, i) => {
        // 两边原点可能差板框线宽的一半，比较相对封装中心的偏移
        expect(p.x - c.x, `${c.ref} pad ${p.num} x`).toBeCloseTo(tp[i][0] - t.x, 2);
        expect(p.y - c.y, `${c.ref} pad ${p.num} y`).toBeCloseTo(tp[i][1] - t.y, 2);
      });
    }
  });

  it('读出 LCSC / MPN 字段和值', () => {
    const j2 = board.components.find((c) => c.ref === 'J2')!;
    expect(j2.lcsc).toBe('C456018');
    expect(j2.mpn).toBe('AF 90 WJDG');
    expect(board.components.find((c) => c.ref === 'R10')!.value).toBe('15k');
    expect(board.components.find((c) => c.ref === 'U5')!.mpn).toBe('PCM1808PWR');
  });

  it('包围盒包住所有焊盘', () => {
    for (const c of board.components) {
      const [x0, y0, x1, y1] = c.bbox!;
      for (const p of c.pads!) {
        expect(p.x, c.ref).toBeGreaterThanOrEqual(x0 - 0.01);
        expect(p.x, c.ref).toBeLessThanOrEqual(x1 + 0.01);
        expect(p.y, c.ref).toBeGreaterThanOrEqual(y0 - 0.01);
        expect(p.y, c.ref).toBeLessThanOrEqual(y1 + 0.01);
      }
    }
  });
});
