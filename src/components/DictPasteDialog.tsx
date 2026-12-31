import { tx } from '../i18n';
import { useEffect, useState } from 'react';
import { enableOnlyIn, scopeCats } from '../state/filingOps';
import { ScopePick } from './DictSettings';
import { currentProjectOf, termTarget, useStore } from '../state/store';
import { DictPicker, NEW, ProjectPicker, firstDict, nameError, picked } from './Pickers';
import { PasteBox, PasteGrid, type BoxSel } from './PasteBox';
import { handleUndoKeys, useUndoable } from './useUndo';
import { alignGrow, deleteRowsAll, fitsRows, insertRowAll, pasteColumns, setRowAll, type Col } from '../model/paste';
import { IconWinClose } from './icons';
import { DictGear, SkipInsertButton } from './TermDialog';
import { fz } from '../model/fonts';

/** 貼入字典：原文、譯文兩欄，建立新字典或加進現有字典 */
export function DictPasteDialog() {
  const open = useStore((s) => s.dictPasteOpen);
  const dicts = useStore((s) => s.project!.dicts);
  const projects = useStore((s) => s.project!.projects);
  const { set, addTerms } = useStore.getState();
  const [projSel, setProjSel] = useState('');
  const [newProj, setNewProj] = useState('');
  const [target, setTarget] = useState(NEW);
  const [newName, setNewName] = useState('');
  // 新字典在哪裡啟用：空的是整個專案，不然是分類
  const [scope, setScope] = useState('');
  // 原文、譯文兩欄的內容可以復原
  const cols = useUndoable<{ src: Col | null; tgt: Col | null; note: Col | null }>({ src: null, tgt: null, note: null });
  const { src, tgt, note } = cols.value;
  // 在方框裡改長了一欄：其他欄補空白行，三欄一樣長
  const setCol = (k: 'src' | 'tgt' | 'note') => (c: Col | null) => cols.commit({ ...cols.current.current, ...alignGrow(cols.current.current, k, c) });
  const setSrc = setCol('src'), setTgt = setCol('tgt'), setNote = setCol('note');
  // 最後永遠留一行空白（沒貼時 20 行）
  const tailRows = Math.max(20, Math.max(src?.rows.length ?? 0, tgt?.rows.length ?? 0, note?.rows.length ?? 0) + 1);
  const [selRow, setSelRow] = useState<{ key: string; sel: BoxSel } | null>(null);

  useEffect(() => {
    if (open) {
      // 專案、字典：這個專案上次加的字典（還在的話），不然是這個專案的第一本
      const st = useStore.getState();
      const t = termTarget(st);
      const p = t.dict ? t.proj : currentProjectOf(st);
      setProjSel(p); setNewProj(''); setScope(''); setTarget(t.dict && t.proj === p ? t.dict : firstDict(p)); setNewName('');
      // 從條目欄右鍵加進字典：原文、譯文先填好
      const init = st.dictPasteInit;
      cols.reset(init ? { src: { rows: init.src, extra: 0 }, tgt: { rows: init.tgt, extra: 0 }, note: null } : { src: null, tgt: null, note: null }); setSelRow(null); }
  }, [open]);

  if (!open) return null;

  // 一次貼好幾欄到原文時，譯文、備註一起填上
  const spread = (from: 'src' | 'tgt' | 'note', values: string[][], start?: number) => {
    const out = pasteColumns(['src', 'tgt', 'note'], from, values, cols.current.current, start);
    cols.commit({ ...cols.current.current, ...out });
  };

  // 同一列的原文、譯文、備註是同一條：刪除、插入都整列一起；右鍵「編輯」打開編輯詞條的視窗
  const rowOps = {
    remove: (rows: number[]) => cols.commit(deleteRowsAll(cols.current.current, rows)),
    insert: (after: number) => cols.commit(insertRowAll(cols.current.current, after)),
  };
  const editRow = (i: number) => {
    const at = cols.current.current;
    set({ termDraft: { id: null, term: at.src?.rows[i] ?? '', en: at.tgt?.rows[i] ?? '', note: at.note?.rows[i] ?? '', proj: '', dict: '', local: {
      fixed: true, remove: () => rowOps.remove([i]),
      save: (d) => cols.commit(setRowAll(cols.current.current, i, { src: d.term, tgt: d.en, note: d.note })),
    } } });
  };

  const projName = picked(projSel, newProj);
  const dictName = picked(target, newName);
  const pickProject = (v: string) => { setProjSel(v); setScope(''); setTarget(v === NEW ? NEW : firstDict(v)); };
  const sn = src?.rows.length ?? 0;
  let error = nameError('project', projSel, newProj, projects)
    || nameError('dict', target, newName, dicts.filter((d) => d.project === projName).map((d) => d.name));
  if (!error && src && tgt && !fitsRows(tgt, sn)) error = tx('dictpaste.001', { sn, length: tgt.rows.length });
  // 原文或譯文空白的行略過（備註可以空白）
  const pairs: [string, string, string][] = src && tgt && !error
    ? src.rows.map((s, i): [string, string, string] => [s, tgt.rows[i] ?? '', note?.rows[i] ?? '']).filter(([a, b]) => a.trim() && b.trim())
    : [];
  // 什麼都沒貼：建立空的字典（之後自己加詞條）；貼了但沒有完整的一行就不能存
  const blank = !src?.rows.some((x) => x.trim()) && !tgt?.rows.some((x) => x.trim()) && !note?.rows.some((x) => x.trim());
  const canSave = !error && !!projName && !!dictName && (pairs.length > 0 || blank);

  return (
    <div className="scrim" style={{ zIndex: 45 }}
      onKeyDown={(ev) => handleUndoKeys(ev, () => { if (cols.undo()) setSelRow(null); }, () => { if (cols.redo()) setSelRow(null); })}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-dict-paste-title" className="dialog"
        style={{ width: 840, height: 560, maxWidth: 'calc(100% - 48px)', maxHeight: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>
        <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 id="verso-dict-paste-title" style={{ margin: 0, fontSize: fz(15), fontWeight: 600 }}>{tx('dictpaste.002')}</h2>
          <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <DictGear />
          <button type="button" className="ib" aria-label={tx('dictpaste.003')} onClick={() => set({ dictPasteOpen: false, dictPasteInit: null })}
            style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}>
            <IconWinClose size={13} sw={1.4} />
          </button>
          </span>
        </div>

        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 14, padding: '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <label htmlFor="verso-dict-proj" style={{ width: 28, fontSize: fz(12), color: 'var(--text2)', flexShrink: 0 }}>{tx('dictpaste.004')}</label>
            <ProjectPicker id="verso-dict-proj" sel={projSel} newName={newProj} onSel={pickProject} onNewName={setNewProj} width={180} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <label htmlFor="verso-dict-target" style={{ width: 28, fontSize: fz(12), color: 'var(--text2)', flexShrink: 0 }}>{tx('dictpaste.005')}</label>
            <DictPicker id="verso-dict-target" focus={projSel !== NEW} project={projName} sel={target} newName={newName} onSel={setTarget} onNewName={setNewName} width={180} />
            {target === NEW && projSel !== NEW && scopeCats(projName).length > 0 && <>
              <label htmlFor="verso-dict-scope" style={{ fontSize: fz(12), color: 'var(--text2)', flexShrink: 0 }}>{tx('dict.enableIn')}</label>
              <ScopePick id="verso-dict-scope" project={projName} value={scope} onChange={setScope} width={170} />
            </>}
            <span style={{ flexGrow: 1 }} />
            <SkipInsertButton />
          </div>
          <PasteGrid columns="1fr 1fr 1fr" style={{ flexGrow: 1 }}>
            <PasteBox label={tx('dictpaste.006')} col={src} skip="src" minRows={tailRows} rowOps={rowOps} onEditRow={editRow} onChange={setSrc} onPaste={(v, st) => spread('src', v, st)}
              selected={selRow?.key === 'src' ? selRow.sel : null} onSelect={(sel) => setSelRow(sel === null ? null : { key: 'src', sel })} />
            <PasteBox label={tx('dictpaste.007')} col={tgt} skip="tgt" skipSrc={src} minRows={tailRows} rowOps={rowOps} onEditRow={editRow} onChange={setTgt} onPaste={(v, st) => spread('tgt', v, st)}
              selected={selRow?.key === 'tgt' ? selRow.sel : null} onSelect={(sel) => setSelRow(sel === null ? null : { key: 'tgt', sel })} />
            <PasteBox label={tx('pastecol.004')} col={note} minRows={tailRows} rowOps={rowOps} onEditRow={editRow} onChange={setNote} onPaste={(v, st) => spread('note', v, st)}
              selected={selRow?.key === 'note' ? selRow.sel : null} onSelect={(sel) => setSelRow(sel === null ? null : { key: 'note', sel })} />
          </PasteGrid>
        </div>

        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>
          <span role="alert" style={{ fontSize: fz(12.5), color: error ? 'var(--errtx)' : 'var(--mute)' }}>
            {error || (pairs.length ? tx('dictpaste.008', { length: pairs.length }) : '')}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => set({ dictPasteOpen: false, dictPasteInit: null })}
              style={{ height: 36, padding: '0 16px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(13) }}>{tx('dictpaste.009')}</button>
            <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => { addTerms(projName, dictName, pairs); if (target === NEW && scope) enableOnlyIn(scope, projName, dictName); }}
              style={{ height: 36, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 }}>{tx('dictpaste.010')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
