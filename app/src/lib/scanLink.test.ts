import { describe, expect, it } from 'vitest';
import { backWithScan, isLanUrl, readBackScan, readScanParams, scanPageUrl } from './scanLink';

describe('扫码页和手机页面的约定', () => {
  it('只认局域网 http 地址', () => {
    for (const u of ['http://192.168.1.5:5190/?m=k', 'http://10.0.0.2/', 'http://172.20.10.2:5191/', 'http://169.254.1.1/', 'http://localhost:5186/']) expect(isLanUrl(u), u).toBe(true);
    for (const u of ['https://192.168.1.5/', 'http://172.32.0.1/', 'http://8.8.8.8/', 'http://192.168.1.5.evil.com/', 'http://192.168.1.5@evil.com/', 'javascript:alert(1)', '//evil.com', ''])
      expect(isLanUrl(u), u).toBe(false);
  });
  it('参数来回一致，口令只在 # 后面', () => {
    const back = 'http://192.168.1.5:5190/?m=a%26b';
    const u = new URL(scanPageUrl('https://x.io/scan/', { back: `${back}#old`, lang: 'en', nav: true }));
    expect(u.search).toBe('');
    expect(readScanParams(u.hash)).toEqual({ back, lang: 'en', nav: true });
    expect(readScanParams('#b=https%3A%2F%2Fevil.com')).toBeNull();
    expect(readScanParams('')).toBeNull();
  });
  it('带着扫到的内容跳回去', () => {
    const text = '{bs:1,val:%E6%8E%92 1#2,pc:C1}';
    expect(readBackScan(new URL(backWithScan('http://10.0.0.2/?m=k', text)).hash)).toBe(text);
    expect(readBackScan('#x')).toBeNull();
  });
});
