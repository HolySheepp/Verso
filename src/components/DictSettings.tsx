// 管理字典：齒輪打開的單本字典設定（名稱、所屬專案、套用的範圍、刪除），和新增字典的視窗
import { useState } from 'react';
import { tx } from '../i18n';
import { catDictOn, dictListWith, fileMeta, projDictOn, projDictsWith, shownName, teamDictOn } from '../model/filing';
import { fz } from '../model/fonts';
import type { DictInfo } from '../model/types';
import { filingOf } from '../state/filing';
import { catsShown, enableOnlyIn, filesIn, projectNames, scopeCats } from '../state/filingOps';
import { useStore } from '../state/store';
import { IconChevD, IconFile, IconFolder, IconWinClose } from './icons';
import { NEW, nameError } from './Pickers';
import { Select } from './Select';

const label: React.CSSProperties = { fontSize: fz(12.5), color: 'var(--text2)' };
const btn: React.CSSProperties = { height: 36, padding: '0 16px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(13) };

function Box({ id, title, width, onClose, children, footer }: { id: string; title: string; width: number; onClose(): void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="scrim" style={{ zIndex: 55 }} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div role="dialog" aria-modal="true" aria-labelledby={id} className="dialog" style={{ width, maxWidth: 'calc(100% - 48px)', maxHeight: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.45)' }}>
        <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 id={id} style={{ margin: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: fz(15), fontWeight: 600 }}>{title}</h2>
          <button type="button" className="ib" aria-label={tx('manage.001')} onClick={onClose} style={{ width: 34, height: 34, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}><IconWinClose size={13} sw={1.4} /></button>
        </div>
        {children}
        {footer && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>{footer}</div>}
      </div>
    </div>
  );
}

export function DictSettings({ dict, onRename, onMove, onDelete, onClose }: { dict: DictInfo; onRename(name: string): void; onMove(to: string): void; onDelete(): void; onClose(): void }) {
  const s = useStore();
  const [name, setName] = useState(dict.name);
  const [scope, setScope] = useState(false);
  const v = name.trim();
  const err = !v ? tx('filing.nameEmpty') : v === dict.name ? '' : nameError('dict', NEW, v, s.project!.dicts.filter((d) => d.project === dict.project && d.name !== dict.name).map((d) => d.name));
  const done = () => { if (!err && v !== dict.name) onRename(v); };
  // 雲端模式下的本地字典只有自己電腦有，不能設定團隊的範圍
  const other = !!dict.cloud !== !!s.cloudMode;
  if (scope) return <DictScope dict={dict} onClose={() => setScope(false)} />;
  return (
    <Box id="verso-ds-title" title={tx('dict.settingsOf', { name: dict.name })} width={440} onClose={onClose}
      footer={<button type="button" className="btn btn-ghost" style={{ ...btn, color: 'var(--errtx)' }} onClick={onDelete}>{tx('manage.054')}</button>}>
      <div style={{ display: 'grid', gridTemplateColumns: '90px minmax(0, 1fr)', alignItems: 'center', gap: 12, padding: '18px 20px 20px' }}>
        <label htmlFor="verso-ds-name" style={label}>{tx('filing.name')}</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <input id="verso-ds-name" className="field" value={name} onChange={(e) => setName(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) done(); }} />
          {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
        </div>
        <label htmlFor="verso-ds-proj" style={label}>{tx('cloud.project')}</label>
        <Select id="verso-ds-proj" value={dict.project} options={[...new Set([dict.project, ...projectNames(s)])].map((p) => ({ value: p, label: p }))} onChange={onMove} />
        <span style={label}>{tx('dict.scope')}</span>
        <button type="button" className="btn btn-ghost" style={{ ...btn, justifySelf: 'start', opacity: other ? 0.5 : 1 }} disabled={other} title={other ? tx('dict.scopeOther') : undefined} onClick={() => setScope(true)}>{tx('dict.scopeOpen')}</button>
      </div>
    </Box>
  );
}

/** 哪些專案、分類、檔案啟用這本字典；依照上一層的會跟著變 */
function DictScope({ dict, onClose }: { dict: DictInfo; onClose(): void }) {
  const s = useStore();
  const F = filingOf(s);
  const [closed, setClosed] = useState<string[]>([]);
  const dicts = s.project!.dicts.filter((d) => !!d.cloud === !!s.cloudMode);
  const row = (key: string, depth: number, text: string, on: boolean, follow: string, set: (on: boolean) => void, icon: React.ReactNode, kids: boolean) => (
    <div key={key} className="dd" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: `0 10px 0 ${6 + depth * 24}px`, borderRadius: 6 }}>
      {kids
        ? <button type="button" className="ib" aria-expanded={!closed.includes(key)} aria-label={text} onClick={() => setClosed(closed.includes(key) ? closed.filter((x) => x !== key) : [...closed, key])}
            style={{ width: 20, height: 20, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, color: 'var(--mute)' }}>
            <IconChevD size={11} sw={2.4} style={{ transform: `rotate(${closed.includes(key) ? -90 : 0}deg)`, transition: 'transform 160ms' }} /></button>
        : <span style={{ width: 20, flexShrink: 0 }} />}
      <label style={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: fz(13) }}>
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        {icon}
        <span style={{ flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
        {follow && <span style={{ flexShrink: 0, fontSize: fz(11.5), color: 'var(--mute)' }}>{follow}</span>}
      </label>
    </div>
  );
  return (
    <Box id="verso-dscope-title" title={tx('dict.scopeTitle', { name: dict.name })} width={520} onClose={onClose}>
      <div style={{ padding: '12px 20px 4px', fontSize: fz(12), color: 'var(--mute)', lineHeight: 1.5 }}>{tx(s.cloudMode ? 'dict.scopeHint' : 'dict.scopeHintLocal')}</div>
      <div style={{ flexGrow: 1, minHeight: 0, overflowY: 'auto', maxHeight: 480, padding: '4px 14px 16px' }}>
        {projectNames(s).map((p) => {
          const key = 'p:' + p;
          const files = (cat: string | undefined, depth: number) => filesIn(s, p, cat).map((f) => {
            const own = fileMeta(F, f).dicts;
            return row(f.fid!, depth, shownName(F, f), teamDictOn(F, f, dict), Array.isArray(own) ? '' : tx(cat && own !== 'project' ? 'filing.followCat' : 'filing.followProject'),
              (on) => s.patchFiling([{ kind: 'file', id: f.fid!, patch: { dicts: dictListWith(dicts, (d) => teamDictOn(F, f, d), dict, on) } }]), <IconFile size={13} stroke="var(--mute)" style={{ flexShrink: 0 }} />, false);
          });
          const cats = catsShown(s, p);
          return (
            <div key={p}>
              {row(key, 0, p, projDictOn(F, p, dict), '', (on) => s.patchFiling([{ kind: 'proj', id: p, patch: { dicts: projDictsWith(F, p, dict, on) } }]), null, cats.length > 0 || filesIn(s, p, undefined).length > 0)}
              {!closed.includes(key) && <>
                {cats.map((c) => (
                  <div key={c}>
                    {row(c, 1, F.cats[c].name, catDictOn(F, c, dict), F.cats[c].dicts ? '' : tx('filing.followProject'),
                      (on) => s.patchFiling([{ kind: 'cat', id: c, patch: { dicts: dictListWith(dicts, (d) => catDictOn(F, c, d), dict, on) } }]), <IconFolder size={13} stroke="var(--mute)" style={{ flexShrink: 0 }} />, filesIn(s, p, c).length > 0)}
                    {!closed.includes(c) && files(c, 2)}
                  </div>
                ))}
                {files(undefined, 1)}
              </>}
            </div>
          );
        })}
      </div>
    </Box>
  );
}

/** 新字典在哪裡啟用：整個專案或其中一個分類；專案沒有分類時不用選 */
export function ScopePick({ id, project, value, onChange, width }: { id: string; project: string; value: string; onChange(v: string): void; width?: number }) {
  return <Select id={id} value={value} style={{ width: width ?? '100%' }} options={[{ value: '', label: tx('dict.wholeProject') }, ...scopeCats(project).map((c) => ({ value: c.id, label: tx('dict.onlyCat', { name: c.name }) }))]} onChange={onChange} />;
}

export function NewDict({ project, onDone, onClose }: { project: string; onDone(name: string): void; onClose(): void }) {
  const s = useStore();
  const [name, setName] = useState('');
  const [cat, setCat] = useState('');
  const v = name.trim();
  const err = v ? nameError('dict', NEW, v, s.project!.dicts.filter((d) => d.project === project).map((d) => d.name)) : '';
  const ok = () => {
    if (!v || err) return;
    s.addDict(project, v);
    if (cat) enableOnlyIn(cat, project, v);
    onDone(v);
  };
  return (
    <Box id="verso-nd-title" title={tx('manage.052', { p: project })} width={420} onClose={onClose} footer={<>
      <button type="button" className="btn btn-ghost" style={btn} onClick={onClose}>{tx('manage.007')}</button>
      <button type="button" className="btn btn-primary" disabled={!v || !!err} onClick={ok} style={{ height: 36, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 }}>{tx('filing.add')}</button>
    </>}>
      <div style={{ display: 'grid', gridTemplateColumns: '90px minmax(0, 1fr)', alignItems: 'center', gap: 12, padding: '18px 20px 20px' }}>
        <label htmlFor="verso-nd-name" style={label}>{tx('filing.name')}</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <input id="verso-nd-name" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) ok(); }} />
          {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
        </div>
        {scopeCats(project).length > 0 && <>
          <label htmlFor="verso-nd-scope" style={label}>{tx('dict.enableIn')}</label>
          <ScopePick id="verso-nd-scope" project={project} value={cat} onChange={setCat} />
        </>}
      </div>
    </Box>
  );
}
