import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * 懸浮視窗（.scrim 裡的 .dialog）共用的滑鼠操作，全部視窗一次裝好，各視窗不用自己寫：
 * - 拖視窗上緣：移動那個視窗
 * - 拖視窗邊緣、角落：改變大小（記住每種視窗上次的大小）
 * - 拖軟體界面上緣（標題列的位置，被遮罩蓋住時也一樣）：移動整個軟體
 */

/** 上緣可以拖動的高度（跟各視窗的標題列一樣高） */
const HEAD_H = 52;
/** 軟體標題列的高度 */
const APP_HEAD_H = 44;
/** 離邊緣多近算在邊緣上（裡面、外面） */
const EDGE_IN = 4, EDGE_OUT = 6;
const MIN_W = 320, MIN_H = 180;
/** 視窗上緣裡，這些元素上按下滑鼠時不拖動視窗 */
const INTERACTIVE = 'input, textarea, select, button, a, label, [contenteditable="true"], [role="menu"], [role="listbox"], [role="tab"], [role="separator"], [data-nodrag]';
const STORE = 'verso-dialog-sizes';

interface Edge { l: boolean; r: boolean; t: boolean; b: boolean }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));

function readSizes(): Record<string, [number, number]> {
  try { const x = JSON.parse(localStorage.getItem(STORE) ?? '{}'); return x && typeof x === 'object' ? x : {}; } catch { return {}; }
}
/** 同一種視窗的名稱：標題的 id 加上原本的寬度（同一個標題有大小兩種樣子時分開記） */
const nameOf = (d: HTMLElement) => (d.dataset.size0 ??= (d.getAttribute('aria-labelledby') ?? d.getAttribute('aria-label') ?? '') + '|' + d.style.width);

/** 滑鼠位置對應的懸浮視窗（最裡面那一層遮罩的視窗） */
function dialogAt(target: EventTarget | null): { scrim: HTMLElement; dialog: HTMLElement } | null {
  const scrim = (target as HTMLElement | null)?.closest?.<HTMLElement>('.scrim');
  const dialog = scrim && Array.from(scrim.children).find((x): x is HTMLElement => x.classList.contains('dialog'));
  return scrim && dialog ? { scrim, dialog } : null;
}

/** 只有一般的視窗能改大小；確認用的小視窗只能移動 */
function edgeAt(d: HTMLElement, x: number, y: number): Edge | null {
  if (d.getAttribute('role') === 'alertdialog') return null;
  const b = d.getBoundingClientRect();
  if (x < b.left - EDGE_OUT || x > b.right + EDGE_OUT || y < b.top - EDGE_OUT || y > b.bottom + EDGE_OUT) return null;
  const e = { l: x < b.left + EDGE_IN, r: x > b.right - EDGE_IN, t: y < b.top + EDGE_IN, b: y > b.bottom - EDGE_IN };
  return e.l || e.r || e.t || e.b ? e : null;
}
const cursorOf = (e: Edge) => ((e.l && e.t) || (e.r && e.b) ? 'nwse' : (e.r && e.t) || (e.l && e.b) ? 'nesw' : e.l || e.r ? 'ew' : 'ns');

/** 改成照座標擺放（原本是置中） */
function place(d: HTMLElement, box: { left: number; top: number; width?: number; height?: number }) {
  const s = d.style;
  s.position = 'absolute';
  s.margin = '0';
  s.left = box.left + 'px';
  s.top = box.top + 'px';
  if (box.width !== undefined || box.height !== undefined) s.boxSizing = 'border-box';
  if (box.width !== undefined) { s.width = box.width + 'px'; s.minWidth = '0'; s.maxWidth = 'none'; }
  if (box.height !== undefined) { s.height = box.height + 'px'; s.maxHeight = 'none'; d.dataset.sized = '1'; }
}

/** 上緣要一直留在畫面上，才拖得回來 */
function keepInside(scrim: HTMLElement, left: number, top: number, width: number) {
  return { left: clamp(left, 100 - width, scrim.clientWidth - 100), top: clamp(top, 0, scrim.clientHeight - HEAD_H) };
}

/** 新打開的視窗：套用上次改過的大小（還是置中） */
function restore(d: HTMLElement) {
  if (d.dataset.size0 !== undefined || d.getAttribute('role') === 'alertdialog') return;
  const size = readSizes()[nameOf(d)];
  const scrim = d.parentElement;
  if (!size || !scrim) return;
  d.style.boxSizing = 'border-box';
  d.style.minWidth = '0'; d.style.maxWidth = 'none'; d.style.maxHeight = 'none';
  d.style.width = clamp(size[0], MIN_W, scrim.clientWidth - 16) + 'px';
  d.style.height = clamp(size[1], MIN_H, scrim.clientHeight - 16) + 'px';
  d.dataset.sized = '1';
}

function drag(ev: MouseEvent, onMove: (dx: number, dy: number) => void, onEnd?: () => void) {
  const move = (e: MouseEvent) => {
    // 在視窗外放開了滑鼠：回來時就停
    if (!(e.buttons & 1)) { up(); return; }
    e.preventDefault();
    onMove(e.clientX - ev.clientX, e.clientY - ev.clientY);
  };
  const up = () => { window.removeEventListener('mousemove', move, true); window.removeEventListener('mouseup', up, true); onEnd?.(); };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', up, true);
}

function onDown(ev: MouseEvent) {
  if (ev.button !== 0) return;
  const at = dialogAt(ev.target);
  if (!at) return;
  const { scrim, dialog: d } = at;
  const target = ev.target as HTMLElement;
  const box = d.getBoundingClientRect(), root = scrim.getBoundingClientRect();
  const from = { left: box.left - root.left, top: box.top - root.top, width: box.width, height: box.height };

  const e = edgeAt(d, ev.clientX, ev.clientY);
  if (e) {
    ev.preventDefault();
    ev.stopPropagation();
    nameOf(d);
    let changed = false;
    drag(ev, (dx, dy) => {
      changed = true;
      const right = from.left + from.width, bottom = from.top + from.height;
      const minW = Math.min(MIN_W, from.width), minH = Math.min(MIN_H, from.height);
      const left = e.l ? clamp(from.left + dx, 0, right - minW) : from.left;
      const top = e.t ? clamp(from.top + dy, 0, bottom - minH) : from.top;
      const width = e.l ? right - left : e.r ? clamp(from.width + dx, minW, root.width - from.left) : from.width;
      const height = e.t ? bottom - top : e.b ? clamp(from.height + dy, minH, root.height - from.top) : from.height;
      place(d, { left, top, width, height });
    }, () => {
      if (!changed) return;
      try { localStorage.setItem(STORE, JSON.stringify({ ...readSizes(), [nameOf(d)]: [d.offsetWidth, d.offsetHeight] })); } catch { /* 記不住就算了 */ }
    });
    return;
  }

  // 視窗上緣：移動這個視窗
  if (target.closest('.dialog') === d) {
    if (ev.clientY - box.top > HEAD_H || target.closest(INTERACTIVE)) return;
    ev.preventDefault();
    drag(ev, (dx, dy) => place(d, keepInside(scrim, from.left + dx, from.top + dy, from.width)));
    return;
  }

  // 遮罩蓋住的軟體標題列：移動整個軟體
  if (target === scrim && ev.clientY - root.top < APP_HEAD_H && isTauri()) {
    ev.preventDefault();
    if (ev.detail === 2) void getCurrentWindow().toggleMaximize(); else void getCurrentWindow().startDragging();
  }
}

function onHover(ev: MouseEvent) {
  if (ev.buttons) return;
  const at = dialogAt(ev.target);
  const e = at && edgeAt(at.dialog, ev.clientX, ev.clientY);
  const root = document.documentElement;
  const want = e ? cursorOf(e) : undefined;
  if (root.dataset.resize === want) return;
  if (want) root.dataset.resize = want; else delete root.dataset.resize;
}

/** 啟動時裝一次 */
export function initFloatingWindows() {
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onHover, true);
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      if (!(n instanceof HTMLElement)) continue;
      if (n.matches('.scrim > .dialog')) restore(n);
      if (n.childElementCount) n.querySelectorAll<HTMLElement>('.scrim > .dialog').forEach(restore);
    }
  }).observe(document.body, { childList: true, subtree: true });
  // 軟體縮小了：移動過的視窗拉回畫面裡
  window.addEventListener('resize', () => {
    document.querySelectorAll<HTMLElement>('.scrim > .dialog').forEach((d) => {
      const scrim = d.parentElement!;
      if (d.style.position !== 'absolute') return;
      place(d, keepInside(scrim, parseFloat(d.style.left), parseFloat(d.style.top), d.offsetWidth));
    });
  });
}

/**
 * 給從右鍵選單打開的輸入框用：選單關閉時焦點可能被搶走，所以等一下再把焦點給它（只做一次）。
 */
export function focusOnMount(el: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!el || el.dataset.focused) return;
  el.dataset.focused = '1';
  setTimeout(() => { el.focus(); el.select(); }, 0);
}
