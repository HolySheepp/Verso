// 檔案設定、分類設定、專案設定、新增分類、新增專案的視窗
import { useState } from 'react';
import { tx } from '../i18n';
import { catDictOn, catOf, dictListWith, fileMeta, newCatId, projDictOn, projDictsWith, shownName, teamDictOn, type FileMeta } from '../model/filing';
import { fz } from '../model/fonts';
import { stdLabel, type StdValue } from '../model/length';
import { sameName } from '../model/names';
import { projectTag, SHARED, type DictInfo, type FileDoc } from '../model/types';
import { cloudOps } from '../plugins/hooks';
import { plugins } from '../plugins/registry';
import { filingOf } from '../state/filing';
import { catsShown, filesIn, moveCat, moveToCat, projectNames, setDone, setFilesStd, shownFiles } from '../state/filingOps';
import { requestAutosave, saveNow } from '../state/saver';
import { aiAllows, useStore, type FilingDialog } from '../state/store';
import { ConfirmDialog } from './ConfirmDialog';
import { DictsField, type Follow } from './DictsField';
import { IconWinClose } from './icons';
import { FileEditDialog, DeleteConfirm } from './ManageDialogs';
import { NEW, nameError } from './Pickers';
import { Select } from './Select';

const btn: React.CSSProperties = { height: 32, padding: '0 14px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12.5) };
const primary: React.CSSProperties = { height: 36, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 };
const label: React.CSSProperties = { fontSize: fz(12.5), color: 'var(--text2)' };

const closeDialog = () => useStore.setState({ filingDialog: null });

function Shell({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="scrim" style={{ zIndex: 45 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-filing-title" className="dialog" style={{ width: 520, maxWidth: 'calc(100% - 48px)', maxHeight: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>
        <div style={{ height: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 id="verso-filing-title" style={{ margin: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: fz(15), fontWeight: 600 }}>{title}</h2>
          <button type="button" className="ib" aria-label={tx('manage.001')} onClick={closeDialog}
            style={{ width: 34, height: 34, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}><IconWinClose size={13} sw={1.4} /></button>
        </div>
        <div style={{ flexGrow: 1, minHeight: 0, overflowY: 'auto', padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: 18 }}>{children}</div>
        {footer && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px 16px', borderTop: '1px solid var(--line)' }}>{footer}</div>}
      </div>
    </div>
  );
}
const Grid = ({ children }: { children: React.ReactNode }) => <div style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', alignItems: 'center', gap: '12px 12px' }}>{children}</div>;

/** 名稱：按 Enter 或點別的地方就套用；不能用的名稱不套用，下面說明原因 */
function NameField({ id, value, placeholder, error, onDone, disabled }: { id: string; value: string; placeholder?: string; error?(v: string): string; onDone(v: string): void; disabled?: boolean }) {
  const [v, setV] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setV(value); }
  const err = v.trim() === value ? '' : error?.(v.trim()) ?? '';
  const done = () => { if (err || v.trim() === value) { if (!err) setV(value); return; } onDone(v.trim()); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <input id={id} className="field" value={v} placeholder={placeholder} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={done}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } }} />
      {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
    </div>
  );
}

/** 長度標準：依照分類或專案、無上限、常用標準 */
function StdField({ id, value, std, follows, onPick }: { id: string; value: string | null; std: StdValue | undefined; follows: { value: string; label: string }[]; onPick(follow: string | null, std: StdValue | undefined): void }) {
  const presets = useStore((s) => s.lengthPresets);
  const key = value ?? (std === 'none' ? '__none__' : presets.find((x) => JSON.stringify(x.std) === JSON.stringify(std))?.name ?? '__cur__');
  const shown = value === '' ? '__mixed__' : value === null ? (key.startsWith('__') ? key : 'p:' + key) : 'f:' + key;
  return (
    <Select id={id} value={shown} style={{ width: '100%' }}
      options={[
        ...(shown === '__mixed__' ? [{ value: '__mixed__', label: tx('filing.mixed') }] : []),
        ...follows.map((f) => ({ value: 'f:' + f.value, label: f.label })), { value: '__none__', label: tx('projset.stdNone') },
        ...presets.map((x) => ({ value: 'p:' + x.name, label: x.name })), ...(shown === '__cur__' ? [{ value: '__cur__', label: std ? stdLabel(std) : tx('cloud.stdCustom') }] : []),
      ]}
      onChange={(v) => {
        if (v.startsWith('f:')) onPick(v.slice(2), undefined);
        else if (v === '__none__') onPick(null, 'none');
        else if (v.startsWith('p:')) onPick(null, presets.find((x) => x.name === v.slice(2))?.std);
      }} />
  );
}

/** 設定裡列得到的字典：雲端檔案只列雲端字典（本地字典只有自己電腦有，在字典頁籤自己開關） */
const useDicts = (): DictInfo[] => { const dicts = useStore((s) => s.project!.dicts); const cloud = useStore((s) => !!s.cloudMode); return dicts.filter((d) => !!d.cloud === cloud); };

function FileSettings({ fids }: { fids: string[] }) {
  const s = useStore();
  const dicts = useDicts();
  const F = filingOf(s);
  const [askRetire, setAskRetire] = useState(false);
  const [askDel, setAskDel] = useState(false);
  const set = new Set(fids);
  const fs: FileDoc[] = shownFiles(s).filter((f) => set.has(f.fid!));
  if (!fs.length) return null;
  const one = fs.length === 1 ? fs[0] : null;
  const cloud = !!s.cloudMode;
  const ids = fs.map((f) => f.fid!);
  const same = <T,>(fn: (f: FileDoc) => T): T | null => { const v = fs.map(fn); return v.every((x) => x === v[0]) ? v[0] : null; };
  const project = same((f) => f.project), cat = same((f) => catOf(F, f) ?? '');
  const patch = (p: (f: FileDoc) => Partial<FileMeta>) => s.patchFiling(fs.map((f) => ({ kind: 'file', id: f.fid!, patch: p(f) })));
  const names = projectNames(s);
  const anyCat = fs.some((f) => catOf(F, f));

  // 字典：沒寫是依照分類（沒有分類就是專案）
  const follow = (f: FileDoc) => { const d = fileMeta(F, f).dicts; return Array.isArray(d) ? '' : d === 'project' || !catOf(F, f) ? 'project' : 'cat'; };
  const follows: Follow[] = [
    ...(anyCat ? [{ key: 'cat', label: tx('filing.followCat'), on: fs.every((f) => follow(f) === 'cat'), pick: () => patch(() => ({ dicts: undefined })) }] : []),
    { key: 'project', label: tx('filing.followProject'), on: fs.every((f) => follow(f) === 'project'), pick: () => patch((f) => ({ dicts: catOf(F, f) ? 'project' : undefined })) },
  ];
  const isOn = (d: DictInfo) => same((f) => teamDictOn(F, f, d));

  const stdFollow = (f: FileDoc) => (f.lengthStd !== undefined ? null : fileMeta(F, f).std === 'project' || !catOf(F, f) ? 'project' : 'cat');
  const stdKey = same((f) => JSON.stringify([stdFollow(f), f.lengthStd ?? null]));

  const done = same((f) => !!fileMeta(F, f).done);
  const skill = same((f) => !!f.skill);
  return (
    <Shell title={one ? tx('filing.fileTitle', { name: shownName(F, one) }) : tx('filing.filesTitle', { n: fs.length })}
      footer={cloud
        ? <button type="button" className="btn btn-ghost" style={{ ...btn, color: 'var(--errtx)' }} onClick={() => setAskRetire(true)}>{tx('cloud.remove')}</button>
        : <button type="button" className="btn btn-ghost" style={{ ...btn, color: 'var(--errtx)' }} onClick={() => setAskDel(true)}>{tx('manage.011')}</button>}>
      <Grid>
        {one && <>
          <label htmlFor="verso-fs-name" style={label}>{tx('filing.shownName')}</label>
          {cloud
            ? <NameField key={one.fid} id="verso-fs-name" value={fileMeta(F, one).name ?? ''} placeholder={one.name} onDone={(v) => patch(() => ({ name: v && v !== one.name ? v : undefined }))} />
            : <NameField key={one.fid} id="verso-fs-name" value={one.name} error={(v) => nameError('file', NEW, v, s.project!.files.filter((f) => f !== one && !f.cloud && f.project === one.project).map((f) => f.name))}
                onDone={(v) => { if (v) { s.renameFile(s.project!.files.indexOf(one), v); requestAutosave(); } }} />}
        </>}
        <label htmlFor="verso-fs-proj" style={label}>{tx('filing.project')}</label>
        <Select id="verso-fs-proj" value={project ?? ''} options={[...(project === null ? [{ value: '', label: tx('filing.mixed') }] : []), ...names.map((p) => ({ value: p, label: p }))]}
          onChange={(p) => { if (p) moveToCat(ids, p, undefined, undefined, requestAutosave); }} />
        <label htmlFor="verso-fs-cat" style={label}>{tx('filing.cat')}</label>
        <Select id="verso-fs-cat" value={project === null || cat === null ? '__mixed__' : cat} disabled={project === null}
          options={[...(project === null || cat === null ? [{ value: '__mixed__', label: tx('filing.mixed') }] : []), { value: '', label: tx('filing.noCat') }, ...(project === null ? [] : catsShown(s, project).map((id) => ({ value: id, label: F.cats[id].name }))), { value: NEW, label: tx('filing.newCat') }]}
          onChange={(c) => { if (c === NEW) s.set({ filingDialog: { kind: 'newCat', project: project!, fids: ids } }); else if (c !== '__mixed__') moveToCat(ids, project!, c || undefined); }} />
        <span style={label}>{tx('filing.dicts')}</span>
        <DictsField dicts={dicts} isOn={isOn} follows={follows}
          onToggle={(d, on) => patch((f) => ({ dicts: dictListWith(dicts, (x) => teamDictOn(F, f, x), d, on) }))} />
        <label htmlFor="verso-fs-std" style={label}>{tx('filing.std')}</label>
        <StdField id="verso-fs-std" value={stdKey === null ? '' : stdFollow(fs[0])} std={fs[0].lengthStd}
          follows={[...(anyCat ? [{ value: 'cat', label: tx('filing.followCat') }] : []), { value: 'project', label: tx('filing.followProject') }]}
          onPick={(f, std) => { setFilesStd(ids, std, f === 'project' && anyCat ? 'project' : undefined); requestAutosave(); }} />
        {cloud && <>
          <label htmlFor="verso-fs-skill" style={label}>{tx('cloud.skillFile')}</label>
          <input id="verso-fs-skill" type="checkbox" className="switch" checked={!!skill} onChange={(e) => cloudOps.setSkill?.(ids, e.target.checked)} />
        </>}
        <label htmlFor="verso-fs-done" style={label}>{tx('filing.done')}</label>
        <input id="verso-fs-done" type="checkbox" className="switch" checked={!!done} onChange={(e) => setDone(ids, e.target.checked)} />
      </Grid>
      {one && <div>
        {cloud
          ? <button type="button" className="btn btn-ghost" style={btn} onClick={() => { closeDialog(); cloudOps.resetup?.(one.fid!); }}>{tx('cloud.resetup')}</button>
          : <button type="button" className="btn btn-ghost" style={btn} onClick={() => s.set({ filingDialog: { kind: 'edit', fid: one.fid! } })}>{tx('filing.editContent')}</button>}
      </div>}
      {askRetire && (
        <ConfirmDialog zIndex={60} title={tx('cloud.removeAsk', { name: one ? shownName(F, one) : tx('filing.nFiles', { n: fs.length }) })} body={tx('cloud.removeBody')}
          choices={[{ label: tx('manage.007'), onClick: () => setAskRetire(false) }, { label: tx('cloud.remove'), primary: true, onClick: () => { closeDialog(); void cloudOps.retire?.(ids); } }]} />
      )}
      {askDel && (
        <ConfirmDialog zIndex={60} title={tx('manage.009', { v1: one ? one.name : tx('filing.nFiles', { n: fs.length }) })} body={tx('manage.010')}
          choices={[{ label: tx('manage.007'), onClick: () => setAskDel(false) }, { label: tx('manage.011'), primary: true, onClick: () => {
            closeDialog();
            for (const id of ids) { const i = useStore.getState().project!.files.findIndex((f) => f.fid === id); if (i >= 0) useStore.getState().deleteFile(i); }
            requestAutosave();
          } }]} />
      )}
    </Shell>
  );
}

const catError = (v: string, others: string[]) => (!v ? '' : others.some((n) => sameName(n, v)) ? tx('filing.catExists') : '');

function CatSettings({ id }: { id: string }) {
  const s = useStore();
  const dicts = useDicts();
  const F = filingOf(s);
  const c = F.cats[id];
  if (!c) return null;
  const patch = (p: Partial<typeof c>) => s.patchFiling([{ kind: 'cat', id, patch: p }]);
  const recheck = () => useStore.getState().recheckFiles(filesIn(useStore.getState(), c.project, id).map((f) => f.fid!));
  return (
    <Shell title={tx('filing.catTitle', { name: c.name })}>
      <Grid>
        <label htmlFor="verso-cs-name" style={label}>{tx('filing.name')}</label>
        <NameField id="verso-cs-name" value={c.name} error={(v) => (v ? catError(v, catsShown(s, c.project).filter((x) => x !== id).map((x) => F.cats[x].name)) : tx('filing.nameEmpty'))} onDone={(v) => patch({ name: v })} />
        <label htmlFor="verso-cs-proj" style={label}>{tx('cloud.project')}</label>
        <Select id="verso-cs-proj" value={c.project} options={projectNames(s).map((p) => ({ value: p, label: p }))} onChange={(p) => { moveCat(id, p); requestAutosave(); }} />
        <span style={label}>{tx('filing.dicts')}</span>
        <DictsField dicts={dicts} isOn={(d) => catDictOn(F, id, d)} onToggle={(d, on) => patch({ dicts: dictListWith(dicts, (x) => catDictOn(F, id, x), d, on) })}
          follows={[{ key: 'project', label: tx('filing.followProject'), on: !c.dicts, pick: () => patch({ dicts: undefined }) }]} />
        <label htmlFor="verso-cs-std" style={label}>{tx('filing.std')}</label>
        <StdField id="verso-cs-std" value={c.std === undefined ? 'project' : null} std={c.std} follows={[{ value: 'project', label: tx('filing.followProject') }]} onPick={(_f, std) => { patch({ std }); recheck(); }} />
      </Grid>
    </Shell>
  );
}

function ProjectSettings({ name }: { name: string }) {
  const s = useStore();
  const dicts = useDicts();
  const F = filingOf(s);
  const [busy, setBusy] = useState(false);
  const [askDel, setAskDel] = useState(false);
  const cloud = !!s.cloudMode;
  const tag = projectTag(name);
  const std = cloud ? s.cloudProjectStd[name] : s.project!.tagSettings?.[tag]?.lengthStd;
  const run = async (p: Promise<void> | undefined) => { setBusy(true); await p; setBusy(false); };
  const recheck = () => useStore.getState().recheckFiles(shownFiles(useStore.getState()).filter((f) => f.project === name).map((f) => f.fid!));
  const rename = async (to: string) => {
    if (!to || !(await aiAllows())) return;
    if (cloud) await run(cloudOps.renameProject?.(name, to));
    else { useStore.getState().renameProject(name, to); void saveNow(); }
    const now = useStore.getState();
    if (now.filingDialog?.kind === 'project' && now.project!.projects.includes(to)) now.set({ filingDialog: { kind: 'project', name: to } });
  };
  const hasFiles = shownFiles(s).some((f) => f.project === name);
  return (
    <Shell title={tx('projset.title', { name })}
      footer={name !== SHARED && <button type="button" className="btn btn-ghost" style={{ ...btn, color: 'var(--errtx)', opacity: cloud && hasFiles ? 0.5 : 1 }} disabled={busy || (cloud && hasFiles)} title={cloud && hasFiles ? tx('cloud.projectHasFiles') : undefined} onClick={() => setAskDel(true)}>{tx('filing.deleteProject')}</button>}>
      <Grid>
        <label htmlFor="verso-ps-name" style={label}>{tx('filing.name')}</label>
        <NameField id="verso-ps-name" value={name} disabled={name === SHARED || busy} error={(v) => (v ? nameError('project', NEW, v, s.project!.projects.filter((x) => x !== name)) : tx('filing.nameEmpty'))} onDone={(v) => void rename(v)} />
        {cloud && <>
          <label htmlFor="verso-ps-dict" style={label}>{tx('cloud.dictFile')}</label>
          <NameField key={name} id="verso-ps-dict" value={cloudOps.dictUrl?.(name) ?? ''} placeholder="https://docs.google.com/spreadsheets/d/…" disabled={busy} onDone={(v) => void run(cloudOps.setProject?.(name, { dictUrl: v }))} />
        </>}
        <span style={label}>{tx('filing.dicts')}</span>
        <DictsField dicts={dicts} isOn={(d) => projDictOn(F, name, d)} onToggle={(d, on) => s.patchFiling([{ kind: 'proj', id: name, patch: { dicts: projDictsWith(F, name, d, on) } }])} />
        <label htmlFor="verso-ps-std" style={label}>{tx('filing.std')}</label>
        <StdField id="verso-ps-std" value={std === undefined ? 'unset' : null} std={std} follows={[{ value: 'unset', label: tx('projset.stdUnset') }]}
          onPick={(_f, v) => { if (cloud) void run(cloudOps.setProject?.(name, { std: v ?? null })); else { s.setTagSettings(tag, { lengthStd: v }); recheck(); } }} />
      </Grid>
      {plugins.map((p) => p.ProjectSettings && <p.ProjectSettings key={p.id} tag={tag} />)}
      {askDel && (cloud
        ? <ConfirmDialog zIndex={60} title={tx('cloud.deleteProjectAsk', { name })} body={tx('cloud.deleteProjectBody')}
            choices={[{ label: tx('manage.007'), onClick: () => setAskDel(false) }, { label: tx('manage.011'), primary: true, onClick: () => { closeDialog(); void cloudOps.deleteProject?.(name); } }]} />
        : <DeleteConfirm pending={{ kind: 'project', name }} onDone={() => { setAskDel(false); if (!useStore.getState().project!.projects.includes(name)) closeDialog(); }} />)}
    </Shell>
  );
}

function NewCat({ project: p0, fids }: { project: string; fids?: string[] }) {
  const s = useStore();
  const F = filingOf(s);
  const names = projectNames(s);
  const [project, setProject] = useState(names.includes(p0) ? p0 : names[0]);
  const [name, setName] = useState('');
  const v = name.trim();
  const err = catError(v, catsShown(s, project).map((x) => F.cats[x].name));
  const ok = () => {
    if (!v || err) return;
    const id = newCatId();
    s.patchFiling([{ kind: 'cat', id, patch: { project, name: v } }]);
    if (fids) { moveToCat(fids, project, id); s.set({ filingDialog: { kind: 'file', fids } }); return; }
    // 建好後回到檔案選單，直接把檔案拖進去
    s.set({ filingDialog: null, fileMenuOpen: true });
  };
  return (
    <Shell title={tx('filing.newCat')} footer={<>
      <button type="button" className="btn btn-ghost" style={{ ...btn, height: 36 }} onClick={closeDialog}>{tx('manage.007')}</button>
      <button type="button" className="btn btn-primary" style={primary} disabled={!v || !!err} onClick={ok}>{tx('filing.add')}</button>
    </>}>
      <Grid>
        <label htmlFor="verso-nc-proj" style={label}>{tx('cloud.project')}</label>
        <Select id="verso-nc-proj" value={project} disabled={!!fids} options={names.map((p) => ({ value: p, label: p }))} onChange={setProject} />
        <label htmlFor="verso-nc-name" style={label}>{tx('filing.name')}</label>
        <input id="verso-nc-name" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) ok(); }} />
      </Grid>
      {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
    </Shell>
  );
}

function NewProject() {
  const s = useStore();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const v = name.trim();
  const err = v ? nameError('project', NEW, v, s.cloudMode ? projectNames(s) : s.project!.projects) : '';
  const ok = async () => {
    if (!v || err || busy) return;
    if (s.cloudMode) { setBusy(true); await cloudOps.addProject?.(v); } else { s.addProject(v); requestAutosave(); }
    useStore.setState({ filingDialog: { kind: 'project', name: v } });
  };
  return (
    <Shell title={tx('picker.001')} footer={<>
      <button type="button" className="btn btn-ghost" style={{ ...btn, height: 36 }} onClick={closeDialog}>{tx('manage.007')}</button>
      <button type="button" className="btn btn-primary" style={primary} disabled={!v || !!err || busy} onClick={() => void ok()}>{tx('filing.add')}</button>
    </>}>
      <Grid>
        <label htmlFor="verso-np-name" style={label}>{tx('filing.name')}</label>
        <input id="verso-np-name" className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void ok(); }} />
      </Grid>
      {err && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{err}</span>}
    </Shell>
  );
}

export function FilingDialogs() {
  const d: FilingDialog | null = useStore((s) => s.filingDialog);
  if (!d) return null;
  if (d.kind === 'file') return <FileSettings fids={d.fids} />;
  if (d.kind === 'cat') return <CatSettings key={d.id} id={d.id} />;
  if (d.kind === 'project') return <ProjectSettings name={d.name} />;
  if (d.kind === 'newCat') return <NewCat project={d.project} fids={d.fids} />;
  if (d.kind === 'newProject') return <NewProject />;
  return <FileEditDialog fid={d.fid} />;
}
