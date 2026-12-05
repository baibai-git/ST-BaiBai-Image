import { describe, expect, it } from 'vitest';

import {
  assignFocusImages,
  buildFocusTaskNote,
  buildWholeTaskNote,
  focusRows,
  groupFocusSegments,
  groupSelectedLines,
  injectFocusedTags,
  prepareFocusTarget,
  regroupNotes,
} from '@/autoTag/focusPlan';
import type { ImageInsertion } from '@/autoTag/protocol';
import { parseImageTags, serializeImageTag } from '@/st/imageTagRegex';

function tag(text: string): string {
  return serializeImageTag({ tag: text, nl: '', negative: '', characters: [], size: 'portrait' });
}

function image(position: string, sourceLine: number, text = position): ImageInsertion {
  return { position, sourceLine, tag: text, nl: '', negative: '', characters: [], size: 'portrait' };
}

/**
 * abcdef 六段,b 后面单独一行挂着旧 tag,d 的叙事后面内嵌一条旧 tag。
 * 物理行:0 a · 2 b · 3 旧1 · 5 c · 7 d+旧2 · 9 e · 11 f
 */
const MES = ['a段', '', 'b段', tag('old1'), '', 'c段', '', `d段叙事${tag('old2')}`, '', 'e段', '', 'f段'].join('\n');

function segments() {
  return prepareFocusTarget(MES, []).segments;
}

describe('选段口径的段落', () => {
  it('旧 tag 遮掉后不构成段落,sourceLine 仍是原文物理行', () => {
    expect(segments().map(segment => [segment.id, segment.sourceLine, segment.text])).toEqual([
      ['P1', 0, 'a段'],
      ['P2', 2, 'b段'],
      ['P3', 5, 'c段'],
      ['P4', 7, 'd段叙事'],
      ['P5', 9, 'e段'],
      ['P6', 11, 'f段'],
    ]);
  });

  it('focusRows 把已有 tag 归到它前面那一段', () => {
    const { rows, leadingTags } = focusRows(MES, []);
    expect(leadingTags).toBe(0);
    expect(rows.map(row => [row.id, row.tagsAfter])).toEqual([
      ['P1', 0],
      ['P2', 1],
      ['P3', 0],
      ['P4', 1],
      ['P5', 0],
      ['P6', 0],
    ]);
    expect(focusRows(`${tag('lead')}\n正文`, []).leadingTags).toBe(1);
  });
});

describe('分组', () => {
  it('相邻段落一组,不相邻各成一组(abcdef 选 ab、d、f → 3 组)', () => {
    const groups = groupFocusSegments(segments(), [11, 0, 7, 2], { 0: '  雨夜  ' });
    expect(groups?.map(group => group.segments.map(segment => segment.id))).toEqual([['P1', 'P2'], ['P4'], ['P6']]);
    expect(groups?.map(group => group.anchor.id)).toEqual(['P2', 'P4', 'P6']);
    expect(groups?.map(group => group.note)).toEqual(['雨夜', '', '']);
  });

  it('段落之间夹着旧 tag 行不算断开', () => {
    const groups = groupFocusSegments(segments(), [2, 5]);
    expect(groups?.map(group => group.segments.map(segment => segment.id))).toEqual([['P2', 'P3']]);
  });

  it('选中的行已不是段落(正文变了)→ null', () => {
    expect(groupFocusSegments(segments(), [0, 3])).toBeNull();
  });

  it('弹窗的 groupSelectedLines 与 runner 的分组同口径', () => {
    const lines = segments().map(segment => segment.sourceLine);
    expect(groupSelectedLines(lines, new Set([0, 2, 7, 11]))).toEqual([[0, 2], [7], [11]]);
    expect(groupSelectedLines(lines, new Set([2, 5]))).toEqual([[2, 5]]);
    expect(groupSelectedLines(lines, new Set())).toEqual([]);
  });
});

describe('regroupNotes', () => {
  it('合并:两组的要求按顺序拼起来', () => {
    expect(regroupNotes([[0], [2]], [[0, 1, 2]], { 0: '甲', 2: '乙' })).toEqual({ 0: '甲；乙' });
  });

  it('拆开:要求只归前半段,不复制成两份', () => {
    expect(regroupNotes([[0, 1, 2]], [[0], [2]], { 0: '甲' })).toEqual({ 0: '甲' });
  });

  it('取消组首那一段:剩下的段落接着认领,键挪到新组首', () => {
    expect(regroupNotes([[0, 1]], [[1]], { 0: '甲' })).toEqual({ 1: '甲' });
  });

  it('整组取消即丢弃;空要求不搬', () => {
    expect(regroupNotes([[0], [5]], [[5]], { 0: '甲', 5: '' })).toEqual({});
  });
});

describe('buildFocusTaskNote', () => {
  it('列出每组范围与要照抄的 P 编号,要求压成一行', () => {
    const groups = groupFocusSegments(segments(), [0, 2, 7], { 0: '侧脸特写\n雨夜' })!;
    const note = buildFocusTaskNote(groups, false);
    expect(note).toContain('【用户指定画面】');
    expect(note).toContain('以下 2 组段落');
    expect(note).toContain('第 1 组：段落 P1～P2 → position 填 "P2"');
    expect(note).toContain('  画面要求：侧脸特写 雨夜');
    expect(note).toContain('第 2 组：段落 P4 → position 填 "P4"');
    expect(note).toContain('优先级高于你自己的取景判断');
    // 角色变更照常覆盖整楼
    expect(note).toContain('changes）仍覆盖整篇目标正文');
  });

  it('漫画按页说;没写要求就不提要求的优先级', () => {
    const note = buildFocusTaskNote(groupFocusSegments(segments(), [5])!, true);
    expect(note).toContain('每组恰好画一页漫画');
    expect(note).toContain('不为它们另外画页');
    expect(note).not.toContain('画面要求');
  });
});

describe('buildWholeTaskNote', () => {
  it('空要求不占消息位;有要求时压成一行并声明优先级', () => {
    expect(buildWholeTaskNote('  \n ', false)).toBe('');
    const note = buildWholeTaskNote('画两人雨中对峙\n多画特写', false);
    expect(note).toContain('【用户画面要求】');
    expect(note).toContain('对本楼的插图');
    expect(note).toContain('画两人雨中对峙 多画特写');
    expect(note).toContain('优先级高于你自己的取景判断');
    expect(buildWholeTaskNote('只画一页', true)).toContain('对本楼的漫画');
  });
});

describe('assignFocusImages', () => {
  const groups = () => groupFocusSegments(segments(), [0, 2, 7, 11])!;

  it('position 落在组内任一段都认,并钉成组锚点', () => {
    const result = assignFocusImages([image('P6', 0, 'f'), image('P1', 0, 'ab'), image('P4', 0, 'd')], groups(), false);
    expect(result.map(item => [item.tag, item.position, item.sourceLine])).toEqual([
      ['ab', 'P2', 2],
      ['d', 'P4', 7],
      ['f', 'P6', 11],
    ]);
  });

  it('认领不全但张数等于组数时按顺序对应', () => {
    const result = assignFocusImages([image('P9', 0, '1'), image('P9', 0, '2'), image('P9', 0, '3')], groups(), false);
    expect(result.map(item => [item.tag, item.position])).toEqual([
      ['1', 'P2'],
      ['2', 'P4'],
      ['3', 'P6'],
    ]);
  });

  it('多出来的丢掉;凑不齐就抛错交给重试', () => {
    const extra = [image('P1', 0, 'ab'), image('P4', 0, 'd'), image('P6', 0, 'f'), image('P3', 0, 'c')];
    expect(assignFocusImages(extra, groups(), false)).toHaveLength(3);
    expect(() => assignFocusImages([image('P1', 0), image('P2', 0)], groups(), true)).toThrow(/第 2 组选段没有对应的漫画页/);
  });
});

describe('injectFocusedTags', () => {
  it('保留旧 tag,新 tag 插在锚点之后,并算出旧 seq → 新 seq', () => {
    const result = injectFocusedTags(MES, [image('P2', 2, 'new_b'), image('P4', 7, 'new_d'), image('P6', 11, 'new_f')]);
    expect(result).not.toBeNull();
    // 独占一行的旧1 排在 new_b 之后;内嵌在 d 段里的旧2 排在 new_d 之前
    expect(parseImageTags(result!.text)).toEqual([tag('new_b'), tag('old1'), tag('old2'), tag('new_d'), tag('new_f')]);
    expect(result!.newSeqs).toEqual([0, 3, 4]);
    expect(result!.seqMap).toEqual([1, 2]);
    expect(result!.text).toContain(`b段\n${tag('new_b')}\n${tag('old1')}`);
    expect(result!.text).toContain(`d段叙事${tag('old2')}\n${tag('new_d')}`);
  });

  it('楼里没有旧 tag 时 seqMap 为空', () => {
    const result = injectFocusedTags('甲\n\n乙', [image('P2', 2, 'x')]);
    expect(result).toEqual({ text: `甲\n\n乙\n${tag('x')}`, newSeqs: [0], seqMap: [] });
  });

  it('回读对不上(新 tag 自身无法原样解析)→ null,宁可不写', () => {
    expect(injectFocusedTags(MES, [image('P1', 0, 'x</bbi_image>y')])).toBeNull();
  });
});
