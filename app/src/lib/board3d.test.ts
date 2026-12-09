import { describe, expect, it } from 'vitest';
import { parseMtl, parseObj, prepareModel } from './board3d';

// 10×10 板子（顶面 z=0，底面 z=-1.6），顶面一个立方体器件，底面一个三角形器件
const OBJ = `mtllib a.mtl
usemtl board
v 0 0 0
v 10 0 0
v 10 10 0
v 0 10 0
f 1 2 3 4
v 0 0 -1.6
v 10 0 -1.6
v 10 10 -1.6
v 0 10 -1.6
f 5 6 7 8
usemtl part
v 2 2 0
v 4 2 0
v 4 4 1
f 9 10 11
v 6 6 -1.6
v 8 6 -1.6
v 8 8 -2.5
f 12 13 14
`;

describe('board3d', () => {
  it('解析 OBJ、按材质上色，分出两面器件', () => {
    const mesh = parseObj(OBJ, parseMtl('newmtl board\nKd 0 0.5 0\nnewmtl part\nKd 1 0 0\n'));
    expect(mesh.pos.length / 9).toBe(6); // 两个四边形拆成 4 个三角形 + 2 个器件三角形
    const m = prepareModel(mesh);
    expect(m.boardTop).toBe(0);
    expect(m.boardBottom).toBe(-1.6);
    expect(m.top.pos.length / 9).toBe(1);
    expect(m.bottom.pos.length / 9).toBe(1);
    expect([...m.top.col.slice(0, 3)]).toEqual([255, 0, 0]);
  });
});
