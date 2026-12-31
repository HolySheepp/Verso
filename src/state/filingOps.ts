// 檔案選單、各種設定共用的動作：分類、已完成、搬專案、排序，都可以一次改好幾個檔案
import { tx } from '../i18n';
import { catOf, catsOf, dictIdOf, dictIdOps, enableInCatOnly, fileMeta, inverseOps, shownName, sortByOrder, type FileMeta, type FilingOp } from '../model/filing';
import type { StdValue } from '../model/length';
import { SHARED, type FileDoc } from '../model/types';
import { cloudOps } from '../plugins/hooks';
import { askFilesMove } from '../components/TmMoveAsk';
import { filingOf } from './filing';
import { isShown, showToast, useStore, type Store } from './store';

/** 目前模式看得到的檔案 */
export const shownFiles = (s: Pick<Store, 'project' | 'cloudMode'>) => s.project?.files.filter((f) => isShown(s, f) && f.fid) ?? [];
/** 目前模式的專案：雲端模式只列團隊的 */
export function projectNames(s: Pick<Store, 'project' | 'cloudMode' | 'cloudProjectNames'>): string[] {
  const all = s.project?.projects ?? [];
  if (!s.cloudMode) return all;
  const used = new Set([SHARED, ...s.cloudProjectNames, ...shownFiles(s).map((f) => f.project)]);
  return all.filter((p) => used.has(p));
}
export const filesByIds = (fids: string[]): FileDoc[] => { const set = new Set(fids); return shownFiles(useStore.getState()).filter((f) => set.has(f.fid!)); };

/** 同一格（分類裡未完成或已完成）的檔案，照自己排的順序 */
export function filesIn(s: Store | Pick<Store, 'project' | 'cloudMode' | 'filing' | 'filingCloud' | 'fileOrder'>, project: string, cat: string | undefined, done?: boolean): FileDoc[] {
  const F = filingOf(s);
  return sortByOrder(shownFiles(s).filter((f) => f.project === project && catOf(F, f) === cat && (done === undefined || !!fileMeta(F, f).done === done)), (f) => f.fid!, s.fileOrder);
}
export const catsShown = (s: Pick<Store, 'cloudMode' | 'filing' | 'filingCloud' | 'fileOrder'>, project: string) => sortByOrder(catsOf(filingOf(s), project), (id) => id, s.fileOrder);

/** 改分類、完成狀態，跳出可以復原的提示 */
export function patchWithUndo(ops: FilingOp[], text: string) {
  const s = useStore.getState();
  const cloud = !!s.cloudMode, back = inverseOps(filingOf(s), ops), order = s.fileOrder;
  s.patchFiling(ops, cloud);
  showToast(text, { action: { label: tx('filing.undo'), run: () => { useStore.getState().patchFiling(back, cloud); useStore.getState().set({ fileOrder: order }); } } });
}

const names = (fs: FileDoc[]) => (fs.length === 1 ? shownName(filingOf(useStore.getState()), fs[0]) : tx('filing.nFiles', { n: fs.length }));

export function setDone(fids: string[], done: boolean) {
  const F = filingOf(useStore.getState());
  const fs = filesByIds(fids).filter((f) => !!fileMeta(F, f).done !== done);
  if (!fs.length) return;
  patchWithUndo(fs.map((f) => ({ kind: 'file', id: f.fid!, patch: { done: done ? 'manual' : undefined } })), tx(done ? 'filing.doneToast' : 'filing.undoneToast', { name: names(fs) }));
}

/** 放進一個分類（可以同時換完成狀態）；在別的專案的先搬專案 */
export function moveToCat(fids: string[], project: string, cat: string | undefined, done?: boolean, then?: () => void) {
  const s = useStore.getState();
  const F = filingOf(s);
  const fs = filesByIds(fids);
  const patchOf = (f: FileDoc): FilingOp | null => {
    const m = fileMeta(F, f), patch: Partial<FileMeta> = {};
    if (f.project !== project || catOf(F, f) !== cat) patch.cat = cat;
    if (done !== undefined && !!m.done !== done) patch.done = done ? 'manual' : undefined;
    return Object.keys(patch).length ? { kind: 'file', id: f.fid!, patch } : null;
  };
  const away = fs.filter((f) => f.project !== project);
  const ops = fs.map(patchOf).filter((x): x is FilingOp => !!x);
  const text = tx('filing.movedToast', { name: names(fs), to: (away.length ? project + ' / ' : '') + (cat ? F.cats[cat]?.name : tx('filing.noCat')) + (done ? ' / ' + tx('filing.done') : '') });
  if (!away.length) { if (ops.length) patchWithUndo(ops, text); then?.(); return; }
  askFilesMove(away, project, () => { changeProject(away.map((f) => f.fid!), project); useStore.getState().patchFiling(ops); showToast(text); then?.(); });
}

/** 換專案（不問翻譯記憶、不動分類） */
function changeProject(fids: string[], to: string) {
  const s = useStore.getState();
  if (s.cloudMode) { void cloudOps.setMeta?.(fids.map((fid) => ({ fid, project: to }))); return; }
  fids.forEach((fid) => { const i = useStore.getState().project!.files.findIndex((f) => f.fid === fid); if (i >= 0) useStore.getState().moveFile(i, to); });
}

/** 分類換專案：裡面的檔案一起過去 */
export function moveCat(cat: string, to: string) {
  const s = useStore.getState();
  const from = filingOf(s).cats[cat]?.project;
  if (!from || from === to) return;
  const fs = filesIn(s, from, cat);
  const run = () => { changeProject(fs.map((f) => f.fid!), to); useStore.getState().patchFiling([{ kind: 'cat', id: cat, patch: { project: to } }]); };
  askFilesMove(fs, to, run);
}

/** 解散分類：檔案回未分類 */
export function dissolveCat(cat: string) {
  const s = useStore.getState();
  const F = filingOf(s);
  const c = F.cats[cat];
  if (!c) return;
  patchWithUndo([...filesIn(s, c.project, cat).map((f): FilingOp => ({ kind: 'file', id: f.fid!, patch: { cat: undefined } })), { kind: 'cat', id: cat, patch: null }], tx('filing.dissolvedToast', { name: c.name }));
}

/** 檔案（或分類）排到 target 的前面或後面；順序只記在這台電腦 */
export function reorder(ids: string[], target: string, after: boolean) {
  const s = useStore.getState();
  const all = sortByOrder([...Object.keys(filingOf(s).cats), ...shownFiles(s).map((f) => f.fid!)], (x) => x, s.fileOrder);
  const moving = new Set(ids);
  const rest = all.filter((x) => !moving.has(x));
  const at = rest.indexOf(target);
  if (at < 0) return;
  rest.splice(at + (after ? 1 : 0), 0, ...ids);
  // 另一個模式的檔案順序留著
  const here = new Set(rest);
  s.set({ fileOrder: [...rest, ...s.fileOrder.filter((x) => !here.has(x))] });
}
/** 一個分類裡的檔案依名稱、或依加入時間排 */
export function sortCat(project: string, cat: string | undefined, by: 'name' | 'time') {
  const s = useStore.getState();
  const F = filingOf(s);
  const ids = new Set(filesIn(s, project, cat).map((f) => f.fid!));
  const rest = s.fileOrder.filter((x) => !ids.has(x));
  if (by === 'time') { s.set({ fileOrder: rest }); return; }
  const list = shownFiles(s).filter((f) => ids.has(f.fid!)).sort((a, b) => shownName(F, a).localeCompare(shownName(F, b), 'zh-Hant', { numeric: true }));
  s.set({ fileOrder: [...rest, ...list.map((f) => f.fid!)] });
}

/** 檔案自己的長度標準；undefined 是依照分類或專案 */
export function setFilesStd(fids: string[], std: StdValue | undefined, follow?: 'project') {
  const s = useStore.getState();
  if (s.cloudMode) void cloudOps.setMeta?.(fids.map((fid) => ({ fid, lengthStd: std ?? null })));
  else { const set = new Set(fids); s.set({ project: { ...s.project!, files: s.project!.files.map((f) => (f.fid && set.has(f.fid) ? { ...f, lengthStd: std } : f)) } }); }
  s.patchFiling(fids.map((id) => ({ kind: 'file', id, patch: { std: follow } })));
  useStore.getState().recheckFiles(fids);
}

/** 字典換了 ID：團隊設定和自己的開關都跟著換 */
export function remapDictId(from: string, to: string, cloud: boolean) {
  const s = useStore.getState();
  s.patchFiling(dictIdOps(cloud ? s.filingCloud : s.filing, from, to), cloud);
  if (!Object.values(s.dictPersonal).some((m) => from in m)) return;
  s.set({ dictPersonal: Object.fromEntries(Object.entries(s.dictPersonal).map(([fid, m]) => { if (!(from in m)) return [fid, m]; const { [from]: v, ...rest } = m; return [fid, { ...rest, [to]: v }]; })) });
}

/** 字典搬到別的專案；雲端字典會在新專案的字典檔建新頁簽，寫完才刪舊的。回傳搬過去之後的名稱，沒搬是 null */
export async function moveDictTo(project: string, name: string, to: string): Promise<string | null> {
  const find = () => useStore.getState().project!.dicts.find((d) => d.project === project && d.name === name);
  let d = find();
  if (!d || project === to) return null;
  if (d.cloud) {
    const s = useStore.getState();
    if (!s.cloudDictFile[to]) { showToast(tx('dict.noFile', { name: to }), { warn: true }); return null; }
    if (d.cloud.gid >= 0 && s.project!.dicts.filter((x) => x.cloud?.sid === d!.cloud!.sid).length < 2) { showToast(tx('dict.lastTab'), { warn: true }); return null; }
    // 內容還沒讀：先讀進來才搬得過去
    if (d.unloaded) { await cloudOps.loadDict?.(d); d = find(); if (!d || d.unloaded) return null; }
  }
  const cloud = !!d.cloud, from = dictIdOf(d);
  const before = new Set(useStore.getState().project!.dicts.filter((x) => x.project === to).map((x) => x.name));
  useStore.getState().moveDict(project, name, to);
  const now = useStore.getState().project!.dicts.find((x) => x.project === to && !before.has(x.name));
  if (!now) return null;
  if (dictIdOf(now) !== from) remapDictId(from, dictIdOf(now), cloud);
  return now.name;
}

/** 新字典可以選在哪裡啟用的分類（字典跟檔案是同一邊的才有用） */
export const scopeCats = (project: string): { id: string; name: string }[] => {
  const s = useStore.getState();
  if (s.cloudMode && !s.cloudDictFile[project]) return [];
  return catsShown(s, project).map((id) => ({ id, name: filingOf(s).cats[id].name }));
};
/** 新字典只在一個分類啟用 */
export function enableOnlyIn(cat: string, project: string, name: string) {
  const s = useStore.getState();
  const d = s.project!.dicts.find((x) => x.project === project && x.name === name);
  if (!d || !filingOf(s).cats[cat]) return;
  s.patchFiling(enableInCatOnly(filingOf(s), cat, s.project!.dicts.filter((x) => !!x.cloud === !!s.cloudMode), d));
}
