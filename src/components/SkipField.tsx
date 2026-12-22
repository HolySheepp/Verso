// 字典詞條的原文／譯文輸入框：可以放「略過文字」的方框（顯示 [...]1）。
// 點方框：在另一個框插入對應的方框（沒有另一個框時開選單）；右鍵開選單改規則；拖曳方框改位置。手動換行的地方顯示換行符號
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../i18n';
import { useStore } from '../state/store';
import { formatSkip, parseSkip, type SkipPart, type SkipRule } from '../model/skipTerm';
import { ContextMenu, type MenuItem } from './ContextMenu';

export type SkipSide = 'src' | 'tgt';
export interface SkipFieldHandle {
  /** 插入方框；n 是指定的編號（另一個框點方框時），原文框已經有這個編號就不插 */
  insertBox(n?: number): void;
  focus(): void;
}

interface Props {
  value: string;
  onChange(v: string): void;
  side: SkipSide;
  /** 譯文框：原文有幾個方框（「對應原文第幾個」的選項） */
  srcBoxes?: number[];
  /** 另一個框（原文框的是譯文框）：點方框時插到那裡 */
  partner?(): SkipFieldHandle | null;
  id?: string;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  onKeyDown?(ev: React.KeyboardEvent): void;
  onBlur?(): void;
  onFocus?(): void;
  style?: React.CSSProperties;
  className?: string;
}

/** 最後用過的方框輸入框（插入按鈕插到這裡） */
let lastField: { h: SkipFieldHandle; el: HTMLElement } | null = null;
export const lastSkipField = () => (lastField?.el.isConnected ? lastField.h : null);

const same = (a: SkipRule[], b: SkipRule[]) => a.length === b.length && a.every((r) => b.includes(r));

/** 換行符號（放在換行字元前面，不算內容） */
function nlNode(): HTMLElement {
  const s = document.createElement('span');
  s.contentEditable = 'false';
  s.className = 'sk-nl';
  s.textContent = '↵';
  return s;
}
const isNl = (n: Node | null | undefined): n is HTMLElement => n instanceof HTMLElement && n.classList.contains('sk-nl');

/** 每個換行字元前面都有一個換行符號、沒有多的：打字、刪除後整理一次（切開文字節點，游標位置不變） */
function markNewlines(d: HTMLElement) {
  const texts: Text[] = [];
  const walk = (n: Node) => { if (n.nodeType === Node.TEXT_NODE) texts.push(n as Text); else if (!(n instanceof HTMLElement && (n.dataset.box || isNl(n)))) n.childNodes.forEach(walk); };
  d.childNodes.forEach(walk);
  for (const t of texts) {
    let node: Text = t;
    for (let k = node.data.indexOf('\n'); k >= 0; k = node.data.indexOf('\n')) {
      // 換行字元放在文字節點開頭，前面是換行符號
      const nl = k === 0 ? node : node.splitText(k);
      if (!isNl(nl.previousSibling)) nl.parentNode!.insertBefore(nlNode(), nl);
      if (nl.data.length === 1) break;
      node = nl.splitText(1);
    }
  }
  // 後面不是換行字元的符號（換行被刪掉了）拿掉
  d.querySelectorAll('.sk-nl').forEach((m) => { const nx = m.nextSibling; if (!(nx && nx.nodeType === Node.TEXT_NODE && (nx as Text).data.startsWith('\n'))) m.remove(); });
  // 最後是換行時，瀏覽器不顯示新的一行：後面墊一個不算內容的 <br>
  d.querySelectorAll('br.sk-end').forEach((b) => b.remove());
  if (d.textContent?.endsWith('\n') && d.lastChild?.nodeType === Node.TEXT_NODE) { const b = document.createElement('br'); b.className = 'sk-end'; d.appendChild(b); }
}

function boxNode(n: number, rules: SkipRule[], def: boolean): HTMLElement {
  const s = document.createElement('span');
  s.contentEditable = 'false';
  s.dataset.box = String(n);
  s.dataset.rules = rules.join('');
  s.dataset.def = def ? '1' : '0';
  s.className = 'sk-box' + (rules.includes('X') ? ' sk-box-x' : '');
  s.textContent = `[...]${n}`;
  return s;
}

export const SkipField = forwardRef<SkipFieldHandle, Props>(function SkipField({ value, onChange, side, srcBoxes = [], partner, id, placeholder, ariaLabel, autoFocus, onKeyDown, onBlur, onFocus, style, className }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const defs = useStore((s) => (side === 'src' ? s.dictSettings.skipSrc : s.dictSettings.skipTgt));
  const last = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: HTMLElement } | null>(null);
  const menuOpen = useRef(false);
  menuOpen.current = !!menu;
  /** 復原紀錄：每一步的內容和游標位置（字數，方框算一個）；連續打字併成一步 */
  const hist = useRef<{ steps: { v: string; caret: number; caret0?: number }[]; at: number; typedAt: number }>({ steps: [{ v: value, caret: -1 }], at: 0, typedAt: 0 });
  const paint = (v: string) => {
    const d = el.current!;
    d.innerHTML = '';
    for (const p of parseSkip(v)) d.appendChild(p.t === 'text' ? document.createTextNode(p.v) : boxNode(p.n, p.rules, same(p.rules, defs)));
    markNewlines(d);
  };
  // 內容由外面換掉時才重畫；打字時不重畫，游標才不會跳
  useLayoutEffect(() => {
    const d = el.current;
    if (!d || value === last.current) return;
    last.current = value;
    paint(value);
    const h = hist.current;
    if (h.steps[h.at].v !== value) hist.current = { steps: [{ v: value, caret: -1 }], at: 0, typedAt: 0 };
  });
  /** 游標前面有幾個字（方框算一個） */
  const caretAt = (): number => {
    const d = el.current, sel = window.getSelection();
    if (!d || !sel?.rangeCount || !d.contains(sel.getRangeAt(0).endContainer)) return -1;
    const r = sel.getRangeAt(0);
    let n = 0, done = false;
    const walk = (x: Node) => {
      if (done) return;
      if (x === r.endContainer && x.nodeType === Node.TEXT_NODE) { n += r.endOffset; done = true; return; }
      if (x === r.endContainer) { for (let k = 0; k < r.endOffset; k++) walk(x.childNodes[k]); done = true; return; }
      if (isNl(x) || x instanceof HTMLBRElement) return;
      if (x instanceof HTMLElement && x.dataset.box) { n++; return; }
      if (x.nodeType === Node.TEXT_NODE) { n += (x as Text).length; return; }
      x.childNodes.forEach(walk);
    };
    walk(d);
    return n;
  };
  const setCaret = (n: number) => {
    const d = el.current!;
    const r = document.createRange();
    r.selectNodeContents(d);
    r.collapse(false);
    if (n >= 0) {
      let left = n;
      for (const x of Array.from(d.childNodes)) {
        if (isNl(x) || x instanceof HTMLBRElement) continue;
        const len = x.nodeType === Node.TEXT_NODE ? (x as Text).length : 1;
        if (left <= len) { if (x.nodeType === Node.TEXT_NODE) r.setStart(x, left); else r.setStartAfter(x); r.collapse(true); break; }
        left -= len;
      }
    }
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  };
  /** Ctrl+Z／Ctrl+Y：用自己的紀錄（方框是程式放進去的，瀏覽器的復原不認得） */
  const undoRedo = (dir: -1 | 1) => {
    const h = hist.current;
    const at = h.at + dir;
    if (at < 0 || at >= h.steps.length) return;
    // 復原時游標回到改之前的位置；重做時到改完的位置
    const caret = dir < 0 ? h.steps[h.at].caret0 : h.steps[at].caret;
    h.at = at;
    h.typedAt = 0;
    const v = h.steps[at].v;
    paint(v);
    last.current = v;
    onChange(v);
    setCaret(caret ?? -1);
  };
  /** 離開輸入框時的游標位置（另一個框點方框插進來時用） */
  const saved = useRef<Range | null>(null);
  const save = () => {
    const sel = window.getSelection();
    if (sel?.rangeCount && el.current?.contains(sel.getRangeAt(0).startContainer)) saved.current = sel.getRangeAt(0).cloneRange();
  };
  // 自動聚焦時游標放在最後
  useLayoutEffect(() => {
    const d = el.current;
    if (!autoFocus || !d) return;
    d.focus();
    const r = document.createRange();
    r.selectNodeContents(d);
    r.collapse(false);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(r);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const read = (typing = false) => {
    const d = el.current!;
    const out: SkipPart[] = [];
    const text = (v: string) => { if (!v) return; const p = out[out.length - 1]; if (p?.t === 'text') p.v += v; else out.push({ t: 'text', v }); };
    const walk = (n: Node) => {
      if (isNl(n) || (n instanceof HTMLBRElement && n.classList.contains('sk-end'))) return;
      if (n instanceof HTMLElement && n.dataset.box) { out.push({ t: 'box', n: Number(n.dataset.box), rules: (n.dataset.rules ?? '').split('').filter(Boolean) as SkipRule[] }); return; }
      if (n instanceof HTMLBRElement) { text('\n'); return; }
      if (n.nodeType === Node.TEXT_NODE) { text(n.textContent ?? ''); return; }
      n.childNodes.forEach(walk);
    };
    d.childNodes.forEach(walk);
    markNewlines(d);
    const v = formatSkip(out);
    const h = hist.current;
    if (v !== h.steps[h.at].v) {
      const now = Date.now();
      const caret = caretAt();
      // 連續打字（間隔不到一秒）併成一步
      if (typing && h.at > 0 && now - h.typedAt < 1000) h.steps[h.at] = { ...h.steps[h.at], v, caret };
      else { h.steps = [...h.steps.slice(0, h.at + 1), { v, caret, caret0: h.steps[h.at].caret }]; h.at++; }
      h.typedAt = typing ? now : 0;
    }
    last.current = v;
    onChange(v);
  };
  const boxes = () => Array.from(el.current?.querySelectorAll<HTMLElement>('[data-box]') ?? []);

  const handle: SkipFieldHandle = {
    focus: () => el.current?.focus(),
    insertBox: (want?: number) => {
      const d = el.current;
      if (!d) return;
      const ns = boxes().map((b) => Number(b.dataset.box));
      if (want !== undefined && side === 'src' && ns.includes(want)) return;
      const focused = document.activeElement === d;
      d.focus();
      const sel = window.getSelection();
      let r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      // 焦點不在這個框（另一個框點方框）：插在上次離開時的游標位置
      if (!focused && saved.current && d.contains(saved.current.startContainer)) r = saved.current;
      if (!r || !d.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(d); r.collapse(false); }
      // 原文：用沒用過的下一個編號；譯文：依順序對應原文第幾個
      const n = want ?? (side === 'src' ? Math.max(0, ...ns) + 1 : ns.length + 1);
      r.deleteContents();
      const rules = defs.filter((x) => x !== 'X' || !boxes().some((b) => b.dataset.rules?.includes('X')));
      const node = boxNode(n, rules, same(rules, defs));
      r.insertNode(node);
      r.setStartAfter(node);
      r.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(r);
      read();
    },
  };
  useImperativeHandle(ref, () => handle);

  const openMenu = (b: HTMLElement) => {
    const r = b.getBoundingClientRect();
    menuOpen.current = true;
    setMenu({ x: r.left, y: r.bottom + 4, node: b });
  };
  /** 畫面上某一點對應的文字位置（在這個框裡、不在方框上才算） */
  const rangeAt = (x: number, y: number): Range | null => {
    const d = el.current;
    const doc = document as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
    let r: Range | null = null;
    if (doc.caretRangeFromPoint) r = doc.caretRangeFromPoint(x, y);
    else { const p = doc.caretPositionFromPoint?.(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); } }
    if (!r || !d || !d.contains(r.startContainer)) return null;
    const host = (r.startContainer instanceof HTMLElement ? r.startContainer : r.startContainer.parentElement)?.closest('[data-box], .sk-nl');
    return host && d.contains(host) ? null : r;
  };
  // 按住方框：拖曳改位置（游標顯示放下的地方）；沒拖動就是點擊
  const onMouseDown = (ev: React.MouseEvent) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-box]');
    if (!b || ev.button !== 0) return;
    ev.preventDefault();
    el.current?.focus();
    const x0 = ev.clientX, y0 = ev.clientY;
    let dragging = false;
    const move = (e: MouseEvent) => {
      if (!dragging && Math.hypot(e.clientX - x0, e.clientY - y0) < 4) return;
      dragging = true;
      b.classList.add('sk-drag');
      const r = rangeAt(e.clientX, e.clientY);
      if (r) { const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(r); }
    };
    const up = (e: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      b.classList.remove('sk-drag');
      if (!dragging) {
        // 點方框：在另一個框插入對應的方框（譯文框插到原文框是同一個編號）
        const other = partner?.();
        if (other) other.insertBox(Number(b.dataset.box)); else openMenu(b);
        return;
      }
      const r = rangeAt(e.clientX, e.clientY);
      if (!r) return;
      r.insertNode(b);
      r.setStartAfter(b);
      r.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      read();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const onContextMenu = (ev: React.MouseEvent) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-box]');
    if (!b) return;
    ev.preventDefault();
    openMenu(b);
  };
  const rulesOf = (b: HTMLElement) => (b.dataset.rules ?? '').split('').filter(Boolean) as SkipRule[];
  const setRules = (b: HTMLElement, rules: SkipRule[], def: boolean) => {
    // 一個詞條只能有一個方框勾「帶入選取文字」
    if (rules.includes('X')) boxes().forEach((o) => { if (o !== b && o.dataset.rules?.includes('X')) { const rr = rulesOf(o).filter((x) => x !== 'X'); o.dataset.rules = rr.join(''); o.dataset.def = '0'; o.className = 'sk-box'; } });
    b.dataset.rules = rules.join('');
    b.dataset.def = def ? '1' : '0';
    b.className = 'sk-box' + (rules.includes('X') ? ' sk-box-x' : '');
    read();
  };
  const menuItems = (b: HTMLElement): MenuItem[] => {
    const def = b.dataset.def === '1';
    const rules = def ? defs : rulesOf(b);
    const rule = (r: SkipRule, label: string): MenuItem => ({ key: 'r:' + r, label, checked: rules.includes(r) });
    const n = Number(b.dataset.box);
    const max = Math.max(n, ...srcBoxes, 1);
    return [
      { key: 'def', label: tx('dict.skipDefault'), checked: def },
      ...(side === 'src'
        ? [rule('L', tx('dict.skipLine')), rule('S', tx('dict.skipSent'))]
        : [rule('X', tx('dict.skipSel')), rule('T', tx('dict.skipNames')),
          { key: 'map', label: tx('dict.skipMap'), sub: Array.from({ length: max }, (_, k) => ({ key: 'n:' + (k + 1), label: srcBoxes.includes(k + 1) ? String(k + 1) : tx('dict.skipNone', { n: k + 1 }), checked: n === k + 1 })) }]),
    ];
  };
  const pick = (key: string) => {
    const b = menu?.node;
    if (!b) return;
    if (key === 'def') {
      // 取消默認：照目前的勾選，其他項目可以改；再勾默認：回到默認
      if (b.dataset.def === '1') setRules(b, defs, false); else setRules(b, defs, true);
    } else if (key.startsWith('r:')) {
      // 勾的跟默認不一樣：默認自動取消；改回跟默認一樣就又是默認
      const r = key.slice(2) as SkipRule, cur = b.dataset.def === '1' ? defs : rulesOf(b);
      const next = cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r];
      setRules(b, next, same(next, defs));
    } else if (key.startsWith('n:')) {
      b.dataset.box = key.slice(2);
      b.textContent = `[...]${key.slice(2)}`;
      read();
    }
    // 選單留著，看得到改了什麼
    setMenu({ ...menu! });
  };

  return (
    <>
      <div ref={el} id={id} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={ariaLabel} data-placeholder={placeholder}
        className={'sk-field ' + (className ?? 'field')}
        onInput={() => read(true)} onMouseDown={onMouseDown} onContextMenu={onContextMenu} onKeyUp={save} onMouseUp={save}
        onFocus={() => { lastField = { h: handle, el: el.current! }; onFocus?.(); }}
        // 點方框開選單時焦點移到選單：不算離開輸入框
        onBlur={() => { save(); if (!menuOpen.current) onBlur?.(); }}
        onKeyDown={(ev) => {
          onKeyDown?.(ev);
          if (ev.defaultPrevented) return;
          if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.code === 'KeyZ' || ev.code === 'KeyY')) {
            ev.preventDefault();
            undoRedo(ev.code === 'KeyY' || ev.shiftKey ? 1 : -1);
            return;
          }
          // 換行符號旁邊按刪除：連換行一起刪
          if ((ev.key === 'Delete' || ev.key === 'Backspace') && !ev.ctrlKey) {
            const sel = window.getSelection();
            const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
            if (r?.collapsed) {
              const c = r.startContainer, o = r.startOffset;
              const at = c.nodeType === Node.TEXT_NODE ? null : c.childNodes;
              const before = at ? at[o - 1] : o === 0 ? c.previousSibling : null;
              const after = at ? at[o] : o === (c as Text).length ? c.nextSibling : null;
              const nl = ev.key === 'Delete' ? (isNl(after) ? after : null) : (isNl(before) ? before : null);
              if (nl) {
                ev.preventDefault();
                const t = nl.nextSibling as Text | null;
                if (t?.nodeType === Node.TEXT_NODE) t.deleteData(0, 1);
                const rr = document.createRange();
                rr.setStartBefore(nl);
                rr.collapse(true);
                nl.remove();
                sel!.removeAllRanges();
                sel!.addRange(rr);
                read();
                return;
              }
            }
          }
          // Ctrl+Enter 換行；只按 Enter 不換行
          if (ev.key === 'Enter') {
            ev.preventDefault();
            if ((ev.ctrlKey || ev.shiftKey) && !ev.altKey) {
              // 自己放換行字元（瀏覽器的換行會變成 <br>、<div>，換行符號才放得上去）
              const sel = window.getSelection();
              const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
              if (!r || !el.current?.contains(r.startContainer)) return;
              r.deleteContents();
              const t = document.createTextNode('\n');
              r.insertNode(t);
              read();
              // 游標放在換行後面
              const after = document.createRange();
              after.setStartAfter(t);
              after.collapse(true);
              sel!.removeAllRanges();
              sel!.addRange(after);
            }
          }
        }}
        onPaste={(ev) => { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')); }}
        style={{ minHeight: 36, padding: '7px 12px', lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflowY: 'auto', cursor: 'text', boxSizing: 'border-box', ...style }} />
      {menu && <ContextMenu x={menu.x} y={menu.y} label={tx('dict.skipBox')} items={menuItems(menu.node)} onPick={pick} onClose={() => { setMenu(null); el.current?.focus(); }} />}
    </>
  );
});
