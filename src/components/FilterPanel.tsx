// 條目欄的篩選：一個圖標，點開是篩選面板。上面是篩選器頁籤（默認和存起來的篩選器），
// 左邊是條件清單（條件之間選且／或，可以把相鄰的條件組成一組），右邊是可以加進清單的條件。
import { MultiField } from './MultiField';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../i18n';
import { fz } from '../model/fonts';
import { markName, markVisual } from '../model/marks';
import { hasPlugin } from '../plugins/has';
import type { MarkId } from '../model/types';
import { currentFilterSets, currentFilters, currentOf, fileKeyOf, setsOn, useStore } from '../state/store';
import { addCond, condsOf, filterOn, groupable, isGroup, makeGroup, newNodeId, removeCond, rowsOf, sameFilter, toggleJoin, toggleNeg, ungroup, EMPTY_FILTER, type FilterSet } from '../model/filterExpr';
import { useArm } from './useArm';
import { RenameInput } from './RenameInput';
import { IconLink, IconStack } from './EntrySets';
import { useShallow } from 'zustand/react/shallow';
import { COLS } from '../model/paste';
import { FILTER_OPS, filterKey, newFilterId, type CustomFilter, type FilterOp } from '../model/customFilter';
import { Select } from './Select';
import { ContextMenu } from './ContextMenu';
import { ConfirmDialog } from './ConfirmDialog';
import { getInputDraft, putInputDraft } from '../state/inputDrafts';
import { MarkIcon } from './MarkIcon';
import { IconCheck, IconPen, IconPlus, IconTrash, IconWarn, IconWinClose } from './icons';

/** 篩選面板列出的條件：內建標記、有問題、原文更新、有備註、有未解決的對話（雲端模式）、自訂標記 */
export function filterKeys(customIds: string[], cloud = false): string[] {
  const marks: MarkId[] = ['untranslated', 'translated', 'verified', 'doubt', 'think', 'ignore', ...(hasPlugin('ai') ? ['ai' as const] : [])];
  return [...marks, 'issues', 'srcupd', 'note', ...(cloud ? ['talk', 'resolved'] : []), ...customIds.map((id) => 'c:' + id)];
}

/** 左鍵：空 → 包含 → 排除 → 空；右鍵（back）反過來：空 → 排除 → 包含 → 空 */
export const next = (v: 1 | -1 | undefined, back = false): 1 | -1 | undefined => (back
  ? (v === undefined ? -1 : v === -1 ? 1 : undefined)
  : (v === undefined ? 1 : v === 1 ? -1 : undefined));

/** 勾選、排除、不選的小方框 */
export function StateBox({ v }: { v: 1 | -1 | undefined | 'mixed' }) {
  const box: React.CSSProperties = {
    width: 14, height: 14, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4, fontSize: 11, lineHeight: 1,
    border: `1.5px solid ${v === undefined ? 'var(--line4)' : v === -1 ? 'var(--errtx)' : 'var(--accent)'}`,
    background: v === 1 ? 'var(--accent)' : 'transparent', color: v === 1 ? '#ffffff' : v === -1 ? 'var(--errtx)' : 'var(--text2)',
  };
  return <span aria-hidden="true" style={box}>{v === 1 ? '✓' : v === -1 ? '✕' : v === 'mixed' ? '~' : ''}</span>;
}

/** 漏斗圖示；有篩選時換成實心、加一個點（不換顏色） */
export function FunnelIcon({ on, size = 16 }: { on: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round">
      <path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" />
      {on && <circle cx="19.5" cy="17.5" r="2.5" stroke="none" />}
    </svg>
  );
}

/** 名稱：放不下時末端漸隱，滑鼠移上去像跑馬燈一樣捲動看完整的名稱 */
export function FadeLabel({ text }: { text: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setOver(Math.max(0, (el.firstElementChild as HTMLElement).scrollWidth - el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={box} className={'fade-label' + (over ? ' fade-label-over' : '')} style={{ ['--run' as string]: -over + 'px', ['--dur' as string]: Math.max(2, over / 30) + 's' }}>
      <span>{text}</span>
    </span>
  );
}

/** 自訂篩選條件的設定（新增或編輯）：哪一欄、什麼條件、內容、名稱 */
function CustomForm({ init, cols, onDone: done, draftKey }: { init: CustomFilter | null; cols: { value: string; label: string }[]; onDone(f: CustomFilter | null): void; draftKey: string }) {
  // 新增時設定到一半的：離開再回來還在（記在本機）
  type Draft = { col: string; op: FilterOp; value: string; name: string };
  const d0 = init ? undefined : getInputDraft<Draft>(draftKey);
  const [col, setCol] = useState(init?.col ?? d0?.col ?? 'tgt');
  const [op, setOp] = useState<FilterOp>(init?.op ?? d0?.op ?? 'contains');
  const [value, setValue] = useState(init?.value ?? d0?.value ?? '');
  const [name, setName] = useState(init?.name ?? d0?.name ?? '');
  useEffect(() => { if (!init) putInputDraft(draftKey, { col, op, value, name }, !name.trim() && !value.trim()); }, [col, op, value, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const onDone = (f: CustomFilter | null) => { if (!init) putInputDraft(draftKey, null); done(f); };
  const ok = !!name.trim() && (op === 'blank' || !!value.trim());
  const submit = (ev: React.FormEvent) => { ev.preventDefault(); if (ok) onDone({ id: init?.id ?? newFilterId(), name: name.trim(), col, op, value: op === 'blank' ? '' : value }); };
  const ib: React.CSSProperties = { width: 30, height: 30, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 7, color: 'var(--text2)' };
  return (
    <form onSubmit={submit} onKeyDown={(ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); onDone(null); } }}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
      {/* 第一行：名稱、欄、條件；第二行：內容、確定、取消 */}
      <input className="field" autoFocus aria-label={tx('list.cfName')} placeholder={tx('list.cfName')} value={name} onChange={(e) => setName(e.target.value)} style={{ width: 120, height: 30 }} />
      <Select value={col} options={cols} onChange={setCol} ariaLabel={tx('list.cfCol')} style={{ width: 110, height: 30 }} />
      <Select value={op} options={FILTER_OPS.map((o) => ({ value: o, label: tx(('list.op.' + o) as 'list.op.blank') }))} onChange={(v) => setOp(v as FilterOp)} ariaLabel={tx('list.cfOp')} style={{ width: 110, height: 30 }} />
      <span style={{ flexBasis: '100%', height: 0 }} />
      <MultiField className="field" aria-label={tx('list.cfValue')} placeholder={tx('list.cfValue')} value={op === 'blank' ? '' : value} disabled={op === 'blank'} onChange={(e) => setValue(e.target.value)} style={{ flexGrow: 1, minWidth: 0, height: 30 }} />
      <button type="submit" className="ib" disabled={!ok} aria-label={tx('list.cfOk')} title={tx('list.cfOk')} style={{ ...ib, color: ok ? 'var(--accent2)' : 'var(--mute)' }}><IconCheck size={13} sw={2.4} /></button>
      <button type="button" className="ib" aria-label={tx('list.cfCancel')} title={tx('list.cfCancel')} onClick={() => onDone(null)} style={ib}><IconWinClose size={10} sw={1.6} /></button>
    </form>
  );
}

/** 新篩選器的名字：新篩選器1、新篩選器2…（用沒用過的最小數字） */
function freshName(sets: FilterSet[]): string {
  for (let n = 1; ; n++) { const name = tx('filter.newName', { n }); if (!sets.some((x) => x.name === name)) return name; }
}

const tabBtn = (on: boolean): React.CSSProperties => ({
  height: 26, flexShrink: 0, maxWidth: 140, display: 'flex', alignItems: 'center', padding: '0 10px', border: 0, borderRadius: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  background: on ? 'var(--ov2, rgba(255,255,255,0.1))' : 'transparent', color: on ? 'var(--text)' : 'var(--text2)', fontSize: fz(12.5), fontWeight: on ? 600 : 500,
});
const smallBtn: React.CSSProperties = { height: 26, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5, padding: '0 10px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 6, fontSize: fz(12), color: 'var(--text2)' };
const iconBtn: React.CSSProperties = { width: 26, height: 26, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--mute)' };
const armedStyle: React.CSSProperties = { background: 'rgba(217,114,94,0.2)', color: 'var(--errtx)' };
const GUT = 12;
const BODY_H = 300;

export function FilterPanel({ counts }: { counts: Record<string, number> }) {
  const filter = useStore((s) => s.filter);
  const tab = useStore((s) => s.filterTab);
  const sets = useStore(useShallow((s) => currentFilterSets(s)));
  const customs = useStore((s) => s.project?.customMarks ?? []);
  const set = useStore((s) => s.set);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const cloud = useStore((s) => s.cloudMode);
  const cloudFile = useStore((s) => !!currentOf(s).fileDoc.cloud);
  // 這個檔案的自訂篩選條件；form：正在新增（null）或編輯的條件
  const cfs = useStore((s) => currentFilters(s));
  const [form, setForm] = useState<{ edit: CustomFilter | null } | null>(null);
  const extraNames = useStore(useShallow((s) => [...new Set(currentOf(s).sheet.entries.flatMap((e) => e.extraNotes?.map((n) => n.name) ?? []))]));
  const cfCols = [...COLS.map((c) => ({ value: c.key as string, label: c.label })), ...extraNames.map((n) => ({ value: 'x:' + n, label: n }))];
  // 收起組、條目串（雲端模式打開這個功能時）：篩選出組裡、串裡的條目
  const setKeys = useStore((s) => { const f = currentOf(s).fileDoc; return setsOn(s, f) ? (f.skill ? 'gc' : 'g') : ''; });
  const keys = [...filterKeys(customs.map((c) => c.id), cloud), ...(setKeys ? ['group'] : []), ...(setKeys === 'gc' ? ['chain'] : []), ...cfs.map((f) => filterKey(f.id))];
  const cfOf = (k: string) => (k.startsWith('u:') ? cfs.find((f) => filterKey(f.id) === k) : undefined);
  const saveCf = (f: CustomFilter | null) => {
    setForm(null);
    if (!f) return;
    const list = cfs.some((x) => x.id === f.id) ? cfs.map((x) => (x.id === f.id ? f : x)) : [...cfs, f];
    useStore.getState().setFileFilters(list);
  };
  const active = filterOn(filter);
  const cur = sets.find((x) => x.id === tab);
  const dirty = !!cur && !sameFilter(cur.expr, filter);
  // 清單裡選到的條件（加條件時加在它下面；選兩個以上相鄰的可以組成一組）
  const [sel, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const drag = useRef<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const clearArm = useArm(tx('filter.clearAgain'));
  const delArm = useArm(tx('filter.deleteAgain'));

  useEffect(() => {
    if (!open) return;
    // 點的地方可能已經不在畫面上了（例如下拉選單收起時的背景），用事件經過的路徑判斷是不是點在篩選器裡
    const down = (ev: MouseEvent) => { if (wrap.current && !ev.composedPath().includes(wrap.current)) { setOpen(false); setForm(null); setRenaming(null); } };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // 正在打名字、編輯條件：先交給輸入框
      const t = ev.target as HTMLElement | null;
      if (t && wrap.current?.contains(t) && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      ev.stopPropagation(); setOpen(false);
    };
    const up = () => { drag.current = null; };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    document.addEventListener('mouseup', up);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); document.removeEventListener('mouseup', up); };
  }, [open]);
  // 換了篩選器、條件被拿掉：選取跟著清掉
  useEffect(() => { setSel((v) => { const ids = new Set(condsOf(filter).map((c) => c.id)); const k = v.filter((x) => ids.has(x)); return k.length === v.length ? v : k; }); }, [filter]);
  useEffect(() => { setSel([]); }, [tab]);

  const put = (f: typeof filter) => set({ filter: f, cellSel: null });
  const label = (k: string) => (cfOf(k)?.name ?? (k === 'group' ? tx('sets.group') : k === 'chain' ? tx('sets.chain') : k === 'issues' ? tx('list.008') : k === 'note' ? tx('list.filterNote') : k === 'talk' ? tx('list.filterTalk') : k === 'resolved' ? tx('list.filterResolved') : markName(customs, k as MarkId)));
  const icon = (k: string) => (k.startsWith('u:') ? <FunnelIcon on={false} size={12} />
    : k === 'group' ? <span style={{ display: 'flex', color: 'var(--text2)' }}><IconStack size={12} /></span>
    : k === 'chain' ? <span style={{ display: 'flex', color: 'var(--text2)' }}><IconLink size={12} /></span>
    : k === 'issues' ? <IconWarn size={12} sw={2.2} stroke="var(--warntx)" />
    : k === 'note' ? <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="var(--text2)" strokeWidth={2.2} strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H9.5L4 20.5z" /></svg>
    : k === 'talk' ? <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="var(--text2)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 12H7l-4 3V4h11v5" /><path d="M9 9h12v11l-4-3H9z" /></svg>
    : k === 'resolved' ? <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="var(--text2)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 12H7l-4 3V4h11v5" /><path d="M9 9h12v11l-4-3H9z" /><path d="M12.5 14l2 2 3.5-3.5" /></svg>
    : <MarkIcon mark={markVisual(customs, k as MarkId)} size={12} menu />);
  const item: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, height: 30, padding: '0 8px', border: 0, borderRadius: 6,
    background: 'transparent', color: 'var(--text)', fontSize: fz(12.5), textAlign: 'left',
  };

  // 加條件：加在選到的條件下面（只選一個時），不然加在最後；加好選到新的
  const add = (k: string) => {
    const r = addCond(filter, k, sel.length === 1 ? sel[0] : undefined);
    put(r.f);
    setSel([r.id]);
    anchor.current = r.id;
  };
  // 選取：點一下選一個（再點一下取消）；Shift 選到中間全部；拖過去也一樣
  const order = condsOf(filter).map((c) => c.id);
  const range = (a: string, b: string) => { const i = order.indexOf(a), j = order.indexOf(b); return i < 0 || j < 0 ? [b] : order.slice(Math.min(i, j), Math.max(i, j) + 1); };
  const pick = (id: string, ev: React.MouseEvent) => {
    if (ev.shiftKey && anchor.current) { setSel(range(anchor.current, id)); return; }
    anchor.current = id;
    setSel(sel.length === 1 && sel[0] === id ? [] : [id]);
  };
  const canGroup = !!groupable(filter, sel);
  const doGroup = () => { if (!canGroup) return; put(makeGroup(filter, sel)); setSel([]); };
  // 右鍵選單：在沒選到的條件上右鍵就只選它；刪除、建立分組（選了好幾條）、取消分組（選到的在條件組裡）
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const groupOf = (id: string) => (filter.nodes.find((n) => isGroup(n) && n.items.some((c) => c.id === id))?.id);
  const openMenu = (ev: React.MouseEvent, id: string) => {
    ev.preventDefault();
    const ids = sel.includes(id) ? sel : [id];
    if (!sel.includes(id)) { setSel([id]); anchor.current = id; }
    setMenu({ x: ev.clientX, y: ev.clientY, ids });
  };
  const menuAct = (key: string) => {
    if (!menu) return;
    let f = filter;
    if (key === 'del') { for (const id of menu.ids) f = removeCond(f, id); setSel([]); }
    else if (key === 'group') { if (groupable(f, menu.ids)) { f = makeGroup(f, menu.ids); setSel([]); } }
    else if (key === 'ungroup') { for (const g of new Set(menu.ids.map(groupOf).filter((g): g is string => !!g))) f = ungroup(f, g); }
    put(f);
    setMenu(null);
  };

  // 條件組的線、可以組成一組時的線：照清單列的位置畫在左邊預留的地方
  const listBox = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ id: string; top: number; h: number; cand?: boolean }[]>([]);
  const rows = rowsOf(filter);
  useLayoutEffect(() => {
    const box = listBox.current;
    if (!box) { setLines((old) => (old.length ? [] : old)); return; }
    const at = (id: string) => box.querySelector<HTMLElement>(`[data-cid="${id}"]`);
    const out: { id: string; top: number; h: number; cand?: boolean }[] = [];
    const span = (a: string, b: string, id: string, cand?: boolean) => {
      const x = at(a), y = at(b);
      if (x && y) out.push({ id, top: x.offsetTop + 5, h: y.offsetTop + y.offsetHeight - x.offsetTop - 10, cand });
    };
    for (const n of filter.nodes) if (isGroup(n)) span(n.items[0].id, n.items[n.items.length - 1].id, n.id);
    if (canGroup) { const g = order.filter((x) => sel.includes(x)); span(g[0], g[g.length - 1], 'cand', true); }
    setLines((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
  });
  // 面板放在條目欄裡：條目欄矮的時候清單跟著變矮（不超出條目欄）
  const [room, setRoom] = useState(BODY_H);
  useLayoutEffect(() => {
    if (!open || !wrap.current) return;
    const sec = wrap.current.closest('section') as HTMLElement | null;
    if (!sec) return;
    const r = sec.getBoundingClientRect();
    const sc = r.width / (sec.offsetWidth || r.width) || 1;
    const avail = (r.bottom - wrap.current.getBoundingClientRect().bottom) / sc;
    setRoom(Math.max(120, Math.min(BODY_H, Math.floor(avail - 66 - (form ? 74 : 0)))));
  }, [open, form]);

  // 篩選器頁籤
  const newSet = (expr: typeof filter) => {
    const fs: FilterSet = { id: newNodeId(), name: freshName(sets), expr };
    useStore.getState().saveFilterSet(fs);
    return fs.id;
  };
  // 改了篩選器還沒儲存就要換頁籤：先問要不要儲存
  const [ask, setAsk] = useState<(() => void) | null>(null);
  const leave = (then: () => void) => { if (dirty) setAsk(() => then); else then(); };
  const goTab = (id: string) => { if (id !== tab) leave(() => useStore.getState().selectFilterTab(id)); };
  const answer = (choice: 'save' | 'discard' | 'cancel') => {
    const then = ask;
    setAsk(null);
    if (!then || !cur || choice === 'cancel') return;
    // 存下修改；不儲存就把這個篩選器的清單換回存起來的（不留草稿）
    if (choice === 'save') useStore.getState().saveFilterSet({ ...cur, expr: filter });
    else useStore.getState().set({ filter: cur.expr });
    then();
    if (choice === 'discard') {
      const d = { ...useStore.getState().filterDrafts };
      delete d[cur.id];
      useStore.getState().set({ filterDrafts: d });
    }
  };
  // 篩選器頁籤的右鍵選單：複製（條件一樣的新篩選器，存在本地）
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const copyTab = (id: string) => {
    const st = useStore.getState();
    const src = sets.find((x) => x.id === id);
    const expr = id === tab ? filter : st.filterDrafts[id] ?? src?.expr ?? EMPTY_FILTER;
    const base = tx('filter.copyName', { name: src?.name ?? tx('filter.default') });
    let name = base;
    for (let n = 2; sets.some((x) => x.name === name); n++) name = base + ' ' + n;
    st.saveFilterSet({ id: newNodeId(), name, expr });
  };
  const addTab = () => leave(() => { const id = newSet(EMPTY_FILTER); useStore.getState().selectFilterTab(id); setRenaming(id); });
  // 默認的「儲存」：另存成新的篩選器（默認自己的清單不動）；其他篩選器：存下修改
  const save = () => {
    if (!cur) {
      const id = newSet(filter);
      // 新的篩選器內容跟默認一樣：換過去，默認保留原本的清單
      const st = useStore.getState();
      st.selectFilterTab(id);
      setRenaming(id);
      return;
    }
    useStore.getState().saveFilterSet({ ...cur, expr: filter });
  };

  return (
    <div ref={wrap} style={{ position: 'relative' }}>
      <button type="button" className="ib" aria-label={tx('list.026')} title={tx('list.026')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'var(--btn)', border: '1px solid var(--line3)', borderRadius: 8, color: 'var(--text2)' }}>
        <FunnelIcon on={active} />
      </button>
      {open && (
        <div role="dialog" aria-label={tx('list.026')} className="pop"
          style={{ position: 'absolute', top: 40, right: 0, zIndex: 40, width: 640, maxWidth: 'calc(100vw - 32px)', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {/* 篩選器頁籤；右邊是這個篩選器的本地／公開、儲存、刪除 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>
            <div role="tablist" aria-label={tx('filter.tabs')} style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0, overflowX: 'auto', flexShrink: 1 }}>
              <button type="button" role="tab" aria-selected={tab === ''} className="dd" style={tabBtn(tab === '')} onClick={() => goTab('')} onContextMenu={(ev) => { ev.preventDefault(); setTabMenu({ x: ev.clientX, y: ev.clientY, id: '' }); }}>{tx('filter.default')}</button>
              {sets.map((x) => (renaming === x.id
                ? <RenameInput key={x.id} initial={x.name} validate={() => ""} label={tx("filter.rename")} onDone={(v) => { setRenaming(null); const name = v?.trim(); if (name && name !== x.name) useStore.getState().saveFilterSet({ ...x, name }); }} style={{ width: 120, height: 26, flexShrink: 0 }} />
                : <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className="dd" style={tabBtn(tab === x.id)} title={x.name}
                    onClick={() => goTab(x.id)} onDoubleClick={() => setRenaming(x.id)} onContextMenu={(ev) => { ev.preventDefault(); setTabMenu({ x: ev.clientX, y: ev.clientY, id: x.id }); }}>{x.name}</button>))}
            </div>
            <button type="button" className="ib" aria-label={tx('filter.add')} title={tx('filter.add')} style={iconBtn} onClick={addTab}><IconPlus size={14} /></button>
            <span style={{ flexGrow: 1 }} />
            {cur && cloudFile && (
              <div role="radiogroup" aria-label={tx('filter.share')} style={{ display: 'flex', flexShrink: 0, padding: 2, gap: 2, background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 7 }}>
                {[false, true].map((pub) => (
                  <button key={String(pub)} type="button" role="radio" aria-checked={!!cur.pub === pub} className="dd"
                    style={{ height: 20, padding: '0 8px', border: 0, borderRadius: 5, fontSize: fz(11.5), background: !!cur.pub === pub ? 'var(--accent)' : 'transparent', color: !!cur.pub === pub ? '#ffffff' : 'var(--text2)' }}
                    onClick={() => { if (!!cur.pub !== pub) useStore.getState().saveFilterSet({ ...cur, pub }); }}>{pub ? tx('filter.public') : tx('filter.local')}</button>
                ))}
              </div>
            )}
            {cur
              ? <button type="button" className="btn" disabled={!dirty} style={{ ...smallBtn, color: dirty ? 'var(--accent2)' : 'var(--mute)' }} onClick={save}>{dirty ? tx('filter.save') : tx('filter.saved')}</button>
              : <button type="button" className="btn" disabled={!active} style={{ ...smallBtn, color: active ? 'var(--accent2)' : 'var(--mute)' }} onClick={save}>{tx('filter.save')}</button>}
            {cur && (
              <span onMouseLeave={delArm.reset} style={{ display: 'flex' }}>
                <button type="button" className="ib" aria-label={delArm.armed ? tx('filter.deleteAgain') : tx('filter.delete')} title={delArm.armed ? tx('filter.deleteAgain') : tx('filter.delete')}
                  style={delArm.armed ? { ...iconBtn, ...armedStyle } : iconBtn} onClick={(ev) => delArm.click('x', () => useStore.getState().deleteFilterSet(cur.id), ev)}><IconTrash size={13} /></button>
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, height: room }}>
            {/* 條件清單 */}
            <div style={{ width: 230, flexShrink: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg0)', border: '1px solid var(--line)', borderRadius: 8, minHeight: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', height: 28, padding: '0 4px 0 10px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
                <span style={{ flexGrow: 1, fontSize: fz(11.5), color: 'var(--mute)' }}>{tx('filter.list')}</span>
                <span onMouseLeave={clearArm.reset} style={{ display: 'flex' }}>
                  <button type="button" className="ib" disabled={!active} aria-label={clearArm.armed ? tx('filter.clearAgain') : tx('filter.clear')} title={clearArm.armed ? tx('filter.clearAgain') : tx('filter.clear')}
                    style={{ ...iconBtn, width: 22, height: 22, ...(clearArm.armed ? armedStyle : {}), opacity: active ? 1 : 0.4 }}
                    onClick={(ev) => clearArm.click('x', () => { put(EMPTY_FILTER); setSel([]); }, ev)}><IconWinClose size={9} sw={1.6} /></button>
                </span>
              </div>
              <div ref={listBox} role="list" aria-label={tx('filter.list')} style={{ position: 'relative', flexGrow: 1, minHeight: 0, overflowY: 'auto', padding: `4px 4px 4px ${GUT + 2}px`, userSelect: 'none' }}
                onContextMenu={(ev) => ev.preventDefault()}>
                {rows.map((r) => (r.t === 'join'
                  ? (
                    <div key={'j' + (r.g?.id ?? '') + r.i} style={{ display: 'flex', justifyContent: 'center', height: 20 }}>
                      <button type="button" className="dd" aria-label={r.join === 'and' ? tx('filter.and') : tx('filter.or')}
                        style={{ height: 18, padding: '0 8px', border: 0, borderRadius: 5, background: 'transparent', fontSize: fz(10.5), fontWeight: 600, letterSpacing: 0.3, color: r.join === 'and' ? 'var(--accent2)' : 'var(--mute)' }}
                        onClick={() => put(toggleJoin(filter, r.i, r.g?.id))}>{r.join === 'and' ? tx('filter.and') : tx('filter.or')}</button>
                    </div>
                  ) : (
                    <div key={r.c.id} data-cid={r.c.id} role="listitem" aria-selected={sel.includes(r.c.id)} className="dd cf-item"
                      onMouseDown={(ev) => { if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, .cf-act')) return; drag.current = r.c.id; pick(r.c.id, ev); }}
                      onMouseEnter={() => { if (drag.current && drag.current !== r.c.id) { anchor.current = drag.current; setSel(range(drag.current, r.c.id)); } }}
                      onContextMenu={(ev) => openMenu(ev, r.c.id)}
                      style={{ ...item, height: 28, gap: 6, cursor: 'default', background: sel.includes(r.c.id) ? 'var(--accent-a, rgba(90,140,255,0.16))' : 'transparent' }}>
                      <button type="button" className="ib" aria-label={label(r.c.key) + tx('common.colon') + (r.c.neg ? tx('filter.not') : tx('filter.is'))} title={r.c.neg ? tx('filter.not') : tx('filter.is')}
                        style={{ display: 'flex', padding: 0, border: 0, background: 'transparent' }} onClick={() => put(toggleNeg(filter, r.c.id))}>
                        <StateBox v={r.c.neg ? -1 : 1} />
                      </button>
                      {icon(r.c.key)}
                      <FadeLabel text={label(r.c.key)} />
                      <span className="cf-acts">
                        <span role="button" tabIndex={-1} className="cf-act" aria-label={tx('filter.removeCond')} title={tx('filter.removeCond')} onClick={() => put(removeCond(filter, r.c.id))}><IconWinClose size={8} sw={1.6} /></span>
                      </span>
                    </div>
                  )))}
                {/* 條件組的線（右鍵拆組）、選到相鄰的條件時可以組成一組的線（點一下或右鍵） */}
                {lines.map((l) => (l.cand
                  ? (
                    <div key={l.id} role="button" aria-label={tx('filter.group')} title={tx('filter.group')}
                      onClick={doGroup} onContextMenu={(ev) => { ev.preventDefault(); doGroup(); }}
                      style={{ position: 'absolute', left: 1, top: l.top, width: GUT, height: l.h, cursor: 'pointer' }}>
                      <span style={{ position: 'absolute', left: GUT / 2 - 1, top: 0, bottom: 0, width: 2, borderRadius: 1, background: 'var(--accent2)', opacity: 0.7 }} />
                      <span style={{ position: 'absolute', left: 0, top: Math.max(0, (l.h - GUT) / 2), width: GUT, height: GUT, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', background: 'var(--accent)', color: '#ffffff' }}>
                        <IconPlus size={9} sw={3} />
                      </span>
                    </div>
                  ) : (
                    <div key={l.id} onContextMenu={(ev) => { ev.preventDefault(); put(ungroup(filter, l.id)); }} title={tx('filter.ungroup')}
                      style={{ position: 'absolute', left: 1, top: l.top, width: GUT, height: l.h }}>
                      <span style={{ position: 'absolute', left: GUT / 2 - 1, top: 0, bottom: 0, width: 2, borderRadius: 1, background: 'var(--text2)', opacity: 0.6 }} />
                    </div>
                  )))}
              </div>
            </div>
            {tabMenu && (
              <ContextMenu x={tabMenu.x} y={tabMenu.y} label={tx('filter.tabs')} onClose={() => setTabMenu(null)}
                onPick={(k) => { if (k === 'copy') copyTab(tabMenu.id); setTabMenu(null); }}
                items={[{ key: 'copy', label: tx('filter.copy') }]} />
            )}
            {ask && (
              <ConfirmDialog zIndex={60} title={tx('app.025')} body={tx('filter.askSave', { name: cur?.name ?? '' })}
                choices={[
                  { label: tx('app.030'), onClick: () => answer('cancel') },
                  { label: tx('app.031'), danger: true, onClick: () => answer('discard') },
                  { label: tx('app.032'), primary: true, onClick: () => answer('save') },
                ]} />
            )}
            {menu && (
              <ContextMenu x={menu.x} y={menu.y} label={tx('filter.list')} onPick={menuAct} onClose={() => setMenu(null)}
                items={[
                  { key: 'del', label: tx('filter.removeCond'), danger: true },
                  ...(menu.ids.length > 1 ? [{ key: 'group', label: tx('filter.group'), disabled: !groupable(filter, menu.ids) }] : []),
                  ...(menu.ids.some((id) => groupOf(id)) ? [{ key: 'ungroup', label: tx('filter.ungroupMenu') }] : []),
                ]} />
            )}
            {/* 可以加進清單的條件 */}
            <div style={{ flexGrow: 1, minWidth: 0, overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 2 }}>
                {keys.map((k) => {
                  const cf = cfOf(k);
                  return (
                    <button key={k} type="button" className="dd cf-item" onClick={() => add(k)} aria-label={tx('filter.addCond') + tx('common.colon') + label(k)} title={tx('filter.addCond')} style={item}>
                      <span aria-hidden="true" style={{ display: 'flex', color: 'var(--accent2)' }}><IconPlus size={12} sw={2.4} /></span>
                      {icon(k)}
                      <FadeLabel text={label(k)} />
                      {/* 自訂條件：數字左邊的編輯、移除（按了不會加進清單） */}
                      {cf && (
                        <span className="cf-acts" onClick={(ev) => ev.stopPropagation()} onMouseDown={(ev) => ev.stopPropagation()}>
                          <span role="button" tabIndex={-1} className="cf-act" aria-label={tx('list.cfEdit')} title={tx('list.cfEdit')} onClick={() => setForm({ edit: cf })}><IconPen size={11} /></span>
                          <span role="button" tabIndex={-1} className="cf-act" aria-label={tx('list.cfRemove')} title={tx('list.cfRemove')} onClick={() => useStore.getState().setFileFilters(cfs.filter((x) => x.id !== cf.id))}><IconWinClose size={8} sw={1.6} /></span>
                        </span>
                      )}
                      <span style={{ flexShrink: 0, fontSize: fz(11), color: 'var(--mute)' }}>{counts[k] ?? 0}</span>
                    </button>
                  );
                })}
                {/* 新增自訂篩選條件 */}
                {!form && (
                  <button type="button" className="dd" aria-label={tx('list.cfAdd')} title={tx('list.cfAdd')} onClick={() => setForm({ edit: null })}
                    style={{ ...item, justifyContent: 'center', color: 'var(--text2)', fontSize: fz(16) }}>+</button>
                )}
              </div>
            </div>
          </div>
          {form && <CustomForm key={(form.edit?.id ?? 'new') + ':' + tab} init={form.edit} cols={cfCols} onDone={saveCf} draftKey={'cf:' + fileKeyOf(currentOf(useStore.getState()).fileDoc) + ':' + tab} />}
          {clearArm.tip}{delArm.tip}
        </div>
      )}
    </div>
  );
}

