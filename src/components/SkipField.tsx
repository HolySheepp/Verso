// 字典詞條的原文／譯文輸入框：可以放「略過文字」的方框（顯示 [...]1），點方框開選單改規則
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../i18n';
import { useStore } from '../state/store';
import { formatSkip, parseSkip, type SkipPart, type SkipRule } from '../model/skipTerm';
import { ContextMenu, type MenuItem } from './ContextMenu';

export type SkipSide = 'src' | 'tgt';
export interface SkipFieldHandle { insertBox(): void; focus(): void }

interface Props {
  value: string;
  onChange(v: string): void;
  side: SkipSide;
  /** 譯文框：原文有幾個方框（「對應原文第幾個」的選項） */
  srcBoxes?: number[];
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

export const SkipField = forwardRef<SkipFieldHandle, Props>(function SkipField({ value, onChange, side, srcBoxes = [], id, placeholder, ariaLabel, autoFocus, onKeyDown, onBlur, onFocus, style, className }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const defs = useStore((s) => (side === 'src' ? s.dictSettings.skipSrc : s.dictSettings.skipTgt));
  const last = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: HTMLElement } | null>(null);
  const menuOpen = useRef(false);
  menuOpen.current = !!menu;
  // 內容由外面換掉時才重畫；打字時不重畫，游標才不會跳
  useLayoutEffect(() => {
    const d = el.current;
    if (!d || value === last.current) return;
    last.current = value;
    d.innerHTML = '';
    for (const p of parseSkip(value)) d.appendChild(p.t === 'text' ? document.createTextNode(p.v) : boxNode(p.n, p.rules, same(p.rules, defs)));
  });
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

  const read = () => {
    const d = el.current!;
    const out: SkipPart[] = [];
    const text = (v: string) => { if (!v) return; const p = out[out.length - 1]; if (p?.t === 'text') p.v += v; else out.push({ t: 'text', v }); };
    const walk = (n: Node) => {
      if (n instanceof HTMLElement && n.dataset.box) { out.push({ t: 'box', n: Number(n.dataset.box), rules: (n.dataset.rules ?? '').split('').filter(Boolean) as SkipRule[] }); return; }
      if (n instanceof HTMLBRElement) { text('\n'); return; }
      if (n.nodeType === Node.TEXT_NODE) { text(n.textContent ?? ''); return; }
      n.childNodes.forEach(walk);
    };
    d.childNodes.forEach(walk);
    const v = formatSkip(out);
    last.current = v;
    onChange(v);
  };
  const boxes = () => Array.from(el.current?.querySelectorAll<HTMLElement>('[data-box]') ?? []);

  const handle: SkipFieldHandle = {
    focus: () => el.current?.focus(),
    insertBox: () => {
      const d = el.current;
      if (!d) return;
      d.focus();
      const sel = window.getSelection();
      let r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      if (!r || !d.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(d); r.collapse(false); }
      // 原文：用沒用過的下一個編號；譯文：依順序對應原文第幾個
      const ns = boxes().map((b) => Number(b.dataset.box));
      const n = side === 'src' ? Math.max(0, ...ns) + 1 : ns.length + 1;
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

  // 點方框：選單
  const onClick = (ev: React.MouseEvent) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-box]');
    if (!b) return;
    ev.preventDefault();
    const r = b.getBoundingClientRect();
    menuOpen.current = true;
    setMenu({ x: r.left, y: r.bottom + 4, node: b });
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
    const rule = (r: SkipRule, label: string): MenuItem => ({ key: 'r:' + r, label, checked: rules.includes(r), disabled: def });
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
      const r = key.slice(2) as SkipRule, cur = rulesOf(b);
      setRules(b, cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r], false);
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
        onInput={read} onClick={onClick}
        onFocus={() => { lastField = { h: handle, el: el.current! }; onFocus?.(); }}
        // 點方框開選單時焦點移到選單：不算離開輸入框
        onBlur={() => { if (!menuOpen.current) onBlur?.(); }}
        onKeyDown={(ev) => {
          onKeyDown?.(ev);
          if (ev.defaultPrevented) return;
          // Ctrl+Enter 換行；只按 Enter 不換行
          if (ev.key === 'Enter') {
            ev.preventDefault();
            if ((ev.ctrlKey || ev.shiftKey) && !ev.altKey) document.execCommand('insertText', false, '\n');
          }
        }}
        onPaste={(ev) => { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')); }}
        style={{ minHeight: 36, padding: '7px 12px', lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflowY: 'auto', cursor: 'text', boxSizing: 'border-box', ...style }} />
      {menu && <ContextMenu x={menu.x} y={menu.y} label={tx('dict.skipBox')} items={menuItems(menu.node)} onPick={pick} onClose={() => { setMenu(null); el.current?.focus(); }} />}
    </>
  );
});
