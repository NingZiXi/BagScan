import { describe, expect, it } from 'vitest';
import { uniqueRefs } from './refs';

describe('uniqueRefs', () => {
  it('按 key 编号：读取顺序变了，U1 和 U1·2 也不对调；输出保持原顺序', () => {
    const a = [{ ref: 'U1', uid: 'b' }, { ref: 'R1', uid: 'x' }, { ref: 'U1', uid: 'a' }];
    const key = (c: { uid: string }) => c.uid;
    expect(uniqueRefs(a, key).map((c) => `${c.ref}=${c.uid}`)).toEqual(['U1·2=b', 'R1=x', 'U1=a']);
    expect(uniqueRefs([...a].reverse(), key).map((c) => `${c.ref}=${c.uid}`)).toEqual(['U1=a', 'R1=x', 'U1·2=b']);
  });

  it('不给 key 按读取顺序；避开本来就叫 U1·2 的位号', () => {
    expect(uniqueRefs([{ ref: 'U1' }, { ref: 'U1·2' }, { ref: 'U1' }]).map((c) => c.ref)).toEqual(['U1', 'U1·2', 'U1·3']);
  });
});
