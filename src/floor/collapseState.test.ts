import { describe, expect, it } from 'vitest';

import { isCollapsed, remapCollapsedSeqs, setCollapsed } from '@/floor/collapseState';

describe('collapseState', () => {
  it('未手动设置的槽位回落到默认值', () => {
    expect(isCollapsed('c|1|0|0', false)).toBe(false);
    expect(isCollapsed('c|1|0|0', true)).toBe(true);
  });

  it('手动设置后覆盖默认值', () => {
    setCollapsed('c|2|0|1', true);
    expect(isCollapsed('c|2|0|1', false)).toBe(true);

    setCollapsed('c|3|0|0', false);
    expect(isCollapsed('c|3|0|0', true)).toBe(false);
  });

  it('不同槽位互不影响', () => {
    setCollapsed('c|4|0|0', true);
    expect(isCollapsed('c|4|0|1', false)).toBe(false);
    // swipeId 是 key 的一部分:切 swipe 是另一个槽位
    expect(isCollapsed('c|4|1|0', false)).toBe(false);
  });

  it('remapCollapsedSeqs 跟着插入平移,只动本楼本 swipe', () => {
    setCollapsed('m|5|0|0', true);
    setCollapsed('m|5|0|1', true);
    setCollapsed('m|5|0|3', false);
    setCollapsed('m|5|1|1', true);
    setCollapsed('m|50|0|1', true);
    // 旧 0 → 1,旧 1 → 2(最前面插了一张),旧 3 超出映射 → 3 + 1
    remapCollapsedSeqs('m|5|0|', [1, 2], 1);

    expect(isCollapsed('m|5|0|0', false)).toBe(false);
    expect(isCollapsed('m|5|0|1', false)).toBe(true);
    expect(isCollapsed('m|5|0|2', false)).toBe(true);
    expect(isCollapsed('m|5|0|4', true)).toBe(false);
    expect(isCollapsed('m|5|1|1', false)).toBe(true);
    // 前缀带尾部分隔符:第 50 楼不会被当成第 5 楼
    expect(isCollapsed('m|50|0|1', false)).toBe(true);
    expect(isCollapsed('m|50|0|2', false)).toBe(false);
  });
});
