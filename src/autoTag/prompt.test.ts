import { describe, expect, it } from 'vitest';

import {
  autoTagProfile,
  buildAutoTagMessages,
  buildPresetWorldInfoScanPrompts,
  expandNlSections,
} from '@/autoTag/prompt';
import {
  activeComfyPreset,
  activeNaiPlan,
  BUILTIN_COMFY_CINEMATIC_ID,
  BUILTIN_COMFY_NSFW_ID,
  BUILTIN_COMFY_PROMPT_SETS,
  BUILTIN_NAI_CINEMATIC_ID,
  BUILTIN_NAI_NSFW_ID,
  BUILTIN_NAI_PROMPT_SETS,
  DEFAULT_NAI_V5_SPEC,
  DEFAULT_NAI_V5_THINKING,
  newComfyPromptSet,
  newNaiPromptSet,
  settings,
  type AutoTagPrompts,
  type AutoTagSettings,
} from '@/state/settings';
import type { STContext } from '@/st/context';

/**
 * 提示词集:全部留空(= 回落内置默认),只把本用例关心的那几项覆盖掉。
 * 收在一处是因为 AutoTagPrompts 每加一个键,散落的字面量会同时 typecheck 失败。
 */
function prompts(overrides: Partial<AutoTagPrompts> = {}): AutoTagPrompts {
  return {
    jailbreak: '',
    naiSpec: '',
    naiV5Spec: '',
    comfySpec: '',
    comfyThinking: '',
    naiThinking: '',
    naiV5Thinking: '',
    ...overrides,
  };
}

/**
 * ComfyUI 的规范与思维链不在 autoTag.prompts 里了(那两个键只剩迁移来源):
 * 装一套用户提示词并让当前方案引用它。返回复位函数(settings 是模块级单例)。
 */
function useComfyPromptSet(texts: { spec?: string; thinking?: string }): () => void {
  const preset = activeComfyPreset();
  const saved = { promptSetId: preset.promptSetId, kind: preset.kind, sets: settings.comfyui.promptSets };
  const set = { ...newComfyPromptSet('illustration', '测试'), spec: texts.spec ?? '', thinking: texts.thinking ?? '' };
  settings.comfyui.promptSets = [...saved.sets, set];
  preset.kind = 'illustration';
  preset.promptSetId = set.id;
  return () => {
    settings.comfyui.promptSets = saved.sets;
    preset.promptSetId = saved.promptSetId;
    preset.kind = saved.kind;
  };
}

/**
 * NAI 4.5/V5 的规范与思维链同样已迁入 nai.promptSets(由当前方案 promptSetId 引用):
 * 装一套用户提示词并让当前方案引用它。返回复位函数。
 */
function useNaiPromptSet(texts: { spec?: string; thinking?: string }): () => void {
  const plan = activeNaiPlan();
  const saved = { promptSetId: plan.promptSetId, sets: settings.nai.promptSets };
  const set = { ...newNaiPromptSet('测试'), spec: texts.spec ?? '', thinking: texts.thinking ?? '' };
  settings.nai.promptSets = [...saved.sets, set];
  plan.promptSetId = set.id;
  return () => {
    settings.nai.promptSets = saved.sets;
    plan.promptSetId = saved.promptSetId;
  };
}

/**
 * 去掉恒置顶的破限词(messages[0])后的全部系统消息 = 后端书写规范 + 任务协议 + 思维链。
 * 破限词是内置 NVWA 核心,自带「成年人」等字样;要锁「某后端专属条款别漏进另一后端」
 * 的断言必须绕开它,否则不管规范写成什么都红。
 */
function backendSpecAndThinking(messages: { content: string }[]): string {
  return messages
    .slice(1)
    .map(m => m.content)
    .join('\n');
}

function context(): STContext {
  return {
    chat: [
      { name: 'User', is_user: true, is_system: false, mes: '上一层' },
      { name: 'Char', is_user: false, is_system: false, mes: '目标第一行\n\n目标第三行' },
    ],
    chatMetadata: {},
    name1: 'User',
    name2: 'Char',
    getCurrentChatId: () => 'chat-a',
    getRequestHeaders: () => ({}),
    saveMetadataDebounced: () => undefined,
    saveChat: async () => undefined,
    eventSource: { on: () => undefined },
    eventTypes: {
      USER_MESSAGE_RENDERED: 'user',
      CHARACTER_MESSAGE_RENDERED: 'character',
      MESSAGE_SENT: 'sent',
      GENERATION_STARTED: 'started',
      GENERATION_ENDED: 'ended',
      CHAT_CHANGED: 'changed',
      MESSAGE_EDITED: 'edited',
      MESSAGE_UPDATED: 'updated',
      MESSAGE_SWIPED: 'swiped',
      MESSAGE_DELETED: 'deleted',
    },
  };
}

describe('auto tag prompt', () => {
  it('marks only clean target paragraphs without pulling user messages before the earliest selected AI floor', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 3,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts({ jailbreak: '附加规则' }),
    };
    const messages = await buildAutoTagMessages(context(), 1, options, null);

    expect(messages[0].content).toContain('附加规则');
    expect(messages.some(m => m.role === 'system' && m.content.includes('你是严谨的剧情画面规划与生图提示词编写员'))).toBe(true);
    expect(messages.some(m => m.content.includes('除一个 <thinking> 块和一个 JSON 对象外'))).toBe(true);
    expect(messages.some(m => m.content.includes('最终结果必须包含且只能包含一个可解析的 JSON 对象'))).toBe(true);
    expect(messages.some(m => m.content.includes('images 数量必须在 0～3 之间'))).toBe(true);
    expect(messages.some(m => m.content.includes('没有值得绘制的可见瞬间时可以返回空数组'))).toBe(true);
    expect(messages.some(m => m.content.includes('不得包含质量词'))).toBe(true);
    expect(messages.some(m => m.content.includes('先完成角色建档与变化检查'))).toBe(true);
    expect(messages.some(m => m.content.includes('同一事件的相邻动作'))).toBe(true);
    expect(messages.some(m => m.content.includes('两人同框不等于必须横屏'))).toBe(true);
    expect(messages.some(m => m.content.includes('"field":"new"'))).toBe(true);
    expect(messages.some(m => m.content.includes('"hair":"long black hair","eyes":"blue eyes"'))).toBe(true);
    expect(messages.some(m => m.content.includes('首次出场就必须建档'))).toBe(true);
    expect(messages.some(m => m.content.includes('角色卡、世界书、柏宝书或持续剧情'))).toBe(true);
    expect(messages.some(m => m.content.includes('hair 与 eyes 必填'))).toBe(true);
    expect(messages.some(m => m.content.includes('"position":"P2"'))).toBe(true);
    expect(messages.some(m => m.content.includes('后续不得重新随机'))).toBe(true);
    // 建档不受入选与否影响,也不受位置门控 —— 这两条是修复的核心,措辞必须在协议里
    expect(messages.some(m => m.content.includes('不论他是否入选本次图片'))).toBe(true);
    expect(messages.some(m => m.content.includes('建档在本楼全程有效'))).toBe(true);
    // 已撤销的 characters 审计:不得回流到协议里
    expect(messages.some(m => m.content.includes('characters'))).toBe(false);
    expect(messages.some(m => m.content.includes('"tag":"@小雪'))).toBe(false);
    const user = messages[messages.length - 1];
    expect(user.role).toBe('user');
    expect(user.content).toContain('【角色固定外貌库】[system-maintained; currently empty]');
    expect(user.content).toContain('当前为空，没有任何角色已建档');
    expect(user.content).not.toContain('上一层');
    expect(user.content).toContain('目标第一行 ⟦P1⟧\n\n目标第三行 ⟦P2⟧');
    expect(user.content).not.toContain('[L0001]');
    expect(messages.some(message => message.content.includes('"position"'))).toBe(true);
  });

  it('turns a positive minimum into a strict image-count range', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 2,
      maxImages: 4,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(context(), 1, options, null);

    expect(messages.some(m => m.content.includes('images 数量必须在 2～4 之间'))).toBe(true);
    expect(messages.some(m => m.content.includes('下限 2 是用户明确要求'))).toBe(true);
    expect(messages.some(m => m.content.includes('不得返回少于 2 张或空数组'))).toBe(true);
  });

  it('uses the prepared target snapshot without recomputing position IDs', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(
      context(),
      1,
      options,
      null,
      {
        promptText: '请求开始时的正文快照 ⟦P9⟧',
        segments: [{ id: 'P9', sourceLine: 7, text: '请求开始时的正文快照' }],
      },
    );
    const user = messages[messages.length - 1];

    expect(user.content).toContain('请求开始时的正文快照 ⟦P9⟧');
    expect(user.content).not.toContain('目标第一行 ⟦P1⟧');
  });

  it('counts context by AI floors, keeps interleaved user floors, and preserves prior image tags', async () => {
    const ctx = context();
    ctx.chat = [
      { name: 'User', is_user: true, is_system: false, mes: '更早用户楼' },
      {
        name: 'Char',
        is_user: false,
        is_system: false,
        mes: `<think>隐藏思维</think>
<bbs_start>上午</bbs_start>
上一个 AI 楼
<snow>状态栏</snow>
<bbi_image>1girl, long silver hair, red eyes<size>portrait</size></bbi_image>
<bbs_end>中午</bbs_end>
尾部状态`,
      },
      { name: 'User', is_user: true, is_system: false, mes: '中间用户楼' },
      { name: 'Char', is_user: false, is_system: false, mes: '当前目标楼' },
    ];
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };

    const oldTags = [...settings.excludes.customStripTags];
    const messages = await (async () => {
      settings.excludes.customStripTags = ['snow'];
      try {
        return await buildAutoTagMessages(ctx, 3, options, null);
      } finally {
        settings.excludes.customStripTags = oldTags;
      }
    })();
    const user = messages[messages.length - 1];
    expect(user.content).not.toContain('更早用户楼');
    expect(user.content).toContain('上一个 AI 楼');
    expect(user.content).toContain('<bbi_image>1girl, long silver hair, red eyes<size>portrait</size></bbi_image>');
    expect(user.content).toContain('中间用户楼');
    expect(user.content).not.toContain('隐藏思维');
    expect(user.content).not.toContain('状态栏');
    expect(user.content).not.toContain('尾部状态');
    expect(user.content).not.toContain('上下文楼层');
    expect(user.content).toContain('当前目标楼 ⟦P1⟧');
    expect(user.content).not.toContain('上一个 AI 楼 ⟦P');
  });

  it('attaches the built-in thinking checklist by default', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(context(), 1, options, null);

    const thinkingMsg = messages.find(m => m.content.includes('输出前思考清单'));
    expect(thinkingMsg?.role).toBe('system');

    // 两层结构:A~E 是整楼一次的全局判断,第二层是逐图槽位块。
    // 结构骨架比逐字文案更值得钉——散装 bullet 正是模型把每图压成一句话的原因。
    expect(thinkingMsg?.content).toContain('第一层｜全局判断（整楼各做一次）');
    expect(thinkingMsg?.content).toContain('第二层｜逐张图槽位块');
    expect(thinkingMsg?.content).toContain('不得合并、不得跨图共用一份');
    expect(thinkingMsg?.content).toContain('第三层｜落笔前自查');
    for (const slot of ['人物：', '核心动作：', '景别：', '场景：', '环境光：', 'size：']) {
      expect(thinkingMsg?.content).toContain(slot);
    }
    expect(thinkingMsg?.content).toContain('<角色名>｜表情｜视线｜本镜头可见服装｜临时状态｜个人动作');
    expect(thinkingMsg?.content).toContain('确实不适用的槽位写 "-"');
    expect(thinkingMsg?.content).toContain('核心动作、景别、表情、视线、场景、环境光、size 七项永远不得为 "-"');
    // 表情/视线此前全库没有槽位,是「木脸」的根因;两个后端规范也要各带一份。
    expect(thinkingMsg?.content).toContain('两项都不得留空，面无表情也要主动填 expressionless');
    expect(thinkingMsg?.content).toContain('表情与视线填后端规范给出的标准 danbooru 词');
    expect(thinkingMsg?.content).toContain('没有漏掉表情、视线或环境光');
    // 不再发送 assistant 预填充,消息以 user 任务消息收尾。
    expect(thinkingMsg?.content).toContain('不得开启第二个 <thinking> 块');

    // 以下是重写前就必须守住的既有约束,逐条确认没有在重构中丢失。
    expect(thinkingMsg?.content).toContain('不得把临时状态恢复成角色默认值');
    expect(thinkingMsg?.content).toContain('即使 images 为空也不能跳过这一步');
    expect(thinkingMsg?.content).toContain('视觉明确度、剧情重要度、动作完整度');
    expect(thinkingMsg?.content).toContain('下限大于 0 时从较次但仍可见的候选中补足');
    expect(thinkingMsg?.content).toContain('一次快门完整拍下');
    // size 判定口径瘦身后只留在后端规范一份(thinking 与协议都不再复述),
    // 但整套消息里必须仍有且有这一份,否则模型无从判断横竖。
    expect(messages.some(m => m.content.includes('双人近距离构图可写 portrait'))).toBe(true);
    expect(thinkingMsg?.content).not.toContain('双人近距离可 portrait');
    expect(thinkingMsg?.content).toContain('只跳过没有视觉变化的对话');
    expect(thinkingMsg?.content).toContain('首次出场就建档');
    expect(thinkingMsg?.content).toContain('不论他是否入选本次图片');
    expect(thinkingMsg?.content).toContain('建档在本楼全程有效');
    // 建档的 hair 必须带长度/发型:只写颜色的旧措辞会让模型以 black hair 过关。
    expect(thinkingMsg?.content).toContain('hair 必须同时带发色和长度/发型');
    expect(thinkingMsg?.content).not.toContain('hair 与 eyes 都不得留空');
    // 白皙肤色词禁令(ComfyUI 默认肤色已够白,叠 pale skin 会白得失真):
    // 规范给禁令,思维链第三层给落笔前的检查位;tan/dark skin 是豁免项。
    expect(messages.some(m => m.content.includes('白皙词一律禁止'))).toBe(true);
    expect(thinkingMsg?.content).toContain('白皙肤色词混进任何一张图');
    expect(thinkingMsg?.content).toContain('tan、dark skin 不在此列');
    // 建档字段的详细写法瘦身后只留在任务协议一份,thinking 不再复述。
    expect(messages.some(m => m.content.includes('建档写法：{"name":"角色名","field":"new"'))).toBe(true);
    // 新旧档案的 position 语义、时代判断的发挥边界:瘦身后各自只留一份权威副本
    // (分别在任务协议与后端规范),thinking 不再复述,但整套消息里必须仍在。
    expect(messages.some(m => m.content.includes('该位置之前的图片使用旧档案'))).toBe(true);
    expect(messages.some(m => m.content.includes('证据较少时可以合理补全时代风格'))).toBe(true);
    expect(thinkingMsg?.content).toContain('不得退回中性服装或默认现代都市');
    expect(thinkingMsg?.content).toContain('把未知的场景事实具体化');
    // 泥地/地形禁令原本 3 份(规范 + 槽位 + 自查),瘦身后规范留完整版、
    // thinking 只留一句「没依据就别写」。outdoors/forest 的具体口径归规范。
    expect(messages.some(m => m.content.includes('只确定“森林”时写 forest 即可'))).toBe(true);
    expect(messages.some(m => m.content.includes('不得为了丰富画面自行添加泥地、土路'))).toBe(true);
    expect(thinkingMsg?.content).toContain('没依据就别写');
    expect(thinkingMsg?.content).toContain('没依据就删除');
    expect(thinkingMsg?.content).toContain('只有名字实际列在【角色固定外貌库】区块中的才算已建档');
    expect(thinkingMsg?.content).toContain('按正文 P 位置维护每个角色的临时服装');
    expect(thinkingMsg?.content).toContain('视觉指纹');
    expect(thinkingMsg?.content).toContain('版型/剪裁 + 主色 + 关键部件');
    expect(thinkingMsg?.content).toContain('裤袜含颜色与透明度');
    expect(thinkingMsg?.content).toContain('模型会自行重新设计的孤立词');
    // 槽位侧同样要挡住笼统词,否则 C 段定了 navy school blazer、槽位里仍退回 school uniform。
    expect(thinkingMsg?.content).toContain('槽位里不许退回 school uniform、dress、pantyhose 这种笼统孤立词');
    expect(thinkingMsg?.content).toContain('多人画面每人的服装各写各的');
    // 自查项要点名服装,上一版只提「表情视线」,模型自查时就只核对了表情视线。
    expect(thinkingMsg?.content).toContain('没有谁的衣服只写在槽位里却没进 tag');
    // 配角只写「弯腰换鞋」不写表情词 → tag 里他没有表情。角色行必须逐人写全英文词。
    expect(thinkingMsg?.content).toContain('配角也要写全');
    expect(thinkingMsg?.content).toContain('这一行没有表情词');
    expect(thinkingMsg?.content).toContain('每个入画角色都各有一个绑定到自己的表情词和视线词');
    // 超限重选必须发生在 E 段,不能等到第三层「让位」——那几块槽位是白写的。
    expect(thinkingMsg?.content).toContain('写出 P 列表之前先数一遍');
    expect(thinkingMsg?.content).toContain('这一层只核对、不改决定');
    expect(messages.some(m => m.content.includes('navy school blazer, white collared shirt, red ribbon'))).toBe(true);
    expect(thinkingMsg?.content).toContain('镜头外不可见的部件可以省略，但省略不等于脱掉');
    expect(thinkingMsg?.content).toContain('没有散落的无主特征');
    expect(messages.some(m => m.content.includes('每个在场正式角色必须二选一'))).toBe(true);
    expect(messages.some(m => m.content.includes('禁止把两人的外貌特征散放成无法归属的一串公共 tag'))).toBe(true);
    expect(thinkingMsg?.content).toContain('定一套具体、自洽的时代/文明/视觉体系并全楼沿用');
    expect(messages.some(m => m.content.includes('必须先判断，并主动具体化'))).toBe(true);
    expect(messages.some(m => m.content.includes('具体不等于编造'))).toBe(true);
    expect(messages.some(m => m.content.includes('不得为了丰富画面自行添加泥地、土路'))).toBe(true);
    expect(messages.some(m => m.content.includes('允许为了完成画面作合理猜测'))).toBe(false);
    const last = messages[messages.length - 1];
    expect(last.role).toBe('user');
    expect(last.content).toContain('目标正文');
  });

  it('uses custom thinking when provided', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const restore = useComfyPromptSet({ thinking: '自定义清单' });
    let messages: Awaited<ReturnType<typeof buildAutoTagMessages>>;
    try {
      messages = await buildAutoTagMessages(context(), 1, options, null);
    } finally {
      restore();
    }

    expect(messages.some(m => m.content.includes('自定义清单'))).toBe(true);
    expect(messages.some(m => m.content.includes('输出前思考清单'))).toBe(false);
    // 预填充功能已移除:消息里不应再出现 assistant 角色。
    expect(messages.some(m => m.role === 'assistant')).toBe(false);
  });

  // 思维链按后端各存一份。改 ComfyUI 那份不能影响 NAI——共用一份正是 V5 被要求填
  // 「景别/环境光/邻接绑定」这类它的规范从未教过的字段的根因。
  it('picks the thinking checklist per backend and never crosses them over', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts({
        naiThinking: 'NAI-CHECKLIST',
      }),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    const restoreComfySet = useComfyPromptSet({ thinking: 'COMFY-CHECKLIST' });
    const restoreNaiSet = useNaiPromptSet({ thinking: 'NAIV5-CHECKLIST' });
    try {
      const cases = [
        { backend: 'comfyui', model: oldModel, want: 'COMFY-CHECKLIST' },
        // 单串分支的代表换成原版 NAI4:4.5 起走 Character Prompts 分支(自然语言是 4.5 引入的)
        // ⚠ NAI4 已从 NAI_MODELS 撤下(设置页选不到了),但 prompt.ts 的单串分支与
        // naiSpec/naiThinking 两个键都还在,故这条继续按字符串锁住分支归属。
        { backend: 'nai', model: 'nai-diffusion-4-full', want: 'NAI-CHECKLIST' },
        { backend: 'nai', model: 'nai-diffusion-4-5-full', want: 'NAIV5-CHECKLIST' },
        { backend: 'nai', model: 'nai-diffusion-5-full', want: 'NAIV5-CHECKLIST' },
      ] as const;
      const all = ['COMFY-CHECKLIST', 'NAI-CHECKLIST', 'NAIV5-CHECKLIST'];
      for (const { backend, model, want } of cases) {
        settings.defaultBackend = backend;
        activeNaiPlan().model = model;
        const messages = await buildAutoTagMessages(context(), 1, options, null);
        const text = messages.map(m => m.content).join('\n');
        for (const marker of all) {
          expect([backend, model, marker, text.includes(marker)]).toEqual([
            backend,
            model,
            marker,
            marker === want,
          ]);
        }
      }
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
      restoreNaiSet();
      restoreComfySet();
    }
  });

  // 身份 tag 与 NSFW 的思维链落点:0.1.16 的旧清单本来有(身份 tag 定词+自查 / NAI 专属
  // NSFW 条款+自查),三层重写时三份全丢——规则只在 spec 里、思考回路没有检查位,
  // 漏写概率回升。这条钉死三份各自的落点口径,且 NSFW 不带年龄限定。
  it('keeps fandom identity and NSFW checkpoints inside each backend thinking', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      // ComfyUI:身份 tag 定词 + 括号转义提醒 + negative 条件自查(只有 Comfy 工作流会有
      // negative 键);Comfy spec 无 NSFW 条款,思维链也不加。
      settings.defaultBackend = 'comfyui';
      let text = (await buildAutoTagMessages(context(), 1, options, null))
        .map(m => m.content)
        .join('\n');
      expect(text).toContain('判定为同人时同一行定出最终身份 tag 词');
      expect(text).toContain(
        '每个同人角色的 tag 串里都有 B 段定下的 character name \\(copyright name\\) 身份 tag',
      );
      expect(text).toContain('若本图协议含 negative 键');
      expect(text).not.toContain('若本图是显式 NSFW 场景');
      // spec 的转义指导必须原样到达模型:模板字符串里 \( 会被烹饪成 (,
      // 0.1.16 起这条实际发给模型的就是未转义括号,一直是坏的。
      expect(text).toContain('实际提示词形态为 character name \\(copyright name\\)');
      expect(text).toContain('"character name \\\\(copyright name\\\\)"');
      expect(text).not.toContain('形态为 character name (copyright name)');
      // 白皙肤色词禁令只给 ComfyUI:本地模型默认肤色已够白,再叠 pale skin 会白得失真。
      expect(text).toContain('白皙词一律禁止');
      expect(text).toContain('白皙肤色词混进任何一张图');

      // NAI 4 系:身份 tag 不转义 + 显式 NSFW 解剖落点(从有变无的回归,此处补回)。
      // 负面词由后端按模型固定附加,AI 不写 negative——不该有 negative 条件自查。
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-4-5-full';
      const nai45 = await buildAutoTagMessages(context(), 1, options, null);
      text = nai45.map(m => m.content).join('\n');
      expect(text).toContain('判定为同人时同一行定出最终身份 tag 词');
      expect(text).toContain('不转义圆括号');
      expect(text).toContain('若正文明确为显式 NSFW 场景');
      expect(text).toContain('若本图是显式 NSFW 场景');
      expect(text).not.toContain('若本图协议含 negative 键');
      // 「成年人」是 Comfy 专属成年自查条款的标记词;破限词(NVWA 核心)自身就含这个词,
      // 故只查后端规范与思维链(messages[0] 恒为破限词)。
      expect(backendSpecAndThinking(nai45)).not.toContain('成年人');
      // NAI 侧用户没有白痘问题,不引入这条禁令。
      expect(text).not.toContain('白皙肤色词');
      expect(text).not.toContain('白皙词一律禁止');

      // NAI V5:身份 tag 落点是 characters[].tag 首位;NSFW 按 Base/角色块分工;
      // contentRule 明令禁止 negative tags,不该有 negative 条件自查。
      activeNaiPlan().model = 'nai-diffusion-5-full';
      const nai5 = await buildAutoTagMessages(context(), 1, options, null);
      text = nai5.map(m => m.content).join('\n');
      expect(text).toContain('身份 tag 必须写进档案');
      expect(text).toContain('每个同人角色的身份 tag 都逐字照抄自档案 fandom 字段');
      expect(text).toContain('若正文明确为显式 NSFW 场景');
      expect(text).toContain('若本图是显式 NSFW 场景');
      expect(text).not.toContain('若本图协议含 negative 键');
      expect(backendSpecAndThinking(nai5)).not.toContain('成年人');
      expect(text).not.toContain('白皙肤色词');
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // NAI V5 用 Base + characters[] 隔离每个人,其规范第 8 条明令禁止 ComfyUI 的邻接绑定。
  // 旧版三后端共用一份思维链时,V5 被要求做规范禁止的事——这条钉死不再回流。
  it('gives NAI V5 a Base/character slot block with no adjacency-binding wording', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      const text = messages.map(m => m.content).join('\n');

      // 邻接绑定的每种措辞都不得出现在 V5 路径上。
      for (const banned of [
        '落 tag 时各自绑定',
        'on silver hair girl',
        'on green hair girl',
        '没主人的笼统孤立词',
        '人物：<人数 tag',
        '区分性称谓邻接绑定',
      ]) {
        expect([banned, text.includes(banned)]).toEqual([banned, false]);
      }

      // 取而代之的是 Base 块 + 每角色块。
      expect(text).toContain('■ P<编号>｜Base');
      expect(text).toContain('■ P<编号>｜<角色名或正文指称>');
      // 角色块按取景框、不按档案:块名允许正文指称,固定外貌槽给【一次性】留了合法填法。
      // 旧口径「照抄库中/刚建档的字段」是唯一来源,无名角色在这个槽位上无路可走——
      // 于是模型宁可放弃画面(见「无名角色入画」问题文档),这条钉死不再回流。
      expect(text).toContain('【一次性】角色用正文的指称原词作块名');
      expect(text).toContain('【一次性】按世界观一次性补全');
      expect(text).toContain('不要用邻接绑定');
      expect(text).toContain('Base 块与角色块的分工是硬边界');
      expect(text).toContain('落 JSON 时进他自己的 characters[].tag');
      // 单人画面没有多人互动:核心互动槽写 "-",唯一角色的动作进他角色块的个人动作——
      // 旧口径让单人接触点写进 Base 槽,与「个人动作只进角色块」的分工规则直接打架。
      expect(text).toContain('单人画面本槽写 "-"');
      expect(text).not.toContain('单人画面写该角色与场景/道具的接触点');
      // 第三层逐槽点名核对:实跑里模型把环境光丢了、自查却声称「覆盖了全部槽位」。
      // 点名清单必须含多人画面的核心互动——只在单人画面才允许 "-" 跳过。
      expect(text).toContain('逐槽核对过');
      expect(text).toContain('环境光不许漏');
      expect(text).toContain('多人画面的核心互动');
      // 服装视觉指纹与协议形态无关,三份思维链都要保住。
      expect(text).toContain('槽位里不许退回 school uniform、dress、pantyhose 这种笼统孤立词');
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // 建档资格 ≠ 入画资格。实跑里模型把「一次性无名路人不建档」读成「无名者不能入画」,
  // 于是放弃了全文最强的戏剧瞬间(核心互动的另一方是个无名对手),转而挑了个能把他
  // 裁出镜头的景别。根因是造名单的谓词写错了:第一层 B 只清点「有名有姓」,那人从未
  // 上册,下游规则根本看不见他。三处必须同时成立,缺一处他就会在某一环被判死刑。
  it('lets unprofiled characters enter the frame on the NAI V5 path', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      const text = messages.map(m => m.content).join('\n');

      // ① 第一层 B 清点「谁在场」而不是「谁有档案」,并逐人标出三类身份。
      expect(text).toContain('逐个列出实际在场的**全部**角色');
      expect(text).toContain('清点的是「谁在场」，不是「谁有档案」');
      expect(text).toContain('【一次性】');
      expect(text).not.toContain('逐个列出实际在场且有名有姓的角色');

      // ② 二选一 → 三选一。只改名单不改自查,那人会以合法身份上册、却在最后一关被
      // 自己判死刑(「每个在场正式角色必须二选一」他两条都占不上)。
      expect(text).toContain('每个在场角色都能三选一');
      expect(text).not.toContain('每个在场正式角色都能二选一');

      // 缺档不能否决核心互动;排除无关在场者仍是合法取景。
      expect(text).toContain('建档资格与入画资格是两回事');
      expect(text).toContain('不得仅因缺档案放弃画面、改选瞬间或裁掉他');

      // 个体/人群只决定入画后的落位,不决定是否值得入画。
      expect(text).toContain('拿不准是个体还是一团时按一团处理');
      expect(text).toContain('People the story treats as a mass rather than as individuals');
      expect(text).toContain('leave them in Base');

      // 编人名是有毒的:name 会随 <characters> 落进正文,而 cleanHistoryText 保留
      // bbi_image,下一楼原样读回——一个假人名与真档案无法区分,会被误建档。
      expect(text).toContain('绝不为他编造人名');
      expect(text).toContain('Never invent a personal name for them');

      // Name consistency 原本是普世律,模型把「没有真名」读成「没有合法名」。
      // 它的全部目的是保护逐字匹配,而一次性角色不参与任何匹配,故必须限定作用域。
      expect(text).toContain('these rules govern characters who have a library entry');
      expect(text).toContain('participates in no matching at all');

      // 人数按取景框算;缺档不能成为裁掉核心互动参与者的理由。
      expect(text).toContain('number of people fully visible inside this frame');
      expect(text).toContain('a missing profile is never a reason to reject a moment or crop that participant out');

      // C 段连坐:名单放宽后,不排除【一次性】会让模型给一次性对手维护服装时间线——
      // 白烧 token,更糟的是强化「他是正经角色」的暗示,反过来诱发建档。
      expect(text).toContain('【一次性】角色不在本段占行');

      // 示例本身曾是反面教材:Base 写 2girls 却只给一条 Character Prompt,
      // 正好演示了「另一个人没有落位」。示例必须演示要求的行为。
      expect(text).toContain('三年级队长');
      expect(text).not.toContain('"tag":"2girls, classroom, sunset, medium shot"');
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // 只验证规则装配;实际取景是否突出主要角色仍需用剧情实跑。
  it.each(['nai-diffusion-4-5-full', 'nai-diffusion-5-full'] as const)(
    'prioritizes principal characters without requiring every present person in frame (%s)',
    async model => {
      const options: AutoTagSettings = {
        enabled: true,
        contextMessages: 2,
        minImages: 0,
        maxImages: 2,
        retryCount: 1,
        autoGenerate: true,
        prompts: prompts(),
      };
      const oldBackend = settings.defaultBackend;
      const oldModel = activeNaiPlan().model;
      try {
        settings.defaultBackend = 'nai';
        activeNaiPlan().model = model;
        const messages = await buildAutoTagMessages(context(), 1, options, null);
        const contract = messages.find(m => m.content.startsWith('你是严谨的剧情画面规划'))!.content;
        const thinking = messages.find(m => m.content.startsWith('【输出前思考清单】'))!.content;
        const spec = messages.find(m => m.content.startsWith('[NovelAI'))!.content;
        const selection = thinking.split('E. 选段\n')[1].split('第二层｜')[0];

        expect(contract).toContain('优先表现正文中玩家主角和主要角色的表情、状态、行动及关系');
        expect(contract).toContain('主要角色单独出镜同样成立');
        expect(contract).toContain('不得把不在场者加入画面');
        expect(contract).toContain('主要角色依据设定与剧情判断，不等同于所有已建档角色');
        expect(contract).toContain('仅仅在场不构成入画理由');
        expect(contract).toContain('Anonymous crowds visible in the frame remain in Base');
        // 规范与思维链统一指向任务协议的出场角色策略,避免与非 auto 策略冲突
        expect(selection).toContain('严格按任务协议的出场角色策略执行');
        expect(selection).toContain('不以有无档案或是否有名字给候选加减分');
        expect(selection).toContain('先确定本图要突出的主体与核心互动，再按出场角色策略决定谁入镜');
        expect(selection).toContain('若人群本身承载核心互动则保留');
        expect(thinking).toContain('清点名单不是入画名单');
        expect(thinking).toContain('每个本图可见的个体角色各写一块');
        expect(thinking).toContain('入画时才在他自己的角色块里补外貌');
        expect(thinking).toContain('画面遵守任务协议的出场角色策略并保持 E 段选定的主体和核心互动');
        expect(thinking).not.toContain('每个在场角色各');
        expect(thinking).not.toContain('入画资格只看正文是否写他在场');
        expect(spec).toContain('Only include them when the chosen frame needs the crowd');
        expect(spec).toContain('Decide who appears in frame according to the cast strategy in the task contract');
        expect(spec).toContain('Keep an unnamed participant when needed to show the core interaction');
        expect(spec).not.toContain('an extra body in Base costs a little rendering polish');
      } finally {
        settings.defaultBackend = oldBackend;
        activeNaiPlan().model = oldModel;
      }
    },
  );

  // 思维链要求填景别/环境光/size,V5 规范里原本没有任何判据——模型只能瞎猜。
  it('teaches NAI V5 the visual-completion doctrine its slots depend on', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      const text = messages.map(m => m.content).join('\n');

      expect(text).toContain('Write exactly one shot distance');
      expect(text).toContain('must contain this image');
      expect(text).toContain('Keep body tags consistent with the shot distance');
      // 表情词表与另两份对齐:思维链是白名单制(规范没列的一律不许用),
      // 少列一个词等于禁用一个词。
      expect(text).toContain('smile, grin, laughing, blush');
      expect(text).toContain('crying, tears, angry');
      expect(text).toContain('worried, scared, smug');
      expect(text).toContain('open mouth, clenched teeth');
      // d46ae82 的地形修复此前从未覆盖 V5 路径。
      expect(text).toContain('never add muddy ground, dirt path, wetland, puddles');
      expect(text).toContain('Orientation (the size key)');
      expect(text).toContain('When unsure, write portrait');
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // 原版 NAI4 的 char_captions 恒为空(nai.ts),协议形态与 ComfyUI 一样是单条 tag 串,
  // 一样需要邻接绑定——但 NAI 规范里此前一条多人规则、一个示例都没有。
  // (4.5 起走 Character Prompts 分支,归属另一份规范,不适用邻接绑定。)
  it('gives NAI 4 the multi-character binding rules and a worked example', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-4-full';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      const text = messages.map(m => m.content).join('\n');

      expect(text).toContain('多人画面（两人及以上）额外规则');
      expect(text).toContain('white dress on green hair girl');
      expect(text).toContain('petite on silver hair girl');
      expect(text).toContain('black hair girl smiling, silver hair girl looking at another');
      expect(text).toContain('dark trousers on black hair boy');
      // 示例是规则的靠山:只有条文没有示例时模型照抄不到写法。
      expect(text).toContain('多人 tag 示例');
      // NAI 不吃 ComfyUI 的权重括号转义,那条不该跟着复制过来。
      expect(text).not.toContain('ComfyUI 会把未转义圆括号当作权重语法');
      // 排序统一到「构图紧跟人数」口径:与 Comfy 一致,也与多人规则原文一致;
      // 旧的「镜头构图放末尾」排序表和示例曾与此自相矛盾。
      expect(text).toContain('人数/主体 → 镜头构图 → 外貌');
      expect(text).not.toContain('场景 → 光线氛围 → 镜头构图');
      expect(text).toContain('2girls, medium shot, long hair');
      expect(text).not.toContain('park, sunset, medium shot');
      // 视线词表笔误:eyes closed 是 closed eyes 的别名,同 tag 两种词序不该并列。
      expect(text).not.toContain('eyes closed');
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  it('has the library dictate copied field values instead of @ placeholders', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const library = '【角色固定外貌库(系统维护)】\n小雪: 1girl, long silver hair';
    const messages = await buildAutoTagMessages(context(), 1, options, null, undefined, library);

    // 示例改用实际外貌串;@占位符已撤回(见 charAnchors.ts 文件头)
    expect(messages.some(m => m.content.includes('"tag":"1girl, long silver hair, red eyes, white dress"'))).toBe(true);
    expect(messages.some(m => m.content.includes('@小雪'))).toBe(false);
    expect(messages.some(m => m.content.includes('系统会替换成库中最新 tag'))).toBe(false);
    // 照抄库中字段 + 一张图只写一遍,是本次回退的两条核心措辞
    expect(messages.some(m => m.content.includes('照抄库中/刚建档的字段值'))).toBe(true);
    expect(messages.some(m => m.content.includes('只写一遍'))).toBe(true);
    expect(messages[messages.length - 1].content).toContain(library);
    expect(messages[messages.length - 1].content).not.toContain('currently empty');
  });

  it('forbids poses and scenes from entering the appearance profile', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(context(), 1, options, null);

    // 档案会在之后每张图被照抄,姿势/场景混进字段会让角色永远保持那个姿势
    expect(messages.some(m => m.content.includes('lying on carpet'))).toBe(true);
    expect(messages.some(m => m.content.includes('长期不变的身体特征'))).toBe(true);
  });

  it('keeps first-appearance profiling enabled when BaiBai Book memory exists', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(
      context(),
      1,
      options,
      {
        timing: 'before_latest',
        text: '【角色参考】已有其他角色',
        roles: [],
      },
    );

    expect(messages.some(message => message.content.includes('首次出场就必须'))).toBe(true);
    expect(messages.some(message => message.content.includes('柏宝书本次未提供'))).toBe(false);
  });

  it('uses the dedicated NAI V5 Base and Character Prompt contract', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      expect(messages.some(message => message.content.includes('one Base Prompt plus zero or more native Character Prompts'))).toBe(true);
      expect(messages.some(message => message.content.includes('"characters":['))).toBe(true);
      expect(messages.some(message => message.content.includes('source# / target# / mutual#'))).toBe(true);
      expect(messages.some(message => message.content.includes('Character tag uses girl/boy without a numeric count'))).toBe(true);
      expect(messages.some(message => message.content.includes('every field:"new" change must include a non-empty nl'))).toBe(true);
      expect(messages.some(message => message.content.includes('Expression and gaze are mandatory for every character'))).toBe(true);
      // Base 的全局性对 tag 与 nl 同样成立:实跑里模型把单角色的制服/体型写进 Base nl,
      // 与角色 nl 重复——旧文本只把禁令写在 tag 层面。
      expect(messages.some(message => message.content.includes('this applies to the Base nl as much as to the Base tag'))).toBe(true);
      expect(messages.some(message => message.content.includes('never put one character\'s appearance, outfit, or individual action in the Base nl'))).toBe(true);
      // 建档 nl 只写固定外貌:临时服装进了永久档案的 nl,会跟着之后每楼走。
      expect(messages.some(message => message.content.includes('temporary states never enter the profile'))).toBe(true);
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // 表情/视线此前在三个后端规范里都没有位置,思维链槽位填了也会在转 tag 时丢掉。
  it('reserves an expression/gaze slot in the tag ordering of both tag-based backends', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const oldModel = activeNaiPlan().model;
    try {
      for (const backend of ['comfyui', 'nai'] as const) {
        settings.defaultBackend = backend;
        if (backend === 'nai') activeNaiPlan().model = 'nai-diffusion-4-full';
        const messages = await buildAutoTagMessages(context(), 1, options, null);
        const spec = messages.find(m => m.content.includes('从重要到次要排列'));
        expect(spec?.content).toContain('动作姿态 → 表情视线 → 场景');
        expect(spec?.content).toContain('表情与视线每张图都要写，不得省略');
        expect(spec?.content).toContain('判断为面无表情时也要显式写 expressionless');
        // 首轮实跑漏出 gentle smile / shy expression / neutral curious expression
        // 这类非 danbooru 词组:槽位填对了,转 tag 时原样直译。规范里要给限定词表。
        expect(spec?.content).toContain('必须使用模型认识的标准 danbooru 词，不得自创描述性词组');
        expect(spec?.content).toContain('gentle smile 写 smile，shy expression 写 blush');
        expect(spec?.content).toContain('puffy cheeks');
      }
    } finally {
      settings.defaultBackend = oldBackend;
      activeNaiPlan().model = oldModel;
    }
  });

  // 同一轮实跑里 P11 两人各自的 looking at another 被合并成一个裸 tag,
  // petite / black pantyhose 也脱离了 on green hair girl 绑定。
  it('binds per-character expression, gaze and body type in multi-character ComfyUI tags', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    try {
      settings.defaultBackend = 'comfyui';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      const spec = messages.find(m => m.content.includes('多人画面（两人及以上）额外规则'));
      expect(spec?.content).toContain('表情与视线同样是**每人各一份、必须绑定**的特征');
      expect(spec?.content).toContain('另一人变成默认木脸');
      expect(spec?.content).toContain('两人表情或视线恰好相同时也各写一份带称谓的');
      expect(spec?.content).toContain('体型词（petite、tall、muscular 等）不是锚点，必须绑定到具体角色');
      // 规则没有示例撑腰就是空话:实跑里模型照着示例串抄结构,petite/loli 仍然裸写。
      expect(spec?.content).toContain('petite on silver hair girl');
      // 发色瞳色是绑定锚点,裸列才对——不能被上一条误伤成 black hair on black hair girl。
      expect(spec?.content).toContain('发色、瞳色本身是用来指认角色的锚点，照常裸列即可');
      // 瘦身时删掉「不许退回笼统词」当轮就复发:tag 里裸写 school uniform +
      // black opaque pantyhose,男孩的 white shirt/dark pants 干脆没进 tag。
      expect(spec?.content).toContain('同类不同款的服装尤其要绑定，不能靠一个统称糊过去');
      expect(spec?.content).toContain('dark pleated skirt on green hair girl');
      expect(spec?.content).toContain('white shirt on black hair boy');
      expect(spec?.content).toContain('会让模型把裙子套到男生身上');
      // 示例串要真的示范绑定写法,否则模型照着旧示例抄裸 tag。
      expect(spec?.content).toContain('black hair girl smile, black hair girl looking at viewer');
      expect(spec?.content).toContain('silver hair girl blush, silver hair girl looking away');
    } finally {
      settings.defaultBackend = oldBackend;
    }
  });

  // 槽位本身也要挡住中文描述,否则先漏进槽位再漏进 tag。
  it('makes the per-image slot block demand canonical danbooru expression words', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const messages = await buildAutoTagMessages(context(), 1, options, null);
    const thinkingMsg = messages.find(m => m.content.includes('输出前思考清单'));
    expect(thinkingMsg?.content).toContain('不写中文感受也不自创词组（想写「温柔地笑」就填 smile）');
    expect(thinkingMsg?.content).toContain('多人画面每人各填一份');
    expect(thinkingMsg?.content).toContain('另一人变成默认木脸');
    // 连着两轮实跑都没照抄 ■ 格式,但七个槽位一项没漏——防漏的目的已达成,
    // 形状不是目的。故意不钉「■ 单独成行」这类形态断言,只钉槽位齐全。
    expect(thinkingMsg?.content).toContain('七个槽位一个都不能少');
    // 摇摆的可执行判据:抽象的「别反复权衡」模型每次都觉得自己没在权衡。
    expect(thinkingMsg?.content).toContain('同一个字段在整个 <thinking> 里只准出现一次取值');
    // 不写推演过程的约束保留,但不设字数硬上限——上限会逼着模型为多图多人场景压缩建档判断。
    expect(thinkingMsg?.content).not.toContain('800 字');
    expect(thinkingMsg?.content).toContain('带问号的自问');
    expect(thinkingMsg?.content).toContain('并列候选');
    // 第三层曾自称「落成 tag」,与「不要预写 tag 串」直接打架,实跑里 tag 被写了四遍。
    expect(thinkingMsg?.content).toContain('第三层｜落笔前自查');
    // 上一版只禁「完整 tag/nl 串」,模型钻空子改成在 thinking 里预写整个 JSON 对象
    // (末尾一句 "JSON:" 加一份完整答案),白烧约 800 token。措辞要覆盖 JSON 本身。
    expect(thinkingMsg?.content).toContain('不写完整 tag 串、不写完整 nl 句、更不要写出 JSON 对象');
    expect(thinkingMsg?.content).toContain('答案只在 </thinking> 之后出现一次');
    expect(thinkingMsg?.content).not.toContain('第三层｜落成 tag 并自查');
    expect(thinkingMsg?.content).not.toContain('逐条转成 tag/nl');
  });

  it('requests per-image negative tags only when the ComfyUI workflow uses %negative_prompt%', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    // 工作流改由「当前预设」承载(见 settings.ts 工作流库);默认值恒有一条,直接改它
    const preset = activeComfyPreset();
    const oldWorkflow = preset.workflow;
    try {
      settings.defaultBackend = 'comfyui';
      preset.workflow = JSON.stringify({
        '6': {
          class_type: 'CLIPTextEncode',
          inputs: { text: '%prompt%', negative: '%negative_prompt%' },
        },
      });
      const messages = await buildAutoTagMessages(context(), 1, options, null);

      expect(messages.some(message => message.content.includes('"negative":"extra people'))).toBe(true);
      expect(messages.some(message => message.content.includes('禁止输出通用质量、画质、审美或技术性负面词'))).toBe(true);
      expect(messages.some(message => message.content.includes('worst quality、low quality、blurry'))).toBe(true);
      expect(messages.some(message => message.content.includes('工作流里已有的通用质量负面词'))).toBe(false);
      expect(messages.some(message => message.content.includes('不得使用 @角色占位符'))).toBe(true);
      // 实跑里模型给下雨的正文配了 "negative":"rain, umbrella",反而抵消了 tag 的 wet asphalt。
      expect(messages.some(message => message.content.includes('negative 里绝不能出现正文已明确成立的事实'))).toBe(true);
      expect(messages.some(message => message.content.includes('正文写了在下雨'))).toBe(true);
      // 复发一次:nl 自己写了 drizzle,negative 仍填 rain。禁令必须覆盖「否定自己刚写的内容」。
      expect(messages.some(message => message.content.includes('也不能否定你自己刚写进本图 tag/nl 的任何东西'))).toBe(true);
      expect(messages.some(message => message.content.includes('写完 negative 逐词回看本图的 tag 与 nl'))).toBe(true);
      expect(messages.some(message => message.content.includes('空的 negative 永远比抵消正文的 negative 安全'))).toBe(true);
    } finally {
      settings.defaultBackend = oldBackend;
      preset.workflow = oldWorkflow;
    }
  });

  it('简易模式的动态负面词门槛由模板决定:checkpoint/anima 请求,flux 不请求', async () => {
    const options: AutoTagSettings = {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(),
    };
    const oldBackend = settings.defaultBackend;
    const preset = activeComfyPreset();
    const oldMode = preset.mode;
    const oldTemplate = preset.simple.template;
    try {
      settings.defaultBackend = 'comfyui';
      preset.mode = 'simple';
      preset.simple.template = 'checkpoint';
      const messages = await buildAutoTagMessages(context(), 1, options, null);
      expect(messages.some(message => message.content.includes('"negative":"extra people'))).toBe(true);

      preset.simple.template = 'flux';
      const fluxMessages = await buildAutoTagMessages(context(), 1, options, null);
      expect(fluxMessages.some(message => message.content.includes('"negative":"extra people'))).toBe(false);
    } finally {
      settings.defaultBackend = oldBackend;
      preset.mode = oldMode;
      preset.simple.template = oldTemplate;
    }
  });
});

describe('自然语言条件段 expandNlSections', () => {
  it('{{#nl}} 段只在开启时保留,{{^nl}} 段只在关闭时保留', () => {
    const text = 'A{{#nl}}-on{{/nl}}{{^nl}}-off{{/nl}}B';
    expect(expandNlSections(text, true)).toBe('A-onB');
    expect(expandNlSections(text, false)).toBe('A-offB');
  });

  it('段内可以跨行;没有条件段的文本原样返回(整段替换的 {{nl}} 宏不归它管)', () => {
    const text = 'x{{#nl}}\n第一行\n第二行\n{{/nl}}y';
    expect(expandNlSections(text, true)).toBe('x\n第一行\n第二行\ny');
    expect(expandNlSections(text, false)).toBe('xy');
    expect(expandNlSections('plain {{nl}} text', false)).toBe('plain {{nl}} text');
  });

  it('配不上对的标记原样留着,不吞掉后文', () => {
    // 写错了在请求历史里看得见;静默吞掉的话,漏闭合会把后面整份规范一起删光
    expect(expandNlSections('a{{#nl}}b', false)).toBe('a{{#nl}}b');
    expect(expandNlSections('a{{/nl}}b', true)).toBe('a{{/nl}}b');
  });

  // 内置文本里的标记一旦写错(漏闭合、错拼),整段会连标记带内容原样漏给模型
  it.each([true, false])('全部内置 NAI 与 ComfyUI 规范/思维链展开后不留任何标记(nl=%s)', nlOn => {
    const texts = [
      DEFAULT_NAI_V5_SPEC,
      DEFAULT_NAI_V5_THINKING,
      ...BUILTIN_NAI_PROMPT_SETS.flatMap(set => [set.spec, set.thinking]),
      ...BUILTIN_COMFY_PROMPT_SETS.flatMap(set => [set.spec, set.thinking]),
    ];
    for (const text of texts) {
      expect(expandNlSections(text, nlOn)).not.toMatch(/\{\{[#^/]nl\}\}/);
    }
  });
});

// NAI 4.5 的提示词 token 上限比 V5 紧,自然语言是最占预算的部分 —— 这是开关的由来。
// 口径与 ComfyUI 那个开关相同:只管 AI 写不写,已写进正文的 nl 照常发送。
describe('NAI「生成自然语言」开关与渠道画幅锁', () => {
  function options(overrides: Partial<AutoTagPrompts> = {}): AutoTagSettings {
    return {
      enabled: true,
      contextMessages: 2,
      minImages: 0,
      maxImages: 2,
      retryCount: 1,
      autoGenerate: true,
      prompts: prompts(overrides),
    };
  }

  /** 每条用例都会拨后端与开关:进来时快照,出去时原样放回(settings 是模块级单例)。 */
  function snapshot() {
    const preset = activeComfyPreset();
    const saved = {
      backend: settings.defaultBackend,
      model: activeNaiPlan().model,
      naiNl: activeNaiPlan().naturalLanguage,
      naiLock: activeNaiPlan().orientationLock,
      naiCast: activeNaiPlan().castMode,
      naiPromptSet: activeNaiPlan().promptSetId,
      naiSets: settings.nai.promptSets,
      presetNl: preset.naturalLanguage,
      presetLock: preset.orientationLock,
      presetCast: preset.castMode,
      presetPromptSet: preset.promptSetId,
      comfySets: settings.comfyui.promptSets,
    };
    return {
      preset,
      restore() {
        settings.defaultBackend = saved.backend;
        activeNaiPlan().model = saved.model;
        activeNaiPlan().naturalLanguage = saved.naiNl;
        activeNaiPlan().orientationLock = saved.naiLock;
        activeNaiPlan().castMode = saved.naiCast;
        activeNaiPlan().promptSetId = saved.naiPromptSet;
        settings.nai.promptSets = saved.naiSets;
        preset.naturalLanguage = saved.presetNl;
        preset.orientationLock = saved.presetLock;
        preset.castMode = saved.presetCast;
        preset.promptSetId = saved.presetPromptSet;
        settings.comfyui.promptSets = saved.comfySets;
      },
    };
  }

  const CONTRACT_MARK = '你是严谨的剧情画面规划与生图提示词编写员';
  const NAI_SPEC_MARK = '[NovelAI 4.5/V5 Prompt Specification]';
  const THINKING_MARK = '输出前思考清单';

  function pick(messages: { content: string }[], mark: string): string {
    const found = messages.find(m => m.content.includes(mark));
    expect(found, mark).toBeTruthy();
    return found!.content;
  }

  it.each(['nai-diffusion-4-5-full', 'nai-diffusion-5-full'] as const)(
    '关掉后 %s 的协议、规范、思维链整套切成纯 tag;拨回开启即恢复',
    async model => {
      const state = snapshot();
      try {
        settings.defaultBackend = 'nai';
        activeNaiPlan().model = model;
        activeNaiPlan().naturalLanguage = false;
        const messages = await buildAutoTagMessages(context(), 1, options(), null);
        const contract = pick(messages, CONTRACT_MARK);
        const spec = pick(messages, NAI_SPEC_MARK);
        const thinking = pick(messages, THINKING_MARK);

        // 示例 JSON 里一个 nl 键都不留:模型照抄示例的倾向比照读规则强得多
        expect(contract).not.toContain('"nl"');
        expect(contract).toContain('"characters":[{"name":"小雪"');
        expect(contract).toContain('This output is tag-only');
        expect(contract).toContain('name and tag are both required');
        // 建档也不再要 nl —— runner 验收同一口径(profile.nl),否则会为不存在的要求白耗重试
        expect(contract).not.toContain('every field:"new" change must include a non-empty nl');

        // 规范第 6 条整条换成 tag-only 版本(编号不动),示例与条目形状同步去掉 nl
        expect(spec).toContain('This output is tag-only: write no nl key anywhere');
        expect(spec).toContain('{"name":"...","tag":"..."}');
        expect(spec).not.toContain('"nl":');
        expect(spec).not.toContain('Save adjectival nuance for nl');
        expect(thinking).toContain('本次只写 tag');
        expect(thinking).not.toContain('不写完整 nl 句');
        // 多角色提示词本身不受开关影响:关的只是 nl,characters[] 照样要
        expect(thinking).toContain('characters[]');

        activeNaiPlan().naturalLanguage = true;
        const on = (await buildAutoTagMessages(context(), 1, options(), null))
          .map(m => m.content)
          .join('\n');
        expect(on).toContain('"nl":"A girl stands in a classroom');
        expect(on).toContain('Save adjectival nuance for nl.');
        expect(on).toContain('every field:"new" change must include a non-empty nl');
        expect(on).toContain('不写完整 nl 句');
        expect(on).not.toContain('This output is tag-only');
        expect(on).not.toContain('本次只写 tag');
      } finally {
        state.restore();
      }
    },
  );

  it('自定义规范与思维链同样按开关展开条件段(两个后端各认各的开关)', async () => {
    const state = snapshot();
    const custom = options();
    const restoreNaiSet = useNaiPromptSet({
      spec: 'NAI-SPEC{{#nl}} with-nl{{/nl}}{{^nl}} tag-only{{/nl}}',
      thinking: 'NAI-THINK{{#nl}} with-nl{{/nl}}{{^nl}} tag-only{{/nl}}',
    });
    const restoreComfySet = useComfyPromptSet({
      spec: 'COMFY-SPEC{{#nl}} with-nl{{/nl}}{{^nl}} tag-only{{/nl}}',
      thinking: 'COMFY-THINK{{#nl}} with-nl{{/nl}}{{^nl}} tag-only{{/nl}}',
    });
    const run = async () =>
      (await buildAutoTagMessages(context(), 1, custom, null)).map(m => m.content).join('\n');
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-4-5-full';
      activeNaiPlan().naturalLanguage = false;
      // ComfyUI 那份开着也不该影响 NAI
      state.preset.naturalLanguage = true;
      let text = await run();
      expect(text).toContain('NAI-SPEC tag-only');
      expect(text).toContain('NAI-THINK tag-only');
      expect(text).not.toContain('with-nl');

      activeNaiPlan().naturalLanguage = true;
      text = await run();
      expect(text).toContain('NAI-SPEC with-nl');
      expect(text).toContain('NAI-THINK with-nl');

      settings.defaultBackend = 'comfyui';
      state.preset.naturalLanguage = false;
      text = await run();
      expect(text).toContain('COMFY-SPEC tag-only');
      expect(text).toContain('COMFY-THINK tag-only');
      expect(text).not.toContain('with-nl');

      state.preset.naturalLanguage = true;
      text = await run();
      expect(text).toContain('COMFY-SPEC with-nl');
      expect(text).toContain('COMFY-THINK with-nl');
    } finally {
      restoreComfySet();
      restoreNaiSet();
      state.restore();
    }
  });

  it('NAI 不同出图方案可各自选用不同的提示词集,切方案立即切换规范与思维链', async () => {
    const state = snapshot();
    const savedPlans = settings.nai.plans;
    const savedActive = settings.nai.activePlanId;
    const savedSets = settings.nai.promptSets;
    try {
      settings.defaultBackend = 'nai';
      const setA = { ...newNaiPromptSet('方案 A 提示词'), spec: 'NAI-PLAN-A-SPEC', thinking: 'NAI-PLAN-A-THINK' };
      const setB = { ...newNaiPromptSet('方案 B 提示词'), spec: 'NAI-PLAN-B-SPEC', thinking: '' };
      settings.nai.promptSets = [setA, setB];
      const base = activeNaiPlan();
      const planA = { ...base, id: 'np_a', name: 'A', model: 'nai-diffusion-5-full' as const, promptSetId: setA.id };
      const planB = { ...base, id: 'np_b', name: 'B', model: 'nai-diffusion-4-5-full' as const, promptSetId: setB.id };
      settings.nai.plans = [planA, planB];

      settings.nai.activePlanId = planA.id;
      let text = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(text).toContain('NAI-PLAN-A-SPEC');
      expect(text).toContain('NAI-PLAN-A-THINK');
      expect(text).not.toContain('NAI-PLAN-B-SPEC');

      // 切到方案 B:规范换 B,思维链留空则回落内置默认
      settings.nai.activePlanId = planB.id;
      text = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(text).toContain('NAI-PLAN-B-SPEC');
      expect(text).toContain('输出前思考清单');
      expect(text).not.toContain('NAI-PLAN-A-SPEC');
      expect(text).not.toContain('NAI-PLAN-A-THINK');
    } finally {
      settings.nai.plans = savedPlans;
      settings.nai.activePlanId = savedActive;
      settings.nai.promptSets = savedSets;
      state.restore();
    }
  });

  // 只锁出图不改协议的话,模型照样按横竖判据取景:锁竖时为群像构思宽画面,出图却是竖的
  it('NAI 锁横屏:协议改口为每张都填 landscape,示例同步,不再给选向兜底', async () => {
    const state = snapshot();
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-4-5-full';
      activeNaiPlan().orientationLock = 'landscape';
      const contract = pick(await buildAutoTagMessages(context(), 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('锁定为横图，每张图都填 "landscape"');
      expect(contract).toContain('判据本次不适用');
      expect(contract).toContain('"size":"landscape"}],"changes":[]}');
      expect(contract).not.toContain('拿不准就填 "portrait"');
    } finally {
      state.restore();
    }
  });

  it('ComfyUI 锁看当前工作流那份;NAI 的锁不串过来', async () => {
    const state = snapshot();
    try {
      settings.defaultBackend = 'comfyui';
      activeNaiPlan().orientationLock = 'landscape';
      state.preset.orientationLock = 'portrait';
      let contract = pick(await buildAutoTagMessages(context(), 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('锁定为竖图，每张图都填 "portrait"');
      expect(contract).toContain('"size":"portrait"}],"changes":[]}');

      state.preset.orientationLock = 'auto';
      contract = pick(await buildAutoTagMessages(context(), 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('拿不准就填 "portrait"');
      expect(contract).not.toContain('已由用户在渠道设置里锁定');
    } finally {
      state.restore();
    }
  });

  it('autoTagProfile:按当前后端与其开关算一次,写协议与 runner 验收共用这一份', () => {
    const state = snapshot();
    try {
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-4-5-full';
      activeNaiPlan().naturalLanguage = true;
      activeNaiPlan().orientationLock = 'auto';
      activeNaiPlan().castMode = 'auto';
      expect(autoTagProfile()).toEqual({
        naiCharPrompts: true,
        nl: true,
        lockedSize: null,
        comic: false,
        castMode: 'auto',
      });

      activeNaiPlan().naturalLanguage = false;
      activeNaiPlan().orientationLock = 'portrait';
      activeNaiPlan().castMode = 'char-only';
      expect(autoTagProfile()).toEqual({
        naiCharPrompts: true,
        nl: false,
        lockedSize: 'portrait',
        comic: false,
        castMode: 'char-only',
      });

      // 单串分支(NAI4)的协议本来就不写 nl,开关对它不起作用
      activeNaiPlan().model = 'nai-diffusion-4-full';
      activeNaiPlan().naturalLanguage = true;
      expect(autoTagProfile()).toMatchObject({ naiCharPrompts: false, nl: false, castMode: 'char-only' });

      // ComfyUI:自然语言、画幅锁与出场策略都取当前工作流
      settings.defaultBackend = 'comfyui';
      state.preset.naturalLanguage = true;
      state.preset.orientationLock = 'landscape';
      state.preset.castMode = 'pair';
      expect(autoTagProfile()).toEqual({
        naiCharPrompts: false,
        nl: true,
        lockedSize: 'landscape',
        comic: false,
        castMode: 'pair',
      });

      state.preset.naturalLanguage = false;
      state.preset.orientationLock = 'auto';
      state.preset.castMode = 'auto';
      expect(autoTagProfile()).toEqual({
        naiCharPrompts: false,
        nl: false,
        lockedSize: null,
        comic: false,
        castMode: 'auto',
      });
    } finally {
      state.restore();
    }
  });

  it('漫画方案:协议换成整楼分页 + 分镜,规范与思维链取漫画内置,不看自然语言开关', async () => {
    const state = snapshot();
    const savedKind = state.preset.kind;
    const savedSet = state.preset.promptSetId;
    try {
      settings.defaultBackend = 'comfyui';
      state.preset.kind = 'comic';
      state.preset.promptSetId = 'builtin_comic';
      state.preset.naturalLanguage = true;
      state.preset.orientationLock = 'auto';
      expect(autoTagProfile()).toMatchObject({ comic: true, nl: false });

      const all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('你是严谨的漫画分镜师');
      expect(all).not.toContain(CONTRACT_MARK);
      expect(all).toContain('"pages":[{"position":"P3"');
      // 精选改编而非全覆盖:「从头到尾、不跳过」曾让两千字一楼画出 7 页
      expect(all).toContain('精选改编');
      expect(all).not.toContain('不跳过中间剧情');
      // 插画协议的张数区间与 nl 一个都不能漏进来
      expect(all).not.toContain('images 数量必须');
      expect(all).not.toContain('"nl":');
      expect(all).toContain('【MOSS 漫画规范】');
      expect(all).toContain('逐页分镜');
      // 建档口径与插画共用
      expect(all).toContain('建档先于画图');

      state.preset.orientationLock = 'landscape';
      const locked = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(locked).toContain('"size":"landscape"');
      expect(locked).toContain('锁定为横页');
    } finally {
      state.preset.kind = savedKind;
      state.preset.promptSetId = savedSet;
      state.restore();
    }
  });

  it('当前预设模式保留虚构创作免责前提，把生图规范与剧情归入 system，末尾只留精简 user 执行指令', async () => {
    const ctx = context();
    ctx.chat = [
      { name: 'Char', is_user: false, is_system: false, mes: '之前 AI 楼' },
      { name: 'User', is_user: true, is_system: false, mes: '中间用户楼' },
      { name: 'Char', is_user: false, is_system: false, mes: '目标正文' },
    ];
    ctx.characterId = 0;
    ctx.characters = [{ name: 'Char', avatar: 'char.png', description: '不应重复装配的角色卡' }];
    const opts = options({ jailbreak: '不应出现的插件破限' });

    const messages = await buildAutoTagMessages(
      ctx,
      2,
      opts,
      null,
      undefined,
      null,
      '',
      undefined,
      'current-preset',
    );
    const prompt = messages.map(message => message.content).join('\n\n');
    const lastMessage = messages[messages.length - 1];

    expect(prompt).not.toContain('不应出现的插件破限');
    expect(prompt).not.toContain('不应重复装配的角色卡');
    expect(prompt).not.toContain('停止角色扮演');
    expect(prompt).not.toContain('<blend>');
    expect(prompt).toContain('COMPANION ILLUSTRATION METADATA MODE');
    expect(prompt).toContain('完整沿用当前预设中的虚构创作身份');
    expect(prompt).toContain('<readonly_story_source>');
    expect(prompt).toContain('你是严谨的剧情画面规划与生图提示词编写员');
    expect(prompt).toContain('之前 AI 楼');
    expect(prompt).toContain('中间用户楼');
    expect(prompt).toContain('目标正文 ⟦P1⟧');
    expect(messages.slice(0, -1).every(m => m.role === 'system')).toBe(true);
    expect(lastMessage.role).toBe('user');
    expect(lastMessage.content).toContain('不续写故事');
    expect(lastMessage.content).toContain('仅针对上方「目标正文」');
    expect(lastMessage.content).toContain('"images"');

    const wiPrompts = buildPresetWorldInfoScanPrompts(ctx, 2, opts.contextMessages);
    expect(wiPrompts).toEqual([
      { role: 'assistant', content: '之前 AI 楼' },
      { role: 'user', content: '中间用户楼' },
      { role: 'assistant', content: '目标正文' },
    ]);
  });

  it('选段生成:张数恰好等于组数、position 照抄,不得返回空数组', async () => {
    const all = (
      await buildAutoTagMessages(context(), 1, options(), null, undefined, null, '【用户指定画面】', undefined, 'independent', 2)
    )
      .map(m => m.content)
      .join('\n');
    expect(all).toContain('images 必须恰好 2 张');
    expect(all).toContain('原样照抄【用户指定画面】');
    expect(all).toContain('【用户指定画面】');
    // 整楼口径的区间与「可以返回空数组」一条都不能漏进来:用户点名要画,模型不能交白卷
    expect(all).not.toContain('images 数量必须在');
    expect(all).not.toContain('可以返回空数组');
  });

  it('选段生成 + 漫画:页数恰好等于组数,每页只改编本组', async () => {
    const state = snapshot();
    const savedKind = state.preset.kind;
    const savedSet = state.preset.promptSetId;
    try {
      settings.defaultBackend = 'comfyui';
      state.preset.kind = 'comic';
      state.preset.promptSetId = 'builtin_comic';
      const all = (
        await buildAutoTagMessages(context(), 1, options(), null, undefined, null, '', undefined, 'independent', 3)
      )
        .map(m => m.content)
        .join('\n');
      expect(all).toContain('pages 必须恰好 3 页');
      expect(all).toContain('每页只改编本组段落');
      expect(all).toContain('每页的 position 必须原样照抄');
      expect(all).not.toContain('一楼正文通常 1～2 页就够');
    } finally {
      state.preset.kind = savedKind;
      state.preset.promptSetId = savedSet;
      state.restore();
    }
  });

  it('内置多套提示词(电影镜头 / 涩图特化)在 NAI 与 ComfyUI 下都能选中,且用户从某套派生后留空回落该套基线', async () => {
    const state = snapshot();
    try {
      // NAI 电影镜头 + 涩图特化
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      activeNaiPlan().promptSetId = BUILTIN_NAI_CINEMATIC_ID;
      let all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('Cinematic Framing');
      expect(all).toContain('dutch angle');
      expect(all).toContain('机位与构图');

      activeNaiPlan().promptSetId = BUILTIN_NAI_NSFW_ID;
      all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('Sensual & Explicit Focus');
      expect(all).toContain('anti-euphemism');
      expect(all).toContain('涩图特化');

      // 从 NAI 涩图特化派生自定义条目,只改规范、思维链留空 → 思维链精准回落涩图特化内置而非标准默认
      const forkedNai = {
        ...newNaiPromptSet('我的涩图', BUILTIN_NAI_NSFW_ID),
        spec: 'CUSTOM-NSFW-SPEC',
        thinking: '',
      };
      settings.nai.promptSets = [...settings.nai.promptSets, forkedNai];
      activeNaiPlan().promptSetId = forkedNai.id;
      all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('CUSTOM-NSFW-SPEC');
      expect(all).toContain('【输出前思考清单｜涩图特化】');

      // ComfyUI 电影镜头 + 涩图特化 + baseId 留空回落
      settings.defaultBackend = 'comfyui';
      state.preset.promptSetId = BUILTIN_COMFY_CINEMATIC_ID;
      all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('【ComfyUI 提示词规范｜电影镜头】');
      expect(all).toContain('【输出前思考清单｜电影镜头】');

      state.preset.promptSetId = BUILTIN_COMFY_NSFW_ID;
      all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('【ComfyUI 提示词规范｜涩图特化】');
      expect(all).toContain('严禁委婉化');

      const forkedComfy = {
        ...newComfyPromptSet('illustration', '我的电影', BUILTIN_COMFY_CINEMATIC_ID),
        spec: '',
        thinking: 'CUSTOM-CINEMATIC-THINK',
      };
      settings.comfyui.promptSets = [...settings.comfyui.promptSets, forkedComfy];
      state.preset.promptSetId = forkedComfy.id;
      all = (await buildAutoTagMessages(context(), 1, options(), null)).map(m => m.content).join('\n');
      expect(all).toContain('【ComfyUI 提示词规范｜电影镜头】');
      expect(all).toContain('CUSTOM-CINEMATIC-THINK');
    } finally {
      state.restore();
    }
  });

  it('出场角色策略:按 char-only / user-only / pair / group 动态注入点名与 POV 防穿帮条款', async () => {
    const state = snapshot();
    try {
      const ctx = context();
      ctx.name1 = '阿明';
      ctx.name2 = '小雪';

      // NAI char-only:点名玩家与主角色,三档 POV + 禁 characters[] 防穿帮
      settings.defaultBackend = 'nai';
      activeNaiPlan().model = 'nai-diffusion-5-full';
      activeNaiPlan().castMode = 'char-only';
      let contract = pick(await buildAutoTagMessages(ctx, 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('【出场策略：仅角色（不含我）】');
      expect(contract).toContain('玩家主角「阿明」');
      expect(contract).toContain('主要角色「小雪」');
      expect(contract).toContain('pov hands');
      expect(contract).toContain('pov crotch');
      expect(contract).toContain('禁止为镜头外或仅局部出镜者创建 characters[] 角色块');
      expect(contract).toContain('不要在唯一角色块里写悬空的 source#/target# 标签');
      expect(contract).not.toContain('若思维链或后端规范中的默认选人习惯与本策略冲突');
      expect(contract).toContain('不影响 changes 建档');

      // ComfyUI user-only:只画玩家,且防穿帮口径为单串人数 tag 而非 characters[]
      settings.defaultBackend = 'comfyui';
      state.preset.castMode = 'user-only';
      contract = pick(await buildAutoTagMessages(ctx, 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('【出场策略：仅主角（只画我）】');
      expect(contract).toContain('玩家主角「阿明」');
      expect(contract).toContain('也不得把镜头外者的固定外貌写进 tag');
      expect(contract).not.toContain('characters[] 角色块');

      // pair & group
      state.preset.castMode = 'pair';
      contract = pick(await buildAutoTagMessages(ctx, 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('【出场策略：双人同框优先】');
      expect(contract).toContain('玩家主角「阿明」');
      expect(contract).toContain('主要角色「小雪」');

      state.preset.castMode = 'group';
      contract = pick(await buildAutoTagMessages(ctx, 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('【出场策略：群像优先】');

      // 群聊时 groupId 非空:不硬贴 name2,提示非玩家角色
      ctx.groupId = 'grp_1';
      state.preset.castMode = 'char-only';
      contract = pick(await buildAutoTagMessages(ctx, 1, options(), null), CONTRACT_MARK);
      expect(contract).toContain('及其他在场非玩家角色');
      expect(contract).not.toContain('主要角色「小雪」');
    } finally {
      state.restore();
    }
  });
});
