import { describe, expect, it } from 'vitest';
import { looksLikeGerber, normalizeGerberName } from './boardArt';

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

describe('normalizeGerberName', () => {
  it('Altium 的 .GM 板框改成 .GM1（tracespace 只认 GM1/GKO）', () => {
    expect(normalizeGerberName('PCB1.GM', ['PCB1.GM', 'PCB1.GTL'])).toBe('PCB1.GM1');
    // 已经有 GKO / GM1 时不动
    expect(normalizeGerberName('PCB1.GM', ['PCB1.GM', 'PCB1.GKO'])).toBe('PCB1.GM');
    expect(normalizeGerberName('PCB1.GM', ['PCB1.GM', 'PCB1.GM1'])).toBe('PCB1.GM');
    // 普通层不改名
    expect(normalizeGerberName('PCB1.GTL', ['PCB1.GTL', 'PCB1.GBL'])).toBe('PCB1.GTL');
  });
});
