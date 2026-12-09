import { describe, expect, it } from 'vitest';
import { HELPER_MIN, helperOutdated, verLess, type LanInfo } from './lan';

const at = (base: string, version?: string): LanInfo => ({ base, key: 'k', port: 5190, ips: [], diag: version ? { version, firewall: 'ok', networks: [] } : undefined });

describe('助手版本检查', () => {
  it('按 x.y.z 逐段比较', () => {
    expect(verLess('0.13.0', '0.14.0')).toBe(true);
    expect(verLess('0.9.9', '0.14.0')).toBe(true);
    expect(verLess('0.14.0', '0.14.0')).toBe(false);
    expect(verLess('0.14.1', '0.14.0')).toBe(false);
    expect(verLess('1.0.0', '0.14.0')).toBe(false);
  });
  it('旧助手提示更新，新的和开发服务器不提示', () => {
    expect(helperOutdated(at('http://localhost:5190', '0.13.0'))).toBe('0.13.0');
    expect(helperOutdated(at('http://localhost:5190'))).toBe('旧版');
    expect(helperOutdated(at('http://localhost:5190', HELPER_MIN))).toBeNull();
    expect(helperOutdated(at(''))).toBeNull();
    expect(helperOutdated(null)).toBeNull();
  });
});
