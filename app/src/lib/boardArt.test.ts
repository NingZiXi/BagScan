import { describe, expect, it } from 'vitest';
import { looksLikeGerber } from './boardArt';

describe('looksLikeGerber', () => {
  it('认出 Gerber 和 Excellon', () => {
    expect(looksLikeGerber('G04 EasyEDA Pro*\n%FSLAX45Y45*%\n%MOMM*%')).toBe(true);
    expect(looksLikeGerber('%TF.GenerationSoftware,KiCad*%\n%FSLAX46Y46*%')).toBe(true);
    expect(looksLikeGerber('M48\n;DRILL file\nMETRIC,TZ')).toBe(true);
  });
  it('排除说明文件', () => {
    expect(looksLikeGerber('PCB下单必读：请勿修改文件名')).toBe(false);
    expect(looksLikeGerber('{"lengthUnit":"mil"}')).toBe(false);
  });
});
