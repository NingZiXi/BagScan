import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { buildBackup, describeBackup, parseBackup } from './backup';

describe('backup', () => {
  it('JSON、照片、3D 模型里的类型化数组都能原样恢复', async () => {
    const pos = new Float32Array([1.5, -2, 3.25]);
    const col = new Uint8Array([1, 2, 3, 255]);
    const items: [string, unknown][] = [
      ['inventory', { format: 'bagscan.inventory', bags: [{ id: 'b1' }], photos: [{ id: 'p1' }] }],
      ['board', { name: '主控板/v0.2', components: [] }],
      ['photo:p1', new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' })],
      ['boardArt', { top: '<svg/>', model: { top: { pos, col }, bottom: { pos: new Float32Array(0), col: new Uint8Array(0) }, boardTop: 1.6, boardBottom: 0 } }],
      ['progress:主控板/v0.2', { soldered: ['R1'], picked: [], matches: [] }],
    ];
    const back = parseBackup(await buildBackup(items));
    expect(back.map(([k]) => k)).toEqual(items.map(([k]) => k));
    expect(back[0][1]).toEqual(items[0][1]);
    const photo = back[2][1] as Blob;
    expect(photo.type).toBe('image/jpeg');
    expect([...new Uint8Array(await photo.arrayBuffer())]).toEqual([9, 8, 7]);
    const model = (back[3][1] as { model: { top: { pos: Float32Array; col: Uint8Array } } }).model;
    expect(model.top.pos).toBeInstanceOf(Float32Array);
    expect([...model.top.pos]).toEqual([1.5, -2, 3.25]);
    expect([...model.top.col]).toEqual([1, 2, 3, 255]);
    expect(back[4][1]).toEqual({ soldered: ['R1'], picked: [], matches: [] });
    expect(describeBackup(back)).toEqual({ bags: 1, photos: 1, board: '主控板/v0.2' });
  });

  it('不是备份文件时给出看得懂的错误', () => {
    expect(() => parseBackup(new Uint8Array([1, 2, 3]))).toThrow('不是 BagScan 备份文件');
    expect(() => parseBackup(zipSync({ 'a.txt': strToU8('x') }))).toThrow('缺少 manifest.json');
  });
});
