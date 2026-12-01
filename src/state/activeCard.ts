import { getContext } from '@/st/context';
import { reactive } from 'vue';

/**
 * 当前激活的 ST 角色卡(或群聊)信息 —— 响应式共享态。
 *
 * 为什么需要它:
 * - ST 的 `getContext()` 返回普通对象而非 Vue reactive,切换角色卡时 Vue 界面不会自己重算;
 * - 精准参考按「ST 角色卡」独立存储(同卡跨聊天共享,换卡自动切换),UI 与出图链路都需要统一口径的稳定键。
 *
 * 键口径:
 * - 单人角色卡: `char:${avatar}` (ST 中 avatar 文件名是稳定唯一键,重名卡也不会撞)
 * - 群聊:       `group:${groupId}`
 * - 首页/未进聊天: `''` (key 为空,此时 UI 提示进入聊天后再配置)
 */

export interface ActiveCardInfo {
  /** 稳定键:`char:<avatar>` / `group:<groupId>` / `''`(未打开聊天)。 */
  key: string;
  kind: 'char' | 'group' | 'none';
  /** 展示名(角色卡名或群名)。 */
  name: string;
  /** 单人角色卡的 avatar 文件名(用于 `/characters/<avatar>` 一键导入封面);群聊或未打开为空。 */
  avatar: string;
}

export const activeCard = reactive<ActiveCardInfo>({
  key: '',
  kind: 'none',
  name: '',
  avatar: '',
});

/** 从当前 ST 上下文同步解析激活的角色卡/群聊信息(无副作用,可用于出图瞬间实时读取)。 */
export function readCurrentCardInfo(): ActiveCardInfo {
  const ctx = getContext();
  if (!ctx) return { key: '', kind: 'none', name: '', avatar: '' };

  if (ctx.groupId) {
    const group = ctx.groups?.find(g => String(g.id) === String(ctx.groupId));
    return {
      key: `group:${ctx.groupId}`,
      kind: 'group',
      name: group?.name?.trim() || ctx.name2?.trim() || '未命名群聊',
      avatar: '',
    };
  }

  const idx = ctx.characterId;
  if (idx !== undefined && idx !== null && idx !== '') {
    const ch = ctx.characters?.[Number(idx)];
    if (ch?.avatar) {
      return {
        key: `char:${ch.avatar}`,
        kind: 'char',
        name: ch.name?.trim() || ctx.name2?.trim() || ch.avatar,
        avatar: ch.avatar,
      };
    }
  }

  return { key: '', kind: 'none', name: '', avatar: '' };
}

/** 刷新响应式 `activeCard`。切聊天/切角色卡时由事件触发,面板打开时也可主动兜底调用一次。 */
export function refreshActiveCard(): ActiveCardInfo {
  const info = readCurrentCardInfo();
  activeCard.key = info.key;
  activeCard.kind = info.kind;
  activeCard.name = info.name;
  activeCard.avatar = info.avatar;
  return info;
}

let bound = false;

export function bindActiveCardSync(): void {
  refreshActiveCard();
  if (bound) return;
  const ctx = getContext();
  if (!ctx?.eventSource || !ctx.eventTypes?.CHAT_CHANGED) return;
  bound = true;
  ctx.eventSource.on(ctx.eventTypes.CHAT_CHANGED, () => {
    refreshActiveCard();
  });
}
