import { requestCompletion, requestViaMainApi, requestViaPreset } from '@/api/client';
import { readBookMemory } from '@/autoTag/bookMemory';
import {
  applyPositionedCharRefs,
  entriesAtPosition,
  resolveCharAnchors,
  type PositionedCharOp,
} from '@/autoTag/charAnchors';
import { prepareTargetText } from '@/autoTag/clean';
import {
  assignFocusImages,
  buildFocusTaskNote,
  buildWholeTaskNote,
  focusStripTags,
  groupFocusSegments,
  injectFocusedTags,
  type FocusInjection,
  type FocusSelection,
} from '@/autoTag/focusPlan';
import { resolveTagGenSelection } from '@/autoTag/presetMode';
import { runWithBackupRetries } from '@/autoTag/retryWithBackup';
import { beginGeneration, clearGeneration, consumeGeneration } from '@/autoTag/generationGate';
import { autoTagProfile, buildAutoTagMessages, buildPresetWorldInfoScanPrompts } from '@/autoTag/prompt';
import { rebaseImagePositions, type RebaseReport } from '@/autoTag/rebase';
import { buildSlotTaskNote } from '@/autoTag/slotPlan';
import {
  BBI_CHAR_EXTRA_KEY,
  CHAR_TAG_FIELDS,
  charTagsBeforeFloor,
  createCharTagNewOp,
  createCharTagSetOp,
  emptyCharFields,
  lockedCharTagNames,
  makeCharTagFloorDelta,
  readCharTagFloorDelta,
  recomputeCharTags,
  type CharTagAutoOp,
  type CharTagEntry,
  type CharTagField,
} from '@/state/charTags';
import { injectImageTags, parseComicPlan, parseImagePlan, type ImagePlan } from '@/autoTag/protocol';
import { bakeAppearance, comicAppearance, type ComicLayout } from '@/backends/mossLayout';
import {
  clearAutoGenerateForFloor,
  consumeAutoGenerate,
  markForAutoGenerate,
} from '@/floor/autoGenerate';
import { remapCollapsedSeqs } from '@/floor/collapseState';
import { hasActiveGenInSwipe } from '@/floor/genState';
import { BBI_IMAGE_EXTRA_KEY, readStore, remapSlotSeqs } from '@/floor/storage';
import {
  applyMessageText,
  type ApplyMessageResult,
  type MessageExtraUpdate,
} from '@/st/messageEdit';
import { getContext, isAiStoryMessage, type STMessage } from '@/st/context';
import {
  hasImageTagTrace,
  imageTagKind,
  parseImageTagContent,
  parseImageTags,
  replaceImageTagAt,
  serializeImageTag,
  stripImageTags,
} from '@/st/imageTagRegex';
import {
  getTagGenBackupChannel,
  getTagGenChannel,
  isCurrentChatExcluded,
  settings,
} from '@/state/settings';

const processed = new Set<string>();
const running = new Map<string, AbortController>();
let bound = false;
const scheduled = new Set<ReturnType<typeof setTimeout>>();
const DIAGNOSTIC_PREFIX = '[BBI][AutoTagDebug]';

function diagnostic(event: string, payload: unknown = null): void {
  const seen = new WeakSet<object>();
  let detail: string;
  try {
    const json = JSON.stringify(payload, (_key, value: unknown) => {
      if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
      if (typeof value === 'bigint') return String(value);
      if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`;
      if (value && typeof value === 'object') {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      return value;
    });
    detail = json ?? String(payload);
  } catch (error) {
    detail = JSON.stringify({ stringifyError: error instanceof Error ? error.message : String(error) });
  }
  console.info(`${DIAGNOSTIC_PREFIX} ${event} ${detail}`);
}

/**
 * 放弃本次运行并交代原因:诊断日志照旧记全量,**手动路径必须同时给 toast**。
 *
 * 手动点击是显式意图,静默 return 在用户那里就等于「按钮点了没反应」——查不出、
 * 也没法反馈。自动路径保持安静(每层楼都弹一次没人受得了),它的去向看诊断日志。
 */
function abort(
  floor: number,
  reason: string,
  manual: boolean | undefined,
  hint: string,
  payload: Record<string, unknown> = {},
): void {
  diagnostic('runForFloor:skip', { floor, reason, ...payload });
  if (manual) toastr.warning(hint, '柏宝绘');
}

function activeSwipeId(message: STMessage): number | null {
  if (!Array.isArray(message.swipes)) return null;
  return typeof message.swipe_id === 'number' ? message.swipe_id : 0;
}

function textHash(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

interface RunOptions {
  /** 手动触发(楼层按钮):绕过 autoTag.enabled 与 processed 去重;空结果也给出反馈。 */
  manual?: boolean;
  /** 重新生成:先把已有 tag 从正文剔除再分析/注入;旧图片保留在卡片历史里。 */
  replace?: boolean;
  /**
   * 单槽位提示词重写(卡片「AI 重写提示词」):只替换该 seq 的 tag,其余 tag 与图片一字不动。
   * **画面不变**——写回按 seq 原位替换,模型返回的 position 压根不参与写回,措辞口径见
   * slotPlan.buildSlotTaskNote。分析基底同样剔除全部旧 tag,但强制输出恰好 1 张,
   * 且忽略本次 AI 的 changes(首次全量分析已为整楼建过档)。
   */
  slot?: { seq: number };
  /**
   * 选段生成(楼层按钮的选段弹窗):只为用户选中的段落写 tag,相邻段落一组画一张。
   * **保留本楼旧 tag**,新 tag 增量插入,旧图随序号平移(见 autoTag/focusPlan.ts 文件头)。
   * 角色 changes 照常按整篇正文落档。
   */
  focus?: FocusSelection;
  /**
   * 整楼生成时用户写的画面要求(选段弹窗没选段落、但填了要求)。只在整楼模式生效:
   * 单槽重写与选段各有自己的任务备注。数量与位置规则不变,仍由 AI 自选画面。
   */
  note?: string;
}

/** 放弃写入的用户可读原因。文本变化已不在其中——那是正常情况,会 rebase 后照常写入。 */
const ABANDON_REASON: Partial<Record<ApplyMessageResult, string>> = {
  'chat-changed': '已切换聊天，本次没有写入生图 tag',
  'floor-changed': '该楼层已被删除或替换，本次没有写入生图 tag',
  'swipe-changed': '已切换 swipe，本次没有写入生图 tag',
  'build-failed': '楼层正文已被大幅改写或已存在生图 tag，本次没有写入',
  unavailable: '当前聊天不可写入，本次没有写入生图 tag',
};

/** 重定位结果的一行摘要;全部原位命中时返回空串(无需记日志)。 */
function describeRebase(report: RebaseReport): string {
  if (!report.remapped && !report.drifted) return '';
  const parts = [`原位 ${report.anchored}`];
  if (report.remapped) parts.push(`跟随改写句 ${report.remapped}`);
  if (report.drifted) parts.push(`顺延到上一段 ${report.drifted}`);
  return parts.join(' · ');
}

/** 把 AI 报告的 changes 转成当前楼层操作;真正写回在正文 CAS 成功时一次完成。 */
function planChangeOps(plan: ImagePlan): PositionedCharOp[] {
  const ops: PositionedCharOp[] = [];
  for (const change of plan.changes) {
    let op: CharTagAutoOp | null = null;
    if (change.field === 'new') {
      // value 可能是结构化字段的 JSON 串(protocol.ts 拼),也可能是整串 tag 文本
      let fields: Partial<Record<CharTagField, string>> | null = null;
      let value = '';
      if (change.value.startsWith('{')) {
        try {
          const parsed = JSON.parse(change.value) as Record<string, unknown>;
          const picked: Partial<Record<CharTagField, string>> = {};
          for (const field of CHAR_TAG_FIELDS) {
            const value = parsed[field];
            if (typeof value === 'string' && value.trim()) picked[field] = value.trim();
          }
          if (Object.keys(picked).length) fields = picked;
        } catch {
          /* 非 JSON → 当整串处理 */
        }
      }
      if (!fields && change.value) value = change.value;
      op = createCharTagNewOp(
        {
          name: change.name,
          fields: { ...emptyCharFields(), ...(fields ?? {}) },
          raw: value,
          nl: change.nl ?? '',
          source: 'ai',
          desc: '',
        },
        change.reason,
      );
    } else if (change.field === 'nl') {
      op = createCharTagSetOp(change.name, 'nl', change.value || change.nl || '', change.reason);
    } else {
      op = createCharTagSetOp(change.name, change.field, change.value, change.reason);
    }
    if (op) ops.push({ op, sourceLine: change.sourceLine });
  }
  return ops.sort((left, right) => left.sourceLine - right.sourceLine);
}

/**
 * 漫画分镜里带 name 的人物:按库把固定外貌补进 caption。MOSS 靠逐字复用同一串词认人,
 * 交给 AI 抄写迟早会漂;库里查不到的名字原样留着,收进 unknown 交给调用方告警。
 */
function bakeComicAppearance(layout: ComicLayout, entries: CharTagEntry[], unknown: Set<string>): void {
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  for (const item of layout.items) {
    if (item.label !== 'character' || !item.name) continue;
    const entry = byName.get(item.name);
    if (entry) item.caption = bakeAppearance(item.caption, comicAppearance(entry));
    else unknown.add(item.name);
  }
}

async function runForFloor(floor: number, opts: RunOptions = {}): Promise<void> {
  const context = getContext();
  diagnostic('runForFloor:enter', {
    floor,
    manual: Boolean(opts.manual),
    replace: Boolean(opts.replace),
    slotSeq: opts.slot?.seq ?? null,
    focusLines: opts.focus?.lines.length ?? null,
    note: Boolean(opts.note?.trim()),
    chatId: context?.getCurrentChatId?.() ?? '',
    extensionEnabled: settings.enabled,
    autoTagEnabled: settings.autoTag.enabled,
  });
  if (!context) {
    abort(floor, 'missing-context', opts.manual, 'SillyTavern 还没就绪，请稍后重试');
    return;
  }
  if (!settings.enabled) {
    abort(floor, 'extension-disabled', opts.manual, '柏宝绘已停用，请先在插件设置里开启');
    return;
  }
  if (!opts.manual && !settings.autoTag.enabled) {
    diagnostic('runForFloor:skip', { floor, reason: 'auto-tag-disabled' });
    return;
  }
  // 排除角色闸门(与柏宝书同名单):该角色名所在聊天的自动 tag 全流程停用,
  // 手动按钮也在 actionButton 层撤掉,这里做兜底(手动触发时给反馈)。
  if (isCurrentChatExcluded()) {
    abort(floor, 'chat-excluded', opts.manual, '该角色已被排除，不生成生图 tag');
    return;
  }
  const message = context.chat[floor];
  const messageDiagnostic = message
    ? {
        isUser: message.is_user,
        isSystem: message.is_system,
        textLength: typeof message.mes === 'string' ? message.mes.length : -1,
        extraType: message.extra?.type ?? null,
      }
    : null;
  // 与楼层按钮同一个谓词(st/context.ts):被 /hide 隐藏的普通楼算剧情楼,照样能跑
  if (!isAiStoryMessage(message)) {
    abort(floor, 'not-ai-story-message', opts.manual, '这一楼不是可插图的剧情楼层（用户楼 / ST 系统楼）', {
      message: messageDiagnostic,
    });
    return;
  }
  const rawSource = message.mes;
  const slot = opts.slot;
  // 单槽重写的目标:开跑时快照第 seq 条 tag 的原文,写回前用它确认 seq 指的还是同一条
  // (同提示词编辑弹窗的纪律)。正文这会儿已经没这条 tag = 期间被删/换 swipe,直接放弃。
  const slotRawTag = slot ? parseImageTags(rawSource)[slot.seq] : undefined;
  if (slot && slotRawTag === undefined) {
    abort(
      floor,
      'slot-missing',
      true,
      `第 ${slot.seq + 1} 张图片的提示词已不存在（可能已换 swipe 或被编辑），本次没有重写`,
    );
    return;
  }
  // 漫画只提供整楼重新生成:当前方案是漫画,或要重写的这条本身是漫画 tag,都没有按槽位
  // 重写的协议(卡片上也不给入口,这里兜底)。
  if (
    slot &&
    slotRawTag !== undefined &&
    (autoTagProfile().comic || imageTagKind(parseImageTagContent(slotRawTag)) === 'comic')
  ) {
    abort(floor, 'slot-comic', true, '漫画只支持整楼重新生成，不能单独重写某一页');
    return;
  }
  const focus = opts.focus;
  // 选段的行号是对着弹窗打开那一刻的正文算的;正文变过就不可信了,让用户重选,不猜
  if (focus?.snapshot !== undefined && focus.snapshot !== rawSource) {
    abort(floor, 'focus-stale', true, '选段之后本楼正文有变动，请重新打开选段窗口再选');
    return;
  }
  // 探测口径与按钮层同源(imageTagRegex.hasImageTagTrace):两侧漂移过一次——
  // 按钮只认开标签、这里认开也认闭,只剩 `</bbi_image>` 的楼就卡成「点了没反应」。
  // 单槽重写以「本楼已有 tag」为前提,选段保留旧 tag 增量插入,都不受此闸门拦截。
  if (hasImageTagTrace(rawSource) && !opts.replace && !slot && !focus) {
    abort(
      floor,
      'already-has-image-tag',
      opts.manual,
      '本楼已有生图 tag，没有确认重新生成，本次未改动',
    );
    if (!opts.manual) console.debug(`[柏宝绘] 第 ${floor} 楼已经含有 bbi_image tag，跳过自动分析`);
    return;
  }
  // replace / slot:分析都基于剔除旧 tag 后的正文。写回时 replace 让旧 tag 随之消失,
  // slot 按 seq 原位替换——别的 tag 在写回基底里原样保留。
  // focus 不剔除:旧 tag 在段落口径里整块遮掉(focusStripTags),sourceLine 仍是原文物理行。
  const source = opts.replace || slot ? stripImageTags(rawSource) : rawSource;
  if (!source.trim()) {
    abort(floor, 'empty-source', opts.manual, '本楼正文是空的（或只剩生图 tag），没有可分析的内容');
    return;
  }
  const targetStripTags = focus
    ? focusStripTags(settings.excludes.customStripTags)
    : settings.excludes.customStripTags;
  const preparedTarget = prepareTargetText(source, targetStripTags);
  if (!preparedTarget.segments.length) {
    abort(
      floor,
      'no-target-segments',
      opts.manual,
      '本楼正文清洗后没剩下叙事内容（可能被「剔除标签」名单或思维链/注释规则全删了），没有可分析的段落',
      { sourceLength: source.length },
    );
    return;
  }
  const focusGroups = focus
    ? groupFocusSegments(preparedTarget.segments, focus.lines, focus.notes)
    : null;
  if (focus && !focusGroups?.length) {
    abort(
      floor,
      'focus-invalid',
      true,
      focusGroups ? '没有选中任何段落' : '选中的段落在本楼正文里已找不到，请重新打开选段窗口再选',
    );
    return;
  }

  const chatId = context.getCurrentChatId?.() ?? '';
  if (!chatId) {
    abort(floor, 'missing-chat-id', opts.manual, '当前没有打开的聊天，本次没有生成生图 tag');
    return;
  }
  const swipeId = activeSwipeId(message);
  const identity = `${chatId}\u0000${floor}\u0000${swipeId ?? 'none'}\u0000${textHash(source)}`;
  // 手动是显式意图:即使同一正文自动流程已处理过(比如结论是无需插图)也照跑,
  // 但仍写入 processed,防止自动流程随后对同一正文重复请求。
  if (!opts.manual && processed.has(identity)) {
    diagnostic('runForFloor:skip', { floor, reason: 'already-processed', chatId, swipeId, identity });
    return;
  }
  processed.add(identity);
  diagnostic('runForFloor:start', {
    floor,
    chatId,
    swipeId,
    identity,
    sourceLength: source.length,
    segmentCount: preparedTarget.segments.length,
  });

  const runKey = `${chatId}\u0000${floor}`;
  running.get(runKey)?.abort();
  const controller = new AbortController();
  running.set(runKey, controller);
  // 选段写回的注入结果(新槽位 seq + 旧槽位平移表)与放弃原因。对象壳同 parsed:
  // buildNext 闭包里赋值,直接 let 会被 TS 收窄成 null。
  const focusState: { injection: FocusInjection | null; failure: string } = {
    injection: null,
    failure: '',
  };
  // 选段撤标记只撤自己挂的那几枚(新槽位),同楼旧槽位的待消费标记不动
  const releaseFocusMarks = () => {
    for (const seq of focusState.injection?.newSeqs ?? []) {
      consumeAutoGenerate(chatId, floor, message.swipe_id ?? 0, seq);
    }
  };

  try {
    const memory = readBookMemory(floor, context.chat[floor]?.mes ?? '', context.name1);
    // 单槽重写:库文本要包含本楼已落档的增量(首次全量分析建的档),否则 AI 会把
    // 已建档角色当新人重写。charTagsBeforeFloor(floor + 1) 正好含本楼(swipe 匹配时生效)。
    const entriesBefore = slot ? charTagsBeforeFloor(floor + 1) : charTagsBeforeFloor(floor);
    // 锁定名(全局库 ⊖ 本聊天基线):AI 的 changes 对这些名字一律无效,库文本里带 [locked] 标记
    const lockedNames = lockedCharTagNames();
    // 纯本地渲染:建档由主请求在同一次输出里完成(changes 的 field="new")
    const anchors = resolveCharAnchors(entriesBefore, lockedNames);
    // 单槽重写:协议强制「恰好 1 张」,并把该槽位当前提示词与其余槽位摘要带给模型
    // (锚住同一个画面、别抢别人的画面)。min/max 要同时覆盖 build 的规则文案与下面的
    // parse 校验,只改一处会自相矛盾。选段同理:恰好每组一张。
    const promptOptions = slot
      ? { ...settings.autoTag, minImages: 1, maxImages: 1 }
      : focusGroups
        ? { ...settings.autoTag, minImages: focusGroups.length, maxImages: focusGroups.length }
        : settings.autoTag;
    // 协议形态开跑时快照一次:写协议、验收与收尾同一份,用户中途拨开关也不会前后不一
    const profile = autoTagProfile();
    // 开跑时快照生成方式与指定预设;已删除的指定预设自动回退独立模式,不让生成卡死。
    const selection = resolveTagGenSelection();
    if (selection.removedPreset) {
      toastr.warning(`指定预设「${selection.removedPreset}」已不存在，已切换为独立组装模式`, '柏宝绘');
    }
    const tagGenMode = selection.mode;
    const usePreset = tagGenMode !== 'independent';
    const presetName = selection.presetName;
    const taskNote = slot
      ? buildSlotTaskNote(rawSource, slot.seq)
      : focusGroups
        ? buildFocusTaskNote(focusGroups, profile.comic)
        : buildWholeTaskNote(opts.note ?? '', profile.comic);
    const messages = await buildAutoTagMessages(
      context,
      floor,
      promptOptions,
      memory,
      preparedTarget,
      anchors.text,
      taskNote,
      profile,
      tagGenMode,
      focusGroups?.length ?? 0,
    );
    const wiScanPrompts = usePreset
      ? buildPresetWorldInfoScanPrompts(context, floor, promptOptions.contextMessages)
      : undefined;
    const channel = getTagGenChannel();
    const backupChannel = getTagGenBackupChannel();
    // 失败重试:请求异常与「返回无法解析/校验不通过」都视为可重试的异常(后者常见于模型没遵守协议);
    // 中止信号立即收手,不消耗重试。parseImagePlan 对坏输出抛错,「无画面」则是正常返回空数组。
    // 解析/校验放进 validate 回调:不过则请求历史如实记为失败(而非「HTTP 拿到文本」的绿色成功),
    // 错误原样抛回这里走重试——显示与行为同口径。
    const retries = Math.max(0, Math.floor(Number(settings.autoTag.retryCount) || 0));

    const createValidator = () => {
      const parsed: { plan: ImagePlan | null } = { plan: null };
      const validate = (raw: string) => {
        // 漫画不受张数上下限约束(页数由 AI 按内容定),只要求至少一页。
        // 选段的张数交给 assignFocusImages 按组核对,解析时先不卡(多出的那张可能正是某组要的)
        const candidate = profile.comic
          ? parseComicPlan(raw, preparedTarget.segments)
          : parseImagePlan(
              raw,
              preparedTarget.segments,
              focusGroups ? 0 : promptOptions.minImages,
              focusGroups ? Number.MAX_SAFE_INTEGER : promptOptions.maxImages,
            );
        if (focusGroups) {
          candidate.images = assignFocusImages(candidate.images, focusGroups, profile.comic);
        }
        // 单槽重写忽略本次 changes,不校验建档 nl —— 校验它会为一份会被丢弃的
        // changes 白白消耗重试次数。NAI 关了自然语言时协议不要 nl,也就不验。
        if (
          !slot &&
          profile.naiCharPrompts &&
          profile.nl &&
          candidate.changes.some(change => change.field === 'new' && !change.nl?.trim())
        ) {
          throw new Error('NAI 4.5/V5 建档必须附带 nl 外貌描述');
        }
        parsed.plan = candidate;
      };
      return { validate, getPlan: () => parsed.plan };
    };

    const formatSource = (attempt: number, isBackup: boolean) => {
      const prefix = isBackup ? '备用 · ' : '';
      const retrySuffix = retries > 0 ? ` · 第 ${attempt + 1} 次` : '';
      if (slot) return `${prefix}重写提示词(第 ${floor} 楼 · 第 ${slot.seq + 1} 张${retrySuffix})`;
      if (focusGroups) return `${prefix}选段 tag(第 ${floor} 楼 · ${focusGroups.length} 组${retrySuffix})`;
      if (retries > 0 || isBackup) return `${prefix}自动 tag(第 ${floor} 楼${retrySuffix})`;
      return `自动 tag(第 ${floor} 楼)`;
    };

    let backupUsePreset = false;
    let backupPresetName: string | undefined;
    let backupMessages = messages;
    let backupWiScanPrompts = wiScanPrompts;

    const retryResult = await runWithBackupRetries<ImagePlan>({
      retries,
      signal: controller.signal,
      hasBackup: Boolean(backupChannel),
      runPrimary: async attempt => {
        const { validate, getPlan } = createValidator();
        const source = formatSource(attempt, false);
        try {
          if (usePreset) {
            await requestViaPreset(messages, {
              signal: controller.signal,
              source,
              validate,
              presetName,
              channel: channel ?? undefined,
              worldInfoScanPrompts: wiScanPrompts,
            });
          } else if (channel) {
            await requestCompletion(channel, messages, {
              signal: controller.signal,
              source,
              validate,
            });
          } else {
            await requestViaMainApi(messages, {
              signal: controller.signal,
              source,
              validate,
            });
          }
          const result = getPlan();
          if (!result) throw new Error('未能解析出有效 tag');
          return result;
        } catch (error) {
          if (!controller.signal.aborted) {
            console.warn(`[柏宝绘] 第 ${floor} 楼第 ${attempt + 1}/${retries + 1} 次生成 tag 失败`, error);
          }
          throw error;
        }
      },
      onFallback: async () => {
        if (!backupChannel) return;
        const backupLabel = backupChannel.name || backupChannel.model || '备用渠道';
        console.warn(`[柏宝绘] 第 ${floor} 楼副 API 重试已达上限，切换至备用副 API「${backupLabel}」`);
        toastr.info(`主副 API 重试失败，正在使用备用副 API「${backupLabel}」重试`, '柏宝绘');

        const backupSelection = resolveTagGenSelection(backupChannel.id);
        if (backupSelection.removedPreset) {
          toastr.warning(`指定预设「${backupSelection.removedPreset}」已不存在，已切换为独立组装模式`, '柏宝绘');
        }
        backupUsePreset = backupSelection.mode !== 'independent';
        backupPresetName = backupSelection.presetName;
        if (backupSelection.mode !== tagGenMode) {
          backupMessages = await buildAutoTagMessages(
            context,
            floor,
            promptOptions,
            memory,
            preparedTarget,
            anchors.text,
            taskNote,
            profile,
            backupSelection.mode,
            focusGroups?.length ?? 0,
          );
          backupWiScanPrompts = backupUsePreset
            ? buildPresetWorldInfoScanPrompts(context, floor, promptOptions.contextMessages)
            : undefined;
        }
      },
      runBackup: async attempt => {
        if (!backupChannel) throw new Error('备用副 API 未配置');
        const { validate, getPlan } = createValidator();
        const source = formatSource(attempt, true);
        try {
          if (backupUsePreset) {
            await requestViaPreset(backupMessages, {
              signal: controller.signal,
              source,
              validate,
              presetName: backupPresetName,
              channel: backupChannel,
              worldInfoScanPrompts: backupWiScanPrompts,
            });
          } else {
            await requestCompletion(backupChannel, backupMessages, {
              signal: controller.signal,
              source,
              validate,
            });
          }
          const result = getPlan();
          if (!result) throw new Error('未能解析出有效 tag');
          return result;
        } catch (error) {
          if (!controller.signal.aborted) {
            console.warn(
              `[柏宝绘] 第 ${floor} 楼备用副 API 第 ${attempt + 1}/${retries + 1} 次生成 tag 失败`,
              error,
            );
          }
          throw error;
        }
      },
    });

    if (!retryResult.ok) {
      processed.delete(identity);
      if (retryResult.aborted) return;
      // 重试耗尽:允许同一正文在后续重新渲染后再试
      const suffix = retryResult.usedBackup
        ? `(主/备用副 API 均已重试${retries > 0 ? ` ${retries} 次` : ''}失败)`
        : retries > 0
          ? `(已自动重试 ${retries} 次)`
          : '';
      toastr.error(`${retryResult.lastError}${suffix}`, '柏宝绘自动 tag 失败');
      return;
    }
    const plan = retryResult.value;

    // 单槽重写不落 changes:首次全量分析已为整楼建过档,这里再应用一次只会产生
    // 重复的建档/变更记录;库文本已含本楼增量(见上面 entriesBefore),AI 照抄即可。
    const planOps = slot ? [] : planChangeOps(plan);
    // 锁定角色(全局库)不接受 AI changes:丢弃,不写入楼层、不参与 @替换。
    // 重放侧 applyCharTagOps 也会按锁定名再拦一次(旧消息里可能已存这类 ops)。
    const effectiveOps = lockedNames.size
      ? planOps.filter(item => !lockedNames.has(item.op.name))
      : planOps;
    const floorOps = effectiveOps.map(item => item.op);
    const previousDelta = readCharTagFloorDelta(message);

    // @占位符按正文位置替换：变化前图片用旧档，变化位置及之后用新档。
    const unknownNames = new Set<string>();
    for (const image of plan.images) {
      // 协议只要 tag 时,模型照写的 nl 一律丢掉(ComfyUI 关自然语言同一口径):
      // 留着它就会照常发送,开关等于没关。渠道锁了方向则统一改记锁定值——出图本就按锁走,
      // 这里只是让 tag 里记的方向与实际画幅一致。
      if (!profile.nl) {
        image.nl = '';
        for (const character of image.characters) character.nl = '';
      }
      if (profile.lockedSize) image.size = profile.lockedSize;
      if (image.layout) {
        bakeComicAppearance(
          image.layout,
          entriesAtPosition(anchors.entries, effectiveOps, image.sourceLine, lockedNames),
          unknownNames,
        );
        continue;
      }
      const tagRes = applyPositionedCharRefs(
        image.tag,
        anchors.entries,
        effectiveOps,
        image.sourceLine,
        'tag',
        lockedNames,
      );
      if (tagRes.text) image.tag = tagRes.text;
      if (image.nl) {
        const nlRes = applyPositionedCharRefs(
          image.nl,
          anchors.entries,
          effectiveOps,
          image.sourceLine,
          'nl',
          lockedNames,
        );
        image.nl = nlRes.text;
        for (const n of nlRes.unknown) unknownNames.add(n);
      }
      for (const character of image.characters) {
        const charTag = applyPositionedCharRefs(
          character.tag,
          anchors.entries,
          effectiveOps,
          image.sourceLine,
          'tag',
          lockedNames,
        );
        character.tag = charTag.text;
        for (const n of charTag.unknown) unknownNames.add(n);
        if (character.nl) {
          const charNl = applyPositionedCharRefs(
            character.nl,
            anchors.entries,
            effectiveOps,
            image.sourceLine,
            'nl',
            lockedNames,
          );
          character.nl = charNl.text;
          for (const n of charNl.unknown) unknownNames.add(n);
        }
      }
      for (const n of tagRes.unknown) unknownNames.add(n);
    }
    if (unknownNames.size) {
      // 模型认为这是角色、却没给它建档 —— 该角色在图里将完全没有外貌。
      // 这是漏建档唯一的确定性信号,藏进控制台等于没有,必须让用户看见。
      const names = [...unknownNames].join('、');
      console.warn('[柏宝绘] AI 引用了库里没有的角色占位符,已剥除:', names);
      toastr.warning(`角色「${names}」没有建档，本次画面中缺少其外貌`, '柏宝绘');
    }

    // 单槽重写没给出新提示词:保留原提示词与原图,不替换(空 images 不是错误)。
    if (slot && !plan.images.length) {
      toastr.info('模型没有给出新的提示词，本张保持原样', '柏宝绘');
      return;
    }
    // 没有图片、没有角色变化、也没有旧楼层变化要清理时,保持原来的无写入早退。
    if (!plan.images.length && !floorOps.length && !previousDelta) {
      if (opts.manual) toastr.info('模型认为本楼没有值得插图的画面', '柏宝绘');
      else console.debug(`[柏宝绘] 第 ${floor} 楼无需插图`);
      return;
    }

    // 触发 MESSAGE_EDITED / MESSAGE_UPDATED,卡片水合挂载时消费标记并自动开始生成
    // (见 floor/autoGenerate.ts);写回失败则撤销标记。
    // 单槽重写是用户在卡片上的显式意图(同提示词编辑弹窗的「应用并重新生成」),
    // 不受 autoTag.autoGenerate 开关约束,一律 force 出图。
    // 选段的新槽位 seq 要等 buildNext 按落盘那一刻的正文算出来,标记在那里挂(见下)。
    const markSwipeId = message.swipe_id ?? 0;
    const marked =
      plan.images.length > 0 && (settings.autoTag.autoGenerate || !!slot) && !focusGroups;
    if (marked) {
      if (slot) {
        markForAutoGenerate(chatId, floor, markSwipeId, slot.seq, 'force');
      } else {
        for (let seq = 0; seq < plan.images.length; seq++) {
          markForAutoGenerate(chatId, floor, markSwipeId, seq);
        }
      }
    }
    // 正文在 buildNext 里基于「落盘那一刻的真实正文」现算:分析期间别的插件对正文的修改
    // (翻译/润色/追加状态栏/改写句子)全部保留,tag 按叙事行重新定位后照常注入。
    let rebaseNote = '';
    // 选段写回的注入结果(新槽位 seq + 旧槽位平移表)与放弃原因见 focusState(在 try 外声明,
    // catch 里也要靠它撤标记)。
    const charDelta: MessageExtraUpdate = {
      key: BBI_CHAR_EXTRA_KEY,
      value: makeCharTagFloorDelta(floorOps, swipeId ?? 0),
    };
    const result = await applyMessageText(
      floor,
      currentText => {
        // 单槽重写:只替换第 seq 条 tag,正文与其它 tag 一字不动,也不需要位置重定位。
        // 模型返回的 position 在这里刻意不参与——画面钉死在原位,它只负责重写内容。
        // 开跑时快照的原文对不上 = 期间被用户/别的流程改过,放弃覆盖(同提示词编辑弹窗)。
        if (slot) {
          if (parseImageTags(currentText)[slot.seq] !== slotRawTag) return null;
          return replaceImageTagAt(currentText, slot.seq, serializeImageTag(plan.images[0]));
        }
        // 选段:保留旧 tag,在当前正文上增量插入。分析期间正文被改过照样按叙事行重定位
        // (旧 tag 同样遮掉,口径与开跑时一致)。
        if (focusGroups) {
          const rebased = rebaseImagePositions(
            currentText,
            preparedTarget.segments,
            plan.images,
            targetStripTags,
          );
          if (!rebased) return null;
          const injected = injectFocusedTags(currentText, rebased.images);
          if (!injected) return null;
          // 要平移旧槽位时,在途出图认的还是旧 seq,出完会记到别的 tag 头上:让它们先跑完
          const shifted = injected.seqMap.some((next, seq) => next !== seq);
          if (shifted && hasActiveGenInSwipe(chatId, floor, markSwipeId)) {
            focusState.failure =
              '本楼有图片正在生成，插入新 tag 会打乱它们的序号；等这些图出完再选段生成';
            return null;
          }
          rebaseNote = describeRebase(rebased.report);
          focusState.injection = injected;
          // buildNext 同步执行,落盘与触发重水合都在它之后,标记挂在这里来得及
          if (settings.autoTag.autoGenerate) {
            for (const seq of injected.newSeqs) markForAutoGenerate(chatId, floor, markSwipeId, seq);
          }
          return injected.text;
        }
        // replace 路径同样以当前正文为基底剔除旧 tag,不能用旧快照
        const base = opts.replace ? stripImageTags(currentText) : currentText;
        if (!plan.images.length) return base;
        // 请求期间用户/别的插件已经贴过 tag:再注入就是重复,交回 build-failed 走放弃分支
        if (!opts.replace && hasImageTagTrace(currentText)) return null;
        const rebased = rebaseImagePositions(
          base,
          preparedTarget.segments,
          plan.images,
          settings.excludes.customStripTags,
        );
        if (!rebased) return null;
        rebaseNote = describeRebase(rebased.report);
        return injectImageTags(base, rebased.images);
      },
      chatId,
      swipeId,
      message,
      // 单槽不写法:本楼角色增量与其它槽位图片都不归它管,不传 extraUpdate 即保持原样。
      // 选段在角色增量之外,还要把旧图的 slotSeq 跟着平移——与正文同一次写回,不留半态。
      slot
        ? undefined
        : focusGroups
          ? currentMessage => {
              const updates = [charDelta];
              const store = readStore(currentMessage);
              const injection = focusState.injection;
              if (store && injection) {
                const next = remapSlotSeqs(store, markSwipeId, injection.seqMap, injection.newSeqs.length);
                if (next !== store) updates.push({ key: BBI_IMAGE_EXTRA_KEY, value: next });
              }
              return updates;
            }
          : charDelta,
    );
    if (result === 'saved') {
      if (slot) {
        toastr.success(`已重写第 ${slot.seq + 1} 张的提示词，正在按新提示词出图`, '柏宝绘');
        return;
      }
      const injection = focusState.injection;
      if (injection) {
        // key 口径同 floor/registry.ts(chatId|messageId|swipeId|seq)
        remapCollapsedSeqs(`${chatId}|${floor}|${markSwipeId}|`, injection.seqMap, injection.newSeqs.length);
      }
      recomputeCharTags();
      if (rebaseNote) console.info(`[柏宝绘] 第 ${floor} 楼 tag 位置重定位:${rebaseNote}`);
      if (focusGroups) {
        toastr.success(
          `已为第 ${floor} 楼选中的 ${focusGroups.length} 组段落插入 ${plan.images.length} ${profile.comic ? '页漫画分镜' : '个生图 tag'}`,
          '柏宝绘',
        );
      } else if (plan.images.length) {
        toastr.success(
          profile.comic
            ? `已在第 ${floor} 楼插入 ${plan.images.length} 页漫画分镜`
            : `已在第 ${floor} 楼插入 ${plan.images.length} 个生图 tag`,
          '柏宝绘',
        );
      } else if (opts.manual) {
        toastr.info('模型认为本楼没有值得插图的画面', '柏宝绘');
      } else {
        console.debug(`[柏宝绘] 第 ${floor} 楼无需插图`);
      }
      return;
    }
    // 撤销标记只撤自己那一枚:clearAutoGenerateForFloor 会连累同楼其它槽位的待消费标记。
    if (marked) {
      if (slot) consumeAutoGenerate(chatId, floor, markSwipeId, slot.seq);
      else clearAutoGenerateForFloor(chatId, floor);
    }
    releaseFocusMarks();
    console.info(`[柏宝绘] 第 ${floor} 楼放弃写入生图 tag：${result}`);
    // 单槽重写的放弃原因与全量不同:正文其它部分改没改不重要,关键是这一条 tag 被改过
    if (slot && result === 'build-failed') {
      toastr.warning('这张图的提示词在生成期间已被改动，本次没有覆盖它', '柏宝绘');
    } else if (focusGroups && result === 'build-failed') {
      toastr.warning(
        focusState.failure || '本楼正文在生成期间被大幅改写，选中的段落已对不上，本次没有写入',
        '柏宝绘',
      );
    } else {
      toastr.warning(ABANDON_REASON[result] ?? '本次没有写入生图 tag', '柏宝绘');
    }
  } catch (error) {
    // 请求失败或被切换聊天取消时允许同一正文在后续重新渲染后重试。
    processed.delete(identity);
    // 异常发生在挂标记之后时(如保存失败回滚),撤销本楼标记,不留残留。
    // 单槽/选段只撤自己挂的:clearAutoGenerateForFloor 会连累同楼其它槽位的待消费标记。
    if (slot) consumeAutoGenerate(chatId, floor, swipeId ?? 0, slot.seq);
    else if (focus) releaseFocusMarks();
    else clearAutoGenerateForFloor(chatId, floor);
    if (controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[柏宝绘] 第 ${floor} 楼自动生成 tag 失败`, error);
    toastr.error(message, '柏宝绘自动 tag 失败');
  } finally {
    if (running.get(runKey) === controller) running.delete(runKey);
  }
}

function cancelAll(): void {
  diagnostic('cancelAll', { scheduled: scheduled.size, running: running.size });
  clearGeneration();
  for (const timer of scheduled) clearTimeout(timer);
  scheduled.clear();
  for (const controller of running.values()) controller.abort();
  running.clear();
}

function scheduleForGeneratedFloor(floor: number, chatId: string): void {
  diagnostic('schedule', { floor, chatId });
  const timer = setTimeout(() => {
    scheduled.delete(timer);
    const currentChatId = getContext()?.getCurrentChatId?.() ?? '';
    diagnostic('schedule:fire', { floor, chatId, currentChatId, sameChat: currentChatId === chatId });
    if (currentChatId !== chatId) return;
    void runForFloor(floor);
  }, 0);
  scheduled.add(timer);
}

/**
 * 楼层按钮的手动入口。replace=true 用于「已有 tag 重新生成」:
 * 剔除旧 tag → 分析 → 写回新 tag(旧 tag 随写回消失,旧图留在卡片历史)。
 */
export async function requestFloorTags(
  floor: number,
  opts: { replace?: boolean; note?: string } = {},
): Promise<void> {
  await runForFloor(floor, { manual: true, replace: opts.replace, note: opts.note });
}

/**
 * 选段生成的手动入口(楼层按钮 → 选段弹窗):只为选中的段落写 tag,相邻段落合成一张,
 * 不相邻的各画一张;本楼旧 tag 与旧图全部保留。lines 是 focusPlan.prepareFocusTarget
 * 口径的 sourceLine(原文物理行号)。
 */
export async function requestFocusedFloorTags(floor: number, selection: FocusSelection): Promise<void> {
  await runForFloor(floor, { manual: true, focus: selection });
}

/**
 * 「AI 重写提示词」的手动入口:只重写并替换第 seq 条 tag(0-based)。
 *
 * 入口在提示词编辑弹窗里(floor/promptEditor.ts)——手改与 AI 改是同一件事的两种手段。
 * 调用方把本函数交给 floor/tagPlanState.ts 的 runTagPlan 托管:请求的生命周期归那个
 * store,**关掉弹窗不中断重写**。
 *
 * 画的仍是原来那个瞬间:写回按 seq 原位替换,模型返回的 position 不参与,措辞口径见
 * slotPlan.buildSlotTaskNote(把该槽位当前提示词喂回去当锚点)。
 * 分析基底剔除全部旧 tag(AI 不该把 tag 当正文),强制输出 1 张;本楼其它 tag 与图片
 * 一字不动,旧图留在该槽位历史里。本次 AI 输出的 changes 一律忽略(首次全量分析时已建档)。
 */
export async function requestSlotTag(floor: number, seq: number): Promise<void> {
  await runForFloor(floor, { manual: true, slot: { seq } });
}

/** 中止某楼在途的 tag 请求(全量分析与单槽重写共用同一把「每楼一把」的锁)。 */
export function cancelFloorTags(floor: number): void {
  const chatId = getContext()?.getCurrentChatId?.() ?? '';
  running.get(`${chatId}\u0000${floor}`)?.abort();
}

/** Only pair automatic tagging with the final render of a real ST generation. */
export function bindAutoTagging(): void {
  if (bound) {
    diagnostic('bind:skip', { reason: 'already-bound' });
    return;
  }
  const context = getContext();
  const events = context?.eventTypes;
  if (!context?.eventSource || !events?.GENERATION_STARTED || !events.CHARACTER_MESSAGE_RENDERED) {
    diagnostic('bind:skip', {
      reason: 'missing-events',
      hasContext: Boolean(context),
      hasEventSource: Boolean(context?.eventSource),
      generationStarted: events?.GENERATION_STARTED ?? null,
      characterRendered: events?.CHARACTER_MESSAGE_RENDERED ?? null,
    });
    return;
  }
  bound = true;

  diagnostic('bind', {
    generationStarted: events.GENERATION_STARTED,
    characterRendered: events.CHARACTER_MESSAGE_RENDERED,
    generationEnded: events.GENERATION_ENDED ?? null,
    generationStopped: events.GENERATION_STOPPED ?? null,
    chatChanged: events.CHAT_CHANGED,
  });
  context.eventSource.on(
    events.GENERATION_STARTED,
    (type: unknown, options: unknown, dryRun: unknown) => {
      const chatId = getContext()?.getCurrentChatId?.() ?? '';
      const eligible = Boolean(
        chatId && !dryRun && typeof type === 'string' && type !== 'quiet' && type !== 'impersonate',
      );
      diagnostic('GENERATION_STARTED', { chatId, type, dryRun, eligible, options });
      beginGeneration(chatId, type, dryRun);
    },
  );
  context.eventSource.on(events.CHARACTER_MESSAGE_RENDERED, (messageId: unknown, type: unknown) => {
    const chatId = getContext()?.getCurrentChatId?.() ?? '';
    const matched = consumeGeneration(chatId, type);
    diagnostic('CHARACTER_MESSAGE_RENDERED', { chatId, messageId, type, matched });
    if (!matched) return;
    const floor = typeof messageId === 'number' ? messageId : Number(messageId);
    if (!Number.isInteger(floor) || floor < 0) {
      diagnostic('render:skip', { chatId, messageId, type, reason: 'invalid-floor' });
      return;
    }
    // Do not block ST finalization, and pin the deferred run to the originating chat.
    scheduleForGeneratedFloor(floor, chatId);
  });
  if (events.GENERATION_ENDED) {
    context.eventSource.on(events.GENERATION_ENDED, (...args: unknown[]) => {
      // ST may emit this before the final CHARACTER_MESSAGE_RENDERED; that render consumes the gate.
      diagnostic('GENERATION_ENDED', { args, action: 'keep-pending-until-final-render' });
    });
  }
  if (events.GENERATION_STOPPED) {
    context.eventSource.on(events.GENERATION_STOPPED, (...args: unknown[]) => {
      diagnostic('GENERATION_STOPPED', { args });
      clearGeneration();
    });
  }
  context.eventSource.on(events.CHAT_CHANGED, (...args: unknown[]) => {
    diagnostic('CHAT_CHANGED', { args, currentChatId: getContext()?.getCurrentChatId?.() ?? '' });
    cancelAll();
  });
}
