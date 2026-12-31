// 檔案、專案設定裡要動到資料表的部分：檔案換專案、長度標準、技能檔案、不再使用；專案新增、改名、刪除、字典檔網址
import { tx } from '../../i18n';
import type { FilingOp } from '../../model/filing';
import type { StdValue } from '../../model/length';
import { SHARED } from '../../model/types';
import { showToast, useStore } from '../../state/store';
import { cloudOps } from '../hooks';
import { deleteTab, errText, readTabs, tabGrids, writeRows } from './api';
import { allSheets, dataSid, setConfig, useCloud } from './config';
import { listDicts, loadDicts, loadEnabled } from './dicts';
import { flushFiling } from './filing';
import { deleteProjectRow, ensureProjects, renameInStore, writeProject, type CloudProject } from './projects';
import { dropFile, fidOf, putMeta, setSkill, FILES_TAB } from './sync';

/** 全團隊最多留幾個不再使用的檔案；超過從最早按的開始清 */
export const KEEP_GONE = 10;
const sidOfFid = (fid: string) => fid.slice(2);

const warn = (e: unknown) => showToast(tx('filing.writeFailed', { reason: errText(e) }), { warn: true });

/** 不再使用：從所有人的 Verso 移除，Google 表不動；資料表裡的標記、備註留著，重新加入就恢復 */
export async function retire(fids: string[]) {
  const { cfg } = useCloud.getState();
  const out = new Set(fids.map(sidOfFid));
  setConfig({ sheets: cfg.sheets.filter((x) => !out.has(x.sid)) });
  const now = new Date().toISOString();
  useStore.getState().patchFiling(fids.map((id) => ({ kind: 'file', id, patch: { gone: now } })), true);
  for (const fid of fids) await dropFile(sidOfFid(fid));
  await flushFiling();
  try { await purgeOld(); } catch (e) { warn(e); }
}

/** 不再使用的超過 10 個：最早的連內容一起清掉（只清按過不再使用的） */
export async function purgeOld() {
  const did = dataSid();
  const files = useStore.getState().filingCloud.files;
  const gone = Object.entries(files).filter(([, m]) => m.gone && !m.purged).sort((a, b) => (a[1].gone! < b[1].gone! ? -1 : 1));
  const old = gone.slice(0, Math.max(0, gone.length - KEEP_GONE));
  if (!did || !old.length) return;
  const [rows] = await readTabs(did, [FILES_TAB]);
  const grids = await tabGrids(did);
  for (const [fid, m] of old) {
    const sid = sidOfFid(fid);
    const tab = grids.find((x) => x.title === sid);
    if (tab) await deleteTab(did, tab.gid);
    // 那一列清空（不刪列，別人記著的列號才不會錯位）
    const clear = rows.flatMap((r, row) => (row > 0 && r[0] === sid ? [{ row, values: r.map(() => '') }] : []));
    await writeRows(did, FILES_TAB, clear);
    // 留一筆記號，別台電腦才不會把它加回來
    const patch = Object.fromEntries(Object.keys(m).map((k) => [k, undefined]));
    useStore.getState().patchFiling([{ kind: 'file', id: fid, patch: { ...patch, gone: m.gone, purged: true } }], true);
  }
  const cleared = new Set(old.map(([fid]) => sidOfFid(fid)));
  useCloud.setState({ shared: useCloud.getState().shared.filter((x) => !cleared.has(x.sid)) });
  await flushFiling();
}

const projOf = (name: string): CloudProject => useCloud.getState().projects.find((p) => p.name === name) ?? { name, dictUrl: '' };
const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { warn(e); } };

export function installOps() {
  cloudOps.setMeta = (list) => putMeta(list.map(({ fid, ...x }) => ({ sid: sidOfFid(fid), ...x })));
  cloudOps.setSkill = (fids, on) => { void (async () => { for (const fid of fids) await setSkill(sidOfFid(fid), on); })(); };
  cloudOps.resetup = (fid) => useCloud.setState({ setup: { sid: sidOfFid(fid) } });
  cloudOps.retire = retire;
  cloudOps.loadDict = (d) => loadDicts([d]);
  cloudOps.dictUrl = (name) => projOf(name).dictUrl;
  cloudOps.addProject = (name) => run(async () => { await writeProject({ name, dictUrl: '' }); ensureProjects([name]); });
  cloudOps.setProject = (name, patch) => run(async () => {
    const std: StdValue | undefined = patch.std === undefined ? projOf(name).std : patch.std ?? undefined;
    // 先改畫面，寫完資料表再照讀回來的
    if (patch.std !== undefined) { const { [name]: _old, ...rest } = useStore.getState().cloudProjectStd; void _old; useStore.setState({ cloudProjectStd: std ? { ...rest, [name]: std } : rest }); useStore.getState().recheckReported(); }
    await writeProject({ name, dictUrl: patch.dictUrl ?? projOf(name).dictUrl, ...(std ? { std } : {}) });
    if (patch.dictUrl !== undefined) { await listDicts(); loadEnabled(); }
  });
  cloudOps.renameProject = (from, to) => run(async () => {
    await writeProject({ ...projOf(from), name: to }, from);
    const F = useStore.getState().filingCloud;
    const fs = allSheets().filter((x) => (x.project || SHARED) === from);
    renameInStore(from, to);
    const ops: FilingOp[] = Object.entries(F.cats).filter(([, c]) => c.project === from).map(([id]) => ({ kind: 'cat', id, patch: { project: to } }));
    if (F.projs[from]) ops.push({ kind: 'proj', id: to, patch: F.projs[from] }, { kind: 'proj', id: from, patch: null });
    useStore.getState().patchFiling(ops, true);
    await putMeta(fs.map((x) => ({ sid: x.sid, project: to })));
  });
  cloudOps.deleteProject = (name) => run(async () => {
    await deleteProjectRow(name);
    const s = useStore.getState();
    const F = s.filingCloud;
    s.patchFiling([...Object.entries(F.cats).filter(([, c]) => c.project === name).map(([id]): FilingOp => ({ kind: 'cat', id, patch: null })), ...(F.projs[name] ? [{ kind: 'proj', id: name, patch: null } as FilingOp] : [])], true);
    if (s.cloudProjects.includes(name) && s.project) useStore.setState({ cloudProjects: s.cloudProjects.filter((x) => x !== name), project: { ...s.project, projects: s.project.projects.filter((x) => x !== name) } });
  });
}
/** 重新加入以前不再使用的檔案：恢復（清掉過的當成新檔案） */
export function revive(sid: string) {
  const m = useStore.getState().filingCloud.files[fidOf(sid)];
  if (m?.gone) useStore.getState().patchFiling([{ kind: 'file', id: fidOf(sid), patch: { gone: undefined, purged: undefined } }], true);
}
