import { describe, expect, it } from 'vitest';
import { formatValue, packageFromFootprint, parseBoardValue, specFromMpn } from './parts';

const cases: [string, string, string, number | undefined][] = [
  // MPN, 期望值(formatValue), 封装, 电压
  ['0603WAF1002T5E', '10kΩ', '0603', undefined],
  ['0402WGF330JTCE', '33Ω', '0402', undefined],
  ['0805W8F0000T5E', '0Ω', '0805', undefined],
  ['0402WGF1000TCE', '100Ω', '0402', undefined],
  ['0402WGF1004TCE', '1MΩ', '0402', undefined],
  ['0603WAF5101T5E', '5.1kΩ', '0603', undefined],
  ['FRC0805J472 TS', '4.7kΩ', '0805', undefined],
  ['FRC0603F1002TS', '10kΩ', '0603', undefined],
  ['RC0603FR-0710KL', '10kΩ', '0603', undefined],
  ['CL10A106KP8NNNC', '10µF', '0603', 10],
  ['CL05B104KO5NNNC', '100nF', '0402', 16],
  ['CL21B105KBFNNNE', '1µF', '0805', 50],
  ['CL31A226KPHNNNE', '22µF', '1206', 10],
  ['CL10C150JB8NNNC', '15pF', '0603', 50],
  ['CL10A226MQ8NRNC', '22µF', '0603', 6.3],
  ['0402CG101J500NT', '100pF', '0402', 50],
  ['CSA0603X5R105K500JT', '1µF', '0603', 50],
  ['HGC0805R5106K500NSLJ', '10µF', '0805', 50],
  ['UMK107AB7105KA-T', '1µF', '0603', 50],
  ['MSASE168BB7225KTNA01', '2.2µF', '0603', 16],
  ['GRM188R61A106KE69D', '10µF', '0603', 10],
  ['BLM18PG121SN1D', '120Ω', '0603', undefined],
];

describe('specFromMpn', () => {
  for (const [mpn, val, pkg, volt] of cases) {
    it(mpn, () => {
      const s = specFromMpn(mpn);
      expect(s, mpn).toBeTruthy();
      expect(formatValue(s!)).toBe(val);
      expect(s!.package).toBe(pkg);
      if (volt !== undefined) expect(s!.voltage).toBe(volt);
    });
  }
  it('非阻容料号返回 undefined', () => {
    for (const m of ['PCM1808PWR', 'TLV62569DBVR', 'SS36', 'TYPE-C-31-M-12', 'ESP32-S3-WROOM-1-N8R2', '1N4148WS']) expect(specFromMpn(m), m).toBeUndefined();
  });
});

describe('板子值与封装', () => {
  it('parseBoardValue', () => {
    expect(parseBoardValue('2.2u / 10V', 'C')).toMatchObject({ value: 2.2e-6, voltage: 10 });
    expect(parseBoardValue('49.9k 1%', 'R')).toMatchObject({ value: 49900, tolerance: 1 });
    expect(parseBoardValue('22R', 'R')!.value).toBe(22);
    expect(parseBoardValue('4k7', 'R')!.value).toBeCloseTo(4700);
    expect(parseBoardValue('100n', 'C')!.value).toBeCloseTo(1e-7);
    expect(parseBoardValue('600R @ 100MHz', 'FB')!.value).toBe(600);
    expect(parseBoardValue('1µF', 'C')!.value).toBeCloseTo(1e-6);
    expect(parseBoardValue('USB-C 5V IN', 'C')).toBeUndefined();
  });
  it('packageFromFootprint', () => {
    expect(packageFromFootprint('Capacitor_SMD:C_0603_1608Metric')).toBe('0603');
    expect(packageFromFootprint('Resistor_SMD:R_0402_1005Metric')).toBe('0402');
    expect(packageFromFootprint('R0805')).toBe('0805');
    expect(packageFromFootprint('Capacitor_SMD:CP_Elec_6.3x7.7')).toBeUndefined();
  });
});
