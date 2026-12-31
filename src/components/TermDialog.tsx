import { SkipField, lastSkipField, type SkipFieldHandle } from './SkipField';
import { srcBoxes } from '../model/skipTerm';
import { tx } from '../i18n';
import { MAX_CELL_CHARS, fitsCell } from '../model/names';
import { useRef, useState } from 'react';
import { useStore, type TermDraft } from '../state/store';
import { DictPicker, NEW, ProjectPicker, firstDict, nameError, picked } from './Pickers';
import { IconGear, IconTrash, IconWinClose } from './icons';
import { fz } from '../model/fonts';

const labelS: React.CSSProperties = { fontSize: fz(12), color: 'var(--text2)' };
const col: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 };
// 高度上限寫在 .term-box：視窗改過大小後跟著視窗變高
const termBox: React.CSSProperties = { minHeight: 84 };
const two: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 };

export function TermDialog() {
  const d = useStore((s) => s.termDraft);
  // 每次打開都重新建立表單，下拉選單從詞條目前的專案、字典開始
  return d ? <TermForm init={d} /> : null;
}

function TermForm({ init }: { init: TermDraft }) {
  const project = useStore((s) => s.project)!;
  const { set, saveTerm, deleteTerm } = useStore.getState();
  const [d, setD] = useState(init);
  const [projSel, setProjSel] = useState(project.projects.includes(init.proj) ? init.proj : NEW);
  const [newProj, setNewProj] = useState(project.projects.includes(init.proj) ? '' : init.proj);
  const hasDict = project.dicts.some((x) => x.project === init.proj && x.name === init.dict);
  const [dictSel, setDictSel] = useState(hasDict ? init.dict : init.dict ? NEW : firstDict(init.proj));
  const [newDict, setNewDict] = useState(hasDict ? '' : init.dict);

  const patch = (p: Partial<TermDraft>) => setD((x) => ({ ...x, ...p }));
  const srcRef = useRef<SkipFieldHandle>(null), tgtRef = useRef<SkipFieldHandle>(null);
  const close = () => set({ termDraft: null });
  const projName = picked(projSel, newProj);
  const dictName = picked(dictSel, newDict);
  const pickProject = (v: string) => { setProjSel(v); setDictSel(v === NEW ? NEW : firstDict(v)); };
  const error = (d.local?.fixed ? '' : nameError('project', projSel, newProj, project.projects)
    || nameError('dict', dictSel, newDict, project.dicts.filter((x) => x.project === projName).map((x) => x.name)))
    || ([d.term, d.en, d.note].every(fitsCell) ? '' : tx('term.tooLong'));
  // 編輯詞條：跟存起來的一樣就顯示「已儲存」（頭尾的空格、換行也算內容）
  const editing = !!d.id || !!d.local;
  const clean = editing && d.term === init.term && d.en === init.en && d.note === init.note && (!!d.local?.fixed || (projName === init.proj && dictName === init.dict));
  const saveOff = clean || !d.term.trim() || !d.en.trim() || (!d.local?.fixed && (!projName || !dictName)) || !!error;

  return (
    <div className="scrim" style={{ zIndex: 46 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-term-title" className="dialog" style={{ width: 780, minWidth: 420, maxWidth: 'calc(100vw - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.45)' }}>
        <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 id="verso-term-title" style={{ margin: 0, fontSize: fz(15), fontWeight: 600 }}>{editing ? tx('term.001') : tx('term.002')}</h2>
          <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <DictGear />
          <button type="button" className="ib" aria-label={tx('term.003')} onClick={close}
            style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}>
            <IconWinClose size={13} sw={1.4} />
          </button>
          </span>
        </div>
        <div style={{ flexGrow: 1, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ ...two, flexGrow: 1, gridTemplateRows: 'minmax(0, 1fr)' }}>
            <div style={col}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label htmlFor="verso-g-term" style={labelS}>{tx('term.004')}</label>
                <SkipInsertButton fallback="verso-g-term" />
              </div>
              <SkipField className="field term-box" ref={srcRef} partner={() => tgtRef.current} id="verso-g-term" side="src" ariaLabel={tx('term.004')} value={d.term} onChange={(v) => patch({ term: v.slice(0, MAX_CELL_CHARS) })} placeholder={tx('term.005')} autoFocus style={termBox} />
            </div>
            <div style={col}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label htmlFor="verso-g-en" style={labelS}>{tx('term.006')}</label>
              </div>
              <SkipField className="field term-box" ref={tgtRef} partner={() => srcRef.current} id="verso-g-en" side="tgt" ariaLabel={tx('term.006')} srcBoxes={srcBoxes(d.term)} value={d.en} onChange={(v) => patch({ en: v.slice(0, MAX_CELL_CHARS) })} placeholder={tx('term.007')} style={termBox} />
            </div>
          </div>
          <div style={col}>
            <label htmlFor="verso-g-note" style={labelS}>{tx('term.008')}</label>
            <input maxLength={MAX_CELL_CHARS} id="verso-g-note" className="field" value={d.note} onChange={(e) => patch({ note: e.target.value })} placeholder={tx('term.009')} />
          </div>
          {!d.local?.fixed && <div style={two}>
            <div style={col}>
              <label htmlFor="verso-g-proj" style={labelS}>{tx('term.010')}</label>
              <ProjectPicker id="verso-g-proj" stack sel={projSel} newName={newProj} onSel={pickProject} onNewName={setNewProj} />
            </div>
            <div style={col}>
              <label htmlFor="verso-g-dict" style={labelS}>{tx('term.011')}</label>
              <DictPicker id="verso-g-dict" stack focus={projSel !== NEW} project={projName} sel={dictSel} newName={newDict} onSel={setDictSel} onNewName={setNewDict} />
            </div>
          </div>}
          {error && <div role="alert" style={{ fontSize: fz(12.5), color: 'var(--errtx)' }}>{error}</div>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>
          <div>
            {editing && (
              <button type="button" className="btn btn-ghost" onClick={() => { if (d.local) { d.local.remove(); close(); } else deleteTerm(d.id!); }}
                style={{ height: 36, display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, color: 'var(--errtx)', fontSize: fz(13) }}>
                <IconTrash size={13} />{tx('term.012')}
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={close}
              style={{ height: 36, padding: '0 16px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(13) }}>{tx('term.013')}</button>
            <button type="button" className="btn btn-primary" disabled={saveOff} onClick={() => { const v = { ...d, proj: projName, dict: dictName }; if (d.local) { d.local.save(v); close(); } else saveTerm(v); }}
              style={{ height: 36, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 }}>{clean ? tx('save.010') : tx('term.014')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 插入略過文字的方框：插到最後用的原文／譯文框（還沒點過就插到原文框） */
/** 字典設定的齒輪：打開設定視窗的字典分頁 */
export function DictGear() {
  return (
    <button type="button" className="ib" aria-label={tx('dict.settings')} title={tx('dict.settings')}
      onClick={() => useStore.getState().set({ settingsOpen: true, settingsSection: 'dict' })}
      style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}>
      <IconGear size={15} />
    </button>
  );
}

export function SkipInsertButton({ fallback }: { fallback?: string }) {
  return (
    <button type="button" className="btn btn-ghost" aria-label={tx('dict.skipInsert')} title={tx('dict.skipInsert')}
      onMouseDown={(ev) => ev.preventDefault()}
      onClick={() => { const f = lastSkipField(); if (f) f.insertBox(); else if (fallback) document.getElementById(fallback)?.focus(); }}
      style={{ height: 22, padding: '0 7px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 6, fontSize: fz(11.5), lineHeight: 1 }}>[...]</button>
  );
}
