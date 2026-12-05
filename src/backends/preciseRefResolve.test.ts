import { describe, expect, it } from 'vitest';

import { resolveActivePreciseRefs } from '@/backends/preciseRefResolve';
import { defaultCardAvatarRefOptions, type NaiCardPreciseRefSet, type NaiPreciseRef } from '@/state/settings';

function makeRef(id: string, overrides: Partial<NaiPreciseRef> = {}): NaiPreciseRef {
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

function makeCardSet(
  refs: NaiPreciseRef[],
  overrides: Partial<Omit<NaiCardPreciseRefSet, 'refs'>> = {},
): NaiCardPreciseRefSet {
  return {
    cardName: '阿黛尔',
    enabled: true,
    ignoreGlobal: false,
    useCardAvatar: false,
    avatarRef: defaultCardAvatarRefOptions(),
    refs,
    ...overrides,
  };
}

describe('resolveActivePreciseRefs', () => {
  it('方案总开关关闭时直接返回空数组', () => {
    const out = resolveActivePreciseRefs({
      planEnabled: false,
      cardSet: makeCardSet([makeRef('c1')]),
      globalRefs: [makeRef('g1')],
      characters: [{ name: '阿黛尔' }],
    });
    expect(out).toEqual([]);
  });

  it('先取角色卡启用项,再追加全局启用项,按 id 去重', () => {
    const out = resolveActivePreciseRefs({
      planEnabled: true,
      cardSet: makeCardSet([makeRef('c1'), makeRef('c2', { enabled: false }), makeRef('dup')]),
      globalRefs: [makeRef('dup'), makeRef('g1'), makeRef('g2', { enabled: false })],
      characters: [],
    });
    expect(out.map(r => r.id)).toEqual(['c1', 'dup', 'g1']);
  });

  it('角色卡总开关关闭时只跳过卡内参考,全局参考仍按 ignoreGlobal 决定', () => {
    const withGlobal = resolveActivePreciseRefs({
      planEnabled: true,
      cardSet: makeCardSet([makeRef('c1')], { enabled: false, ignoreGlobal: false }),
      globalRefs: [makeRef('g1')],
      characters: [],
    });
    expect(withGlobal.map(r => r.id)).toEqual(['g1']);

    const withoutGlobal = resolveActivePreciseRefs({
      planEnabled: true,
      cardSet: makeCardSet([makeRef('c1')], { enabled: true, ignoreGlobal: true }),
      globalRefs: [makeRef('g1')],
      characters: [],
    });
    expect(withoutGlobal.map(r => r.id)).toEqual(['c1']);
  });

  it('matchName 非空时仅当画面 characters 命中(大小写不敏感,支持 {{user}}/{{char}} 宏)才生效', () => {
    const cardSet = makeCardSet([
      makeRef('c_always'),
      makeRef('c_char', { matchName: '{{char}}' }),
      makeRef('c_alice', { matchName: 'Alice' }),
    ]);
    const globalRefs = [
      makeRef('g_user', { matchName: ' {{USER}} ' }),
      makeRef('g_style', { refType: 'style' }),
    ];

    // 无角色出场(例如空镜):只有常驻项生效
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs,
        characters: [],
        userName: '小明',
        charName: '阿黛尔',
      }).map(r => r.id),
    ).toEqual(['c_always', 'g_style']);

    // 出场含 alice(小写) 和 小明:命中 c_alice 与 g_user
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs,
        characters: [{ name: 'alice' }, { name: '小明' }],
        userName: '小明',
        charName: '阿黛尔',
      }).map(r => r.id),
    ).toEqual(['c_always', 'c_alice', 'g_user', 'g_style']);

    // 出场含 阿黛尔:命中 {{char}}
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs,
        characters: [{ name: '阿黛尔' }],
        userName: '小明',
        charName: '阿黛尔',
      }).map(r => r.id),
    ).toEqual(['c_always', 'c_char', 'g_style']);
  });

  it('支持世界书绿灯式多关键词(逗号/顿号分隔)匹配出场角色名与提示词正文(prompt/nl/characters.tag)', () => {
    const cardSet = makeCardSet([
      makeRef('c_maid', { matchName: 'maid, 女仆装、apron' }),
      makeRef('c_swim', { matchName: 'swimsuit, bikini' }),
      makeRef('c_alias', { matchName: '爱丽丝, Alice' }),
    ]);

    // 命中主提示词 prompt 里的 tag
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs: [],
        characters: [],
        prompt: '1girl, maid headdress, cafe',
      }).map(r => r.id),
    ).toEqual(['c_maid']);

    // 命中角色单人 tag 或自然语言 nl
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs: [],
        characters: [{ name: '路人', tag: 'white bikini, beach', nl: '穿着女仆装' }],
        prompt: 'outdoors',
      }).map(r => r.id),
    ).toEqual(['c_maid', 'c_swim']);

    // 命中多别名之一(中文/英文)
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs: [],
        characters: [{ name: 'alice' }],
        prompt: '1girl',
      }).map(r => r.id),
    ).toEqual(['c_alias']);

    // 均未命中时不触发
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet,
        globalRefs: [],
        characters: [{ name: '路人', tag: 'school uniform' }],
        prompt: 'classroom',
      }),
    ).toEqual([]);
  });

  it('开启 useCardAvatar 时把角色卡封面合成到最前面,关闭/群聊无封面/卡总开关关闭时不带', () => {
    const set = makeCardSet([makeRef('c1')], {
      useCardAvatar: true,
      avatarRef: {
        refType: 'character&style',
        preferSameOutfit: true,
        strength: 1.8,
        fidelity: 0.9,
        matchName: '',
      },
    });
    const on = resolveActivePreciseRefs({
      planEnabled: true,
      cardSet: set,
      cardAvatar: 'adele.png',
      globalRefs: [],
      characters: [],
      charName: '阿黛尔',
    });
    expect(on.map(r => r.id)).toEqual(['card_avatar:adele.png', 'c1']);
    expect(on[0]).toMatchObject({
      name: '阿黛尔 封面',
      dataPath: 'avatar:adele.png',
      refType: 'character&style',
      preferSameOutfit: true,
      strength: 1.8,
      fidelity: 0.9,
    });

    // 群聊无 avatar 时不合成
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet: set,
        cardAvatar: '',
        globalRefs: [],
        characters: [],
      }).map(r => r.id),
    ).toEqual(['c1']);

    // 封面支持 matchName={{char}} 仅该角色出场时挂载
    const conditionalSet = makeCardSet([], {
      useCardAvatar: true,
      avatarRef: { ...defaultCardAvatarRefOptions(), matchName: '{{char}}' },
    });
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet: conditionalSet,
        cardAvatar: 'adele.png',
        globalRefs: [],
        characters: [],
        charName: '阿黛尔',
      }),
    ).toEqual([]);
    expect(
      resolveActivePreciseRefs({
        planEnabled: true,
        cardSet: conditionalSet,
        cardAvatar: 'adele.png',
        globalRefs: [],
        characters: [{ name: '阿黛尔' }],
        charName: '阿黛尔',
      }).map(r => r.id),
    ).toEqual(['card_avatar:adele.png']);
  });
});
