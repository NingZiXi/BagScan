import { describe, expect, it } from 'vitest';
import type { Inventory, QrMark } from '@schema/types';
import { apply, fitAffine, fitHomography, invert, rotation, transformBox, uprightTurns, type Mat3, type Pt } from './geometry';
import { planStitch, suggestStitch } from './stitch';
import { dropUnread, isUnreadBox, pruneUnread, replacePhotos } from './photoOps';

const close = (a: Pt, b: Pt, eps = 1e-3) => {
  expect(a[0]).toBeCloseTo(b[0], -Math.log10(eps));
  expect(a[1]).toBeCloseTo(b[1], -Math.log10(eps));
};

/** 以 (cx,cy) 为中心、边长 s、文字方向角 deg 的二维码四角 */
function qr(text: string, cx: number, cy: number, deg = 0, s = 60): QrMark {
  const a = (deg * Math.PI) / 180;
  const ux: Pt = [Math.cos(a), Math.sin(a)];
  const uy: Pt = [-Math.sin(a), Math.cos(a)];
  const h = s / 2;
  const pt = (i: number, j: number): [number, number] => [cx + ux[0] * h * i + uy[0] * h * j, cy + ux[1] * h * i + uy[1] * h * j];
  return { text, corners: [pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1)] };
}

describe('geometry', () => {
  const H: Mat3 = [1.1, 0.05, 30, -0.04, 0.95, -12, 1e-5, -2e-5, 1];
  const src: Pt[] = [[0, 0], [1000, 0], [1000, 800], [0, 800], [400, 300], [700, 650], [150, 500], [880, 120]];
  it('fitHomography 还原已知单应', () => {
    const M = fitHomography(src, src.map((p) => apply(H, p)));
    for (const p of src) close(apply(M, p), apply(H, p));
  });
  it('fitAffine 还原已知仿射', () => {
    const A: Mat3 = [0.9, -0.2, 50, 0.2, 0.9, 10, 0, 0, 1];
    const M = fitAffine(src, src.map((p) => apply(A, p)));
    for (const p of src) close(apply(M, p), apply(A, p));
  });
  it('rotation：顺时针 90° 时左上角到右上角', () => {
    const r = rotation(1, 400, 300);
    expect([r.width, r.height]).toEqual([300, 400]);
    close(apply(r.M, [0, 0]), [300, 0]);
    close(apply(r.M, [400, 300]), [0, 400]);
    close(apply(rotation(3, 300, 400).M, apply(r.M, [123, 45])), [123, 45]); // 转回去用转后的尺寸
  });
  it('uprightTurns 按二维码方向投票', () => {
    expect(uprightTurns([qr('a', 0, 0, 2), qr('b', 0, 0, -5)])).toBe(0);
    expect(uprightTurns([qr('a', 0, 0, 88), qr('b', 0, 0, 95), qr('c', 0, 0, 0)])).toBe(3); // 文字朝下 → 逆时针转
    expect(uprightTurns([qr('a', 0, 0, -92)])).toBe(1);
    expect(uprightTurns([qr('a', 0, 0, 179)])).toBe(2);
  });
  it('transformBox 取外接框', () => {
    expect(transformBox(rotation(1, 400, 300).M, [10, 20, 50, 40])).toEqual([260, 10, 280, 50]);
  });
});

describe('planStitch', () => {
  // 场景：桌面坐标系里有 6 个标签。照片 A 正着拍左半边；照片 B 倒着（180°）拍右半边，和 A 共享 3 个标签。
  const world = [qr('L1', 200, 300), qr('L2', 500, 600), qr('S1', 800, 250), qr('S2', 900, 650), qr('S3', 850, 450), qr('R1', 1400, 500)];
  const A2W: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // A 坐标 = 桌面坐标，A 1000×800
  const B2W: Mat3 = [-1, 0, 1600, 0, -1, 800, 0, 0, 1]; // B 转了 180°，覆盖桌面 x 600~1600
  const view = (M: Mat3, names: string[]) =>
    world.filter((c) => names.includes(c.text)).map((c) => {
      const t = c.corners.map((p) => apply(invert(M), p) as [number, number]);
      return { text: c.text, corners: t };
    });
  const A = { id: 'A', name: 'A', width: 1000, height: 800, codes: view(A2W, ['L1', 'L2', 'S1', 'S2', 'S3']) };
  const B = { id: 'B', name: 'B', width: 1000, height: 800, codes: view(B2W, ['S1', 'S2', 'S3', 'R1']) };

  it('共同二维码配准后，同一个点落到全景同一位置，整体是正的', () => {
    const plan = planStitch([A, B]);
    expect(plan.links).toHaveLength(1);
    expect(plan.links[0].rms).toBeLessThan(0.01);
    // 桌面上任意一点经 A、B 两条路径映射应一致
    const w: Pt = [700, 400];
    close(apply(plan.transforms.A, apply(invert(A2W), w)), apply(plan.transforms.B, apply(invert(B2W), w)), 1e-2);
    // 全景尺寸 = 桌面 1600×800
    expect(plan.width).toBe(1600);
    expect(plan.height).toBe(800);
    // 转正后 R1 二维码的文字方向朝右
    const r1 = B.codes.find((c) => c.text === 'R1')!.corners.map((p) => apply(plan.transforms.B, p));
    expect(r1[1][0] - r1[0][0]).toBeGreaterThan(0);
  });

  it('超过像素上限时整体缩小', () => {
    const plan = planStitch([A, B], 1600 * 800 / 4);
    expect(plan.scale).toBeCloseTo(0.5, 3);
    expect(plan.width).toBe(800);
  });

  it('没有共同二维码的照片报错', () => {
    const C = { id: 'C', name: '小批', width: 500, height: 500, codes: [qr('X', 100, 100)] };
    expect(() => planStitch([A, B, C])).toThrow(/小批/);
  });
});

describe('suggestStitch', () => {
  const ph = (id: string, texts: string[]) => ({ id, width: 400, height: 300, codes: texts.map((t, i) => qr(t, 40 + i * 70, 100)) });

  it('有 2 袋以上相同的照片连成一组，链式相连的也算一组', () => {
    const g = suggestStitch([ph('a', ['x', 'y']), ph('c', ['k1', 'k2', 'k3']), ph('d', ['k2', 'k3', 'm1', 'm2']), ph('e', ['m1', 'm2'])]);
    expect(g).toEqual([['c', 'd', 'e']]);
  });

  it('只有 1 袋相同、没有二维码位置的照片都不建议拼', () => {
    expect(suggestStitch([ph('a', ['x', 'y']), ph('b', ['y', 'z'])])).toEqual([]);
    expect(suggestStitch([ph('a', ['x', 'y']), { id: 'old', width: 400, height: 300 }])).toEqual([]);
  });

  it('两张不同桌面各自成组', () => {
    const g = suggestStitch([ph('a', ['p', 'q']), ph('b', ['p', 'q']), ph('c', ['s', 't']), ph('d', ['s', 't'])]);
    expect(g).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
});

describe('replacePhotos', () => {
  it('料袋改挂到新照片、框换算，新照片放在原位置，二维码去重', () => {
    const inv: Inventory = {
      format: 'bagscan.inventory',
      version: 1,
      photos: [
        { id: 'X', width: 100, height: 100 },
        { id: 'A', width: 400, height: 300, codes: [qr('k', 50, 50)] },
        { id: 'B', width: 400, height: 300, codes: [qr('k', 60, 60)] },
      ],
      bags: [
        { id: 'b1', photo: 'A', box: [10, 20, 50, 40], source: 'qr' },
        { id: 'b2', photo: 'X', box: [0, 0, 5, 5], source: 'qr' },
      ],
    };
    const R = rotation(1, 400, 300).M;
    const out = replacePhotos(inv, { A: R, B: R }, { id: 'P', width: 300, height: 400 });
    expect(out.photos.map((p) => p.id)).toEqual(['X', 'P']);
    expect(out.photos[1].codes).toHaveLength(1);
    expect(out.bags[0]).toMatchObject({ photo: 'P', box: [260, 10, 280, 50] });
    expect(out.bags[1]).toMatchObject({ photo: 'X', box: [0, 0, 5, 5] });
  });
});

describe('pruneUnread', () => {
  it('补录了料袋的位置不再标“未读出”，重复框只留一个', () => {
    const inv: Inventory = {
      format: 'bagscan.inventory',
      version: 1,
      photos: [{ id: 'A', width: 1000, height: 1000, unread: [[100, 100, 200, 200], [500, 500, 600, 600], [510, 505, 590, 600]] }],
      bags: [{ id: 'm1', photo: 'A', box: [120, 110, 190, 210], source: 'manual' }],
    };
    expect(pruneUnread(inv).photos[0].unread).toEqual([[500, 500, 600, 600]]);
    const clean = pruneUnread(pruneUnread(inv));
    expect(pruneUnread(clean)).toBe(clean); // 没变化时返回原对象
  });
});

describe('dropUnread', () => {
  const inv: Inventory = {
    format: 'bagscan.inventory',
    version: 1,
    photos: [
      { id: 'A', width: 1000, height: 1000, unread: [[100, 100, 200, 200], [500, 500, 600, 600]] },
      { id: 'B', width: 1000, height: 1000, unread: [[100, 100, 200, 200]] },
    ],
    bags: [],
  };
  it('只删这张照片上坐标完全一致的那个框', () => {
    expect(isUnreadBox(inv, 'A', [500, 500, 600, 600])).toBe(true);
    const out = dropUnread(inv, 'A', [100, 100, 200, 200]);
    expect(out.photos[0].unread).toEqual([[500, 500, 600, 600]]);
    expect(out.photos[1].unread).toEqual([[100, 100, 200, 200]]);
  });
  it('不是未读框（比如重新框选过）就不动', () => {
    expect(isUnreadBox(inv, 'A', [100, 100, 201, 200])).toBe(false);
    expect(dropUnread(inv, 'A', [100, 100, 201, 200])).toBe(inv);
  });
});
