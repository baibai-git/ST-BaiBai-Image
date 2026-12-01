import { describe, expect, it } from 'vitest';

import {
  detectImageMime,
  planV45PreciseRef,
  planV5PreciseRef,
  stripDataUrl,
  V45_PRECISE_REF_BUCKETS,
  V5_PRECISE_REF_BUCKETS,
} from '@/backends/preciseRefImage';

describe('V4.5 / V5 精准参考桶表不变量', () => {
  it('V4.5 有 3 档官方固定尺寸', () => {
    expect(V45_PRECISE_REF_BUCKETS).toEqual([
      [1024, 1536],
      [1536, 1024],
      [1472, 1472],
    ]);
  });

  it('V5 有 97 档 64px 对齐桶,面积均不超过 1024×1024 且宽/高比单调递增', () => {
    expect(V5_PRECISE_REF_BUCKETS).toHaveLength(97);
    let prevRatio = 0;
    for (const [w, h] of V5_PRECISE_REF_BUCKETS) {
      expect(w % 64).toBe(0);
      expect(h % 64).toBe(0);
      expect(w * h).toBeLessThanOrEqual(1024 * 1024);
      const ratio = w / h;
      expect(ratio).toBeGreaterThan(prevRatio);
      prevRatio = ratio;
    }
    expect(V5_PRECISE_REF_BUCKETS[0]).toEqual([256, 4096]);
    expect(V5_PRECISE_REF_BUCKETS[48]).toEqual([1024, 1024]);
    expect(V5_PRECISE_REF_BUCKETS[96]).toEqual([4096, 256]);
  });
});

describe('planV45PreciseRef', () => {
  it('按宽高比选最近一档并 contain 居中留黑边', () => {
    // 竖图 800×1200 (2:3) → 精确命中 1024×1536
    expect(planV45PreciseRef(800, 1200)).toEqual({
      canvasWidth: 1024,
      canvasHeight: 1536,
      drawWidth: 1024,
      drawHeight: 1536,
      offsetX: 0,
      offsetY: 0,
    });
    // 方图 1000×1000 → 命中 1472×1472
    expect(planV45PreciseRef(1000, 1000)).toEqual({
      canvasWidth: 1472,
      canvasHeight: 1472,
      drawWidth: 1472,
      drawHeight: 1472,
      offsetX: 0,
      offsetY: 0,
    });
    // 宽横图 1920×1080 (16:9 > 3:2) → 选 1536×1024,满宽缩放、上下黑边居中
    const wide = planV45PreciseRef(1920, 1080);
    expect(wide.canvasWidth).toBe(1536);
    expect(wide.canvasHeight).toBe(1024);
    expect(wide.drawWidth).toBe(1536);
    expect(wide.drawHeight).toBe(864);
    expect(wide.offsetX).toBe(0);
    expect(wide.offsetY).toBe(80);
  });
});

describe('planV5PreciseRef', () => {
  it('已命中桶尺寸时标记 unchanged', () => {
    expect(planV5PreciseRef(832, 1216)).toEqual({
      width: 832,
      height: 1216,
      resizeWidth: 832,
      resizeHeight: 1216,
      left: 0,
      top: 0,
      unchanged: true,
    });
    expect(planV5PreciseRef(1024, 1024).unchanged).toBe(true);
  });

  it('非桶尺寸按 log(w/h) 选最近桶并 cover 居中裁切', () => {
    // 1920×1080 (16:9 ≈ 1.7778) → log 最近桶是 1344×768 (1.75) 或 1408×704 (2.0); log(1.7778/1.75) << log(2/1.7778)
    const plan = planV5PreciseRef(1920, 1080);
    expect([plan.width, plan.height]).toEqual([1344, 768]);
    expect(plan.unchanged).toBe(false);
    // cover: 至少覆盖目标宽高
    expect(plan.resizeWidth).toBeGreaterThanOrEqual(plan.width);
    expect(plan.resizeHeight).toBeGreaterThanOrEqual(plan.height);
    expect(plan.resizeHeight).toBe(768);
    expect(plan.resizeWidth).toBe(1365);
    expect(plan.left).toBe(Math.floor((1365 - 1344) / 2));
    expect(plan.top).toBe(0);
  });

  it('极端纵横比夹到首尾桶而不崩溃', () => {
    expect(planV5PreciseRef(100, 10000)).toMatchObject({ width: 256, height: 4096, unchanged: false });
    expect(planV5PreciseRef(10000, 100)).toMatchObject({ width: 4096, height: 256, unchanged: false });
  });
});

describe('stripDataUrl / detectImageMime', () => {
  it('剥离 dataURL 前缀并识别常见图片魔数', () => {
    expect(stripDataUrl('data:image/png;base64,iVBORw0KGgoAAA')).toBe('iVBORw0KGgoAAA');
    expect(stripDataUrl('iVBORw0KGgoAAA')).toBe('iVBORw0KGgoAAA');
    expect(detectImageMime('iVBORw0KGgoAAA')).toBe('image/png');
    expect(detectImageMime('/9j/4AAQ')).toBe('image/jpeg');
    expect(detectImageMime('UklGRgAA')).toBe('image/webp');
    expect(detectImageMime('R0lGODlh')).toBe('image/gif');
  });
});
