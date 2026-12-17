import { describe, expect, it } from 'vitest';
import { parseNotes, percent, releasePage } from './update';

describe('update', () => {
  it('下载进度：总大小不知道时是 -1，不超过 100', () => {
    expect(percent({ status: 'downloading', got: 50, total: 200 })).toBe(25);
    expect(percent({ status: 'downloading', got: 50, total: 0 })).toBe(-1);
    expect(percent({ status: 'downloading', got: 300, total: 200 })).toBe(100);
  });
  it('发布页地址', () => {
    expect(releasePage('1.0.7')).toBe('https://github.com/NingZiXi/BagScan/releases/tag/v1.0.7');
  });
  it('更新内容 Markdown 拆成标题、段落、列表，去掉粗体、代码、链接标记', () => {
    const md = '### 新功能\n\n- **设置**：可以切换 `主题`\n- 看 [文档](https://x)\n  接着上一条\n\n修了几个问题。';
    expect(parseNotes(md)).toEqual([
      { kind: 'heading', text: '新功能' },
      { kind: 'list', items: ['设置：可以切换 主题', '看 文档 接着上一条'] },
      { kind: 'paragraph', text: '修了几个问题。' },
    ]);
  });
});
