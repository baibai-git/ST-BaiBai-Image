import { h, render } from 'vue';

import { focusRows, type FocusSelection } from '@/autoTag/focusPlan';
import { autoTagProfile } from '@/autoTag/prompt';
import { confirmDialog } from '@/components/confirm';
import SegmentPicker from '@/floor/SegmentPicker.vue';
import { getContext } from '@/st/context';
import { hasImageTagTrace, parseImageTags } from '@/st/imageTagRegex';
import { settings } from '@/state/settings';

/**
 * 命令式打开「选段生成」弹窗(楼层调色板按钮调用)。挂载位置、关闭纪律与
 * floor/promptEditor.ts 同款:挂插件 host 的 shadow root;closed 之后迟到的 paint 一律丢弃
 * (窗口是 Teleport 到 modalHost 的,往脱档容器里 render 会让它复活且关不掉)。
 *
 * 弹窗只负责「选」,不负责「跑」:选完立即关窗、把选择交回调用方,
 * 由楼层按钮照旧转圈跑 runner(进度与结果靠 toast,与原来的整楼生成一致)。
 */

// 与 index.ts 的 HOST_ID 一致
const HOST_ID = 'bbi-app-host';

/**
 * 离场动画时长:窗口走 --bbi-dur(0.28s);移动端遮罩延后 0.18s 再淡出 0.16s,共 0.34s。
 * 取最长的那一段,卸载早了抽屉会滑到一半凭空消失。
 */
const LEAVE_MS = 360;

export type SegmentPickerChoice =
  /** 整楼 AI 自选;replace = 本楼已有 tag,先删后写;note = 用户写的整楼画面要求(可空)。 */
  | { kind: 'whole'; replace: boolean; note: string }
  | { kind: 'focus'; selection: FocusSelection };

/** 同一时刻只允许一个选段弹窗,重复调用先关旧的(旧的按「取消」收场)。 */
let closeCurrent: (() => void) | null = null;

/** 打开弹窗;用户取消(含被新弹窗顶掉)时 resolve null。 */
export function openSegmentPicker(floor: number): Promise<SegmentPickerChoice | null> {
  const root = document.getElementById(HOST_ID)?.shadowRoot;
  const message = getContext()?.chat?.[floor];
  if (!root || !message) return Promise.resolve(null);
  closeCurrent?.();

  // 开窗那一刻的正文快照:行号都是对着它算的,runner 开跑前核对,对不上就让用户重选
  const snapshot = message.mes ?? '';
  const { rows, leadingTags } = focusRows(snapshot, settings.excludes.customStripTags);
  const tagCount = parseImageTags(snapshot).length;
  // replace 的判据与 runner 的闸门同源(hasImageTagTrace 认残缺标签),不能用 tagCount:
  // 只剩半截 `</bbi_image>` 的楼 tagCount 为 0,却会被 runner 当「已有 tag」拦下
  const replace = hasImageTagTrace(snapshot);
  const comic = autoTagProfile().comic;

  return new Promise(resolve => {
    const container = document.createElement('div');
    root.appendChild(container);
    let closing = false;
    let closed = false;
    let dirty = false;
    /** 正在问「放弃画面要求?」:挡住连按 Esc 叠出好几个确认框。 */
    let asking = false;

    const close = (choice: SegmentPickerChoice | null) => {
      if (closeCurrent !== cancel) return; // 已被后来者替换,不重复清理
      closeCurrent = null;
      resolve(choice);
      closing = true;
      paint();
      setTimeout(() => {
        // closed 必须先于 render(null)(理由同 promptEditor.ts)
        closed = true;
        render(null, container);
        container.remove();
      }, LEAVE_MS);
    };
    const cancel = () => close(null);
    closeCurrent = cancel;

    /** 关窗请求:写过画面要求就先问一句,免得一下 Esc 吞掉。 */
    const requestClose = () => {
      if (closing || asking) return;
      if (!dirty) {
        cancel();
        return;
      }
      asking = true;
      void confirmDialog({
        title: '放弃选段',
        text: '写好的画面要求还没有提交，关闭后会丢失。',
        confirmText: '放弃',
        cancelText: '继续编辑',
        tone: 'danger',
      }).then(ok => {
        asking = false;
        if (ok) cancel();
      });
    };

    const paint = () => {
      if (closed) return;
      render(
        h(SegmentPicker, {
          floor,
          rows,
          leadingTags,
          tagCount,
          replace,
          comic,
          closing,
          onDirty: (value: boolean) => {
            dirty = value;
          },
          onWhole: (note: string) => {
            if (!closing) close({ kind: 'whole', replace, note });
          },
          onFocus: (lines: number[], notes: Record<number, string>) => {
            if (!closing) close({ kind: 'focus', selection: { lines, notes, snapshot } });
          },
          onClose: requestClose,
        }),
        container,
      );
    };
    paint();
  });
}
