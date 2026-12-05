import { beforeEach, describe, expect, it, vi } from 'vitest';

const listeners: Record<string, (() => void)[]> = {};
let mockCtx: Record<string, unknown> | null = null;

vi.mock('@/st/context', () => ({
  getContext: () => mockCtx,
}));

describe('activeCard 状态与 ST 角色卡/群聊切换同步', () => {
  beforeEach(() => {
    vi.resetModules();
    for (const k of Object.keys(listeners)) delete listeners[k];
    mockCtx = null;
  });

  it('按单人角色卡 avatar / 群聊 groupId / 未进聊天解析稳定键', async () => {
    const { readCurrentCardInfo } = await import('@/state/activeCard');

    expect(readCurrentCardInfo()).toEqual({ key: '', kind: 'none', name: '', avatar: '' });

    mockCtx = {
      characterId: '1',
      name2: '阿黛尔',
      characters: [
        { name: '路人', avatar: 'npc.png' },
        { name: '阿黛尔', avatar: 'adele_card.png' },
      ],
    };
    expect(readCurrentCardInfo()).toEqual({
      key: 'char:adele_card.png',
      kind: 'char',
      name: '阿黛尔',
      avatar: 'adele_card.png',
    });

    mockCtx = {
      groupId: 'grp_42',
      name2: '群内兜底名',
      groups: [{ id: 'grp_42', name: '冒险小队' }],
    };
    expect(readCurrentCardInfo()).toEqual({
      key: 'group:grp_42',
      kind: 'group',
      name: '冒险小队',
      avatar: '',
    });
  });

  it('bindActiveCardSync 监听 CHAT_CHANGED 自动刷新响应式 activeCard', async () => {
    mockCtx = {
      characterId: 0,
      characters: [{ name: '阿黛尔', avatar: 'adele.png' }],
      eventTypes: { CHAT_CHANGED: 'chat_id_changed' },
      eventSource: {
        on: (event: string, fn: () => void) => {
          (listeners[event] ??= []).push(fn);
        },
      },
    };
    const { activeCard, bindActiveCardSync } = await import('@/state/activeCard');
    bindActiveCardSync();
    expect(activeCard.key).toBe('char:adele.png');
    expect(activeCard.name).toBe('阿黛尔');

    mockCtx = {
      ...mockCtx,
      characterId: 1,
      characters: [
        { name: '阿黛尔', avatar: 'adele.png' },
        { name: '小雪', avatar: 'yuki.png' },
      ],
    };
    for (const fn of listeners.chat_id_changed ?? []) fn();
    expect(activeCard.key).toBe('char:yuki.png');
    expect(activeCard.name).toBe('小雪');
  });
});
