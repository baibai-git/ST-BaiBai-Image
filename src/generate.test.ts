import { beforeEach, describe, expect, it, vi } from 'vitest';

import { simpleDefaults } from '@/backends/comfyTemplates';
import { generateComfyImage } from '@/backends/comfyui';
import { generateNaiImage } from '@/backends/nai';
import { acquireNaiSlot } from '@/floor/genQueue';
import { activeTagKind, backendStatus, decideSeed, generateImage, tagBlockReason } from '@/generate';
import { getContext } from '@/st/context';
import { activeNaiEndpoint, activeNaiPlan, defaultCardAvatarRefOptions, newNaiEndpoint, newNaiPlan, settings, type NaiModel, type NaiPreciseRef } from '@/state/settings';

vi.mock('@/backends/nai', async importOriginal => ({
  ...(await importOriginal<typeof import('@/backends/nai')>()),
  generateNaiImage: vi.fn(),
}));
vi.mock('@/backends/comfyui', async importOriginal => ({
  ...(await importOriginal<typeof import('@/backends/comfyui')>()),
  generateComfyImage: vi.fn(),
}));
vi.mock('@/floor/genQueue', () => ({ acquireNaiSlot: vi.fn() }));
vi.mock('@/st/context', () => ({ getContext: vi.fn(() => null) }));

function fakeResult() {
  return { url: 'data:image/png;base64,AAAA', filename: 'x.png', format: 'png', revoke: vi.fn() };
}

/** generateNaiImage 现在返回 { result, usage }（usage 随图落盘）。 */
function fakeNaiOutput() {
  return {
    result: fakeResult(),
    usage: { positive: '', negative: '', width: 0, height: 0, artist: null, vibes: [], params: {} },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(acquireNaiSlot).mockResolvedValue(vi.fn());
  vi.mocked(generateNaiImage).mockResolvedValue(fakeNaiOutput());
  vi.mocked(generateComfyImage).mockResolvedValue(fakeResult());
});

/**
 * 把设置调成「NAI 已配齐」:一条方案,引用唯一的官方接入点(地址与 key 落在接入点上)。
 * settings 是模块级单例,用例之间会串,故这里把接入点库与方案库整个复位。
 */
function naiReady(model: NaiModel = 'nai-diffusion-4-5-full'): void {
  settings.defaultBackend = 'nai';
  settings.nai.endpoints = [
    { id: 'nep_official', name: 'NovelAI 官方', url: 'https://image.novelai.net', key: 'k', concurrency: 1 },
  ];
  const plan = newNaiPlan('测试方案');
  plan.endpointId = 'nep_official';
  plan.model = model;
  plan.seed = 0;
  plan.orientationLock = 'auto';
  settings.nai.plans = [plan];
  settings.nai.activePlanId = plan.id;
}

/** 把设置调成「ComfyUI 自定义工作流已配齐」。 */
function comfyReady(): void {
  settings.defaultBackend = 'comfyui';
  settings.comfyui.servers[0].url = 'http://127.0.0.1:8188';
  const preset = settings.comfyui.workflows[0];
  settings.comfyui.activeWorkflowId = preset.id;
  preset.serverId = settings.comfyui.servers[0].id;
  preset.kind = 'illustration';
  preset.mode = 'custom';
  preset.workflow = '{"1":{}}';
  preset.orientationLock = 'auto';
}

describe('backendStatus', () => {
  it('reports each missing NAI field by name', () => {
    naiReady();
    expect(backendStatus()).toMatchObject({ configured: true, reason: '' });

    activeNaiEndpoint().key = '  ';
    expect(backendStatus()).toMatchObject({
      configured: false,
      reason: '当前 NAI 接入点未填写 API Key',
    });

    activeNaiEndpoint().url = '  ';
    expect(backendStatus()).toMatchObject({
      configured: false,
      reason: '当前 NAI 接入点未填写服务地址',
    });
  });

  it('keeps the endpoint name out of reason (it goes to third parties, and users name rows after URLs)', () => {
    // reason 经 getBackendStatus 原样递给第三方,而公开返回值里绝不能出现地址
    naiReady();
    const named = newNaiEndpoint('https://my-secret-proxy.example');
    settings.nai.endpoints.push(named);
    activeNaiPlan().endpointId = named.id;
    expect(backendStatus().reason).not.toContain('my-secret-proxy');
  });

  it("judges readiness by the active plan's endpoint, not by whichever endpoint has a key", () => {
    // 官方条填了 key,但当前方案指向一个没填的公益站 → 不能「看起来能点」
    naiReady();
    const blank = newNaiEndpoint('公益站 A');
    settings.nai.endpoints.push(blank);
    activeNaiPlan().endpointId = blank.id;
    expect(backendStatus()).toMatchObject({
      configured: false,
      reason: '当前 NAI 接入点未填写服务地址',
    });
  });

  it("sends the plan's endpoint down to the backend together with the plan's params", async () => {
    naiReady();
    activeNaiPlan().steps = 33;
    const alt = newNaiEndpoint('公益站 A');
    alt.url = 'https://a.example';
    alt.key = 'ka';
    settings.nai.endpoints.push(alt);
    activeNaiPlan().endpointId = alt.id;

    await generateImage({ prompt: 'x', seed: 1 }, undefined, {});
    expect(vi.mocked(generateNaiImage).mock.calls[0][0]).toMatchObject({
      url: 'https://a.example',
      key: 'ka',
      steps: 33,
    });
  });

  it('answers supportsCharacters from the model alone, even before the key is filled in', () => {
    naiReady();
    activeNaiEndpoint().key = '';
    // 第三方要在出图**前**就知道该不该传 characters,不能等配好了才知道
    expect(backendStatus().supportsCharacters).toBe(true);
  });

  it('keeps ComfyUI at supportsCharacters=false (the pipeline never reads the field)', () => {
    comfyReady();
    expect(backendStatus()).toMatchObject({ configured: true, supportsCharacters: false });
  });

  it('flags an unconfigured ComfyUI without pretending it can draw', () => {
    comfyReady();
    settings.comfyui.workflows[0].workflow = '  ';
    expect(backendStatus()).toMatchObject({
      configured: false,
      reason: '当前工作流预设未填写工作流 JSON',
    });
  });
});

describe('decideSeed', () => {
  it('prefers an explicit seed over everything else', () => {
    naiReady();
    activeNaiPlan().seed = 999;
    expect(decideSeed('nai', 12345)).toBe(12345);
    expect(decideSeed('nai', 12345.7)).toBe(12345);
  });

  it('uses the NAI panel seed only when it is a positive number', () => {
    naiReady();
    activeNaiPlan().seed = 777;
    expect(decideSeed('nai')).toBe(777);
    activeNaiPlan().seed = 0;
    expect(decideSeed('nai')).not.toBe(0);
  });

  it.each([0, -1, NaN, undefined])('ignores %s as an override and still returns a usable seed', value => {
    naiReady();
    activeNaiPlan().seed = 0;
    const seed = decideSeed('nai', value as number | undefined);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThan(0);
  });
});

describe('generateImage', () => {
  it('holds a NAI gate slot and always releases it — even when the request throws', async () => {
    naiReady();
    const release = vi.fn();
    vi.mocked(acquireNaiSlot).mockResolvedValue(release);

    await generateImage({ prompt: '1girl', seed: 1 });
    expect(vi.mocked(acquireNaiSlot)).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    vi.mocked(generateNaiImage).mockRejectedValueOnce(new Error('429'));
    await expect(generateImage({ prompt: '1girl', seed: 1 })).rejects.toThrow('429');
    // 漏一次 release 就永久少一格并发,漏满就再也发不出请求
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("queues on the plan's endpoint gate, and tells the backend which gate to bill retries to", async () => {
    // 闸门按接入点分:A 站的并发与 429 冷却不该拖住走官方站的方案
    naiReady();
    const alt = newNaiEndpoint('公益站 A');
    alt.url = 'https://a.example';
    alt.key = 'ka';
    settings.nai.endpoints.push(alt);
    activeNaiPlan().endpointId = alt.id;

    await generateImage({ prompt: 'x', seed: 1 });
    expect(vi.mocked(acquireNaiSlot).mock.calls[0][1]).toBe(alt.id);
    expect(vi.mocked(generateNaiImage).mock.calls[0][0].endpointId).toBe(alt.id);
  });

  it('leaves ComfyUI out of the gate (its queue lives on the server)', async () => {
    comfyReady();
    await generateImage({ prompt: '1girl', seed: 1 });
    expect(vi.mocked(acquireNaiSlot)).not.toHaveBeenCalled();
  });

  it('passes characters through untouched — nai.ts owns the model predicate', async () => {
    naiReady();
    const characters = [{ name: '阿黛尔', tag: '1girl', nl: '' }];
    await generateImage({ prompt: 'x', characters, seed: 5, size: 'landscape' });
    expect(vi.mocked(generateNaiImage).mock.calls[0][1]).toEqual({
      prompt: 'x', nl: '', characters, seed: 5, size: 'landscape',
    });
  });

  it('says charactersApplied=false when the model cannot take them', async () => {
    naiReady('nai-diffusion-3');
    const characters = [{ name: 'a', tag: 'b', nl: '' }];
    const applied = await generateImage({ prompt: 'x', characters, seed: 1 });
    expect(applied.charactersApplied).toBe(false);

    naiReady();
    expect((await generateImage({ prompt: 'x', characters, seed: 1 })).charactersApplied).toBe(true);
    // 没传角色时不该报「用上了」
    expect((await generateImage({ prompt: 'x', seed: 1 })).charactersApplied).toBe(false);
  });

  it('refuses to fire a doomed request when the backend is not configured', async () => {
    naiReady();
    activeNaiEndpoint().key = '';
    await expect(generateImage({ prompt: 'x', seed: 1 })).rejects.toThrow('未填写 API Key');
    expect(vi.mocked(generateNaiImage)).not.toHaveBeenCalled();
  });

  it('clears the retry banner once the image is in hand', async () => {
    naiReady();
    const onRetry = vi.fn();
    await generateImage({ prompt: 'x', seed: 1 }, undefined, { onRetry });
    // 落盘还要一会儿,这段时间不该继续显示「稍后重试」
    expect(onRetry).toHaveBeenLastCalledWith(null);
  });

  it('only fires onStart after the slot is in hand (that is the queued→generating moment)', async () => {
    naiReady();
    const order: string[] = [];
    vi.mocked(acquireNaiSlot).mockImplementation(async () => {
      order.push('slot');
      return () => {};
    });
    await generateImage({ prompt: 'x', seed: 1 }, undefined, { onStart: () => order.push('start') });
    expect(order).toEqual(['slot', 'start']);
  });

  it('sends the dynamic negative to ComfyUI (NAI takes its negative from settings)', async () => {
    comfyReady();
    await generateImage({ prompt: 'x', negative: 'bad hands', seed: 9 }, undefined, {});
    expect(vi.mocked(generateComfyImage).mock.calls[0][1]).toMatchObject({
      negative_prompt: 'bad hands',
      seed: 9,
      size: 'portrait',
    });
  });

  it('auto lock keeps the orientation recorded in the tag, and reports it back', async () => {
    naiReady();
    const out = await generateImage({ prompt: 'x', seed: 1, size: 'landscape' });
    expect(vi.mocked(generateNaiImage).mock.calls[0][1]).toMatchObject({ size: 'landscape' });
    expect(out.size).toBe('landscape');
  });

  it('applies the NAI channel lock here — the one path cards and the public API share', async () => {
    naiReady();
    activeNaiPlan().orientationLock = 'landscape';
    try {
      // tag 里记的是竖图(锁定前的老图 / 第三方传的 size),锁定后一律按横出
      const out = await generateImage({ prompt: 'x', seed: 1, size: 'portrait' });
      expect(vi.mocked(generateNaiImage).mock.calls[0][1]).toMatchObject({ size: 'landscape' });
      // 回报实际方向:公开接口落图库时据此记 tag,不能记成请求里的竖图
      expect(out.size).toBe('landscape');
      // 缺省 size 同样被锁覆盖
      await generateImage({ prompt: 'x', seed: 1 });
      expect(vi.mocked(generateNaiImage).mock.calls[1][1]).toMatchObject({ size: 'landscape' });
    } finally {
      activeNaiPlan().orientationLock = 'auto';
    }
  });

  it('takes the ComfyUI lock from the active workflow preset, not from the NAI channel', async () => {
    comfyReady();
    const preset = settings.comfyui.workflows[0];
    preset.orientationLock = 'portrait';
    // 另一个渠道的锁不该串过来
    activeNaiPlan().orientationLock = 'landscape';
    try {
      const out = await generateImage({ prompt: 'x', seed: 1, size: 'landscape' });
      expect(vi.mocked(generateComfyImage).mock.calls[0][1]).toMatchObject({ size: 'portrait' });
      expect(out.size).toBe('portrait');
    } finally {
      preset.orientationLock = 'auto';
      activeNaiPlan().orientationLock = 'auto';
    }
  });

  it('bubbles the NAI usage snapshot (artist/vibes) into output.meta', async () => {
    naiReady();
    vi.mocked(generateNaiImage).mockResolvedValue({
      result: fakeResult(),
      usage: {
        positive: 'artist:wlop, 1girl, masterpiece',
        negative: 'lowres',
        width: 832,
        height: 1216,
        artist: { id: 'art_a', name: '厚涂', prompt: 'artist:wlop' },
        vibes: [{ id: 'v1', name: '参考A', group: '', strength: 0.8, effectiveStrength: 0.8 }],
        params: { sampler: 'k_euler', steps: 28, cfg: 5 },
      },
    });

    const out = await generateImage({ prompt: '1girl', seed: 1 });
    expect(out.meta).toEqual({
      backend: 'nai',
      model: 'nai-diffusion-4-5-full',
      positive: 'artist:wlop, 1girl, masterpiece',
      negative: 'lowres',
      width: 832,
      height: 1216,
      artist: { id: 'art_a', name: '厚涂', prompt: 'artist:wlop' },
      vibes: [{ id: 'v1', name: '参考A', group: '', strength: 0.8, effectiveStrength: 0.8 }],
      params: { sampler: 'k_euler', steps: 28, cfg: 5 },
    });
  });

  it('snapshots the ComfyUI simple-mode recipe (loras/sampler/size) into output.meta', async () => {
    comfyReady();
    const preset = settings.comfyui.workflows[0];
    preset.mode = 'simple';
    preset.portraitSize = '832×1216';
    preset.simple.model = 'pony.safetensors';
    preset.simple.sampler = 'euler_ancestral';
    preset.simple.steps = 30;
    preset.simple.cfg = 7;
    preset.simple.loras = [{ name: 'detail', strength: 0.7 }];

    const out = await generateImage({ prompt: '1girl', negative: 'bad', seed: 1 });
    expect(out.meta).toMatchObject({
      backend: 'comfyui',
      model: preset.name,
      width: 832,
      height: 1216,
      artist: null,
      vibes: [],
      params: {
        mode: 'simple',
        baseModel: 'pony.safetensors',
        loras: 'detail×0.7',
        sampler: 'euler_ancestral',
        steps: 30,
        cfg: 7,
      },
    });
    // 简易模式的固定负面 + 动态负面在 meta 里合成全文
    expect(out.meta.negative).toBe('bad');
    expect(out.meta.positive).toBe('1girl');
  });
});

describe('comic routing', () => {
  const layout = {
    summary: 'full color manga page',
    items: [{ label: 'character' as const, name: '小雪', caption: 'a girl waving', bbox: [0, 0, 500, 1000] as [number, number, number, number] }],
  };

  /** 漫画方案:MOSS 简易模板,竖页 832×1216(16 的倍数)。 */
  function comicReady(): void {
    comfyReady();
    const preset = settings.comfyui.workflows[0];
    preset.kind = 'comic';
    preset.mode = 'simple';
    preset.portraitSize = '832×1216';
    preset.simple = { ...simpleDefaults('moss'), model: 'moss.safetensors', vae: 'vae.safetensors', clip1: 'clip.safetensors', positive: 'masterpiece' };
  }

  it('reports the active tag kind: NAI is always illustration, ComfyUI follows the plan', () => {
    naiReady();
    expect(activeTagKind()).toBe('illustration');
    comicReady();
    expect(activeTagKind()).toBe('comic');
    expect(backendStatus()).toMatchObject({ configured: true });
  });

  it('turns the layout into a MOSS JSON prompt, folding the fixed positive into the summary', async () => {
    comicReady();
    const out = await generateImage({ prompt: '', seed: 1, size: 'portrait', comic: layout });
    const [conn, values] = vi.mocked(generateComfyImage).mock.calls[0];
    // 固定正面若留在 conn 里会被拼在 JSON 前面,整串就不是 JSON 了
    expect(conn.mode === 'simple' && conn.simple.positive).toBe('');
    const parsed = JSON.parse(values.prompt);
    expect(parsed.summary.caption).toBe('masterpiece, full color manga page');
    expect(parsed.items[0]).toMatchObject({ label: 'character', caption: 'a girl waving' });
    expect(values.nl).toBe('');
    expect(out.meta.positive).toBe(values.prompt);
  });

  it('refuses to cross kinds between the tag and the active plan', async () => {
    comfyReady();
    await expect(generateImage({ prompt: '', seed: 1, comic: layout })).rejects.toThrow('当前出图方案不是漫画方案');
    comicReady();
    await expect(generateImage({ prompt: '1girl', seed: 1 })).rejects.toThrow('不能画插画 tag');
    expect(generateComfyImage).not.toHaveBeenCalled();
  });

  it('blocks tags whose kind differs from the plan, and broken comic layouts under any plan', () => {
    expect(tagBlockReason({}, 'illustration')).toBe('');
    expect(tagBlockReason({ kind: 'comic', layout }, 'comic')).toBe('');
    expect(tagBlockReason({}, 'comic')).toContain('当前出图方案是漫画方案');
    expect(tagBlockReason({ kind: 'comic', layout }, 'illustration')).toContain('不是漫画方案');
    expect(tagBlockReason({ kind: 'comic', layout: null }, 'comic')).toContain('格式损坏');
  });
});

describe('按 ST 角色卡隔离 + 全局精准参考解算(NAI)', () => {
  function refItem(id: string, overrides: Partial<NaiPreciseRef> = {}): NaiPreciseRef {
    return {
      id,
      name: id,
      dataPath: `/user/files/${id}.json`,
      thumbnailPath: `/user/files/${id}.jpg`,
      enabled: true,
      refType: 'character',
      preferSameOutfit: false,
      strength: 1,
      fidelity: 1,
      matchName: '',
      group: '',
      ...overrides,
    };
  }

  beforeEach(() => {
    settings.nai.preciseRefs = [];
    settings.nai.cardPreciseRefs = {};
    vi.mocked(getContext).mockReturnValue(null);
  });

  function mockCard(avatar: string, charName: string, userName = '旅行者') {
    vi.mocked(getContext).mockReturnValue({
      chat: [],
      chatMetadata: {},
      name1: userName,
      name2: charName,
      characterId: 0,
      characters: [{ name: charName, avatar }],
    } as never);
  }

  it('只带当前 ST 角色卡的参考图 + 全局参考,换卡后自动隔离不串场', async () => {
    naiReady('nai-diffusion-5-full');
    settings.nai.preciseRefs = [refItem('g_style', { refType: 'style' })];
    settings.nai.cardPreciseRefs = {
      'char:adele.png': {
        cardName: '阿黛尔',
        enabled: true,
        ignoreGlobal: false,
        useCardAvatar: true,
        avatarRef: defaultCardAvatarRefOptions(),
        refs: [refItem('c_adele')],
      },
      'char:yuki.png': {
        cardName: '小雪',
        enabled: true,
        ignoreGlobal: true,
        useCardAvatar: false,
        avatarRef: defaultCardAvatarRefOptions(),
        refs: [refItem('c_yuki')],
      },
    };

    mockCard('adele.png', '阿黛尔');
    await generateImage({ prompt: '1girl', seed: 1 });
    expect(vi.mocked(generateNaiImage).mock.calls[0][0].preciseRefs?.map(r => r.id)).toEqual([
      'card_avatar:adele.png',
      'c_adele',
      'g_style',
    ]);

    // 切到小雪卡(未开封面参考且设置了 ignoreGlobal):只带小雪卡的参考,绝不串入阿黛尔或全局
    mockCard('yuki.png', '小雪');
    await generateImage({ prompt: '1girl', seed: 2 });
    expect(vi.mocked(generateNaiImage).mock.calls[1][0].preciseRefs?.map(r => r.id)).toEqual([
      'c_yuki',
    ]);
  });

  it('支持按出场角色 matchName(含 {{user}} 宏)条件触发,且受方案 usePreciseRefs 总开关控制', async () => {
    naiReady('nai-diffusion-5-full');
    mockCard('adele.png', '阿黛尔', '林风');
    settings.nai.preciseRefs = [refItem('g_user', { matchName: '{{user}}' })];
    settings.nai.cardPreciseRefs = {
      'char:adele.png': {
        cardName: '阿黛尔',
        enabled: true,
        ignoreGlobal: false,
        useCardAvatar: false,
        avatarRef: defaultCardAvatarRefOptions(),
        refs: [refItem('c_always'), refItem('c_npc', { matchName: '凯文' })],
      },
    };

    // 画面只有阿黛尔:只命中常驻 c_always
    await generateImage({
      prompt: '1girl',
      characters: [{ name: '阿黛尔', tag: 'girl', nl: '' }],
      seed: 1,
    });
    expect(vi.mocked(generateNaiImage).mock.calls[0][0].preciseRefs?.map(r => r.id)).toEqual([
      'c_always',
    ]);

    // 画面出现玩家「林风」与「凯文」:三条全命中
    await generateImage({
      prompt: '2boys',
      characters: [
        { name: '林风', tag: 'boy', nl: '' },
        { name: '凯文', tag: 'boy', nl: '' },
      ],
      seed: 2,
    });
    expect(vi.mocked(generateNaiImage).mock.calls[1][0].preciseRefs?.map(r => r.id)).toEqual([
      'c_always',
      'c_npc',
      'g_user',
    ]);

    // 方案总开关关掉(草稿省点数模式):整批置空
    activeNaiPlan().usePreciseRefs = false;
    await generateImage({
      prompt: '2boys',
      characters: [{ name: '林风', tag: 'boy', nl: '' }],
      seed: 3,
    });
    expect(vi.mocked(generateNaiImage).mock.calls[2][0].preciseRefs).toEqual([]);
  });
});
