/**
 * NovelAI 精准参考(Precise Reference)的参考图预处理:
 * - V4.5: contain 等比缩放 + 黑边居中填充到 3 个固定画布之一 (1024×1536 / 1536×1024 / 1472×1472),
 *   输出不透明 PNG base64(对应官方 resizeCharacterReferences)。
 * - V5:   cover 等比缩放 + 居中裁切到官方 97 个 64px 对齐桶(面积 ≤ 1024²) 中 log(w/h) 最近的一档,
 *   保留透明通道;原图尺寸已命中桶且已是 PNG 时原样复用(对应官方 bucketCharacterReferences, module 589161)。
 *
 * 算法与数值表完全对齐 novelai.net/image 现网前端,保证与官方网页出图一致。
 * 几何规划函数(planV45PreciseRef / planV5PreciseRef)保持纯函数,便于单元测试锁定。
 */

/** V4.5 官方 3 档画布 [width, height]。 */
export const V45_PRECISE_REF_BUCKETS: ReadonlyArray<readonly [number, number]> = [
  [1024, 1536],
  [1536, 1024],
  [1472, 1472],
];

/** V5 官方 97 档 64px 对齐桶 [width, height](面积均 ≤ 1024×1024)。 */
export const V5_PRECISE_REF_BUCKETS: ReadonlyArray<readonly [number, number]> = [
  [256, 4096],
  [256, 4032],
  [256, 3968],
  [256, 3904],
  [256, 3840],
  [256, 3776],
  [256, 3712],
  [256, 3648],
  [256, 3584],
  [256, 3520],
  [256, 3456],
  [256, 3392],
  [256, 3328],
  [320, 3264],
  [320, 3200],
  [320, 3136],
  [320, 3072],
  [320, 3008],
  [320, 2944],
  [320, 2880],
  [320, 2816],
  [320, 2752],
  [384, 2688],
  [384, 2624],
  [384, 2560],
  [384, 2496],
  [384, 2432],
  [384, 2368],
  [448, 2304],
  [448, 2240],
  [448, 2176],
  [448, 2112],
  [512, 2048],
  [512, 1984],
  [512, 1920],
  [512, 1856],
  [576, 1792],
  [576, 1728],
  [576, 1664],
  [640, 1600],
  [640, 1536],
  [704, 1472],
  [704, 1408],
  [768, 1344],
  [768, 1280],
  [832, 1216],
  [896, 1152],
  [960, 1088],
  [1024, 1024],
  [1088, 960],
  [1152, 896],
  [1216, 832],
  [1280, 768],
  [1344, 768],
  [1408, 704],
  [1472, 704],
  [1536, 640],
  [1600, 640],
  [1664, 576],
  [1728, 576],
  [1792, 576],
  [1856, 512],
  [1920, 512],
  [1984, 512],
  [2048, 512],
  [2112, 448],
  [2176, 448],
  [2240, 448],
  [2304, 448],
  [2368, 384],
  [2432, 384],
  [2496, 384],
  [2560, 384],
  [2624, 384],
  [2688, 384],
  [2752, 320],
  [2816, 320],
  [2880, 320],
  [2944, 320],
  [3008, 320],
  [3072, 320],
  [3136, 320],
  [3200, 320],
  [3264, 320],
  [3328, 256],
  [3392, 256],
  [3456, 256],
  [3520, 256],
  [3584, 256],
  [3648, 256],
  [3712, 256],
  [3776, 256],
  [3840, 256],
  [3904, 256],
  [3968, 256],
  [4032, 256],
  [4096, 256],
];

export interface V45ResizePlan {
  canvasWidth: number;
  canvasHeight: number;
  drawWidth: number;
  drawHeight: number;
  offsetX: number;
  offsetY: number;
}

export interface V5BucketPlan {
  width: number;
  height: number;
  resizeWidth: number;
  resizeHeight: number;
  left: number;
  top: number;
  unchanged: boolean;
}

/**
 * V4.5 contain + letterbox 几何规划(与官方 `F` 完全一致):
 * 选 `|bucketRatio - srcRatio|` 最小的画布,等比缩放塞入并居中。
 */
export function planV45PreciseRef(srcWidth: number, srcHeight: number): V45ResizePlan {
  const w = Math.max(1, srcWidth);
  const h = Math.max(1, srcHeight);
  const srcRatio = w / h;
  let best = V45_PRECISE_REF_BUCKETS[0];
  for (const bucket of V45_PRECISE_REF_BUCKETS) {
    if (Math.abs(bucket[0] / bucket[1] - srcRatio) < Math.abs(best[0] / best[1] - srcRatio)) {
      best = bucket;
    }
  }
  const [canvasWidth, canvasHeight] = best;
  const targetRatio = canvasWidth / canvasHeight;
  let drawWidth: number;
  let drawHeight: number;
  if (srcRatio > targetRatio) {
    drawWidth = canvasWidth;
    drawHeight = Math.max(1, Math.round(canvasWidth / srcRatio));
  } else {
    drawHeight = canvasHeight;
    drawWidth = Math.max(1, Math.round(canvasHeight * srcRatio));
  }
  return {
    canvasWidth,
    canvasHeight,
    drawWidth,
    drawHeight,
    offsetX: Math.round((canvasWidth - drawWidth) / 2),
    offsetY: Math.round((canvasHeight - drawHeight) / 2),
  };
}

/**
 * V5 cover + center crop 几何规划(与官方 module 589161 完全一致):
 * 选 `|log(w/h) - log(bw/bh)|` 最小的桶,cover 缩放后从中心裁出精确桶尺寸。
 */
export function planV5PreciseRef(srcWidth: number, srcHeight: number): V5BucketPlan {
  const w = Math.max(1, srcWidth);
  const h = Math.max(1, srcHeight);
  const logRatio = Math.log(w / h);
  let best = V5_PRECISE_REF_BUCKETS[0];
  let bestDiff = Math.abs(logRatio - Math.log(best[0] / best[1]));
  for (const bucket of V5_PRECISE_REF_BUCKETS) {
    const diff = Math.abs(logRatio - Math.log(bucket[0] / bucket[1]));
    if (diff < bestDiff) {
      best = bucket;
      bestDiff = diff;
    }
  }
  const [width, height] = best;
  const scale = Math.max(width / w, height / h);
  const resizeWidth = Math.max(Math.floor(w * scale + 0.5), width);
  const resizeHeight = Math.max(Math.floor(h * scale + 0.5), height);
  return {
    width,
    height,
    resizeWidth,
    resizeHeight,
    left: Math.floor((resizeWidth - width) / 2),
    top: Math.floor((resizeHeight - height) / 2),
    unchanged: w === width && h === height,
  };
}

/** 识别 base64 对应的图片 MIME(只看前几个字节魔数,供生成 dataURL 与判断是否已是 PNG)。 */
export function detectImageMime(base64: string): string {
  const clean = stripDataUrl(base64);
  if (clean.startsWith('iVBORw0KGgo')) return 'image/png';
  if (clean.startsWith('/9j/')) return 'image/jpeg';
  if (clean.startsWith('UklGR')) return 'image/webp';
  if (clean.startsWith('R0lGOD')) return 'image/gif';
  return 'image/png';
}

export function stripDataUrl(input: string): string {
  const comma = input.indexOf(',');
  return input.startsWith('data:') && comma !== -1 ? input.slice(comma + 1) : input;
}

function toDataUrl(base64: string): string {
  if (base64.startsWith('data:')) return base64;
  return `data:${detectImageMime(base64)};base64,${base64}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('加载精准参考图片失败'));
    img.src = src;
  });
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * 把原始参考图(裸 base64 或 dataURL)预处理成目标模型需要的 PNG base64(不含 data: 前缀)。
 * - V4.5 (`mode === 'v45'`): contain + 居中黑边填充(扁平化透明通道,与官方一致)。
 * - V5   (`mode === 'v5'`):  cover + 居中裁切到 97 桶(保留 alpha;已命中且已是 PNG 则零重编码直出)。
 */
export async function preparePreciseRefImage(
  imageBase64: string,
  mode: 'v45' | 'v5',
): Promise<string> {
  const rawBase64 = stripDataUrl(imageBase64);
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawBase64;
  }
  const img = await loadImage(toDataUrl(imageBase64));
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) return rawBase64;

  if (mode === 'v45') {
    const plan = planV45PreciseRef(srcW, srcH);
    const canvas = createCanvas(plan.canvasWidth, plan.canvasHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawBase64;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, plan.canvasWidth, plan.canvasHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, plan.offsetX, plan.offsetY, plan.drawWidth, plan.drawHeight);
    return stripDataUrl(canvas.toDataURL('image/png'));
  }

  const plan = planV5PreciseRef(srcW, srcH);
  if (plan.unchanged && detectImageMime(rawBase64) === 'image/png') {
    return rawBase64;
  }
  const canvas = createCanvas(plan.width, plan.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawBase64;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // 先缩到 (resizeWidth, resizeHeight) 再切掉四周 (left, top),等价于在目标画布 (-left, -top) 绘制放大图
  ctx.drawImage(img, -plan.left, -plan.top, plan.resizeWidth, plan.resizeHeight);
  return stripDataUrl(canvas.toDataURL('image/png'));
}
