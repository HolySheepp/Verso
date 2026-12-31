// 檔案選單：上面選專案、分類，下面列出檔案（專案 → 分類 → 檔案，每個分類各有一個「已完成」）。
// 點檔案打開；Ctrl／Shift 點可以選好幾個；用滑鼠拖動改順序、分類、完成狀態
import { useEffect, useRef, useState } from 'react';
import { tx } from '../i18n';
import { catOf, fileMeta, shownName, type Filing } from '../model/filing';
import { fz } from '../model/fonts';
import { fileDoneShown, fileProgressShown } from '../model/progress';
import type { FileDoc } from '../model/types';
import { cloudOps } from '../plugins/hooks';
import { plugins } from '../plugins/registry';
import { filingOf } from '../state/filing';
import { catsShown, dissolveCat, filesIn, moveToCat, projectNames, reorder, setDone, shownFiles, sortCat } from '../state/filingOps';
import { requestAutosave, requestFile } from '../state/saver';
import { useStore, useStorePick } from '../state/store';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { Done } from './FileNav';
import { IconCheck, IconChevD, IconFolder, IconGear, IconPaste, IconPlus } from './icons';
import { NEW } from './Pickers';
import { Select } from './Select';

const item: React.CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: 0, borderRadius: 6,
  background: 'transparent', color: 'var(--text2)', textAlign: 'left',
};
const FILTER_KEY = 'verso-file-filter';
const loadFilter = (): { project: string; cat: string } => { try { const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? ''); return { project: String(v.project ?? ''), cat: String(v.cat ?? '') }; } catch { return { project: '', cat: '' }; } };

/** 可以放東西的位置 */
type Drop = { project: string; cat?: string; done?: boolean; fid?: string; after?: boolean; head?: 'cat' | 'project' | 'done' };
type Drag = { ids: string[]; cat?: string; label: string; x: number; y: number };
type Menu = { x: number; y: number } & ({ kind: 'files'; fids: string[]; one: FileDoc } | { kind: 'cat'; id: string } | { kind: 'project'; name: string });

/** 選單框，設定齒輪連在框裡 */
function PickBox({ label, value, options, onChange, gearLabel, gearOff, onGear }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange(v: string): void; gearLabel: string; gearOff: boolean; onGear(): void;
}) {
  return (
    <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
      <span style={{ flexShrink: 0, fontSize: fz(12), color: 'var(--mute)' }}>{label}</span>
      <div style={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center', height: 32, background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 8, overflow: 'hidden' }}>
        <Select value={value} options={options} onChange={onChange} ariaLabel={label} style={{ flexGrow: 1, height: 30, border: 0, borderRadius: 0, background: 'transparent' }} />
        <button type="button" className="ib" title={gearLabel} aria-label={gearLabel} disabled={gearOff} onClick={onGear}
          style={{ width: 30, height: 30, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, borderLeft: '1px solid var(--line3)', color: gearOff ? 'var(--dis)' : 'var(--text2)', opacity: gearOff ? 0.5 : 1, cursor: gearOff ? 'default' : undefined }}>
          <IconGear size={14} />
        </button>
      </div>
    </div>
  );
}

export function FileMenu() {
  const s = useStorePick('project', 'mode', 'file', 'collapsedProjects', 'cloudMode', 'cloudProjectNames', 'filing', 'filingCloud', 'fileOrder', 'set');
  const project = s.project!;
  const F: Filing = filingOf(s);
  const [filter, setFilter0] = useState(loadFilter);
  const setFilter = (f: { project: string; cat: string }) => { setFilter0(f); setSel([]); try { localStorage.setItem(FILTER_KEY, JSON.stringify(f)); } catch { /* 記不住也沒關係 */ } };
  const [sel, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [askDel, setAskDel] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<Drop | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const suppress = useRef(false);

  const names = projectNames(s);
  // 專案、分類不在了（換團隊、改名、刪掉）：回到全部
  const cat = F.cats[filter.cat] ? filter.cat : '';
  const proj = cat ? F.cats[cat].project : names.includes(filter.project) ? filter.project : '';
  const files = shownFiles(s);
  const close = () => s.set({ fileMenuOpen: false });
  const dialog = (d: NonNullable<ReturnType<typeof useStore.getState>['filingDialog']>) => s.set({ filingDialog: d, fileMenuOpen: false });

  const closed = (k: string) => s.collapsedProjects.includes(k);
  const toggle = (k: string) => s.set({ collapsedProjects: closed(k) ? s.collapsedProjects.filter((x) => x !== k) : [...s.collapsedProjects, k] });

  // 照畫面順序排好的檔案（Shift 選取、一起拖動時用）；收起來的不算
  const shown = proj ? [proj] : names.filter((p) => files.some((f) => f.project === p) || catsShown(s, p).length);
  const groups = shown.map((p) => ({ p, cats: cat ? [cat] : [...catsShown(s, p), undefined] }));
  const visible: string[] = [];
  for (const g of groups) {
    if (!proj && closed(g.p)) continue;
    for (const c of g.cats) {
      const key = c ? 'cat:' + c : 'none:' + g.p;
      if (g.cats.length > 1 && closed(key)) continue;
      visible.push(...filesIn(s, g.p, c, false).map((f) => f.fid!));
      if (!closed('done:' + key)) visible.push(...filesIn(s, g.p, c, true).map((f) => f.fid!));
    }
  }
  const picked = sel.filter((x) => files.some((f) => f.fid === x));
  const inOrder = (ids: string[]) => { const set = new Set(ids); return [...visible.filter((x) => set.has(x)), ...ids.filter((x) => !visible.includes(x))]; };

  const click = (f: FileDoc, ev: React.MouseEvent) => {
    const id = f.fid!;
    if (ev.shiftKey) {
      const a = visible.indexOf(anchor.current ?? project.files[s.file]?.fid ?? id), b = visible.indexOf(id);
      const range = a < 0 ? [id] : visible.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel(ev.ctrlKey || ev.metaKey ? [...new Set([...picked, ...range])] : range);
      return;
    }
    anchor.current = id;
    if (ev.ctrlKey || ev.metaKey) { setSel(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]); return; }
    requestFile(project.files.indexOf(f));
  };

  // ---- 拖動 ----
  const drop = (d: Drag, t: Drop) => {
    if (d.cat) { if (t.cat && t.cat !== d.cat) reorder([d.cat], t.cat, !!t.after); return; }
    if (t.fid) {
      const same = (id: string) => { const f = files.find((x) => x.fid === id)!; return f.project === t.project && catOf(F, f) === t.cat; };
      const place = () => { if (!d.ids.includes(t.fid!)) reorder(d.ids, t.fid!, !!t.after); };
      // 同一格裡只是換順序：不用跳提示
      if (d.ids.every((id) => same(id) && !!fileMeta(F, { fid: id, project: t.project }).done === !!t.done)) { place(); return; }
      moveToCat(d.ids, t.project, t.cat, !!t.done, place);
      return;
    }
    moveToCat(d.ids, t.project, t.cat, t.head === 'project' ? undefined : !!t.done);
  };
  const startDrag = (ev: React.PointerEvent, make: () => { ids: string[]; cat?: string; label: string }) => {
    if (ev.button !== 0) return;
    const x0 = ev.clientX, y0 = ev.clientY;
    let cur: Drag | null = null, to: Drop | null = null, timer = 0, y = y0, x = x0;
    const hit = () => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
      if (!el || !cur) { to = null; setOver(null); return; }
      const t = JSON.parse(el.dataset.drop!) as Drop;
      const r = el.getBoundingClientRect();
      to = { ...t, after: y > r.top + r.height / 2 };
      // 拖分類：只能排到同一個專案的其他分類前後
      if (cur.cat && (to.head !== 'cat' || !to.cat || to.cat === cur.cat || to.project !== F.cats[cur.cat]?.project)) to = null;
      setOver(to);
    };
    const move = (e: PointerEvent) => {
      x = e.clientX; y = e.clientY;
      if (!cur) {
        if (Math.hypot(x - x0, y - y0) < 6) return;
        cur = { ...make(), x, y };
        // 拖到清單上下邊緣：自動捲動
        timer = window.setInterval(() => {
          const r = list.current?.getBoundingClientRect();
          if (!r) return;
          const d = y < r.top + 24 ? -8 : y > r.bottom - 24 ? 8 : 0;
          if (d) { list.current!.scrollTop += d; hit(); }
        }, 16);
      }
      cur = { ...cur, x, y };
      setDrag(cur);
      hit();
    };
    const end = (ok: boolean) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', key, true);
      clearInterval(timer);
      if (cur) { suppress.current = true; setTimeout(() => { suppress.current = false; }, 0); if (ok && to) drop(cur, to); }
      setDrag(null); setOver(null);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && cur) { e.preventDefault(); e.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', key, true);
  };
  useEffect(() => { document.body.style.cursor = drag ? 'grabbing' : ''; return () => { document.body.style.cursor = ''; }; }, [!!drag]);

  const isOver = (t: Drop) => !!over && over.project === t.project && over.cat === t.cat && over.head === t.head && !!over.done === !!t.done && over.fid === t.fid;
  const line = (on: boolean): React.CSSProperties => (on ? { boxShadow: over?.after ? 'inset 0 -2px 0 var(--accent)' : 'inset 0 2px 0 var(--accent)' } : {});

  const openMenu = (ev: React.MouseEvent, m: { kind: 'files'; fids: string[]; one: FileDoc } | { kind: 'cat'; id: string } | { kind: 'project'; name: string }) => { ev.preventDefault(); setMenu({ ...m, x: ev.clientX, y: ev.clientY }); };

  const row = (f: FileDoc, depth: number, inDone: boolean) => {
    const id = f.fid!;
    const on = picked.includes(id), cur = project.files[s.file] === f;
    const t: Drop = { project: f.project, cat: catOf(F, f), done: inDone, fid: id };
    const pr = fileProgressShown(f, s.mode);
    return (
      <button key={id} type="button" className="dd" role="option" aria-selected={on || cur} data-drop={JSON.stringify(t)}
        onPointerDown={(ev) => startDrag(ev, () => { const ids = on ? inOrder(picked) : [id]; return { ids, label: ids.length > 1 ? tx('filing.nFiles', { n: ids.length }) : shownName(F, f) }; })}
        onClick={(ev) => click(f, ev)}
        onContextMenu={(ev) => openMenu(ev, { kind: 'files', fids: on ? inOrder(picked) : [id], one: f })}
        style={{ ...item, gap: 10, paddingLeft: 10 + depth * 17, color: undefined, userSelect: 'none', opacity: drag?.ids.includes(id) ? 0.45 : undefined,
          background: on ? 'var(--acc-soft2)' : cur ? 'var(--sel)' : 'transparent', ...line(isOver(t)) }}>
        <span style={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, fontSize: fz(12.5) }}>
          <span title={shownName(F, f) !== f.name ? f.name : undefined} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownName(F, f)}</span>
          {fileDoneShown(f) && <Done label={tx('nav.008')} />}
        </span>
        <span style={{ flexShrink: 0, fontSize: fz(11.5), color: 'var(--mute)' }}>{tx('nav.011', { n: f.sheets.length })}</span>
        <span style={{ flexShrink: 0, fontSize: fz(11.5), color: 'var(--text2)' }}>{pr ? `${pr.done} / ${pr.total}` : '—'}</span>
      </button>
    );
  };
  const head = (k: string, label: string, depth: number, t: Drop, opt: { n?: number; icon?: React.ReactNode; bold?: boolean; onMenu?(ev: React.MouseEvent): void; onDrag?(ev: React.PointerEvent): void } = {}) => (
    <button type="button" className="dd" aria-expanded={!closed(k)} data-drop={JSON.stringify(t)} onPointerDown={opt.onDrag}
      onClick={() => toggle(k)} onContextMenu={opt.onMenu ?? ((ev) => ev.preventDefault())}
      style={{ ...item, padding: '6px 8px', paddingLeft: 8 + depth * 17, gap: 6, fontSize: fz(opt.bold ? 12.5 : 11.5), color: opt.bold ? 'var(--text2)' : 'var(--mute)', fontWeight: opt.bold ? 600 : undefined, userSelect: 'none',
        ...(isOver(t) ? (drag?.cat ? line(true) : { background: 'var(--acc-soft2)', boxShadow: 'inset 0 0 0 1px var(--accent)' }) : {}) }}>
      <IconChevD size={11} sw={2.4} style={{ flexShrink: 0, transform: `rotate(${closed(k) ? -90 : 0}deg)`, transition: 'transform 160ms' }} />
      {opt.icon}
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      {opt.n !== undefined && <span style={{ fontWeight: 400, fontSize: fz(11), color: 'var(--mute)' }}>{opt.n}</span>}
    </button>
  );
  const catGroup = (p: string, c: string | undefined, alone: boolean, d0: number) => {
    const key = c ? 'cat:' + c : 'none:' + p;
    const todo = filesIn(s, p, c, false), done = filesIn(s, p, c, true);
    // 沒有分類的專案：檔案直接列出來，不用「未分類」標題
    if (!c && !alone && !todo.length && !done.length && !drag) return null;
    const headed = !alone || !!c;
    const open = !headed || !closed(key);
    const depth = d0 + (headed ? 1 : 0);
    const T: Drop = { project: p, ...(c ? { cat: c } : {}) };
    return (
      <div key={key} role="group" aria-label={c ? F.cats[c].name : tx('filing.noCat')}>
        {headed && head(key, c ? F.cats[c].name : tx('filing.noCat'), d0, { ...T, head: 'cat' }, {
          n: todo.length + done.length, bold: true, icon: <IconFolder size={13} stroke="var(--mute)" style={{ flexShrink: 0 }} />,
          onMenu: c ? (ev) => openMenu(ev, { kind: 'cat', id: c }) : undefined,
          onDrag: c ? (ev) => startDrag(ev, () => ({ ids: [], cat: c, label: F.cats[c].name })) : undefined,
        })}
        {open && todo.map((f) => row(f, depth, false))}
        {open && (c || done.length > 0 || (drag && !drag.cat)) && <>
          {head('done:' + key, tx('filing.done'), depth, { ...T, done: true, head: 'done' }, { n: done.length, icon: <IconCheck size={11} sw={2.4} style={{ flexShrink: 0 }} /> })}
          {!closed('done:' + key) && done.map((f) => row(f, depth + 1, true))}
        </>}
      </div>
    );
  };

  const catOptions = [
    { value: '', label: tx('filing.all') },
    ...(proj ? [proj] : names).flatMap((p) => catsShown(s, p).map((id) => ({ value: id, label: proj ? F.cats[id].name : `${p} / ${F.cats[id].name}` }))),
    { value: NEW, label: tx('filing.newCat') },
  ];

  const filesMenu = (m: Extract<Menu, { kind: 'files' }>): MenuItem[] => {
    const metas = m.fids.map((id) => F.files[id]?.done);
    const on = picked.includes(m.one.fid!);
    return [
      { key: 'select', label: tx(on ? 'filing.unselect' : 'filing.select') },
      metas.every(Boolean) ? { key: 'undone', label: tx('filing.markUndone') } : { key: 'done', label: tx('filing.markDone') },
      ...(m.fids.length === 1 ? [m.one.cloud ? { key: 'resetup', label: tx('cloud.resetup') } : { key: 'edit', label: tx('filing.editContent') }] : []),
      { key: 'settings', label: tx('filing.fileSettings') },
      ...(m.one.cloud ? [] : [{ key: 'delete', label: tx('nav.019'), danger: true }]),
    ];
  };
  const pick = (k: string) => {
    const m = menu!;
    setMenu(null);
    if (m.kind === 'files') {
      if (k === 'select') { const id = m.one.fid!; anchor.current = id; setSel(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]); }
      if (k === 'done' || k === 'undone') setDone(m.fids, k === 'done');
      if (k === 'resetup') { close(); cloudOps.resetup?.(m.fids[0]); }
      if (k === 'edit') dialog({ kind: 'edit', fid: m.fids[0] });
      if (k === 'settings') dialog({ kind: 'file', fids: m.fids });
      if (k === 'delete') setAskDel(m.fids);
    }
    if (m.kind === 'cat') {
      const p = F.cats[m.id]?.project;
      if (k === 'all') setSel(filesIn(s, p, m.id).map((f) => f.fid!));
      if (k === 'settings') dialog({ kind: 'cat', id: m.id });
      if (k === 'name' || k === 'time') sortCat(p, m.id, k);
      if (k === 'dissolve') dissolveCat(m.id);
    }
    if (m.kind === 'project') {
      if (k === 'settings') dialog({ kind: 'project', name: m.name });
      if (k === 'newCat') dialog({ kind: 'newCat', project: m.name });
    }
  };

  const small: React.CSSProperties = { height: 28, padding: '0 10px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 7, fontSize: fz(12), whiteSpace: 'nowrap' };
  return (
    <div className="pop" onClickCapture={(ev) => { if (suppress.current) { ev.stopPropagation(); ev.preventDefault(); suppress.current = false; } }}
      style={{ position: 'absolute', top: 42, right: 0, width: 'max(100%, 440px)', boxSizing: 'border-box', zIndex: 30 }}>
      <div style={{ display: 'flex', gap: 12, padding: '4px 4px 10px' }}>
        <PickBox label={tx('filing.project')} value={proj} gearLabel={tx('filing.projectSettings')} gearOff={!proj} onGear={() => dialog({ kind: 'project', name: proj })}
          options={[{ value: '', label: tx('filing.all') }, ...names.map((p) => ({ value: p, label: p })), { value: NEW, label: tx('picker.001') }]}
          onChange={(v) => { if (v === NEW) dialog({ kind: 'newProject' }); else setFilter({ project: v, cat: '' }); }} />
        <PickBox label={tx('filing.cat')} value={cat} gearLabel={tx('filing.catSettings')} gearOff={!cat} onGear={() => dialog({ kind: 'cat', id: cat })} options={catOptions}
          onChange={(v) => { if (v === NEW) dialog({ kind: 'newCat', project: proj || project.files[s.file]?.project || names[0] }); else setFilter({ project: proj, cat: v }); }} />
      </div>
      <div ref={list} role="listbox" aria-multiselectable="true" aria-label={tx('nav.006')} style={{ maxHeight: 'min(60vh, 520px)', overflowY: 'auto' }}>
        {groups.map(({ p, cats }) => {
          const inner = !!proj || !closed(p);
          return (
            <div key={p} role="group" aria-label={p}>
              {!proj && head(p, p, 0, { project: p, head: 'project' }, { onMenu: (ev) => openMenu(ev, { kind: 'project', name: p }) })}
              {inner && cats.map((c) => catGroup(p, c, cats.length === 1, proj ? 0 : 1))}
            </div>
          );
        })}
        {files.length > 0 && proj && !visible.length && !catsShown(s, proj).length && !files.some((f) => f.project === proj) && <div style={{ padding: '10px 12px', fontSize: fz(12), color: 'var(--mute)' }}>{tx('filing.empty')}</div>}
      </div>
      {/* 放在清單下面：選取時上面的檔案不會跳動 */}
      {picked.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 6px 2px' }}>
          <span role="status" style={{ flexGrow: 1, fontSize: fz(12), color: 'var(--accent2)' }}>{tx('filing.picked', { n: picked.length })}</span>
          <button type="button" className="btn btn-ghost" style={small} onClick={() => dialog({ kind: 'file', fids: inOrder(picked) })}>{tx('filing.fileSettings')}</button>
          <button type="button" className="btn btn-ghost" style={small} onClick={() => setSel([])}>{tx('filing.unselect')}</button>
        </div>
      )}
      {files.length > 0 && <div className="pop-sep" style={{ margin: '6px 4px' }} />}
      {s.cloudMode
        ? plugins.map((pl) => pl.FileMenu && <pl.FileMenu key={pl.id} close={close} />)
        : <>
          <button type="button" className="dd" style={item} onClick={() => s.set({ pasteOpen: true, fileMenuOpen: false })}><IconPaste size={14} />{tx('nav.012')}</button>
          <button type="button" className="dd" style={item} onClick={() => s.set({ importOpen: true, fileMenuOpen: false })}><IconPlus size={14} />{tx('nav.013')}</button>
        </>}
      {drag && (
        <div aria-hidden="true" style={{ position: 'fixed', left: drag.x + 12, top: drag.y + 8, zIndex: 65, pointerEvents: 'none', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '5px 10px', background: 'var(--pop)', border: '1px solid var(--accent)', borderRadius: 7, fontSize: fz(12), boxShadow: '0 6px 18px rgba(0,0,0,0.35)' }}>{drag.label}</div>
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label={menu.kind === 'files' ? tx('nav.022', { v1: shownName(F, menu.one) }) : menu.kind === 'cat' ? F.cats[menu.id]?.name ?? '' : menu.name}
          items={menu.kind === 'files' ? filesMenu(menu)
            : menu.kind === 'cat' ? [{ key: 'all', label: tx('filing.selectAll') }, { key: 'settings', label: tx('filing.catSettings') }, { key: 'name', label: tx('filing.sortName') }, { key: 'time', label: tx('filing.sortTime') }, { key: 'dissolve', label: tx('filing.dissolve') }]
            : [{ key: 'settings', label: tx('filing.projectSettings') }, { key: 'newCat', label: tx('filing.newCat') }]}
          onPick={pick} onClose={() => setMenu(null)} />
      )}
      {askDel && (
        <ConfirmDialog zIndex={60} title={tx('manage.009', { v1: askDel.length === 1 ? files.find((f) => f.fid === askDel[0])?.name ?? '' : tx('filing.nFiles', { n: askDel.length }) })} body={tx('manage.010')}
          choices={[{ label: tx('manage.007'), onClick: () => setAskDel(null) }, { label: tx('manage.011'), primary: true, onClick: () => {
            for (const id of askDel) { const i = useStore.getState().project!.files.findIndex((f) => f.fid === id); if (i >= 0) useStore.getState().deleteFile(i); }
            requestAutosave(); setAskDel(null); setSel([]);
          } }]} />
      )}
    </div>
  );
}
