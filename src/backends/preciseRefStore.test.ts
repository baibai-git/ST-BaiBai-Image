import { beforeEach, describe, expect, it, vi } from 'vitest';

const fileStore = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/floor/upload', () => ({
  uploadBase64File: fileStore.upload,
  deleteUploadedFile: fileStore.remove,
}));

import {
  cardAvatarRefPath,
  clampPreciseRefFidelity,
  clampPreciseRefStrength,
  deletePreciseRefData,
  loadPreciseRefData,
  normalizePreciseRefType,
  preciseRefMetaFromData,
  savePreciseRefFiles,
} from '@/backends/preciseRefStore';
import type { NaiPreciseRefData } from '@/state/settings';

const data: NaiPreciseRefData = {
  image: 'iVBORw0KGgo=',
  thumbnail: 'data:image/jpeg;base64,dGh1bWI=',
};

describe('preciseRefStore', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    fileStore.upload.mockReset();
    fileStore.remove.mockReset();
  });

  it('元数据索引不含原图和缩略图正文', () => {
    const meta = preciseRefMetaFromData(
      'pref_1',
      '阿黛尔立绘',
      '/user/files/bbi-pref-pref_1.json',
      '/user/files/bbi-pref-thumb-pref_1.jpg',
      { refType: 'character', preferSameOutfit: false, strength: 1.5, fidelity: 0.8, group: '主角团' },
    );
    expect(meta).toEqual({
      id: 'pref_1',
      name: '阿黛尔立绘',
      dataPath: '/user/files/bbi-pref-pref_1.json',
      thumbnailPath: '/user/files/bbi-pref-thumb-pref_1.jpg',
      enabled: true,
      refType: 'character',
      preferSameOutfit: false,
      strength: 1.5,
      fidelity: 0.8,
      matchName: '',
      group: '主角团',
    });
    expect(meta).not.toHaveProperty('image');
    expect(meta).not.toHaveProperty('thumbnail');
  });

  it('正文和缩略图使用稳定文件名分别上传,读取与删除一一对应', async () => {
    fileStore.upload
      .mockResolvedValueOnce('/user/files/bbi-pref-p1.json')
      .mockResolvedValueOnce('/user/files/bbi-pref-thumb-p1.jpg');

    await expect(savePreciseRefFiles(data, null, 'p1')).resolves.toEqual({
      dataPath: '/user/files/bbi-pref-p1.json',
      thumbnailPath: '/user/files/bbi-pref-thumb-p1.jpg',
    });
    expect(fileStore.upload).toHaveBeenNthCalledWith(1, 'bbi-pref-p1.json', expect.any(String));
    expect(fileStore.upload).toHaveBeenNthCalledWith(2, 'bbi-pref-thumb-p1.jpg', 'dGh1bWI=');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(data), { status: 200 })));
    const ref = preciseRefMetaFromData(
      'p1',
      '测试',
      '/user/files/bbi-pref-p1.json',
      '/user/files/bbi-pref-thumb-p1.jpg',
    );
    await expect(loadPreciseRefData(ref)).resolves.toEqual(data);

    fileStore.remove.mockResolvedValue(true);
    await deletePreciseRefData(ref);
    expect(fileStore.remove).toHaveBeenNthCalledWith(1, ref.dataPath);
    expect(fileStore.remove).toHaveBeenNthCalledWith(2, ref.thumbnailPath);
  });

  it('avatar:<file> 虚拟路径直接拉取 ST 角色卡封面原图转 base64,且删除时不删宿主封面文件', async () => {
    const rawBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchMock = vi.fn().mockResolvedValue(new Response(rawBytes, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const ref = {
      name: '阿黛尔 封面',
      dataPath: cardAvatarRefPath('阿黛尔 card.png'),
      thumbnailPath: '/characters/%E9%98%BF%E9%BB%9B%E5%B0%94%20card.png',
    };
    const loaded = await loadPreciseRefData(ref);
    expect(fetchMock).toHaveBeenCalledWith(
      '/characters/%E9%98%BF%E9%BB%9B%E5%B0%94%20card.png',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(loaded).toEqual({ image: 'iVBORw==', thumbnail: '' });

    await deletePreciseRefData(ref);
    expect(fileStore.remove).not.toHaveBeenCalled();
  });
});

describe('clampPreciseRefStrength / clampPreciseRefFidelity / normalizePreciseRefType', () => {
  it('强度夹到 [0, max],缺失或非法输入回落默认值 1 而非 0', () => {
    expect(clampPreciseRefStrength(2.5)).toBe(2.5);
    expect(clampPreciseRefStrength('1.75')).toBe(1.75);
    expect(clampPreciseRefStrength(99)).toBe(5);
    expect(clampPreciseRefStrength(2.5, 1, 1)).toBe(1);
    expect(clampPreciseRefStrength(-1)).toBe(0);
    for (const raw of [null, undefined, '', '   ', 'abc', NaN, Infinity, true, {}, []]) {
      expect(clampPreciseRefStrength(raw)).toBe(1);
    }
  });

  it('忠实度夹到 [0, 1],非法回落 1', () => {
    expect(clampPreciseRefFidelity(0.4)).toBe(0.4);
    expect(clampPreciseRefFidelity(2)).toBe(1);
    expect(clampPreciseRefFidelity(-0.5)).toBe(0);
    expect(clampPreciseRefFidelity('')).toBe(1);
  });

  it('非法参考类型回落 character&style', () => {
    expect(normalizePreciseRefType('character')).toBe('character');
    expect(normalizePreciseRefType('style')).toBe('style');
    expect(normalizePreciseRefType('costume')).toBe('costume');
    expect(normalizePreciseRefType('character&style')).toBe('character&style');
    expect(normalizePreciseRefType('unknown')).toBe('character&style');
    expect(normalizePreciseRefType(null)).toBe('character&style');
  });
});
