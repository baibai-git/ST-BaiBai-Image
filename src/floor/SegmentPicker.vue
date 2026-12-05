<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { groupSelectedLines, regroupNotes, type FocusRow } from '@/autoTag/focusPlan';
import BbiTextarea from '@/components/BbiTextarea.vue';
import Icon from '@/components/Icon.vue';
import { modalHost } from '@/state/ui';

/**
 * 选段生成窗口(楼层调色板按钮)。
 *
 * 一个入口两种生成:**什么都不选** = 原来的整楼 AI 自选(本楼已有 tag 时即整楼重新生成,
 * 原先那个确认框的话并进了这里);**选了段落** = 只为选中的段落写 tag,相邻段落合成一张、
 * 不相邻的各画一张,旧 tag 与旧图全部保留。分组口径与 runner 同源(focusPlan.groupSelectedLines),
 * 按钮上写的张数就是实际画的张数。
 *
 * 观感照柏宝砚的段落多选:正文按阅读排版铺开(不加框、不显示 P 编号),左缘色条 + 淡底
 * 表示选中,同一组的段落色条连成一条。画面要求不插在列表里(插进去列表会跳,连点多段时
 * 容易点到输入框上),而是放在列表下方**常驻**的面板(选中前后窗口高度不跳):
 * 没选段落时写的是整楼要求(随整楼生成一起发给 AI),选了段落后默认编辑**最近点选的那一组**,
 * 选完一段连续段落低头就能写,不必回到组首;多组时用面板上的组号切换。
 * 两种要求互相转交(见 applySelection),用户写的字不会因为点选段落凭空消失。
 *
 * 命令式挂载(floor/segmentPicker.ts),状态一律走 props/emit,不用 ref 拿实例(同 PromptEditor)。
 */

const props = defineProps<{
  floor: number;
  /** 段落列表(focusPlan.focusRows 的口径:旧 tag 已遮掉,line 是原文物理行号)。 */
  rows: FocusRow[];
  /** 第一段之前的已有 tag 数。 */
  leadingTags: number;
  /** 本楼已有 tag 总数。 */
  tagCount: number;
  /** 本楼带 tag 痕迹(含残缺标签):「不选段落直接生成」= 整楼重新生成。 */
  replace: boolean;
  /** 当前方案是漫画:单位从「张」换成「页」。 */
  comic: boolean;
  /** 调用方要求关闭:置 true 后播离场动画(同 PromptEditor 的 closing)。 */
  closing?: boolean;
}>();

const emit = defineEmits<{
  /** 选段生成。 */
  (e: 'focus', lines: number[], notes: Record<number, string>): void;
  /** 不选段落:整楼 AI 自选(已有 tag 时为整楼重新生成),带上整楼画面要求(可空)。 */
  (e: 'whole', note: string): void;
  /** 有没有写过画面要求(调用方据此决定关窗前要不要问一句)。 */
  (e: 'dirty', value: boolean): void;
  (e: 'close'): void;
}>();

/** 显隐态,初值 false 才有入场动画(同 PromptEditor)。 */
const open = ref(false);

const unit = computed(() => (props.comic ? '页' : '张'));

const selected = ref<Set<number>>(new Set());
/** 画面要求,键为组首段落的行号(regroupNotes 在每次改选区时把它挪到新组首上)。 */
const notes = ref<Record<number, string>>({});
/** 没选段落时的整楼画面要求。 */
const wholeNote = ref('');
/** 上一次点选的行号:Shift+点击按它连选一段区间。 */
const lastClicked = ref<number | null>(null);
/** 面板正在编辑的组:记组里的一个行号(组序号会随选区变,行号不会)。 */
const activeLine = ref<number | null>(null);

const rowLines = computed(() => props.rows.map(row => row.line));
const groups = computed(() => groupSelectedLines(rowLines.value, selected.value));

/** 每个选中行属于第几组、是不是组首/组尾(模板里画组号与连成一条的色条用)。 */
const placement = computed(() => {
  const map = new Map<number, { group: number; first: boolean; last: boolean }>();
  groups.value.forEach((lines, index) => {
    lines.forEach((line, position) => {
      map.set(line, { group: index, first: position === 0, last: position === lines.length - 1 });
    });
  });
  return map;
});

function groupOf(line: number): number {
  return placement.value.get(line)?.group ?? -1;
}

/** 面板编辑的组:最近点选的那一组;它被整组取消了就落到最后一组。 */
const activeGroup = computed(() => {
  const group = activeLine.value === null ? -1 : groupOf(activeLine.value);
  return group >= 0 ? group : groups.value.length - 1;
});

function noteOf(group: number): string {
  const lines = groups.value[group];
  return lines ? (notes.value[lines[0]] ?? '') : '';
}

/** 面板里显示的要求:有组时是当前组的,没组时是整楼的。 */
const panelNote = computed(() => (groups.value.length ? noteOf(activeGroup.value) : wholeNote.value));

function setPanelNote(value: string): void {
  const lines = groups.value[activeGroup.value];
  if (lines) notes.value = { ...notes.value, [lines[0]]: value };
  else wholeNote.value = value;
}

function activate(group: number): void {
  activeLine.value = groups.value[group]?.[0] ?? null;
}

function applySelection(next: Set<number>): void {
  const before = groups.value;
  selected.value = next;
  const after = groups.value;
  if (!before.length && after.length) {
    // 先写了整楼要求再点选段落:要求转给第一组(用户多半是写完才想起来指定段落)
    notes.value = wholeNote.value.trim() ? { [after[0][0]]: wholeNote.value } : {};
    wholeNote.value = '';
  } else if (before.length && !after.length) {
    // 选区清空:各组要求并回整楼要求
    wholeNote.value = before
      .map(lines => notes.value[lines[0]] ?? '')
      .filter(note => note.trim())
      .join('；');
    notes.value = {};
  } else {
    notes.value = regroupNotes(before, after, notes.value);
  }
}

function toggle(line: number, event: MouseEvent | KeyboardEvent): void {
  const next = new Set(selected.value);
  const anchor = lastClicked.value;
  if (event.shiftKey && anchor !== null && anchor !== line) {
    // 连选:区间统一设成锚点那一行现在的状态
    const from = rowLines.value.indexOf(anchor);
    const to = rowLines.value.indexOf(line);
    const on = next.has(anchor);
    for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
      if (on) next.add(rowLines.value[index]);
      else next.delete(rowLines.value[index]);
    }
  } else if (next.has(line)) {
    next.delete(line);
  } else {
    next.add(line);
  }
  lastClicked.value = line;
  // 点选的那一行还在选区里,面板就跟到它所在的组;取消选中时面板留在原组
  if (next.has(line)) activeLine.value = line;
  applySelection(next);
}

function clearSelection(): void {
  lastClicked.value = null;
  activeLine.value = null;
  applySelection(new Set());
}

const selectedCount = computed(() => selected.value.size);

const dirty = computed(
  () => wholeNote.value.trim() !== '' || Object.values(notes.value).some(note => note.trim() !== ''),
);
watch(dirty, value => emit('dirty', value), { immediate: true });

function submit(): void {
  if (props.closing) return;
  if (!groups.value.length) {
    emit('whole', wholeNote.value.trim());
    return;
  }
  const cleaned: Record<number, string> = {};
  for (const [line, note] of Object.entries(notes.value)) {
    if (note.trim()) cleaned[Number(line)] = note.trim();
  }
  emit('focus', [...selected.value], cleaned);
}

const primaryLabel = computed(() => {
  if (groups.value.length) return `生成 ${groups.value.length} ${unit.value}`;
  return props.replace ? '整楼重新生成' : 'AI 自选生成';
});

function requestClose(): void {
  emit('close');
}

watch(
  () => props.closing,
  value => {
    if (value) open.value = false;
  },
);

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  // 捕获阶段:抢在 ST 的全局快捷键之前拿到 Esc
  event.stopPropagation();
  requestClose();
}

function onRowKeydown(line: number, event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  toggle(line, event);
}

// —— 遮罩点击关闭:按下与松开都在遮罩本身才算(同 App.vue:窗内按下拖到窗外不误关) ——
let pressedOnOverlay = false;

function onOverlayPointerDown(event: PointerEvent): void {
  pressedOnOverlay = event.target === event.currentTarget;
}

function onOverlayClick(event: MouseEvent): void {
  if (pressedOnOverlay && event.target === event.currentTarget) requestClose();
  pressedOnOverlay = false;
}

// —— 移动端抽屉:抓手下滑关闭(同 App.vue;抓手只在窄屏显示,桌面不会触发) ——
const dragY = ref(0);
const dragging = ref(false);
let startY = 0;
let activePointer: number | null = null;
const CLOSE_THRESHOLD = 110;

function onHandleDown(event: PointerEvent): void {
  activePointer = event.pointerId;
  startY = event.clientY;
  dragging.value = true;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function onHandleMove(event: PointerEvent): void {
  if (!dragging.value || event.pointerId !== activePointer) return;
  dragY.value = Math.max(0, event.clientY - startY);
}

function onHandleUp(event: PointerEvent): void {
  if (!dragging.value || event.pointerId !== activePointer) return;
  dragging.value = false;
  activePointer = null;
  // 写过要求时 requestClose 会先弹确认,抽屉照常回弹
  if (dragY.value > CLOSE_THRESHOLD) requestClose();
  dragY.value = 0;
}

/** 拖动跟手时禁用过渡,松手回弹走 .bbi-window 的过渡。 */
const windowStyle = computed(() => {
  if (dragY.value === 0) return undefined;
  return {
    transform: `translateY(${dragY.value}px)`,
    transition: dragging.value ? 'none' : undefined,
  };
});

onMounted(() => {
  document.addEventListener('keydown', onKeydown, true);
  requestAnimationFrame(() => {
    open.value = true;
  });
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown, true);
});
</script>

<template>
  <!-- 外壳直接用插件主窗口那一套(.bbi-overlay + .bbi-window,base.css 全局类):
       桌面同尺寸居中大窗,移动端贴底抽屉 + 抓手下滑关闭,与柏宝砚一致,不再是 .bbi-modal 小弹窗。
       Teleport 到 modalHost:命令式容器挂在 shadow root 根上、不在 .bbi-root 里,拿不到主题变量 -->
  <Teleport :to="modalHost" :disabled="!modalHost">
    <Transition name="bbi-picker-fade">
      <div
        v-if="open"
        class="bbi-overlay bbi-picker-overlay"
        @pointerdown="onOverlayPointerDown"
        @click="onOverlayClick"
      >
        <div class="bbi-window" :style="windowStyle" role="dialog" aria-modal="true" aria-label="选段生成">
          <!-- 移动端抓手:可下滑关闭(桌面隐藏) -->
          <div
            class="bbi-picker-grabber"
            @pointerdown="onHandleDown"
            @pointermove="onHandleMove"
            @pointerup="onHandleUp"
            @pointercancel="onHandleUp"
          >
            <span class="bbi-picker-grabber-bar"></span>
          </div>

          <header class="bbi-picker-head">
            <span class="bbi-picker-brand">选段生成</span>
            <button class="bbi-picker-icon-btn" type="button" title="关闭" @click="requestClose">
              <Icon name="close" />
            </button>
          </header>

          <!-- 状态条(同柏宝砚工作台):楼层号 + 选择进度 -->
          <div class="bbi-picker-strip">
            <span class="bbi-picker-floor">#{{ floor }}</span>
            <span v-if="selectedCount">
              已选 <b>{{ selectedCount }}</b> 段 · 将生成 <b>{{ groups.length }}</b> {{ unit }}
              <template v-if="tagCount">· 保留原有 {{ tagCount }} 条 tag</template>
            </span>
            <span v-else>未选段落 · AI 通读全楼自己挑画面</span>
          </div>

          <main class="bbi-picker-body" aria-label="楼层全文">
            <p class="bbi-picker-hint">
              点选要画的段落，相邻的合成一{{ unit }}、不相邻的各画一{{ unit }}，Shift + 点击可连选。
            </p>

            <!-- 一张纸(同柏宝砚 .bby-sheet):正文在窗口底色上托一张浅色纸 -->
            <div v-if="rows.length" class="bbi-picker-sheet">
              <div v-if="leadingTags" class="bbi-picker-existing">
                <Icon name="gallery" /> 已有 {{ leadingTags }} 条 tag
              </div>
              <template v-for="row in rows" :key="row.line">
                <div
                  class="bbi-picker-para"
                  :class="{
                    'is-on': selected.has(row.line),
                    'is-first': placement.get(row.line)?.first,
                    'is-last': placement.get(row.line)?.last,
                  }"
                  role="checkbox"
                  tabindex="0"
                  :aria-checked="selected.has(row.line)"
                  @click="toggle(row.line, $event)"
                  @keydown="onRowKeydown(row.line, $event)"
                >
                  <span class="bbi-picker-text">{{ row.text }}</span>
                  <button
                    v-if="placement.get(row.line)?.first"
                    class="bbi-picker-badge"
                    :class="{ 'is-active': groupOf(row.line) === activeGroup, 'has-note': !!noteOf(groupOf(row.line)).trim() }"
                    type="button"
                    :title="`编辑第 ${groupOf(row.line) + 1} ${unit}的画面要求`"
                    @click.stop="activate(groupOf(row.line))"
                    @keydown.stop
                  >
                    第 {{ groupOf(row.line) + 1 }} {{ unit }}
                  </button>
                </div>
                <div v-if="row.tagsAfter" class="bbi-picker-existing">
                  <Icon name="gallery" /> 已有 {{ row.tagsAfter }} 条 tag
                </div>
              </template>
            </div>
            <p v-else class="bbi-picker-hint">本楼正文清洗后没有可选的段落，只能交给 AI 整楼分析。</p>
          </main>

          <!-- 画面要求面板:常驻在正文区下方(选中前后布局不跳),不随正文滚动 -->
          <div class="bbi-picker-panel">
            <div class="bbi-picker-panel-head">
              <span v-if="groups.length">第 {{ activeGroup + 1 }} {{ unit }}的画面要求（可空）</span>
              <span v-else>整楼的画面要求（可空）</span>
              <div v-if="groups.length > 1" class="bbi-picker-tabs">
                <button
                  v-for="(lines, index) in groups"
                  :key="lines[0]"
                  class="bbi-picker-tab"
                  :class="{ 'is-active': index === activeGroup, 'has-note': !!noteOf(index).trim() }"
                  type="button"
                  :title="`第 ${index + 1} ${unit}`"
                  @click="activate(index)"
                >
                  {{ index + 1 }}
                </button>
              </div>
            </div>
            <BbiTextarea
              :model-value="panelNote"
              :rows="1"
              :max-rows="4"
              spellcheck
              :placeholder="
                groups.length
                  ? '如 侧脸特写、雨夜街头、只画两人的背影'
                  : `不选段落也能提要求：如 画两人雨中对峙那一幕、多画女主的特写`
              "
              @update:model-value="setPanelNote"
            />
          </div>

          <footer class="bbi-picker-foot">
            <span class="bbi-picker-foot-spacer"></span>
            <button v-if="selectedCount" class="bbi-btn" type="button" @click="clearSelection">
              清空选择
            </button>
            <button class="bbi-btn" type="button" @click="requestClose">取消</button>
            <button class="bbi-btn bbi-btn-primary" type="button" @click="submit">
              <Icon name="palette" /> {{ primaryLabel }}
            </button>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* —— 外壳:.bbi-overlay / .bbi-window 的尺寸与移动端抽屉都来自 base.css,这里只补差异 —— */
/* 盖在主窗口之上(主窗口开着时也从楼层按钮打开得了);确认框(10002)仍在它上面 */
.bbi-picker-overlay {
  z-index: 10001;
}

/* 进出场(同 App.vue):遮罩淡入淡出,窗口靠遮罩的过渡 class 联动 */
.bbi-picker-fade-enter-active,
.bbi-picker-fade-leave-active {
  transition: opacity var(--bbi-dur) var(--bbi-ease);
}
.bbi-picker-fade-enter-from,
.bbi-picker-fade-leave-to {
  opacity: 0;
}
.bbi-window {
  transition:
    transform var(--bbi-dur) var(--bbi-ease),
    opacity var(--bbi-dur) var(--bbi-ease);
}
.bbi-picker-fade-enter-from .bbi-window,
.bbi-picker-fade-leave-to .bbi-window {
  opacity: 0;
  transform: translateY(16px) scale(0.985);
}

.bbi-picker-grabber {
  display: none;
}

/* 题首(同 App.vue 的 .bbi-head) */
.bbi-picker-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
}
.bbi-picker-brand {
  font-weight: 600;
  font-size: 16px;
  letter-spacing: -0.01em;
  color: var(--bbi-ink);
}
.bbi-picker-icon-btn {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--bbi-radius-sm);
  background: var(--bbi-surface-2);
  color: var(--bbi-ink-soft);
  cursor: pointer;
  font-size: 15px;
  transition:
    color var(--bbi-dur) var(--bbi-ease),
    background var(--bbi-dur) var(--bbi-ease);
}
.bbi-picker-icon-btn:hover {
  color: var(--bbi-ink);
  background: var(--bbi-line-strong);
}

/* 状态条(同柏宝砚 .bby-status-strip):楼层号 + 进度 */
.bbi-picker-strip {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 10px 18px;
  border-top: 1px solid var(--bbi-line);
  border-bottom: 1px solid var(--bbi-line);
  font-size: 12px;
  color: var(--bbi-ink-muted);
}
.bbi-picker-strip b {
  color: var(--bbi-accent);
  font-weight: 700;
}
.bbi-picker-floor {
  flex: 0 0 auto;
  padding: 2px 8px;
  border: 1px solid var(--bbi-line-strong);
  border-radius: var(--bbi-radius-sm);
  color: var(--bbi-ink-soft);
  font-family: var(--bbi-font-mono);
  font-size: 11px;
}

/* 正文区(同柏宝砚 .bby-document):只有它滚动,题首、要求面板、底栏始终看得见 */
.bbi-picker-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 28px 32px;
}

.bbi-picker-hint {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--bbi-ink-muted);
}

/* 一张纸(同柏宝砚 .bby-sheet) */
.bbi-picker-sheet {
  overflow: hidden;
  padding: 6px 0;
  border: 1px solid var(--bbi-line);
  border-radius: var(--bbi-radius);
  background: var(--bbi-surface);
}

.bbi-picker-foot {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px 28px;
  border-top: 1px solid var(--bbi-line);
}
.bbi-picker-foot-spacer {
  flex: 1 1 auto;
}

/* —— 段落列表:按阅读排版铺开(同柏宝砚多选),不加外框 —— */
.bbi-picker-para {
  position: relative;
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 10px 18px;
  cursor: pointer;
  user-select: none;
  transition: background var(--bbi-dur) var(--bbi-ease);
}
.bbi-picker-para:focus-visible {
  outline: none;
  background: var(--bbi-surface-2);
}

/* 左缘色条:悬停淡色、选中强调色;同组相邻段落的色条连成一条(选中态全靠它和淡底,不另加勾选圆点) */
.bbi-picker-para::before {
  content: '';
  position: absolute;
  top: 9px;
  bottom: 9px;
  left: 0;
  width: 3px;
  border-radius: var(--bbi-radius-pill);
  background: transparent;
  transition: background var(--bbi-dur) var(--bbi-ease);
}
.bbi-picker-para:not(.is-on):hover {
  background: var(--bbi-surface-2);
}
.bbi-picker-para:hover::before {
  background: var(--bbi-line-strong);
}
.bbi-picker-para.is-on {
  background: var(--bbi-accent-soft);
}
.bbi-picker-para.is-on::before {
  background: var(--bbi-accent);
}
.bbi-picker-para.is-on:not(.is-first)::before {
  top: 0;
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}
.bbi-picker-para.is-on:not(.is-last)::before {
  bottom: 0;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}


.bbi-picker-text {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 14px;
  line-height: 1.85;
  color: var(--bbi-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* 组号:点它切换下方面板编辑的组;当前组实心,写过要求的带个小点 */
.bbi-picker-badge {
  flex: 0 0 auto;
  margin-top: 3px;
  padding: 0 8px;
  border: 1px solid var(--bbi-accent);
  border-radius: var(--bbi-radius-pill);
  background: transparent;
  color: var(--bbi-accent);
  font: inherit;
  font-size: 11px;
  line-height: 1.8;
  white-space: nowrap;
  cursor: pointer;
}
.bbi-picker-badge.is-active {
  background: var(--bbi-accent);
  color: var(--bbi-accent-ink);
}
.bbi-picker-badge.has-note::after,
.bbi-picker-tab.has-note::after {
  content: '';
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-left: 4px;
  border-radius: 50%;
  background: currentColor;
  vertical-align: middle;
}

.bbi-picker-existing {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 0 18px;
  font-size: 11.5px;
  line-height: 1.8;
  color: var(--bbi-ink-muted);
}

/* —— 画面要求面板(常驻,钉在底栏上方,同柏宝砚的批量编辑区) —— */
.bbi-picker-panel {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 28px 12px;
  border-top: 1px solid var(--bbi-line);
  background: var(--bbi-surface-2);
}
.bbi-picker-panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: var(--bbi-ink-soft);
}

.bbi-picker-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.bbi-picker-tab {
  min-width: 26px;
  padding: 0 7px;
  border: 1px solid var(--bbi-line-strong);
  border-radius: var(--bbi-radius-pill);
  background: var(--bbi-surface);
  color: var(--bbi-ink-soft);
  font: inherit;
  font-size: 11px;
  line-height: 1.9;
  cursor: pointer;
}
.bbi-picker-tab:hover {
  border-color: var(--bbi-accent);
  color: var(--bbi-accent);
}
.bbi-picker-tab.is-active {
  border-color: var(--bbi-accent);
  background: var(--bbi-accent);
  color: var(--bbi-accent-ink);
}

/* 窄屏:外壳由 base.css 变成贴底抽屉(96dvh、仅顶部圆角),这里补抓手、抽屉滑入与收窄边距 */
@media (max-width: 640px) {
  .bbi-picker-grabber {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    height: 26px;
    cursor: grab;
    touch-action: none;
  }
  .bbi-picker-grabber-bar {
    width: 40px;
    height: 4px;
    border-radius: var(--bbi-radius-pill);
    background: var(--bbi-line-strong);
  }
  .bbi-picker-fade-enter-from .bbi-window,
  .bbi-picker-fade-leave-to .bbi-window {
    opacity: 1;
    transform: translateY(100%) scale(1);
  }
  /* 遮罩延后淡出:抽屉先滑回底部(同 App.vue) */
  .bbi-picker-fade-leave-active {
    transition: opacity 0.16s var(--bbi-ease) 0.18s;
  }
  .bbi-picker-head {
    padding: 4px 16px 12px;
  }
  .bbi-picker-strip {
    padding: 10px 14px;
  }
  .bbi-picker-body {
    padding: 4px 14px 20px;
  }
  .bbi-picker-panel {
    padding: 8px 14px;
  }
  .bbi-picker-foot {
    padding: 10px 14px;
  }
  .bbi-picker-para {
    padding: 8px 14px;
  }
  .bbi-picker-existing {
    padding: 0 14px;
  }
  .bbi-picker-text {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bbi-picker-fade-enter-active,
  .bbi-picker-fade-leave-active,
  .bbi-window {
    transition: none;
  }
}
</style>
