// 可以換行的單行輸入框（搜尋框、篩選條件內容、字典詞條等）：
// - Ctrl+Enter 換行，貼上的文字保留換行；只按 Enter 不換行（照原本的用途，例如送出、跳下一筆）
// - 高度隨內容長高，最多三行，再多就捲動
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';

type Props = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

const MAX_LINES = 3;

export const MultiField = forwardRef<HTMLTextAreaElement, Props>(function MultiField({ style, onKeyDown, value, ...rest }, ref) {
  const el = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => el.current!);
  const minH = typeof style?.height === 'number' ? style.height : 36;
  // 一行時高度跟原本的輸入框一樣；多行時長高到三行
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const cs = getComputedStyle(t);
    const line = parseFloat(cs.lineHeight) || 20;
    const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    t.style.height = minH + 'px';
    const want = t.scrollHeight + border;
    const max = Math.max(minH, line * MAX_LINES + padV + border);
    t.style.height = Math.min(Math.max(minH, want), max) + 'px';
    t.style.overflowY = want > max ? 'auto' : 'hidden';
  }, [value, minH]);
  const line = 20;
  const padV = Math.max(0, (minH - 2 - line) / 2);
  return (
    <textarea ref={el} rows={1} value={value} {...rest}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key !== 'Enter' || e.defaultPrevented && !e.ctrlKey) return;
        if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          if (!document.execCommand('insertText', false, '\n')) {
            const t = e.currentTarget, a = t.selectionStart, b = t.selectionEnd;
            t.setRangeText('\n', a, b, 'end');
            t.dispatchEvent(new Event('input', { bubbles: true }));
          }
          return;
        }
        // 只按 Enter：不換行
        e.preventDefault();
      }}
      style={{ ...style, height: minH, lineHeight: line + 'px', paddingTop: padV, paddingBottom: padV, resize: 'none', overflowY: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: 'block' }} />
  );
});
