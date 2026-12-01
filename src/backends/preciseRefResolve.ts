import { cardAvatarRefPath, cardAvatarUrl } from '@/backends/preciseRefStore';
import {
  defaultCardAvatarRefOptions,
  type NaiCardPreciseRefSet,
  type NaiPreciseRef,
} from '@/state/settings';

/**
 * 解析一次出图应当发送的精准参考列表(纯函数,便于单元测试)。
 *
 * 分层口径:
 * 1. NAI 方案总开关(`planEnabled === false`):整批关闭,返回空数组(用于省点数草稿方案);
 * 2. 当前 ST 角色卡专属参考(`cardSet`):
 *    - 仅在 `cardSet.enabled !== false` 时生效;
 *    - 若本卡开启了「使用角色卡封面图作为参考」(`useCardAvatar`)且当前有角色卡封面(`cardAvatar`),
 *      合成一条指向 `avatar:<cardAvatar>` 的虚拟参考放在最前面(直接读原图,不占上传空间);
 *    - 再追加本卡手动上传的参考图列表(`cardSet.refs`);
 * 3. 全局参考(`globalRefs`):
 *    - 除 `cardSet?.ignoreGlobal === true` 外均参与合并(排在角色卡参考之后,按 id 去重);
 * 4. 单条触发过滤(类似世界书蓝灯/绿灯):
 *    - `ref.enabled === false` → 跳过;
 *    - `ref.matchName` 为空 → 蓝灯(固定使用,只要在本作用域出图就带);
 *    - `ref.matchName` 非空 → 绿灯(支持逗号/顿号分隔多个关键词,支持 `{{user}}` / `{{char}}` 宏替换),
 *      任一关键词命中本次画面的出场角色名(characters[].name)或提示词正文(prompt / nl / characters[].tag / characters[].nl)即触发挂载。
 */

function expandNameMacro(raw: string, userName: string, charName: string): string {
  return raw
    .replace(/\{\{\s*user\s*\}\}/gi, userName)
    .replace(/\{\{\s*char\s*\}\}/gi, charName)
    .trim();
}

/** 按英文/中文逗号、顿号、竖线或换行拆分多个关键词,展开宏并去空。 */
function parseTriggerKeywords(raw: string, userName: string, charName: string): string[] {
  const expanded = expandNameMacro(raw, userName, charName);
  if (!expanded) return [];
  return expanded
    .split(/[,，、|\n]+/)
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
}

export interface TriggerCharacterInput {
  name: string;
  tag?: string;
  nl?: string;
}

/** 构造本次出图的关键词检索语料(大小写不敏感)。 */
function buildSearchHaystack(opts: {
  characters: readonly TriggerCharacterInput[];
  prompt?: string;
  nl?: string;
}): { presentNames: ReadonlySet<string>; textChunks: string[] } {
  const presentNames = new Set<string>();
  const textChunks: string[] = [];

  if (opts.prompt?.trim()) textChunks.push(opts.prompt.toLowerCase());
  if (opts.nl?.trim()) textChunks.push(opts.nl.toLowerCase());

  for (const ch of opts.characters) {
    const cleanName = ch.name.trim().toLowerCase();
    if (cleanName) {
      presentNames.add(cleanName);
      textChunks.push(cleanName);
    }
    if (ch.tag?.trim()) textChunks.push(ch.tag.toLowerCase());
    if (ch.nl?.trim()) textChunks.push(ch.nl.toLowerCase());
  }

  return { presentNames, textChunks };
}

function matchesTrigger(
  ref: Pick<NaiPreciseRef, 'matchName'>,
  haystack: { presentNames: ReadonlySet<string>; textChunks: string[] },
  userName: string,
  charName: string,
): boolean {
  const raw = (ref.matchName ?? '').trim();
  if (!raw) return true;
  const keywords = parseTriggerKeywords(raw, userName, charName);
  if (!keywords.length) return false;
  for (const kw of keywords) {
    if (haystack.presentNames.has(kw)) return true;
    for (const chunk of haystack.textChunks) {
      if (chunk.includes(kw)) return true;
    }
  }
  return false;
}

/** 根据当前角色卡的 avatar 合成一条虚拟精准参考条目(不落盘)。 */
export function buildCardAvatarPreciseRef(
  cardAvatar: string,
  cardName: string,
  cardSet: NaiCardPreciseRefSet,
): NaiPreciseRef {
  const opt = cardSet.avatarRef ?? defaultCardAvatarRefOptions();
  const displayName = cardName.trim() ? `${cardName.trim()} 封面` : '角色卡封面';
  return {
    id: `card_avatar:${cardAvatar}`,
    name: displayName,
    dataPath: cardAvatarRefPath(cardAvatar),
    thumbnailPath: cardAvatarUrl(cardAvatar),
    enabled: true,
    refType: opt.refType,
    preferSameOutfit: opt.preferSameOutfit,
    strength: opt.strength,
    fidelity: opt.fidelity,
    matchName: opt.matchName,
    group: '',
  };
}

export function resolveActivePreciseRefs(opts: {
  planEnabled: boolean;
  cardSet: NaiCardPreciseRefSet | null | undefined;
  /** 单人角色卡的 avatar 文件名(群聊或未打开为空)。 */
  cardAvatar?: string;
  globalRefs: readonly NaiPreciseRef[];
  characters: readonly TriggerCharacterInput[];
  /** 本次画面的主提示词(danbooru tag),用于绿灯关键词匹配。 */
  prompt?: string;
  /** 本次画面的自然语言提示词(可空),用于绿灯关键词匹配。 */
  nl?: string;
  userName?: string;
  charName?: string;
}): NaiPreciseRef[] {
  if (!opts.planEnabled) return [];

  const userName = (opts.userName ?? '').trim();
  const charName = (opts.charName ?? '').trim();
  const cardAvatar = (opts.cardAvatar ?? '').trim();
  const haystack = buildSearchHaystack({
    characters: opts.characters,
    prompt: opts.prompt,
    nl: opts.nl,
  });

  const out: NaiPreciseRef[] = [];
  const seen = new Set<string>();

  const collect = (list: readonly NaiPreciseRef[]) => {
    for (const ref of list) {
      if (!ref.enabled || seen.has(ref.id)) continue;
      if (!matchesTrigger(ref, haystack, userName, charName)) continue;
      seen.add(ref.id);
      out.push(ref);
    }
  };

  if (opts.cardSet && opts.cardSet.enabled) {
    if (opts.cardSet.useCardAvatar && cardAvatar) {
      collect([buildCardAvatarPreciseRef(cardAvatar, charName || opts.cardSet.cardName, opts.cardSet)]);
    }
    collect(opts.cardSet.refs);
  }
  if (!opts.cardSet?.ignoreGlobal) {
    collect(opts.globalRefs);
  }

  return out;
}
