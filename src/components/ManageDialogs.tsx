import { tx } from '../i18n';
import { moveDictTo } from '../state/filingOps';
import { cloudOps } from '../plugins/hooks';
import { DictSettings, NewDict } from './DictSettings';
import { FadeLabel } from './FilterPanel';
import { useScrollTabs } from './ScrollTabs';
import { NO_SPEAKER, defaultSheetName, fitsCell, freeSheetName, tooLongMsg } from '../model/names';
import { useEffect, useRef, useState } from 'react';
import { aiAllows, showToast, useStore, type MoveTarget } from '../state/store';
import { entryFits } from '../model/cellLimit';
import { requestAutosave, saveNow } from '../state/saver';
import { type Entry, type FileDoc, type Sheet } from '../model/types';
import { COLS, COLS_GRID, alignGrow, appendNote, checkColumns, deleteRowsAll, fitsRows, insertRowAll, newUid, pasteColumns, setRowAll, type Col, type Columns } from '../model/paste';
import { fz } from '../model/fonts';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu } from './ContextMenu';
import { PasteBox, PasteGrid, type BoxSel } from './PasteBox';
import { DictGear, SkipInsertButton } from './TermDialog';
import { RenameInput } from './RenameInput';
import { sheetNameError } from '../model/names';
import { NEW, ProjectPicker, nameError, picked } from './Pickers';
import { focusOnMount } from './windowDrag';
import { handleUndoKeys, useUndoable } from './useUndo';
import { IconChevD, IconFolder, IconGear, IconBook, IconPenEdit, IconPlus, IconTrash, IconWinClose } from './icons';

const closeBtn: React.CSSProperties = {
  width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)',
};
const ghostBtn: React.CSSProperties = {
  height: 32, display: 'flex', alignItems: 'center', gap: 6, padding: '0 12px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12.5),
};
const primaryBtn: React.CSSProperties = {
  height: 36, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600,
};
const actBtn: React.CSSProperties = {
  width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--mute)',
};

/** 結構的變動（新增、刪除、搬移）：字典照舊馬上存；檔案、專案的變動等手動儲存，先存進暫存復原 */
const commit = () => { requestAutosave(); };
/** 專案改名、刪除：資料夾會跟著改名或丟進資源回收筒，馬上正式存檔，資料夾和畫面才不會對不上 */
const commitNow = () => { void saveNow(); };

function Header({ id, title, onClose, extra }: { id: string; title: string; onClose(): void; extra?: React.ReactNode }) {
  return (
    <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
      <h2 id={id} style={{ margin: 0, fontSize: fz(15), fontWeight: 600 }}>{title}</h2>
      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        {extra}
        <button type="button" className="ib" aria-label={tx('manage.001')} onClick={onClose} style={closeBtn}><IconWinClose size={13} sw={1.4} /></button>
      </span>
    </div>
  );
}

/** 樹狀清單的一列：左邊縮排、圖示、名稱，右邊滑過才出現的操作鈕 */
function TreeRow({ depth, icon, label, extra, selected, open, onToggle, onClick, onMenu, actions, rename, onRename, onDrag }: {
  depth: number; icon?: React.ReactNode; label: string; extra?: string; selected?: boolean;
  open?: boolean; onToggle?(): void; onClick?(): void; onMenu?(ev: React.MouseEvent): void; actions?: React.ReactNode;
  /** 正在改名時顯示輸入框 */
  rename?: { error(name: string): string; onDone(name: string | null): void };
  /** 雙擊名稱改名 */
  onRename?(): void;
  onDrag?(ev: React.PointerEvent): void;
}) {
  if (rename) {
    return (
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: `0 6px 0 ${6 + depth * 28}px` }}>
        {!depth && <span style={{ width: 20, flexShrink: 0 }} />}
        <div style={{ flexGrow: 1, minWidth: 0 }}><NameInput initial={label} placeholder={tx('manage.002')} error={rename.error} onDone={rename.onDone} /></div>
      </div>
    );
  }
  return (
    <div className="tree-row dd" onPointerDown={onDrag} onContextMenu={onMenu ? (ev) => { ev.preventDefault(); onMenu(ev); } : undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 32, padding: `0 6px 0 ${6 + depth * 28}px`, borderRadius: 6, background: selected ? 'var(--sel)' : 'transparent' }}>
      {onToggle
        ? <button type="button" className="ib" aria-expanded={open} aria-label={(open ? tx('manage.003') : tx('manage.004')) + label} onClick={onToggle} style={{ ...actBtn, width: 20, height: 20 }}>
            <IconChevD size={11} sw={2.4} style={{ transform: `rotate(${open ? 0 : -90}deg)`, transition: 'transform 160ms' }} />
          </button>
        : depth ? null : <span style={{ width: 20, flexShrink: 0 }} />}
      {icon}
      <button type="button" onClick={onClick ?? onToggle} onDoubleClick={onRename}
        style={{ flexGrow: 1, minWidth: 0, height: 30, display: 'flex', alignItems: 'center', gap: 8, padding: 0, background: 'transparent', border: 0, color: 'var(--text)', textAlign: 'left', cursor: 'pointer' }}>
        {/* 名稱佔滿剩下的寬度，太長時滑鼠移上去跑馬燈；條數、雲端或本地貼齊右邊 */}
        <span style={{ fontSize: fz(13), flex: '1 1 0', minWidth: 0, display: 'flex' }}><FadeLabel text={label} /></span>
        {extra && <span className="tree-extra" style={{ flexShrink: 0, marginLeft: 'auto', fontSize: fz(11.5), color: 'var(--mute)' }}>{extra}</span>}
      </button>
      {actions && <span className="tree-act" style={{ gap: 2, flexShrink: 0 }}>{actions}</span>}
    </div>
  );
}

/** 新增專案、新字典的名稱輸入列 */
function NameInput({ initial = '', placeholder, error, onDone }: { initial?: string; placeholder: string; error(name: string): string; onDone(name: string | null): void }) {
  const [v, setV] = useState(initial);
  // 名稱沒改就不算錯
  const err = v.trim() === initial ? '' : error(v);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 6px' }}>
      <input className="field" ref={focusOnMount} value={v} placeholder={placeholder} aria-label={placeholder}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && v.trim() && !err) onDone(v.trim());
          if (e.key === 'Escape') { e.stopPropagation(); onDone(null); }
        }}
        onBlur={() => onDone(v.trim() && !err ? v.trim() : null)}
        style={{ height: 32 }} />
      {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
    </div>
  );
}

// ---- 更改專案 ----

/** 把字典移到別的專案 */
export function MoveProjectDialog() {
  const target = useStore((s) => s.moveTarget);
  return target ? <MoveForm target={target} /> : null;
}

function MoveForm({ target }: { target: MoveTarget }) {
  const project = useStore((s) => s.project)!;
  const { set } = useStore.getState();
  const from = target.project, name = target.name;
  const [sel, setSel] = useState(from);
  const [newName, setNewName] = useState('');
  const to = picked(sel, newName);
  const err = nameError('project', sel, newName, project.projects);
  const close = () => set({ moveTarget: null });
  const ok = () => {
    if (!to || err) return;
    close();
    if (to !== from) void moveDictTo(from, name, to).then(commit);
  };
  return (
    <div className="scrim" style={{ zIndex: 55 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-move-title" className="dialog" style={{ width: 400, boxShadow: '0 24px 64px rgba(0,0,0,0.45)' }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') ok(); }}>
        <Header id="verso-move-title" title={tx('manage.005', { name })} onClose={close} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '18px 20px' }}>
          <label htmlFor="verso-move-proj" style={{ fontSize: fz(12), color: 'var(--text2)' }}>{tx('manage.006')}</label>
          <ProjectPicker id="verso-move-proj" stack sel={sel} newName={newName} onSel={setSel} onNewName={setNewName} />
          {err && <span role="alert" style={{ fontSize: fz(12.5), color: 'var(--errtx)' }}>{err}</span>}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>
          <button type="button" className="btn btn-ghost" onClick={close} style={{ ...ghostBtn, height: 36, padding: '0 16px', fontSize: fz(13) }}>{tx('manage.007')}</button>
          <button type="button" className="btn btn-primary" disabled={!to || !!err} onClick={ok} style={primaryBtn}>{tx('manage.008')}</button>
        </div>
      </div>
    </div>
  );
}

// ---- 刪除確認 ----

type Pending =
  | { kind: 'project'; name: string }
  | { kind: 'file'; index: number }
  | { kind: 'dict'; project: string; name: string };

export function DeleteConfirm({ pending, onDone }: { pending: Pending; onDone(): void }) {
  const project = useStore((s) => s.project)!;
  const { deleteProject, deleteFile, deleteDict } = useStore.getState();
  const run = (fn: () => void) => {
    // 刪專案時 AI 還在工作：先問要不要停止
    if (pending.kind === 'project') { void aiAllows().then((ok) => { if (ok) { fn(); commitNow(); } onDone(); }); return; }
    fn(); commit(); onDone();
  };
  const cancel = { label: tx('manage.007'), onClick: onDone };
  if (pending.kind === 'file') {
    const f = project.files[pending.index];
    return <ConfirmDialog zIndex={58} title={tx('manage.009', { v1: f?.name ?? '' })} body={tx('manage.010')}
      choices={[cancel, { label: tx('manage.011'), primary: true, onClick: () => run(() => deleteFile(pending.index)) }]} />;
  }
  if (pending.kind === 'dict') {
    return <ConfirmDialog zIndex={58} title={tx('manage.012', { name: pending.name })} body={tx('manage.013')}
      choices={[cancel, { label: tx('manage.011'), primary: true, onClick: () => run(() => deleteDict(pending.project, pending.name)) }]} />;
  }
  const files = project.files.filter((f) => f.project === pending.name).length;
  const dicts = project.dicts.filter((d) => d.project === pending.name).length;
  const parts = [files && tx('manage.014', { files }), dicts && tx('manage.015', { dicts })].filter(Boolean).join(tx('common.sep'));
  if (!dicts) {
    return <ConfirmDialog zIndex={58} title={tx('manage.016', { name: pending.name })} body={parts ? tx('manage.017', { parts }) : undefined}
      choices={[cancel, { label: tx('manage.011'), primary: true, onClick: () => run(() => deleteProject(pending.name, false)) }]} />;
  }
  return <ConfirmDialog zIndex={58} title={tx('manage.016', { name: pending.name })}
    body={tx('manage.018', { parts })}
    choices={[
      cancel,
      { label: tx('manage.019'), danger: true, onClick: () => run(() => deleteProject(pending.name, false)) },
      { label: tx('manage.020'), primary: true, onClick: () => run(() => deleteProject(pending.name, true)) },
    ]} />;
}

// ---- 編輯檔案內容（本地檔案） ----

export function FileEditDialog({ fid }: { fid: string }) {
  const project = useStore((s) => s.project)!;
  const index = project.files.findIndex((f) => f.fid === fid);
  const file = project.files[index];
  const [dirty, setDirty] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  const leave = () => useStore.setState({ filingDialog: null });
  if (!file) return null;
  return (
    <div className="scrim" style={{ zIndex: 45 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-fe-title" className="dialog"
        style={{ width: 960, height: 680, maxWidth: 'calc(100% - 48px)', maxHeight: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>
        <Header id="verso-fe-title" title={tx('filing.editContent')} onClose={() => (dirty ? setAskLeave(true) : leave())} />
        <FileEditor file={file} index={index} onDirty={setDirty} onSaved={() => setDirty(false)} />
      </div>
      {askLeave && (
        <ConfirmDialog zIndex={58} title={tx('manage.030')} body={tx('manage.031')}
          choices={[{ label: tx('manage.007'), onClick: () => setAskLeave(false) }, { label: tx('manage.032'), danger: true, onClick: leave }]} />
      )}
    </div>
  );
}

// ---- 管理專案：右邊編輯檔案 ----

/** ids：這個頁簽原本每一列是哪個條目（照列的位置）；譯文欄清空再貼回、沒有自己的編號時用這個 */
type FileDraft = { name: string; cols: Columns; ids?: string[] }[];
const FILE_KEYS = COLS.map((c) => c.key);

/** 檔案轉成手動貼入那種分欄的樣子；譯文欄帶著條目編號，條目的資料跟著譯文走 */
function toDraft(f: FileDoc): FileDraft {
  return f.sheets.map((sh) => {
    const es = sh.entries;
    const col = (g: (e: Entry) => string): Col | null => (es.length ? { rows: es.map(g), extra: 0 } : null);
    return {
      name: sh.name,
      ids: es.map((e) => e.uid),
      // 備註欄一開始是空的：貼進來的備註接在條目原本的備註後面
      cols: { id: col((e) => e.id), speaker: col((e) => e.speaker), src: col((e) => e.src), tgt: es.length ? { rows: es.map((e) => e.tgt), extra: 0, ids: es.map((e) => e.uid) } : null, note: null },
    };
  });
}

/** 分欄轉回條目：譯文那一行原本屬於哪個條目，就沿用那個條目的標記、備註、修改紀錄 */
function fromDraft(f: FileDoc, draft: FileDraft): Sheet[] {
  const orig = new Map(f.sheets.flatMap((sh) => sh.entries).map((e) => [e.uid, e]));
  return draft.map((sh, si) => ({
    name: sh.name.trim() || defaultSheetName(si + 1),
    entries: (sh.cols.src?.rows ?? []).map((src, i): Entry => {
      const id = sh.cols.id?.rows[i] ?? '';
      const speaker = (sh.cols.speaker?.rows[i] ?? '').trim() || NO_SPEAKER;
      const tgt = sh.cols.tgt?.rows[i] ?? '';
      // 譯文欄帶著條目編號就照它（行移動過也跟得上）；譯文欄清空再貼回、沒有編號時，照列的位置沿用原本第 i 條
      const uid = sh.cols.tgt?.ids ? sh.cols.tgt.ids[i] : sh.ids?.[i];
      const base = uid ? orig.get(uid) : undefined;
      const note = sh.cols.note?.rows[i] ?? '';
      if (base) return { ...base, id, speaker, src, tgt, note: appendNote(base.note, note) };
      return { uid: newUid(), id, speaker, src, src0: src, tgt, tgt0: tgt, mark: '', pending: true, skipCheck: false, note: appendNote('', note), sugg: '' };
    }),
  }));
}

const isEmpty = (c: Columns) => FILE_KEYS.every((k) => !c[k]);

function FileEditor({ file, index, onDirty, onSaved }: { file: FileDoc; index: number; onDirty(d: boolean): void; onSaved(sheets: Sheet[]): void }) {
  const { setFileSheets } = useStore.getState();
  const [base, setBase] = useState(() => toDraft(file));
  const draft = useUndoable<FileDraft>(base);
  const [cur, setCur] = useState(0);
  const [selRow, setSelRow] = useState<{ key: string; sel: BoxSel } | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  // 頁簽列：滾輪左右捲動，放不下時兩邊淡出
  const tabsScroll = useScrollTabs();
  const [tabMenu, setTabMenu] = useState<{ i: number; x: number; y: number } | null>(null);
  const sheets = draft.value;
  const sheetIdx = Math.min(cur, sheets.length - 1);
  const sheet = sheets[sheetIdx];
  const dirty = JSON.stringify(sheets) !== JSON.stringify(base);
  useEffect(() => { onDirty(dirty); }, [dirty]);

  const patchSheet = (i: number, cols: Partial<Columns>) =>
    draft.commit(draft.current.current.map((sh, j) => (j === i ? { ...sh, cols: { ...sh.cols, ...cols } } : sh)));
  const results = sheets.map((sh) => (isEmpty(sh.cols) ? { ok: true, msg: '' } : checkColumns(sh.cols)));
  const bad = results.findIndex((r) => !r.ok);
  const error = bad < 0 ? '' : (sheets.length > 1 ? tx('common.sheetError', { name: sheets[bad].name, msg: results[bad].msg }) : results[bad].msg);
  const total = sheets.reduce((n, sh) => n + (sh.cols.src?.rows.length ?? 0), 0);
  const tailRows = Math.max(0, ...FILE_KEYS.map((k) => sheet.cols[k]?.rows.length ?? 0)) + 1;

  const save = () => {
    if (error) return;
    const next = fromDraft(file, draft.current.current);
    // 備註合併之類會讓格子變長：超過 Excel 一格的上限就不存
    for (const sh of next) {
      const bad = sh.entries.findIndex((e) => !entryFits(e));
      if (bad >= 0) { showToast(tx('manage.tooLong', { sheet: sh.name, n: bad + 1 })); return; }
    }
    setFileSheets(index, next);
    commit();
    const d = toDraft({ ...file, sheets: next });
    setBase(d); draft.reset(d); setSelRow(null);
    onSaved(next);
  };
  const addSheet = () => { draft.commit([...sheets, { name: freeSheetName(sheets.map((x) => x.name)), cols: { id: null, speaker: null, src: null, tgt: null, note: null } }]); setCur(sheets.length); };
  const tabAct = (k: string, i: number) => {
    setTabMenu(null);
    if (k === 'rename') setRenaming(i);
    if (k === 'delete' && sheets.length > 1) { draft.commit(sheets.filter((_, j) => j !== i)); setCur(Math.max(0, Math.min(cur, sheets.length - 2))); setSelRow(null); }
  };

  return (
    <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      onKeyDown={(ev) => handleUndoKeys(ev, () => { if (draft.undo()) setSelRow(null); }, () => { if (draft.redo()) setSelRow(null); })}>
      <div style={{ flexShrink: 0, padding: '14px 20px 0', fontSize: fz(13), color: 'var(--text2)' }}>{file.project} / <span style={{ color: 'var(--text)', fontWeight: 600 }}>{file.name}</span></div>
      <div role="tablist" aria-label={tx('manage.036')} className="no-scrollbar" ref={tabsScroll.ref} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4, padding: '10px 20px 0', overflowX: 'auto', borderBottom: '1px solid var(--line)', ...tabsScroll.style }}>
        {sheets.map((sh, i) => (
          renaming === i
            ? <RenameInput key={i} initial={sh.name} label={tx('manage.037')} style={{ height: 30, width: 140 }}
                validate={(v) => sheetNameError(v, sheets.filter((_, j) => j !== i).map((x) => x.name))}
                onDone={(v) => { setRenaming(null); if (v) draft.commit(sheets.map((x, j) => (j === i ? { ...x, name: v } : x))); }} />
            : <button key={i} type="button" role="tab" aria-selected={i === sheetIdx} className={'tb' + (i === sheetIdx ? ' on' : '')}
                onClick={() => { setCur(i); setSelRow(null); }} onDoubleClick={() => setRenaming(i)}
                onContextMenu={(e) => { e.preventDefault(); setCur(i); setTabMenu({ i, x: e.clientX, y: e.clientY }); }}
                style={{
                  height: 32, padding: '0 12px', background: 'transparent', border: 0, borderBottom: `2px solid ${i === sheetIdx ? 'var(--accent)' : 'transparent'}`,
                  color: i === sheetIdx ? 'var(--text)' : 'var(--text2)', fontSize: fz(12.5), whiteSpace: 'nowrap', flexShrink: 0,
                }}>{sh.name || defaultSheetName(i + 1)}</button>
        ))}
        <button type="button" className="ib" aria-label={tx('manage.038')} title={tx('manage.038')} onClick={addSheet} style={{ ...actBtn, color: 'var(--text2)' }}><IconPlus size={13} sw={2.2} /></button>
      </div>
      <PasteGrid key={sheetIdx} columns={COLS_GRID} atBottom style={{ flexGrow: 1, margin: '12px 0', padding: '0 20px' }}>
        {COLS.map((c) => (
          // 各欄都補到一樣長、結尾多一行空白（可以直接接著打）；一起捲動，打開時在最下面
          <PasteBox key={sheetIdx + c.key} label={c.label} required={c.key === 'src'} col={sheet.cols[c.key]} fontSlot={c.key === 'id' || c.key === 'speaker' ? c.key : undefined}
            minRows={tailRows}
            onPaste={(values, start) => patchSheet(sheetIdx, pasteColumns(FILE_KEYS, c.key, values, draft.current.current[sheetIdx].cols, start))}
            onChange={(col) => patchSheet(sheetIdx, alignGrow(draft.current.current[sheetIdx].cols, c.key, col))}
            selected={selRow?.key === c.key ? selRow.sel : null}
            onSelect={(sel) => setSelRow(sel === null ? null : { key: c.key, sel })} />
        ))}
      </PasteGrid>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>
        <span role="alert" style={{ fontSize: fz(12.5), color: error ? 'var(--errtx)' : 'var(--mute)' }}>{error || tx('manage.039', { total })}</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={() => { draft.reset(base); setSelRow(null); }}
            style={{ ...ghostBtn, height: 36, padding: '0 16px', fontSize: fz(13), opacity: dirty ? 1 : 0.5 }}>{tx('manage.040')}</button>
          <button type="button" className="btn btn-primary" disabled={!dirty || !!error} onClick={save} style={primaryBtn}>{dirty ? tx('manage.041') : tx('save.010')}</button>
        </div>
      </div>
      {tabMenu && (
        <ContextMenu x={tabMenu.x} y={tabMenu.y} label={tx('manage.042', { v1: sheets[tabMenu.i]?.name ?? '' })}
          items={[{ key: 'rename', label: tx('manage.021') }, { key: 'delete', label: tx('manage.011'), danger: true, disabled: sheets.length <= 1 }]}
          onPick={(k) => tabAct(k, tabMenu.i)} onClose={() => setTabMenu(null)} />
      )}
    </div>
  );
}

// ---- 管理字典 ----

export function ManageDictsDialog() {
  const open = useStore((s) => s.manageDictsOpen);
  return open ? <ManageDicts /> : null;
}

type EditCols = { term: Col | null; en: Col | null; note: Col | null };
const EDIT_KEYS: (keyof EditCols)[] = ['term', 'en', 'note'];
const EDIT_LABELS: Record<keyof EditCols, string> = { get term() { return tx('manage.043'); }, get en() { return tx('manage.044'); }, get note() { return tx('manage.045'); } };

function ManageDicts() {
  const project = useStore((s) => s.project)!;
  const { set, setDictTerms } = useStore.getState();
  const [closed, setClosed] = useState<string[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; project: string; name: string } | null>(null);
  const [cur, setCur] = useState<{ project: string; name: string } | null>(null);
  const [askLeave, setAskLeave] = useState<(() => void) | null>(null);
  const [renaming, setRenaming] = useState<{ project: string; name: string } | null>(null);
  const [gear, setGear] = useState<{ project: string; name: string } | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; name: string; to: string } | null>(null);
  const dragged = useRef(false);
  const { renameDict } = useStore.getState();
  const cols = useUndoable<EditCols>({ term: null, en: null, note: null });
  const [selRow, setSelRow] = useState<{ key: string; sel: BoxSel } | null>(null);
  const toggle = (p: string) => setClosed(closed.includes(p) ? closed.filter((x) => x !== p) : [...closed, p]);

  // 目前字典的詞條轉成三欄
  const load = (c: { project: string; name: string } | null) => {
    const terms = c ? useStore.getState().project!.glossary.filter((g) => g.proj === c.project && g.dict === c.name) : [];
    const col = (f: (t: (typeof terms)[number]) => string): Col | null => (terms.length ? { rows: terms.map(f), extra: 0 } : null);
    return { term: col((t) => t.term), en: col((t) => t.en), note: col((t) => t.note) };
  };
  const [base, setBase] = useState<EditCols>(() => load(null));
  // 結尾的空白行不算修改
  const filled = (c: Col | null) => { const r = c?.rows ?? []; let n = r.length; while (n && !r[n - 1].trim()) n--; return r.slice(0, n); };
  const same = (a: Col | null, b: Col | null) => JSON.stringify(filled(a)) === JSON.stringify(filled(b));
  const dirty = !!cur && EDIT_KEYS.some((k) => !same(cols.value[k], base[k]));
  // 字典被刪掉或搬走時取消選取
  const exists = !!cur && project.dicts.some((d) => d.project === cur.project && d.name === cur.name);
  useEffect(() => { if (cur && !exists) { setCur(null); cols.reset(load(null)); setBase(load(null)); } }, [exists]);

  const guard = (fn: () => void) => { if (dirty) setAskLeave(() => fn); else fn(); };
  const open = (c: { project: string; name: string }) => guard(() => {
    const show = () => { const v = load(c); setCur(c); setBase(v); cols.reset(v); setSelRow(null); };
    // 沒啟用的雲端字典還沒讀內容：讀完才打開，免得看起來是空的
    const d = useStore.getState().project!.dicts.find((x) => x.project === c.project && x.name === c.name);
    if (d?.cloud && d.unloaded && d.cloud.gid >= 0) { void cloudOps.loadDict?.(d).then(() => { if (!useStore.getState().project!.dicts.find((x) => x.project === c.project && x.name === c.name)?.unloaded) show(); }); return; }
    show();
  });
  // 搬到別的專案：正在編輯的那本跟著換過去
  const move = (from: { project: string; name: string }, to: string) => guard(() => {
    void moveDictTo(from.project, from.name, to).then((name) => {
      if (name === null) return;
      commit();
      setGear((g) => (g ? { project: to, name } : g));
      if (cur?.project === from.project && cur.name === from.name) { const c = { project: to, name }; const v = load(c); setCur(c); setBase(v); cols.reset(v); }
      setClosed((l) => l.filter((x) => x !== to));
      showToast(tx('filing.movedToast', { name, to }));
    });
  });
  const rename = (from: { project: string; name: string }, n: string) => {
    renameDict(from.project, from.name, n);
    // 正在編輯的字典改名後繼續編輯，未存的修改保留
    if (cur?.project === from.project && cur.name === from.name) setCur({ project: from.project, name: n });
    commit();
  };
  // 拖動字典到別的專案
  const onDrag = (ev: React.PointerEvent, d: { project: string; name: string }) => {
    if (ev.button !== 0) return;
    const x0 = ev.clientX, y0 = ev.clientY;
    let on = false, to = '';
    const mv = (e: PointerEvent) => {
      if (!on && Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
      on = true;
      to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-proj]')?.dataset.proj ?? '';
      if (to === d.project) to = '';
      setDrag({ x: e.clientX, y: e.clientY, name: d.name, to });
    };
    const end = (ok: boolean) => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', no); window.removeEventListener('keydown', key, true);
      if (on) { dragged.current = true; setTimeout(() => { dragged.current = false; }, 0); }
      setDrag(null);
      if (ok && on && to) move(d, to);
    };
    const up = () => end(true), no = () => end(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && on) { e.preventDefault(); e.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', no); window.addEventListener('keydown', key, true);
  };
  const close = () => guard(() => set({ manageDictsOpen: false }));
  const gearDict = gear && project.dicts.find((d) => d.project === gear.project && d.name === gear.name);

  const { term, en, note } = cols.value;
  const n = term?.rows.length ?? 0;
  const dictTail = Math.max(0, ...EDIT_KEYS.map((k) => cols.value[k]?.rows.length ?? 0)) + 1;
  let error = '';
  if (en && !fitsRows(en, n)) error = tx('manage.046', { n, length: en.rows.length });
  else if (note && note.rows.length > n) error = tx('manage.047', { v1: note.rows.length - n });
  const save = () => {
    if (!cur || error) return;
    const rows = (term?.rows ?? []).map((t, i) => ({ term: t, en: en?.rows[i] ?? '', note: note?.rows[i] ?? '' }))
      .filter((r) => r.term.trim() && r.en.trim());
    // 超過 Excel 一格的上限（32767 字）存不進去：不存
    if (rows.some((r) => ![r.term, r.en, r.note].every(fitsCell))) { showToast(tooLongMsg()); return; }
    setDictTerms(cur.project, cur.name, rows);
    commit();
    const v = { term: rows.length ? { rows: rows.map((r) => r.term), extra: 0 } : null, en: rows.length ? { rows: rows.map((r) => r.en), extra: 0 } : null, note: rows.length ? { rows: rows.map((r) => r.note), extra: 0 } : null };
    setBase(v); cols.reset(v);
  };
  const spread = (from: keyof EditCols, values: string[][], start?: number) =>
    cols.commit({ ...cols.current.current, ...pasteColumns(EDIT_KEYS, from, values, cols.current.current, start) });
  // 同一列的原文、譯文、備註是同一條：刪除、插入都整列一起
  const rowOps = {
    remove: (rows: number[]) => cols.commit(deleteRowsAll(cols.current.current, rows)),
    insert: (after: number) => cols.commit(insertRowAll(cols.current.current, after)),
  };
  /** 右鍵「編輯」：打開編輯詞條的視窗；改的是這裡還沒儲存的內容，換到別本字典才直接搬過去 */
  const editRow = (i: number) => {
    if (!cur) return;
    const at = cols.current.current;
    const from = cur;
    set({ termDraft: { id: null, term: at.term?.rows[i] ?? '', en: at.en?.rows[i] ?? '', note: at.note?.rows[i] ?? '', proj: from.project, dict: from.name, local: {
      save: (d) => {
        if (d.proj === from.project && d.dict === from.name) { cols.commit(setRowAll(cols.current.current, i, { term: d.term, en: d.en, note: d.note })); return; }
        useStore.getState().addTerms(d.proj, d.dict, [[d.term, d.en, d.note]]);
        rowOps.remove([i]);
        commit();
      },
      remove: () => rowOps.remove([i]),
    } } });
  };
  // 清除這本字典裡重複的詞條（原文、譯文、備註都一樣），留第一筆；跟其他修改一樣按儲存才生效，可以 Ctrl+Z
  const dedupe = () => {
    const c = cols.current.current;
    const rows = c.term?.rows ?? [];
    const seen = new Set<string>();
    const keep: number[] = [];
    rows.forEach((t, i) => {
      const k = JSON.stringify([t, c.en?.rows[i] ?? '', c.note?.rows[i] ?? '']);
      if (!seen.has(k)) { seen.add(k); keep.push(i); }
    });
    const n = rows.length - keep.length;
    useStore.setState((st) => ({ toast: { text: n ? tx('manage.048', { n }) : tx('manage.049'), k: (st.toast?.k ?? 0) + 1 } }));
    if (!n) return;
    const pick = (col: Col | null): Col | null => (col ? { ...col, rows: keep.map((i) => col.rows[i] ?? ''), extra: 0 } : null);
    cols.commit({ term: pick(c.term), en: pick(c.en), note: pick(c.note) });
    setSelRow(null);
  };

  return (
    <div className="scrim" style={{ zIndex: 45 }}
      onKeyDown={(ev) => handleUndoKeys(ev, () => { if (cols.undo()) setSelRow(null); }, () => { if (cols.redo()) setSelRow(null); })}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-md-title" className="dialog"
        style={{ width: 960, height: 640, maxWidth: 'calc(100% - 48px)', maxHeight: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>
        <Header id="verso-md-title" title={tx('manage.050')} onClose={close} extra={<DictGear />} />
        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex' }}>
          <div style={{ width: 280, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--line)' }}>
            <div onClickCapture={(ev) => { if (dragged.current) { ev.stopPropagation(); ev.preventDefault(); } }} style={{ flexGrow: 1, minHeight: 0, overflowY: 'auto', padding: '10px 10px 14px', userSelect: 'none' }}>
              {project.projects.map((p) => {
                const isOpen = !closed.includes(p);
                const dicts = project.dicts.filter((d) => d.project === p);
                return (
                  <div key={p} data-proj={p} style={{ borderRadius: 8, ...(drag?.to === p ? { background: 'var(--acc-soft2)', boxShadow: 'inset 0 0 0 1px var(--accent)' } : {}) }}>
                    <TreeRow depth={0} label={p} open={isOpen} onToggle={() => toggle(p)} icon={<IconFolder size={14} stroke="var(--mute)" />}
                      actions={<button type="button" className="ib" title={tx('manage.051')} aria-label={tx('manage.052', { p })} style={actBtn}
                        onClick={() => { setAdding(p); setClosed(closed.filter((x) => x !== p)); }}><IconPlus size={13} sw={2.2} /></button>} />
                    {isOpen && <>
                      {dicts.map((d) => {
                        const count = project.glossary.filter((g) => g.proj === p && g.dict === d.name).length;
                        return (
                          <TreeRow key={d.name} depth={1} label={d.name} extra={useStore.getState().cloudMode ? `${d.cloud && d.unloaded ? '—' : count} · ${d.cloud ? tx('dict.cloud') : tx('dict.local')}` : String(count)} icon={<IconBook size={13} stroke="var(--mute)" />}
                            selected={cur?.project === p && cur.name === d.name} onClick={() => open({ project: p, name: d.name })}
                            onRename={() => setRenaming({ project: p, name: d.name })}
                            rename={renaming?.project === p && renaming.name === d.name ? {
                              error: (v) => nameError('dict', NEW, v, dicts.filter((x) => x.name !== d.name).map((x) => x.name)),
                              onDone: (n) => {
                                setRenaming(null);
                                if (!n || n === d.name) return;
                                rename({ project: p, name: d.name }, n);
                              },
                            } : undefined}
                            onMenu={(ev) => setMenu({ x: ev.clientX, y: ev.clientY, project: p, name: d.name })}
                            onDrag={(ev) => onDrag(ev, { project: p, name: d.name })}
                            actions={<>
                              <button type="button" className="ib" title={tx('manage.021')} aria-label={tx('manage.021')} style={actBtn}
                                onClick={() => setRenaming({ project: p, name: d.name })}><IconPenEdit size={13} sw={2.2} /></button>
                              <button type="button" className="ib" title={tx('dict.settings')} aria-label={tx('dict.settings')} style={actBtn}
                                onClick={() => setGear({ project: p, name: d.name })}><IconGear size={13} /></button>
                              <button type="button" className="ib" title={tx('manage.011')} aria-label={tx('manage.054')} style={actBtn}
                                onClick={() => setPending({ kind: 'dict', project: p, name: d.name })}><IconTrash size={13} /></button>
                            </>} />
                        );
                      })}
                    </>}
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            {!cur
              ? <div className="empty" style={{ margin: 20, flexGrow: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{tx('manage.055')}</div>
              : <>
                <div style={{ padding: '14px 20px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: fz(13), color: 'var(--text2)' }}><span>{cur.project} / <span style={{ color: 'var(--text)', fontWeight: 600 }}>{cur.name}</span></span><SkipInsertButton /></div>
                <PasteGrid key={cur.project + '/' + cur.name} columns="1fr 1fr 1fr" atBottom style={{ flexGrow: 1, margin: '12px 0', padding: '0 20px' }}>
                  {EDIT_KEYS.map((k) => (
                    // 各欄補到一樣長、結尾多一行空白；一起捲動，打開時在最下面
                    <PasteBox key={cur.project + '/' + cur.name + k} label={EDIT_LABELS[k]} col={cols.value[k]} minRows={dictTail}
                      skip={k === 'term' ? 'src' : k === 'en' ? 'tgt' : undefined} skipSrc={k === 'en' ? cols.value.term : undefined}
                      rowOps={rowOps} onEditRow={editRow}
                      onChange={(c) => cols.commit({ ...cols.current.current, ...alignGrow(cols.current.current, k, c) })} onPaste={(v, st) => spread(k, v, st)}
                      selected={selRow?.key === k ? selRow.sel : null} onSelect={(sel) => setSelRow(sel === null ? null : { key: k, sel })} />
                  ))}
                </PasteGrid>
                <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span role="alert" style={{ fontSize: fz(12.5), color: error ? 'var(--errtx)' : 'var(--mute)' }}>{error || tx('manage.056', { n })}</span>
                    {n > 0 && (
                      <button type="button" className="btn btn-ghost" disabled={!!error} onClick={dedupe} title={tx('manage.057')}
                        style={{ ...ghostBtn, height: 28, padding: '0 10px', fontSize: fz(12), opacity: error ? 0.5 : 1 }}>{tx('manage.058')}</button>
                    )}
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={() => { cols.reset(base); setSelRow(null); }}
                      style={{ ...ghostBtn, height: 36, padding: '0 16px', fontSize: fz(13), opacity: dirty ? 1 : 0.5 }}>{tx('manage.040')}</button>
                    <button type="button" className="btn btn-primary" disabled={!dirty || !!error} onClick={save} style={primaryBtn}>{dirty ? tx('manage.041') : tx('save.010')}</button>
                  </div>
                </div>
              </>}
          </div>
        </div>
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label={tx('manage.059', { name: menu.name })}
          items={[{ key: 'rename', label: tx('manage.021') }, { key: 'settings', label: tx('dict.settings') }, { key: 'delete', label: tx('manage.011'), danger: true }]}
          onClose={() => setMenu(null)}
          onPick={(k) => {
            const m = menu;
            setMenu(null);
            if (k === 'rename') setRenaming({ project: m.project, name: m.name });
            if (k === 'settings') setGear({ project: m.project, name: m.name });
            if (k === 'delete') setPending({ kind: 'dict', project: m.project, name: m.name });
          }} />
      )}
      {adding && <NewDict project={adding} onClose={() => setAdding(null)} onDone={(name) => { const p = adding; setAdding(null); commit(); open({ project: p, name }); }} />}
      {gearDict && <DictSettings key={gearDict.project + '/' + gearDict.name} dict={gearDict} onClose={() => setGear(null)}
        onRename={(n) => { const g = gear!; rename(g, n); setGear({ ...g, name: n }); }} onMove={(to) => move(gear!, to)}
        onDelete={() => { setPending({ kind: 'dict', ...gear! }); setGear(null); }} />}
      {drag && <div aria-hidden="true" style={{ position: 'fixed', left: drag.x + 12, top: drag.y + 8, zIndex: 65, pointerEvents: 'none', padding: '5px 10px', background: 'var(--pop)', border: '1px solid var(--accent)', borderRadius: 7, fontSize: fz(12), boxShadow: '0 6px 18px rgba(0,0,0,0.35)' }}>{drag.name}</div>}
      {pending && <DeleteConfirm pending={pending} onDone={() => setPending(null)} />}
      {askLeave && (
        <ConfirmDialog zIndex={58} title={tx('manage.030')} body={tx('manage.060')}
          choices={[
            { label: tx('manage.007'), onClick: () => setAskLeave(null) },
            { label: tx('manage.032'), danger: true, onClick: () => { const fn = askLeave; setAskLeave(null); cols.reset(base); fn(); } },
          ]} />
      )}
    </div>
  );
}
