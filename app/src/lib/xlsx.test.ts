import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { makeXlsx } from './xlsx';

describe('makeXlsx', () => {
  it('生成有效的 xlsx 结构，表头“内容”+ 每行一个二维码内容，特殊字符转义', () => {
    const rows = [['内容'], ['{bs:1,pdi:bs-abc,val:100nF & <x>,qty:2}'], ['{bs:1,val:10k}']];
    const zip = unzipSync(makeXlsx(rows));
    expect(Object.keys(zip).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'].sort());
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">内容</t></is></c>');
    expect(sheet).toContain('{bs:1,pdi:bs-abc,val:100nF &amp; &lt;x&gt;,qty:2}');
    expect(sheet).toContain('{bs:1,val:10k}');
    expect(sheet).toMatch(/<row r="1">.*<\/row><row r="2">.*<\/row><row r="3">/);
    expect(strFromU8(zip['xl/workbook.xml'])).toContain('<sheet name="Sheet1" sheetId="1" r:id="rId1"/>');
  });

  it('多列时列号从 A 到 Z 再到 AA', () => {
    const rows = [Array.from({ length: 27 }, (_, i) => `c${i}`)];
    const sheet = strFromU8(unzipSync(makeXlsx(rows))['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="Z1"');
    expect(sheet).toContain('<c r="AA1"');
  });
});
