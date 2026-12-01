import { prepareTargetText, type PreparedTargetText, type TargetSegment } from '@/autoTag/clean';
import { injectImageTags, type ImageInsertion } from '@/autoTag/protocol';
import { IMAGE_TAG_FIND_REGEX, parseImageTags, serializeImageTag } from '@/st/imageTagRegex';

/**
 * 选段生成(用户在楼层里勾选段落,AI 只为选中的段落写 tag)的纯函数部分。
 *
 * 【与整楼模式的根本区别:保留旧 tag、增量插入】
 * 整楼重新生成是「剔除全部旧 tag → 重写」;选段是在旧 tag 之间**插入**新 tag。
 * 插入会让旧 tag 的序号(seq)整体后移,而图片历史按 (promptHash, slotSeq) 绑定
 * (floor/storage.ts 的 historyEntries 等都按 slotSeq 过滤),不跟着平移的话旧图会从卡片上
 * 消失、新 tag 反倒顶着邻居的旧图显示成 stale。故注入时一并算出「旧 seq → 新 seq」,
 * 由 runner 在同一次写回里平移图片存储(storage.remapSlotSeqs)。
 *
 * 【段落口径:旧 tag 一律遮掉】
 * 段落取自 prepareTargetText(mes, [...剔除名单, 'bbi_image']):旧 tag 整块按噪声遮掉,
 * 只占一行的 tag 不构成段落,而 sourceLine 仍是**原文物理行号**——选段弹窗、发给 AI 的
 * P 编号、写回前的重定位三处吃的是同一份口径,新 tag 也就不可能落进旧 tag 内部。
 */

/** 选段口径的剔除名单:在用户名单之外再遮掉本插件自己的 tag。 */
export function focusStripTags(stripTags: string[]): string[] {
  return [...stripTags, 'bbi_image'];
}

/** 选段口径的目标正文(段落 + P 编号);选段弹窗与 runner 必须都走这一份。 */
export function prepareFocusTarget(mes: string, stripTags: string[]): PreparedTargetText {
  return prepareTargetText(mes, focusStripTags(stripTags));
}

/** 选段请求:选中段落的原文物理行号 + 每组画面要求。 */
export interface FocusSelection {
  /** 选中段落的 sourceLine(prepareFocusTarget 的口径)。顺序无关,重复无害。 */
  lines: number[];
  /** 每组的画面要求,键为该组**第一段**的 sourceLine;空串/缺省 = 没有要求。 */
  notes?: Record<number, string>;
  /**
   * 选段那一刻的正文原文。给了就在开跑时核对:对不上说明行号已不可信(期间被编辑、
   * 被别的插件追加了内容),放弃而不是猜。
   */
  snapshot?: string;
}

export interface FocusGroup {
  /** 组内段落(正文顺序)。 */
  segments: TargetSegment[];
  /** 插入锚点:组内最后一段——图插在这组剧情讲完的地方。 */
  anchor: TargetSegment;
  note: string;
}

/**
 * 把选中的行切成组:**段落相邻的归一组(画一张),不相邻的各成一组**。
 * 例:abcdef 选了 ab、d、f → [ab][d][f] 三张。相邻按段落序号算,空行与旧 tag 行
 * 本就不是段落,不会把两段隔开。
 *
 * 任一选中行已不是段落(正文变了)返回 null:选区已经不可信,由调用方让用户重选。
 */
export function groupFocusSegments(
  segments: TargetSegment[],
  lines: number[],
  notes: Record<number, string> = {},
): FocusGroup[] | null {
  const indexByLine = new Map(segments.map((segment, index) => [segment.sourceLine, index]));
  const picked = new Set<number>();
  for (const line of lines) {
    const index = indexByLine.get(line);
    if (index === undefined) return null;
    picked.add(index);
  }
  const ordered = [...picked].sort((left, right) => left - right);
  const groups: FocusGroup[] = [];
  let current: TargetSegment[] = [];
  let previous = -2;
  const flush = () => {
    if (!current.length) return;
    groups.push({
      segments: current,
      anchor: current[current.length - 1],
      note: (notes[current[0].sourceLine] ?? '').trim(),
    });
    current = [];
  };
  for (const index of ordered) {
    if (index !== previous + 1) flush();
    current.push(segments[index]);
    previous = index;
  }
  flush();
  return groups;
}

/**
 * 选段弹窗里的分组(按行号):rowLines 是全部段落行号(正文顺序),selected 是选中的行号。
 * 与 groupFocusSegments 同一个相邻口径——段落序号相邻即同组,弹窗显示的张数就是 runner 实际画的张数。
 */
export function groupSelectedLines(rowLines: number[], selected: ReadonlySet<number>): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  for (const line of rowLines) {
    if (selected.has(line)) {
      current.push(line);
    } else if (current.length) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/**
 * 重新分组后,把画面要求挪到新组的键上(新组第一段的行号)。
 *
 * 选段弹窗里每勾/取消一段,组都可能合并、拆开或换了组首;要求按「组首行」存,组首一变
 * 就按键找不到了,故按**重叠**认领:新组收下与它有交集、且还没被认领的「有要求的旧组」。
 * 合并时几份要求按顺序拼起来(用户写的字不能凭空消失);拆开时只归前半段
 * (一份要求不复制成两份);取消组首那一段时,剩下的段落照样认领原要求。
 */
export function regroupNotes(
  prevGroups: number[][],
  nextGroups: number[][],
  notes: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  const claimed = new Set<number>();
  for (const lines of nextGroups) {
    if (!lines.length) continue;
    const members = new Set(lines);
    const owned: string[] = [];
    prevGroups.forEach((prev, index) => {
      if (claimed.has(index) || !prev.length) return;
      const note = notes[prev[0]] ?? '';
      if (note === '' || !prev.some(line => members.has(line))) return;
      claimed.add(index);
      owned.push(note);
    });
    if (owned.length) next[lines[0]] = owned.join('；');
  }
  return next;
}

/** 段落范围的人读写法:单段「P3」,多段「P3～P5」。 */
export function groupRangeLabel(group: FocusGroup): string {
  const first = group.segments[0].id;
  return first === group.anchor.id ? first : `${first}～${group.anchor.id}`;
}

/**
 * 选段任务备注(压在目标正文之前,同 slotPlan 的位置)。
 *
 * 协议层(prompt.ts 的规则 2/3)只说「恰好 N 张、position 照抄」,
 * 哪几组、每组填哪个 P、用户要什么,全在这里。
 */
export function buildFocusTaskNote(groups: FocusGroup[], comic: boolean): string {
  const unit = comic ? '页' : '张';
  const lines = [
    '【用户指定画面】',
    `用户在目标正文里选定了以下 ${groups.length} 组段落。每组恰好画一${unit}${comic ? '漫画' : ''}，按下列顺序输出，不得增减、合并或拆分；每${unit}的 position 原样照抄该组指定的 P 编号：`,
  ];
  groups.forEach((group, index) => {
    lines.push(`- 第 ${index + 1} 组：段落 ${groupRangeLabel(group)} → position 填 "${group.anchor.id}"`);
    if (group.note) lines.push(`  画面要求：${group.note.replace(/\s*[\r\n]+\s*/g, ' ')}`);
  });
  lines.push(
    '',
    comic
      ? '每页只改编本组段落的剧情；组外的目标正文只作理解剧情、人物状态与服装连续性的依据，不为它们另外画页。'
      : '每张的画面只从本组段落里取：组内有多段时，选其中最值得画的单一瞬间（有画面要求时按要求选）；组外的目标正文只作理解剧情、人物状态与服装连续性的依据，不为它们另外出图。',
  );
  if (groups.some(group => group.note)) {
    lines.push(
      '画面要求是用户本人对这一' + unit + '的指示（构图、视角、角色、服装、氛围等），优先级高于你自己的取景判断，照做；只有它违背输出协议时才忽略。',
    );
  }
  lines.push('角色建档与永久变化检查（changes）仍覆盖整篇目标正文，不限于选定段落。');
  return lines.join('\n');
}

/**
 * 整楼生成的画面要求(选段弹窗里没选段落、只写了要求)。空要求返回空串 = 不占消息位。
 * 只说「照要求选、照要求写」,张数与位置规则仍走整楼口径,不在这里改。
 */
export function buildWholeTaskNote(note: string, comic: boolean): string {
  const text = note.trim().replace(/\s*[\r\n]+\s*/g, ' ');
  if (!text) return '';
  return [
    '【用户画面要求】',
    `用户对本楼的${comic ? '漫画' : '插图'}提出了以下要求（可能涉及选哪段剧情、构图、视角、角色、服装、氛围等）。这是用户本人的指示，优先级高于你自己的取景判断，选${comic ? '页' : '图'}与写提示词时照做；只有它违背输出协议时才忽略：`,
    text,
  ].join('\n');
}

/**
 * 把 AI 返回的画面一一对到组上,并把 position 钉成组锚点。
 *
 * 先按「position 落在哪一组的段落里」认领(模型常把 position 写成组内它画的那一段,
 * 而不是照抄锚点——意思没错,不该为此吃掉一次重试);认领不全而张数恰好等于组数时,
 * 退回按顺序对应;仍凑不齐才抛错交给 runner 重试。多出来的画面直接丢弃。
 */
export function assignFocusImages(
  images: ImageInsertion[],
  groups: FocusGroup[],
  comic: boolean,
): ImageInsertion[] {
  const groupById = new Map<string, number>();
  groups.forEach((group, index) => {
    for (const segment of group.segments) groupById.set(segment.id, index);
  });
  let slots: Array<ImageInsertion | undefined> = new Array(groups.length).fill(undefined);
  for (const image of images) {
    const index = groupById.get(image.position);
    if (index !== undefined && !slots[index]) slots[index] = image;
  }
  if (slots.some(slot => !slot) && images.length === groups.length) slots = [...images];
  const missing = slots.findIndex(slot => !slot);
  if (missing >= 0) {
    throw new Error(
      `第 ${missing + 1} 组选段没有对应的${comic ? '漫画页' : '画面'}（要求每组恰好一${comic ? '页' : '张'}，共 ${groups.length} 组）`,
    );
  }
  return slots.map((slot, index) => ({
    ...(slot as ImageInsertion),
    position: groups[index].anchor.id,
    sourceLine: groups[index].anchor.sourceLine,
  }));
}

/** offset 所在的物理行号(换行口径与 protocol.ts 的 sourceLines 一致)。 */
function lineAt(source: string, offset: number): number {
  const newline = /\r\n|\n|\r/g;
  let line = 0;
  for (let match = newline.exec(source); match && match.index < offset; match = newline.exec(source)) {
    line += 1;
  }
  return line;
}

/** 正文里每条 tag 的起始行号(顺序即 seq)。 */
export function imageTagStartLines(source: string): number[] {
  const regex = new RegExp(IMAGE_TAG_FIND_REGEX.source, IMAGE_TAG_FIND_REGEX.flags);
  return [...source.matchAll(regex)].map(match => lineAt(source, match.index ?? 0));
}

export interface FocusInjection {
  text: string;
  /** 新插入的 tag 在写回后正文里的 seq(升序)。 */
  newSeqs: number[];
  /** seqMap[旧 seq] = 写回后的新 seq。 */
  seqMap: number[];
}

/**
 * 在保留旧 tag 的前提下插入新 tag,并算出新旧 seq 的对应关系。
 *
 * 次序规则:新 tag 插在锚点行**行尾之后**,所以起始行 ≤ 锚点行的旧 tag(含同一行里
 * 嵌在叙事后面的)排在它前面,其余排在后面。算完再用 parseImageTags 回读核对一遍:
 * 「旧 tag 原样、按序 + 新 tag 落在算好的位置」不成立就返回 null(交给 build-failed),
 * 宁可不写,也不能让 seq 对应关系是错的——那会把整楼的图挂到别的 tag 上。
 *
 * images 须已按 sourceLine 升序(rebaseImagePositions 的产物即是)。
 */
export function injectFocusedTags(base: string, images: ImageInsertion[]): FocusInjection | null {
  const oldTags = parseImageTags(base);
  const oldLines = imageTagStartLines(base);
  const expected: string[] = [];
  const seqMap: number[] = [];
  const newSeqs: number[] = [];
  let oldIndex = 0;
  for (const image of images) {
    while (oldIndex < oldTags.length && oldLines[oldIndex] <= image.sourceLine) {
      seqMap.push(expected.length);
      expected.push(oldTags[oldIndex]);
      oldIndex += 1;
    }
    newSeqs.push(expected.length);
    expected.push(serializeImageTag(image));
  }
  while (oldIndex < oldTags.length) {
    seqMap.push(expected.length);
    expected.push(oldTags[oldIndex]);
    oldIndex += 1;
  }

  const text = injectImageTags(base, images);
  const actual = parseImageTags(text);
  if (actual.length !== expected.length || actual.some((tag, index) => tag !== expected[index])) {
    return null;
  }
  return { text, newSeqs, seqMap };
}

/** 选段弹窗的一行:一个段落 + 它后面已经挂着几条 tag。 */
export interface FocusRow {
  line: number;
  id: string;
  text: string;
  /** 紧跟在本段之后(到下一段之前)的已有 tag 数。 */
  tagsAfter: number;
}

export interface FocusRows {
  rows: FocusRow[];
  /** 出现在第一段之前的已有 tag 数(少见,但不能凭空消失在弹窗里)。 */
  leadingTags: number;
}

/** 选段弹窗的数据:段落列表 + 已有 tag 的位置(弹窗据此在段落间画「已有图」标记)。 */
export function focusRows(mes: string, stripTags: string[]): FocusRows {
  const segments = prepareFocusTarget(mes, stripTags).segments;
  const rows: FocusRow[] = segments.map(segment => ({
    line: segment.sourceLine,
    id: segment.id,
    text: segment.text,
    tagsAfter: 0,
  }));
  let leadingTags = 0;
  for (const line of imageTagStartLines(mes)) {
    // 归到起始行 ≤ tag 起始行的最后一段:与 injectFocusedTags 的次序规则同口径
    let owner = -1;
    for (let index = 0; index < rows.length && rows[index].line <= line; index += 1) owner = index;
    if (owner < 0) leadingTags += 1;
    else rows[owner].tagsAfter += 1;
  }
  return { rows, leadingTags };
}
