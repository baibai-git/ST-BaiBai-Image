import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * NAI 提示词库(nai.promptSets)与出图方案引用(plan.promptSetId)的存量迁移与修复。
 *
 * 关键点(与 ComfyUI 提示词库同构):
 * 1. 设置页里改过的 NAI 规范/思维链(autoTag.prompts.naiV5Spec / naiV5Thinking)必须折成一套
 *    用户提示词并被全部方案引用——丢了就是用户精调过的提示词悄悄换回内置;
 * 2. 两格都没改过时不建用户条目,方案直接引用内置(继续随插件版本更新);
 * 3. promptSets 字段**存在但为空**是合法状态,不能当「没迁移过」再迁一次;
 * 4. 悬空的 promptSetId 回落内置;用户条目冒用内置 id 会被换 id,不顶掉内置那份。
 */

const mocks = vi.hoisted(() => ({
  context: null as Record<string, any> | null,
}));

vi.mock('@/st/context', () => ({
  getContext: () => mocks.context,
}));

const BUILTIN_NAI_PROMPT_ID_LITERAL = 'builtin_nai';

async function hydrate(stored: Record<string, unknown>) {
  mocks.context = {
    extensionSettings: { baibai_image: stored },
    saveSettingsDebounced: vi.fn(),
  };
  const mod = await import('@/state/settings');
  await mod.hydrateSettings();
  return mod;
}

describe('NAI 提示词库迁移与引用修复', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('toastr', { info: vi.fn(), success: vi.fn(), error: vi.fn() });
    vi.stubGlobal('window', { addEventListener: vi.fn(), dispatchEvent: vi.fn() });
  });

  it('改过的 NAI 规范/思维链折成一套用户提示词,全部方案引用它;没改过的那格留空回落内置', async () => {
    const { settings, activeNaiPromptSet } = await hydrate({
      nai: {
        plans: [
          { id: 'np_a', name: 'A' },
          { id: 'np_b', name: 'B' },
        ],
        activePlanId: 'np_a',
      },
      autoTag: { prompts: { naiV5Spec: 'MY-NAI-SPEC', naiV5Thinking: '' } },
    });
    expect(settings.nai.promptSets).toHaveLength(1);
    const [set] = settings.nai.promptSets;
    expect(set).toMatchObject({ name: '我的 NAI 提示词', spec: 'MY-NAI-SPEC', thinking: '' });
    expect(settings.nai.plans.map(p => p.promptSetId)).toEqual([set.id, set.id]);
    expect(activeNaiPromptSet().id).toBe(set.id);
  });

  it('只改过思维链也会被折进来', async () => {
    const { settings } = await hydrate({
      autoTag: { prompts: { naiV5Spec: '', naiV5Thinking: 'MY-NAI-THINK' } },
    });
    expect(settings.nai.promptSets).toHaveLength(1);
    expect(settings.nai.promptSets[0]).toMatchObject({ spec: '', thinking: 'MY-NAI-THINK' });
    expect(settings.nai.plans[0].promptSetId).toBe(settings.nai.promptSets[0].id);
  });

  it('两格都没改过 → 不建用户提示词,方案直接引用内置', async () => {
    const { settings, BUILTIN_NAI_PROMPT_ID, activeNaiPromptSet } = await hydrate({
      nai: { plans: [{ id: 'np_a', name: 'A' }] },
    });
    expect(settings.nai.promptSets).toEqual([]);
    expect(settings.nai.plans[0].promptSetId).toBe(BUILTIN_NAI_PROMPT_ID);
    expect(activeNaiPromptSet().id).toBe(BUILTIN_NAI_PROMPT_ID);
  });

  it('promptSets 已存在(哪怕为空)就不再迁移,旧格子的内容不会被重复折进来', async () => {
    const { settings, BUILTIN_NAI_PROMPT_ID } = await hydrate({
      nai: { promptSets: [], plans: [{ id: 'np_a', name: 'A' }] },
      autoTag: { prompts: { naiV5Spec: 'STALE', naiV5Thinking: 'STALE' } },
    });
    expect(settings.nai.promptSets).toEqual([]);
    expect(settings.nai.plans[0].promptSetId).toBe(BUILTIN_NAI_PROMPT_ID);
  });

  it('悬空 promptSetId 回落内置;有效引用原样保留', async () => {
    const { settings, BUILTIN_NAI_PROMPT_ID, naiPromptSetFor } = await hydrate({
      nai: {
        promptSets: [{ id: 'nps_custom', name: '我的', spec: 'SPEC', thinking: '' }],
        plans: [
          { id: 'np_a', name: 'A', promptSetId: 'nps_gone' },
          { id: 'np_b', name: 'B', promptSetId: 'nps_custom' },
          { id: 'np_c', name: 'C', promptSetId: BUILTIN_NAI_PROMPT_ID_LITERAL },
        ],
      },
    });
    const [a, b, c] = settings.nai.plans;
    expect(a.promptSetId).toBe(BUILTIN_NAI_PROMPT_ID);
    expect(b.promptSetId).toBe('nps_custom');
    expect(c.promptSetId).toBe(BUILTIN_NAI_PROMPT_ID);
    expect(naiPromptSetFor(b).spec).toBe('SPEC');
    expect(naiPromptSetFor(a).id).toBe(BUILTIN_NAI_PROMPT_ID);
  });

  it('用户条目占了内置 id 会被换 id,内置那份不被顶掉', async () => {
    const { settings, BUILTIN_NAI_PROMPT_ID, BUILTIN_NAI_CINEMATIC_ID } = await hydrate({
      nai: {
        promptSets: [
          { id: BUILTIN_NAI_PROMPT_ID_LITERAL, name: '冒名1', spec: 'X', thinking: '' },
          { id: 'builtin_nai_cinematic', name: '冒名2', spec: 'Y', thinking: '' },
        ],
      },
    });
    expect(settings.nai.promptSets[0].id).not.toBe(BUILTIN_NAI_PROMPT_ID);
    expect(settings.nai.promptSets[1].id).not.toBe(BUILTIN_NAI_CINEMATIC_ID);
  });

  it('新增的内置多套提示词与 baseId / castMode 正常持久化与清洗', async () => {
    const {
      settings,
      BUILTIN_NAI_CINEMATIC_ID,
      BUILTIN_NAI_NSFW_ID,
      activeCastMode,
      naiPromptSetFor,
    } = await hydrate({
      defaultBackend: 'nai',
      nai: {
        promptSets: [
          { id: 'nps_a', name: '改电影', spec: 'S', thinking: '', baseId: 'builtin_nai_cinematic' },
          { id: 'nps_bad', name: '非法基线', spec: 'S', thinking: '', baseId: 'not_a_builtin' },
        ],
        plans: [
          { id: 'np_1', name: '电影方案', promptSetId: 'builtin_nai_cinematic', castMode: 'char-only' },
          { id: 'np_2', name: '涩图方案', promptSetId: 'builtin_nai_nsfw', castMode: 'pair' },
          { id: 'np_3', name: '非法出场', promptSetId: 'nps_a', castMode: 'invalid_mode' },
        ],
        activePlanId: 'np_1',
      },
    });
    const [p1, p2, p3] = settings.nai.plans;
    expect(p1.promptSetId).toBe(BUILTIN_NAI_CINEMATIC_ID);
    expect(p2.promptSetId).toBe(BUILTIN_NAI_NSFW_ID);
    expect(naiPromptSetFor(p1).id).toBe(BUILTIN_NAI_CINEMATIC_ID);
    expect(naiPromptSetFor(p2).id).toBe(BUILTIN_NAI_NSFW_ID);
    expect(p1.castMode).toBe('char-only');
    expect(p2.castMode).toBe('pair');
    expect(p3.castMode).toBe('auto');
    expect(activeCastMode()).toBe('char-only');
    expect(settings.nai.promptSets[0].baseId).toBe(BUILTIN_NAI_CINEMATIC_ID);
    expect(settings.nai.promptSets[1].baseId).toBeUndefined();
  });
});
