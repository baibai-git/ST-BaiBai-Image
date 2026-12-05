<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { naiPreciseRefCaps } from '@/backends/nai';
import {
  clampPreciseRefFidelity,
  clampPreciseRefStrength,
  deletePreciseRefData,
  loadPreciseRefData,
  normalizePreciseRefType,
  PRECISE_REF_MAX_COUNT,
  preciseRefMetaFromData,
  savePreciseRefFiles,
} from '@/backends/preciseRefStore';
import { detectImageMime, stripDataUrl } from '@/backends/preciseRefImage';
import BbiSelect from '@/components/BbiSelect.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import Icon from '@/components/Icon.vue';
import ModalMask from '@/components/ModalMask.vue';
import { makeJpegThumbnail, readFileAsDataUrl } from '@/st/imageFile';
import {
  activeNaiPlan,
  type NaiCardAvatarRefOptions,
  type NaiPreciseRef,
  type NaiPreciseRefType,
} from '@/state/settings';

/**
 * 精准参考画廊组件(与画师串库 ArtistTile 同源视觉语言):
 * - 3:4 竖版圆角图卡网格 + 右上角一键启用圆钮 + 末尾「上传参考图」虚线瓷砖;
 * - 角色卡作用域(scope='card')下,把「角色卡封面直连参考」无缝融入画廊第 1 格,
 *   不再把封面与上传图拆成两套割裂 UI;
 * - 点击任意图卡弹出统一风格的编辑弹窗(大图预览 + grp 分组设置行),主页面彻底告别表单瀑布。
 */

export interface CardAvatarSlot {
  /** 封面展示名(角色卡名)。 */
  name: string;
  /** 封面图片 URL(/characters/...)。 */
  src: string;
  /** 独立开关:是否把封面作为精准参考。 */
  enabled: boolean;
  /** 封面参考参数(refType / preferSameOutfit / strength / fidelity / matchName)。 */
  options: NaiCardAvatarRefOptions;
}

const props = withDefaults(
  defineProps<{
    /** 当前作用域的上传参考图列表(响应式数组)。 */
    items: NaiPreciseRef[];
    /** 写入前回调:返回要 push 的目标数组(用于按需创建当前角色卡的配置壳)。 */
    ensureList?: () => NaiPreciseRef[];
    /** 列表项删空或变动后回调(用于清理角色卡空壳)。 */
    onMutated?: () => void;
    /** 当前作用域:影响新建条目的默认类型、占位提示与触发快捷标签。 */
    scope?: 'card' | 'global';
    /** 可选的角色卡封面直连槽位(仅单人角色卡传入,渲染在画廊第 1 格)。 */
    avatarSlot?: CardAvatarSlot | null;
    /** 当整组被外层暂停(如「启用本卡参考图」关掉)时,画廊整体柔化提示。 */
    dimmed?: boolean;
  }>(),
  {
    scope: 'global',
    avatarSlot: null,
    dimmed: false,
  },
);

const emit = defineEmits<{
  'update:avatarEnabled': [value: boolean];
  'update:avatarOptions': [patch: Partial<NaiCardAvatarRefOptions>];
}>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const active = computed(() => activeNaiPlan());
const caps = computed(() => naiPreciseRefCaps(active.value.model));

const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const dragging = ref(false);
const search = ref('');

/** 搜索框阈值:少量参考图时不堆搜索条,超过 6 张才出现(与画师串库同口径)。 */
const SEARCH_THRESHOLD = 6;

const REF_TYPE_OPTIONS: { value: NaiPreciseRefType; label: string }[] = [
  { value: 'character&style', label: '角色 + 画风' },
  { value: 'character', label: '仅角色' },
  { value: 'style', label: '仅画风' },
  { value: 'costume', label: '仅服装 (V5)' },
];

const REF_TYPE_SHORT: Record<NaiPreciseRefType, string> = {
  'character&style': '角色+画风',
  character: '角色',
  style: '画风',
  costume: '服装',
};

function shortType(refType: NaiPreciseRefType): string {
  return REF_TYPE_SHORT[refType] ?? '角色+画风';
}

function displayStrengthValue(strength: number): number {
  return Math.min(strength, caps.value.maxStrength);
}

function formatStrength(strength: number): string {
  const v = displayStrengthValue(strength);
  return Number.isInteger(v) ? `${v}.0` : String(Number(v.toFixed(2)));
}

function tileSubtitle(refType: NaiPreciseRefType, strength: number, matchName: string): string {
  const parts = [`${shortType(refType)} · ×${formatStrength(strength)}`];
  if (matchName.trim()) parts.push(`@${matchName.trim()}`);
  return parts.join(' · ');
}

function supportsSameOutfit(refType: NaiPreciseRefType): boolean {
  return refType === 'character' || refType === 'character&style';
}

const filteredRefs = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter(
    r =>
      r.name.toLowerCase().includes(q) ||
      r.matchName.toLowerCase().includes(q) ||
      r.group.toLowerCase().includes(q),
  );
});

const showAvatarInGrid = computed(() => {
  if (!props.avatarSlot) return false;
  const q = search.value.trim().toLowerCase();
  if (!q) return true;
  return (
    '封面'.includes(q) ||
    props.avatarSlot.name.toLowerCase().includes(q) ||
    props.avatarSlot.options.matchName.toLowerCase().includes(q)
  );
});

const isCostumeUnsupported = (refType: NaiPreciseRefType) =>
  caps.value.supported && !caps.value.outfit && refType === 'costume';

/* ============ 上传 / 拖拽添加 ============ */

function defaultRefName(fileName: string, index: number): string {
  const stem = fileName.replace(/\.[^.]+$/, '').trim();
  return stem || `参考-${props.items.length + index + 1}`;
}

async function addImageDataUrl(
  dataUrl: string,
  name: string,
  defaults: Partial<Pick<NaiPreciseRef, 'refType' | 'preferSameOutfit' | 'matchName'>> = {},
) {
  const target = props.ensureList ? props.ensureList() : props.items;
  if (target.length >= PRECISE_REF_MAX_COUNT) {
    toastr.warning(`单个列表最多保留 ${PRECISE_REF_MAX_COUNT} 张参考图`, '柏宝绘');
    return false;
  }
  const image = stripDataUrl(dataUrl);
  // 256px 缩略图在 3:4 画廊瓷砖(约 120×160px)上高清锐利,同时体积仍轻量(几 KB)
  const thumbnail = await makeJpegThumbnail(dataUrl, 256, 0.82).catch(() => '');
  const id = `pref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const stored = await savePreciseRefFiles({ image, thumbnail }, null, id);
  const entry = preciseRefMetaFromData(id, name, stored.dataPath, stored.thumbnailPath, {
    enabled: true,
    refType: defaults.refType ?? (props.scope === 'card' ? 'character' : 'style'),
    preferSameOutfit: defaults.preferSameOutfit ?? (props.scope === 'card' ? false : true),
    matchName: defaults.matchName ?? '',
  });
  target.push(entry);
  props.onMutated?.();
  return true;
}

async function ingestFiles(files: File[]) {
  const images = files.filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
  if (!images.length || uploading.value) return;
  uploading.value = true;
  let added = 0;
  try {
    for (let i = 0; i < images.length; i++) {
      const file = images[i];
      const dataUrl = await readFileAsDataUrl(file);
      const ok = await addImageDataUrl(dataUrl, defaultRefName(file.name, i));
      if (!ok) break;
      added++;
    }
    if (added > 0) {
      toastr.success(
        added === 1 ? '参考图已添加(出图时按模型自动适配尺寸)' : `已添加 ${added} 张参考图`,
        '柏宝绘',
      );
    }
  } catch (error) {
    toastr.error(errorMessage(error), '添加参考图失败');
  } finally {
    uploading.value = false;
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = input.files ? Array.from(input.files) : [];
  input.value = '';
  void ingestFiles(files);
}

function onDropFiles(event: DragEvent) {
  dragging.value = false;
  const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
  if (files.length) void ingestFiles(files);
}

/* ============ 编辑弹窗(封面卡与上传图共用同一弹窗) ============ */

type EditTarget =
  | { kind: 'avatar' }
  | { kind: 'item'; item: NaiPreciseRef };

const editTarget = ref<EditTarget | null>(null);
const editPreviewUrl = ref('');
const confirmDeleteOpen = ref(false);
const deleting = ref(false);

const editingIsAvatar = computed(() => editTarget.value?.kind === 'avatar');
const editingItem = computed(() =>
  editTarget.value?.kind === 'item' ? editTarget.value.item : null,
);

const editEnabled = computed<boolean>({
  get: () => {
    if (editingIsAvatar.value) return props.avatarSlot?.enabled ?? false;
    return editingItem.value?.enabled ?? false;
  },
  set: value => {
    if (editingIsAvatar.value) {
      emit('update:avatarEnabled', value);
    } else if (editingItem.value) {
      editingItem.value.enabled = value;
      props.onMutated?.();
    }
  },
});

const editRefType = computed<NaiPreciseRefType>({
  get: () => {
    if (editingIsAvatar.value) return props.avatarSlot?.options.refType ?? 'character';
    return editingItem.value?.refType ?? 'character&style';
  },
  set: raw => {
    const next = normalizePreciseRefType(raw);
    if (editingIsAvatar.value) {
      emit('update:avatarOptions', { refType: next });
    } else if (editingItem.value) {
      editingItem.value.refType = next;
    }
  },
});

const editPreferSameOutfit = computed<boolean>({
  get: () => {
    if (editingIsAvatar.value) return props.avatarSlot?.options.preferSameOutfit ?? false;
    return editingItem.value?.preferSameOutfit ?? true;
  },
  set: value => {
    if (editingIsAvatar.value) {
      emit('update:avatarOptions', { preferSameOutfit: value });
    } else if (editingItem.value) {
      editingItem.value.preferSameOutfit = value;
    }
  },
});

const editRawStrength = computed<number>(() => {
  if (editingIsAvatar.value) return props.avatarSlot?.options.strength ?? 1;
  return editingItem.value?.strength ?? 1;
});

function setEditStrength(raw: unknown) {
  const next = clampPreciseRefStrength(raw, editRawStrength.value, caps.value.maxStrength);
  if (editingIsAvatar.value) {
    emit('update:avatarOptions', { strength: next });
  } else if (editingItem.value) {
    editingItem.value.strength = next;
  }
}

function commitEditStrength(event: Event) {
  const input = event.target as HTMLInputElement;
  setEditStrength(input.value);
  input.value = String(displayStrengthValue(editRawStrength.value));
}

const editFidelity = computed<number>(() => {
  if (editingIsAvatar.value) return props.avatarSlot?.options.fidelity ?? 1;
  return editingItem.value?.fidelity ?? 1;
});

function setEditFidelity(raw: unknown) {
  const next = clampPreciseRefFidelity(raw, editFidelity.value);
  if (editingIsAvatar.value) {
    emit('update:avatarOptions', { fidelity: next });
  } else if (editingItem.value) {
    editingItem.value.fidelity = next;
  }
}

function commitEditFidelity(event: Event) {
  const input = event.target as HTMLInputElement;
  setEditFidelity(input.value);
  input.value = String(editFidelity.value);
}

const editMatchName = computed<string>({
  get: () => {
    if (editingIsAvatar.value) return props.avatarSlot?.options.matchName ?? '';
    return editingItem.value?.matchName ?? '';
  },
  set: value => {
    // 输入过程中保留空格与逗号,便于连续输入多个关键词(解析时再按分隔符 trim)
    if (editingIsAvatar.value) {
      emit('update:avatarOptions', { matchName: value });
    } else if (editingItem.value) {
      editingItem.value.matchName = value;
    }
  },
});

function trimEditMatchName() {
  const trimmed = editMatchName.value.trim();
  if (trimmed !== editMatchName.value) editMatchName.value = trimmed;
}

const MACRO_CHAR = '{{char}}';
const MACRO_USER = '{{user}}';

const matchQuickChips = computed(() =>
  props.scope === 'card'
    ? [
        { label: '固定使用(蓝灯)', value: '' },
        { label: '仅当前角色卡', value: MACRO_CHAR },
        { label: '仅玩家', value: MACRO_USER },
      ]
    : [
        { label: '固定使用(蓝灯)', value: '' },
        { label: '仅玩家出场', value: MACRO_USER },
      ],
);

const matchPlaceholder = computed(() =>
  props.scope === 'global'
    ? `留空为固定使用，多个关键词用逗号分隔（可填角色名、标签或 ${MACRO_USER}）`
    : `留空为固定使用，多个关键词用逗号分隔（可填角色名、标签或 ${MACRO_CHAR}）`,
);

/** 打开弹窗时尽力加载高清原图用于预览(失败无缝回落缩略图)。 */
let previewLoadSeq = 0;
watch(editTarget, async target => {
  const seq = ++previewLoadSeq;
  editPreviewUrl.value = '';
  if (!target) return;
  if (target.kind === 'avatar') {
    editPreviewUrl.value = props.avatarSlot?.src ?? '';
    return;
  }
  editPreviewUrl.value = target.item.thumbnailPath || '';
  try {
    const data = await loadPreciseRefData(target.item);
    if (seq !== previewLoadSeq) return;
    if (data.image) {
      const mime = detectImageMime(data.image);
      editPreviewUrl.value = `data:${mime};base64,${data.image}`;
    }
  } catch {
    // 读取原图失败保持缩略图即可
  }
});

function openAvatarEdit() {
  if (!props.avatarSlot) return;
  editTarget.value = { kind: 'avatar' };
}

function openItemEdit(item: NaiPreciseRef) {
  editTarget.value = { kind: 'item', item };
}

function closeEdit() {
  editTarget.value = null;
  confirmDeleteOpen.value = false;
}

function toggleAvatarQuick(event: Event) {
  event.stopPropagation();
  if (!props.avatarSlot) return;
  emit('update:avatarEnabled', !props.avatarSlot.enabled);
}

function toggleItemQuick(item: NaiPreciseRef, event: Event) {
  event.stopPropagation();
  item.enabled = !item.enabled;
  props.onMutated?.();
}

async function confirmRemoveItem() {
  const item = editingItem.value;
  if (!item || deleting.value) return;
  deleting.value = true;
  try {
    try {
      await deletePreciseRefData(item);
    } catch (error) {
      console.warn(`[柏宝绘] 删除精准参考「${item.name}」的数据文件失败:`, error);
    }
    const i = props.items.indexOf(item);
    if (i >= 0) props.items.splice(i, 1);
    props.onMutated?.();
    closeEdit();
  } finally {
    deleting.value = false;
  }
}

const totalTiles = computed(() => props.items.length + (props.avatarSlot ? 1 : 0));
const canUploadMore = computed(() => props.items.length < PRECISE_REF_MAX_COUNT);
</script>

<template>
  <div class="pr-wrap" :class="{ 'is-dim': dimmed }">
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      multiple
      hidden
      @change="onFileChange"
    />

    <input
      v-if="totalTiles > SEARCH_THRESHOLD"
      v-model="search"
      class="bbi-input pr-search"
      type="search"
      placeholder="搜索参考图名称或触发关键词…"
      spellcheck="false"
      aria-label="搜索精准参考"
    />

    <div class="pr-grid">
      <!-- 1. 角色卡封面直连瓷砖(融入画廊首格,与上传图统一语言) -->
      <div
        v-if="avatarSlot && showAvatarInGrid"
        class="pr-tile"
        :class="{ 'is-on': avatarSlot.enabled, 'is-off': !avatarSlot.enabled }"
      >
        <div
          class="pr-art"
          role="button"
          tabindex="0"
          :title="`点击编辑封面参考设置 · ${avatarSlot.name}`"
          @click="openAvatarEdit"
          @keydown.enter.prevent="openAvatarEdit"
          @keydown.space.prevent="openAvatarEdit"
        >
          <img
            class="pr-img"
            :src="avatarSlot.src"
            :alt="avatarSlot.name"
            loading="lazy"
            decoding="async"
          />
          <span class="pr-corner-tag">封面</span>
          <button
            class="pr-toggle-dot"
            :class="{ 'is-on': avatarSlot.enabled }"
            type="button"
            :aria-pressed="avatarSlot.enabled"
            :title="avatarSlot.enabled ? '已启用封面参考(点此关闭)' : '未启用封面参考(点此开启)'"
            @click="toggleAvatarQuick"
          >
            <Icon v-if="avatarSlot.enabled" name="check" :size="11" />
          </button>
          <span v-if="avatarSlot.enabled && isCostumeUnsupported(avatarSlot.options.refType)" class="pr-warn-ribbon">
            4.5 不支持服装
          </span>
        </div>
        <button class="pr-caption" type="button" @click="openAvatarEdit">
          <span class="pr-caption-name">角色卡封面</span>
          <span class="pr-caption-sub">
            {{
              avatarSlot.enabled
                ? tileSubtitle(
                    avatarSlot.options.refType,
                    avatarSlot.options.strength,
                    avatarSlot.options.matchName,
                  )
                : '未启用 · 直连原图'
            }}
          </span>
        </button>
      </div>

      <!-- 2. 已上传的参考图瓷砖 -->
      <div
        v-for="item in filteredRefs"
        :key="item.id"
        class="pr-tile"
        :class="{ 'is-on': item.enabled, 'is-off': !item.enabled }"
      >
        <div
          class="pr-art"
          role="button"
          tabindex="0"
          :title="`点击编辑「${item.name}」`"
          @click="openItemEdit(item)"
          @keydown.enter.prevent="openItemEdit(item)"
          @keydown.space.prevent="openItemEdit(item)"
        >
          <img
            v-if="item.thumbnailPath"
            class="pr-img"
            :src="item.thumbnailPath"
            :alt="item.name"
            loading="lazy"
            decoding="async"
          />
          <span v-else class="pr-img-empty">
            <Icon name="generate" :size="20" />
          </span>
          <button
            class="pr-toggle-dot"
            :class="{ 'is-on': item.enabled }"
            type="button"
            :aria-pressed="item.enabled"
            :title="item.enabled ? '已启用(点此停用)' : '已停用(点此启用)'"
            @click="toggleItemQuick(item, $event)"
          >
            <Icon v-if="item.enabled" name="check" :size="11" />
          </button>
          <span v-if="item.enabled && isCostumeUnsupported(item.refType)" class="pr-warn-ribbon">
            4.5 不支持服装
          </span>
        </div>
        <button class="pr-caption" type="button" @click="openItemEdit(item)">
          <span class="pr-caption-name">{{ item.name || '未命名参考' }}</span>
          <span class="pr-caption-sub">
            {{
              item.enabled
                ? tileSubtitle(item.refType, item.strength, item.matchName)
                : '已停用'
            }}
          </span>
        </button>
      </div>

      <!-- 3. 末尾「上传参考图」同比例虚线瓷砖(支持点击与拖拽) -->
      <div v-if="canUploadMore && !search.trim()" class="pr-tile pr-tile--add">
        <button
          class="pr-add-art"
          :class="{ 'is-dragging': dragging }"
          type="button"
          :disabled="uploading"
          title="点击选择图片,或直接把图片拖到这里(支持多选)"
          @click="fileInput?.click()"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDropFiles"
        >
          <Icon name="plus" :size="20" class="pr-add-icon" />
          <span class="pr-add-label">{{ uploading ? '上传中…' : '添加参考图' }}</span>
        </button>
        <span class="pr-caption pr-caption--static">
          <span class="pr-caption-sub">
            {{ scope === 'card' ? '支持多选 / 拖图' : '通用画风或自设' }}
          </span>
        </span>
      </div>
    </div>

    <p v-if="search.trim() && !filteredRefs.length && !showAvatarInGrid" class="pr-no-match">
      没有匹配「{{ search }}」的参考图。
    </p>

    <!-- ===== 统一编辑弹窗(封面与上传图共用) ===== -->
    <ModalMask :open="!!editTarget" @close="closeEdit">
      <div
        v-if="editTarget"
        class="bbi-modal pr-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="editingIsAvatar ? '编辑角色卡封面参考' : '编辑精准参考'"
      >
        <header class="bbi-modal-head">
          <span class="bbi-modal-title">
            {{ editingIsAvatar ? '角色卡封面参考' : '编辑精准参考' }}
          </span>
          <button class="bbi-icon-mini" type="button" title="关闭" aria-label="关闭" @click="closeEdit">
            <Icon name="close" />
          </button>
        </header>

        <!-- 上方大图预览 + 快捷状态 -->
        <div class="pr-modal-hero">
          <div class="pr-modal-img-wrap">
            <img
              v-if="editPreviewUrl"
              class="pr-modal-img"
              :src="editPreviewUrl"
              :alt="editingIsAvatar ? avatarSlot?.name : editingItem?.name"
            />
            <span v-else class="pr-modal-img-empty"><Icon name="generate" :size="26" /></span>
          </div>
          <div class="pr-modal-meta">
            <div class="pr-modal-meta-title">
              {{ editingIsAvatar ? avatarSlot?.name || '角色卡封面' : editingItem?.name || '未命名参考' }}
            </div>
            <p class="pr-modal-meta-sub">
              <template v-if="editingIsAvatar">
                直接读取 ST 角色卡封面原图，不占额外空间；更换角色卡封面时自动同步。
              </template>
              <template v-else>
                无需预编码，出图时按当前 NAI 模型自动裁切适配。每张生效参考图额外消耗 5 Anlas。
              </template>
            </p>
            <label class="pr-modal-enable">
              <input v-model="editEnabled" type="checkbox" class="bbi-checkbox" />
              <span>{{ editEnabled ? '出图时已启用' : '当前未启用' }}</span>
            </label>
          </div>
        </div>

        <!-- 下方分组设置行(对齐全站 grp 语言) -->
        <div class="pr-grp">
          <label v-if="!editingIsAvatar && editingItem" class="pr-grp-row">
            <span class="pr-grp-label">名称</span>
            <input
              v-model="editingItem.name"
              class="bbi-input pr-grp-input"
              type="text"
              placeholder="参考图名称"
              spellcheck="false"
            />
          </label>

          <div class="pr-grp-row">
            <span class="pr-grp-label">参考类型</span>
            <BbiSelect
              class="pr-grp-select"
              :model-value="editRefType"
              :options="REF_TYPE_OPTIONS"
              aria-label="参考类型"
              @update:model-value="editRefType = normalizePreciseRefType($event)"
            />
          </div>

          <label
            v-if="caps.outfit && supportsSameOutfit(editRefType)"
            class="pr-grp-row is-clickable"
            title="开启:尽量沿用参考图中的服装;关闭:允许按提示词换装"
          >
            <span class="pr-grp-label">
              优先同服装
              <small class="pr-grp-sub">关闭后允许按剧情提示词自由换装</small>
            </span>
            <input v-model="editPreferSameOutfit" type="checkbox" class="bbi-checkbox" />
          </label>

          <div class="pr-grp-row is-stack">
            <div class="pr-grp-slider-head">
              <span class="pr-grp-label">
                参考强度
                <small v-if="!caps.outfit && editRawStrength > 1" class="pr-grp-sub">
                  NAI 4.5 上限为 1，发请求时自动按 1 生效
                </small>
              </span>
              <input
                class="bbi-input pr-grp-num"
                type="number"
                min="0"
                :max="caps.maxStrength"
                step="any"
                :value="displayStrengthValue(editRawStrength)"
                aria-label="参考强度数值"
                @change="commitEditStrength"
              />
            </div>
            <input
              class="bbi-range pr-grp-range"
              type="range"
              min="0"
              :max="caps.maxStrength"
              step="0.05"
              :value="displayStrengthValue(editRawStrength)"
              aria-label="参考强度"
              @input="setEditStrength(($event.target as HTMLInputElement).value)"
            />
          </div>

          <div v-if="caps.fidelity" class="pr-grp-row is-stack">
            <div class="pr-grp-slider-head">
              <span class="pr-grp-label">
                忠实度
                <small class="pr-grp-sub">NAI 4.5 专用，越高越贴近参考图细节</small>
              </span>
              <input
                class="bbi-input pr-grp-num"
                type="number"
                min="0"
                max="1"
                step="any"
                :value="editFidelity"
                aria-label="忠实度数值"
                @change="commitEditFidelity"
              />
            </div>
            <input
              class="bbi-range pr-grp-range"
              type="range"
              min="0"
              max="1"
              step="0.05"
              :value="editFidelity"
              aria-label="忠实度"
              @input="setEditFidelity(($event.target as HTMLInputElement).value)"
            />
          </div>

          <div class="pr-grp-row is-stack">
            <span class="pr-grp-label">
              触发关键词
              <small class="pr-grp-sub">
                触发关键词时使用该参考图，类似世界书绿灯。留空为固定使用，类似世界书蓝灯
              </small>
            </span>
            <input
              v-model="editMatchName"
              class="bbi-input"
              type="text"
              :placeholder="matchPlaceholder"
              spellcheck="false"
              aria-label="触发关键词"
              @blur="trimEditMatchName"
            />
            <div class="pr-quick-chips">
              <button
                v-for="chip in matchQuickChips"
                :key="chip.label"
                type="button"
                class="pr-quick-chip"
                :class="{ 'is-on': editMatchName.trim() === chip.value }"
                @click="editMatchName = chip.value"
              >
                {{ chip.label }}
              </button>
            </div>
          </div>
        </div>

        <p v-if="isCostumeUnsupported(editRefType)" class="pr-modal-warn">
          仅 NAI 5 支持「仅服装」参考，当前 4.5 方案出图时会自动跳过此条。
        </p>

        <footer class="bbi-modal-foot">
          <button
            v-if="!editingIsAvatar && editingItem"
            class="bbi-btn bbi-btn-danger"
            type="button"
            @click="confirmDeleteOpen = true"
          >
            <Icon name="trash" /> 删除
          </button>
          <span class="bbi-modal-foot-spacer"></span>
          <button class="bbi-btn bbi-btn-primary" type="button" @click="closeEdit">完成</button>
        </footer>
      </div>
    </ModalMask>

    <ConfirmDialog
      v-model:open="confirmDeleteOpen"
      top-layer
      title="删除参考图"
      :confirm-text="deleting ? '删除中…' : '删除'"
      confirm-icon="trash"
      tone="danger"
      :busy="deleting"
      @confirm="confirmRemoveItem"
    >
      确定删除参考图「{{ editingItem?.name || '未命名参考' }}」及其图片文件吗？
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.pr-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: opacity var(--bbi-dur) var(--bbi-ease);
}
.pr-wrap.is-dim {
  opacity: 0.52;
}

.pr-search {
  padding: 6px 10px;
  font-size: 13px;
}

/* —— 3:4 画廊瓷砖网格(对齐 ArtistTile 节奏) —— */
.pr-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 12px 10px;
  padding: 2px;
}

.pr-tile {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

/* 3:4 封面容器 */
.pr-art {
  position: relative;
  display: block;
  aspect-ratio: 3 / 4;
  border: 1px solid var(--bbi-line);
  border-radius: var(--bbi-radius);
  background: var(--bbi-surface-2);
  overflow: hidden;
  cursor: pointer;
  transition:
    border-color var(--bbi-dur) var(--bbi-ease),
    box-shadow var(--bbi-dur) var(--bbi-ease),
    transform var(--bbi-dur) var(--bbi-ease);
}
.pr-art:hover {
  border-color: var(--bbi-accent);
  transform: translateY(-1px);
}
.pr-art:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--bbi-accent);
}
.pr-tile.is-on .pr-art {
  border-color: var(--bbi-accent);
  box-shadow: 0 0 0 1.5px var(--bbi-accent);
}
.pr-tile.is-off .pr-img {
  opacity: 0.45;
  filter: grayscale(0.35);
}

.pr-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: opacity 0.2s, filter 0.2s;
}
.pr-img-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: var(--bbi-ink-muted);
}

/* 左上角轻角标(仅封面卡):半透明深底白字,三套主题下都清晰可读 */
.pr-corner-tag {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(20, 22, 30, 0.62);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.2;
  backdrop-filter: blur(4px);
  pointer-events: none;
}

/* 右上角一键开/关圆钮:点它直接切启用,不进弹窗 */
.pr-toggle-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  border-radius: 50%;
  background: rgba(20, 22, 30, 0.42);
  color: var(--bbi-accent-ink);
  cursor: pointer;
  backdrop-filter: blur(4px);
  transition:
    background 0.15s,
    border-color 0.15s,
    transform 0.15s;
}
.pr-toggle-dot:hover {
  transform: scale(1.08);
}
.pr-toggle-dot.is-on {
  background: var(--bbi-accent);
  border-color: var(--bbi-accent);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.22);
}

.pr-warn-ribbon {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 3px 6px;
  background: rgba(145, 92, 16, 0.88);
  color: #ffffff;
  font-size: 10.5px;
  text-align: center;
  line-height: 1.25;
}

/* 瓷砖底部两行摘要 */
.pr-caption {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: inherit;
  font-family: var(--bbi-font-sans);
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.pr-caption--static {
  cursor: default;
}
.pr-caption-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--bbi-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pr-tile.is-off .pr-caption-name {
  color: var(--bbi-ink-soft);
}
.pr-caption-sub {
  font-size: 11px;
  color: var(--bbi-ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 末尾「添加参考图」虚线瓷砖 */
.pr-add-art {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  aspect-ratio: 3 / 4;
  width: 100%;
  padding: 8px;
  border: 1.5px dashed var(--bbi-line-strong);
  border-radius: var(--bbi-radius);
  background: transparent;
  color: var(--bbi-ink-muted);
  font-family: var(--bbi-font-sans);
  cursor: pointer;
  transition:
    border-color var(--bbi-dur) var(--bbi-ease),
    color var(--bbi-dur) var(--bbi-ease),
    background var(--bbi-dur) var(--bbi-ease);
}
.pr-add-art:hover:not(:disabled),
.pr-add-art.is-dragging {
  border-color: var(--bbi-accent);
  color: var(--bbi-ink);
  background: var(--bbi-accent-soft);
}
.pr-add-art:disabled {
  opacity: 0.55;
  cursor: default;
}
.pr-add-label {
  font-size: 12px;
  font-weight: 500;
}

.pr-no-match {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--bbi-ink-muted);
}

/* —— 编辑弹窗 —— */
.pr-modal {
  max-width: 480px;
}
.pr-modal-hero {
  display: flex;
  align-items: center;
  gap: 14px;
}
.pr-modal-img-wrap {
  flex: none;
  width: 96px;
  height: 128px;
  border-radius: var(--bbi-radius);
  border: 1px solid var(--bbi-line);
  background: var(--bbi-surface-2);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.pr-modal-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.pr-modal-img-empty {
  color: var(--bbi-ink-muted);
}
.pr-modal-meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pr-modal-meta-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--bbi-ink);
  word-break: break-word;
}
.pr-modal-meta-sub {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--bbi-ink-muted);
}
.pr-modal-enable {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  align-self: flex-start;
  padding: 5px 10px;
  border: 1px solid var(--bbi-line);
  border-radius: var(--bbi-radius-pill);
  background: var(--bbi-surface);
  font-size: 12.5px;
  font-weight: 500;
  color: var(--bbi-ink);
  cursor: pointer;
}

/* 弹窗内分组设置卡(对齐 NaiPanel .grp 规范) */
.pr-grp {
  border: 1px solid var(--bbi-line);
  border-radius: var(--bbi-radius);
  background: var(--bbi-surface);
  overflow: hidden;
}
.pr-grp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  padding: 8px 12px 8px 14px;
}
.pr-grp-row + .pr-grp-row {
  border-top: 1px solid var(--bbi-line);
}
.pr-grp-row.is-clickable {
  cursor: pointer;
}
.pr-grp-row.is-stack {
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding: 10px 14px 12px;
}
.pr-grp-label {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 13px;
  color: var(--bbi-ink);
}
.pr-grp-sub {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--bbi-ink-muted);
}
.pr-grp-input {
  width: 210px;
  flex: 0 1 210px;
  padding: 6px 9px;
}
.pr-grp-select {
  width: 170px;
  flex: none;
}
.pr-grp-slider-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pr-grp-num {
  width: 72px;
  flex: none;
  padding: 4px 8px;
  font-size: 12.5px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  -moz-appearance: textfield;
  appearance: textfield;
}
.pr-grp-num::-webkit-inner-spin-button,
.pr-grp-num::-webkit-outer-spin-button {
  -webkit-appearance: none;
  appearance: none;
  margin: 0;
}
.pr-grp-range {
  margin: 2px 0 0;
}

.pr-quick-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pr-quick-chip {
  padding: 3px 9px;
  border: 1px solid var(--bbi-line);
  border-radius: var(--bbi-radius-pill);
  background: var(--bbi-surface-2);
  color: var(--bbi-ink-soft);
  font-family: var(--bbi-font-sans);
  font-size: 11.5px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}
.pr-quick-chip:hover {
  border-color: var(--bbi-accent);
  color: var(--bbi-ink);
}
.pr-quick-chip.is-on {
  border-color: var(--bbi-accent);
  background: var(--bbi-accent-soft);
  color: var(--bbi-ink);
  font-weight: 600;
}

.pr-modal-warn {
  margin: 0;
  font-size: 12px;
  color: var(--bbi-warning);
}

.bbi-icon-mini {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--bbi-line-strong);
  border-radius: var(--bbi-radius-sm);
  background: var(--bbi-surface);
  color: var(--bbi-ink-soft);
  cursor: pointer;
}
.bbi-icon-mini:hover {
  color: var(--bbi-accent);
  border-color: var(--bbi-accent);
}
.bbi-modal-foot-spacer {
  flex: 1 1 auto;
}
.bbi-btn-danger {
  color: var(--bbi-danger);
  border-color: var(--bbi-line-strong);
}
.bbi-btn-danger:hover {
  color: var(--bbi-danger);
  border-color: var(--bbi-danger);
  background: var(--bbi-danger-soft);
}

@media (max-width: 640px) {
  .pr-grid {
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 10px 8px;
  }
  .pr-grp-input {
    width: 165px;
    flex: 0 1 165px;
  }
}
</style>
