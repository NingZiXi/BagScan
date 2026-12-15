import { afterEach, describe, expect, it, vi } from 'vitest';
import { EN } from '../i18n/en';
import { _setLangForTest, t } from './i18n';

describe('i18n', () => {
  afterEach(() => _setLangForTest('zh'));

  it('中文原样返回，填参数', () => {
    expect(t('已焊 {n} 个', { n: 3 })).toBe('已焊 3 个');
  });

  it('英文查表，查不到退回中文', () => {
    _setLangForTest('en');
    expect(t('切换语言')).toBe('Switch language');
    expect(t('这句没有翻译')).toBe('这句没有翻译');
  });

  it('英文单复数', () => {
    EN['测试 {n} 袋'] = '{n} bag||{n} bags';
    _setLangForTest('en');
    expect(t('测试 {n} 袋', { n: 1 })).toBe('1 bag');
    expect(t('测试 {n} 袋', { n: 4 })).toBe('4 bags');
    delete EN['测试 {n} 袋'];
  });

  it('英文里不能混进中文标点', () => {
    for (const [k, v] of Object.entries(EN)) expect(v, k).not.toMatch(/[一-鿿，。：；！？“”（）、]/);
  });

  it('单元测试里（没有页面）默认中文，不受系统语言影响（CI 上是英文）', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
    try {
      const m = await import('./i18n');
      expect(m.getLang()).toBe('zh');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
