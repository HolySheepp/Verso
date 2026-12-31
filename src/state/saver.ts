// 存檔控制：啟動時載入、偵測修改、自動存檔、Ctrl+S、關閉或切換檔案時詢問。
// 自動存檔只寫「暫存復原」（存檔資料夾裡的隱藏資料夾），正式的 xlsx 只在手動儲存時才寫；
// 選「不儲存」就退回上次手動儲存的內容。字典不受影響，改了就馬上存。
import { tx } from '../i18n';
import { clearInputDrafts } from './inputDrafts';
import { runBeforeExit } from '../plugins/hooks';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { io } from '../data/fsio';
import { withFontDefaults } from '../model/fonts';
import { nameKey, sameName } from '../model/names';
import { entryFits } from '../model/cellLimit';
import { migrateList, migrateSheets } from '../model/shortcuts';
import {
  clearRecovery, findRootConflicts, fixProjectCase, saveRootFor, mergeMarks, readFolderMeta, safeName as safeFileName, scanFolder, loadConfig, loadWorkspace, readDict, readDictFull, readRecovery, reloadFile, saveConfig, sortProjects, foreignFileAt, trashDict, trashFile, trashProject, writeDict, writeFile, writeMeta, writeRecovery,
  type AppConfig, type LastPosition, type RecoveryState,
} from '../data/persist';
import { emptyHistory } from '../model/history';
import { DEFAULT_QS } from '../model/quickSearch';
import { DEFAULT_DICT } from '../model/skipTerm';
import { dictKey, newFileId, type CustomMark, type DictInfo, type FileDoc, type GlossaryTerm, type ProjectData } from '../model/types';
import { startTm } from './tm';
import { emptyFiling } from '../model/filing';
import { dictCtxOf, watchDone } from './filing';
import { applyPlaces, hasPlace, rememberPlaces, startPlaces, trimPlacesLater } from './places';
import { movePos } from '../model/places';
import { aiAllows, DEFAULT_GENERAL, currentOf, showToast, useStore, type SaveError } from './store';
import { applyLang, setPacks, systemLang } from '../i18n/lang';
import { setIdMarks } from '../i18n';
import { appLangDir, copyOldPacks, readLangPacks } from '../data/langpacks';
import { checkAtStartup } from './updater';
import type { RootConflict } from '../data/persist';
import { mergeTabFilters } from '../model/customFilter';

/** 軟體內部認檔案用 ID；檔名、專案只是顯示和存檔位置 */
const fileKey = (f: FileDoc) => f.fid ?? f.project + '/' + f.name;
/** 存在存檔資料夾裡的專案（雲端模式才有的專案不算）；沒有雲端專案時就是原本那個陣列（存檔靠比對參照判斷有沒有改） */
let lpMemo: { src: string[]; extra: string[]; saved: string[]; out: string[] } | null = null;
function localProjects(p: ProjectData): string[] {
  const extra = useStore.getState().cloudProjects;
  if (!extra.length) return p.projects;
  if (lpMemo && lpMemo.src === p.projects && lpMemo.extra === extra && lpMemo.saved === saved.projects) return lpMemo.out;
  const out = p.projects.filter((x) => !extra.includes(x));
  // 跟已存的一樣：用已存的那個陣列（存檔靠比對參照判斷有沒有改）
  const same = out.length === saved.projects.length && out.every((x, i) => x === saved.projects[i]);
  lpMemo = { src: p.projects, extra, saved: saved.projects, out: same ? saved.projects : out };
  return lpMemo.out;
}
/** 存在存檔資料夾裡的檔案（雲端模式的 Google 試算表不算） */
const localFiles = (p: ProjectData) => p.files.filter((f) => !f.cloud);

/** 上次存檔時的內容（資料都是不可變更新，所以比對參照就知道有沒有改過） */
let saved = {
  tags: undefined as ProjectData['tagSettings'],
  files: new Map<string, FileDoc>(),
  customs: null as CustomMark[] | null,
  dicts: new Map<string, string>(),
  projects: [] as string[],
};
let lastAttempt = 0;
let closing = false;

// 暫存復原：已經寫進去的檔案內容（依檔案 key）與清單；recPending 代表有新的變動還沒暫存
let rec = { files: new Map<string, FileDoc>(), state: '' };
let recPending = false;
let recSince = 0;
/** 暫存復原刪不掉時記下來（狀態照樣重設，下次存檔或開啟時會再試） */
const warnClear = (e: unknown) => { console.warn(tx('save.001'), e); };
const resetRec = () => { rec = { files: new Map(), state: '' }; recPending = false; };
/** 暫存復原裡每個檔案內容的檔名 */
const recName = (f: FileDoc) => (f.fid ?? fileKey(f)).replace(/[\\/:*?"<>|]/g, '_') + '.json';

/** 自動存檔：把跟上次手動儲存不同的內容寫進暫存復原（只寫有改過的檔案） */
async function autosave() {
  const s = useStore.getState();
  const p = s.project;
  if (!p || !s.saveRoot) return;
  recPending = false;
  if (!isDirty()) {
    // 改回跟正式檔一樣了：暫存復原用不到
    if (rec.state) { await clearRecovery(s.saveRoot).catch(warnClear); resetRec(); }
    return;
  }
  const files: RecoveryState['files'] = [];
  const changed: { data: string; file: FileDoc }[] = [];
  const keep = new Map<string, FileDoc>();
  for (const f of localFiles(p)) {
    const k = fileKey(f);
    const same = saved.files.get(k) === f;
    const data = same ? undefined : recName(f);
    files.push({ key: k, project: f.project, name: f.name, ...(f.fid ? { fid: f.fid } : {}), ...(data ? { data } : {}) });
    if (!data) continue;
    keep.set(k, f);
    if (rec.files.get(k) !== f) changed.push({ data, file: f });
  }
  const state: RecoveryState = { files, projects: localProjects(p), customMarks: p.customMarks, nextMarkId: p.nextMarkId };
  const sig = JSON.stringify(state);
  if (!changed.length && sig === rec.state) return;
  try {
    await writeRecovery(s.saveRoot, state, changed);
    rec = { files: keep, state: sig };
  } catch { recPending = true; /* 下次再試 */ }
}

/** 馬上寫一次暫存復原（例如更新前） */
export function autosaveNow(): Promise<void> {
  return serial(autosave);
}

/** 有變動：稍後自動存檔（管理專案之類的操作用） */
export function requestAutosave() {
  recPending = true; recSince = 0;
}

const dictSignature = (terms: GlossaryTerm[], did = '') => JSON.stringify([did, ...terms.map((t) => [t.term, t.en, t.note])]);
/** 各本字典的 ID（依「專案/字典」） */
const dictIds = (p: ProjectData) => new Map(p.dicts.map((d) => [dictKey(d.project, d.name), d.did ?? '']));

/**
 * 依「專案/字典」分組的詞條；沒有詞條的字典也算一組。
 * 還沒讀內容的字典、雲端字典不在存檔資料夾的管理範圍：不算（不會被當成空的寫掉）
 */
function dictGroups(p: ProjectData) {
  const groups = new Map<string, GlossaryTerm[]>();
  const skip = new Set(p.dicts.filter((d) => d.unloaded || d.cloud).map((d) => dictKey(d.project, d.name)));
  p.dicts.forEach((d) => { if (!d.unloaded && !d.cloud) groups.set(dictKey(d.project, d.name), []); });
  p.glossary.forEach((t) => {
    const k = dictKey(t.proj, t.dict);
    if (skip.has(k)) return;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  });
  return groups;
}

/** 正在讀的字典（同一本不重複讀） */
const readingDicts = new Set<string>();
/**
 * 讀還沒讀內容的字典（打開開關、或要整理字典之前）。
 * 讀之前就加進去的詞條保留，跟讀到的合在一起（之後照常存檔）
 */
export async function loadDictContents(list: DictInfo[]) {
  const root = useStore.getState().saveRoot;
  const todo = list.filter((d) => d.unloaded && !d.cloud && !readingDicts.has(dictKey(d.project, d.name)));
  if (!root || !todo.length) return;
  todo.forEach((d) => readingDicts.add(dictKey(d.project, d.name)));
  const got = new Map<string, { terms: GlossaryTerm[]; did: string }>();
  const bad: string[] = [];
  for (const d of todo) {
    try { got.set(dictKey(d.project, d.name), await readDictFull(root, d.project, d.name)); } catch { bad.push(tx('load.001', { name: d.project, v1: d.name + '.xlsx' })); }
  }
  todo.forEach((d) => readingDicts.delete(dictKey(d.project, d.name)));
  const p = useStore.getState().project;
  if (!p || useStore.getState().saveRoot !== root) return;
  const used = new Set(p.dicts.map((d) => d.did).filter(Boolean));
  const dicts = p.dicts.map((d) => {
    const g = d.unloaded ? got.get(dictKey(d.project, d.name)) : undefined;
    if (!g) return d;
    // ID：檔案裡有、而且沒跟別本重複就沿用，不然配新的（存檔時寫進去）
    const did = g.did && !used.has(g.did) ? g.did : newFileId();
    used.add(did);
    const k = dictKey(d.project, d.name);
    if (did === g.did) saved = { ...saved, dicts: new Map(saved.dicts).set(k, dictSignature(g.terms, did)) };
    return { project: d.project, name: d.name, did };
  });
  const terms = [...got.values()].flatMap((g) => g.terms);
  useStore.setState({ project: { ...p, dicts, glossary: [...p.glossary, ...terms] } });
  if (bad.length) useStore.setState((st) => ({ unreadable: [...(st.unreadable ?? []), ...bad] }));
  // 讀之前就加了詞條、或剛配了 ID：存一次
  if (dictsDirty()) void saveDicts();
}

/** 全部還沒讀的字典都讀進來（整理字典、管理專案、換存檔資料夾之前） */
export const loadAllDicts = () => loadDictContents(useStore.getState().project?.dicts ?? []);

/** 啟用中的字典還沒讀：讀進來；要整理字典的視窗打開時全部讀 */
function watchDictLoads() {
  useStore.subscribe((s, prev) => {
    if (!s.project) return;
    const opened = (s.manageDictsOpen && !prev.manageDictsOpen) || (!!s.filingDialog && !prev.filingDialog && !s.cloudMode)
      || (s.dictPasteOpen && !prev.dictPasteOpen) || (!!s.termDraft && !prev.termDraft) || (!!s.moveTarget && !prev.moveTarget);
    if (opened) { void loadAllDicts(); return; }
    if (s.project.dicts === prev.project?.dicts && s.file === prev.file && dictCtxOf(s) === dictCtxOf(prev) && s.cloudMode === prev.cloudMode) return;
    if (!s.project.dicts.some((d) => d.unloaded)) return;
    const ctx = dictCtxOf(s);
    void loadDictContents(s.project.dicts.filter((d) => d.unloaded && ctx.on(d)));
  });
}

/**
 * 記下「正式檔目前的內容」。字典的已存紀錄只在真的寫進字典檔時才更新，
 * 所以平常不動（withDicts 只在剛從硬碟讀進來時用）。
 */
function markSaved(p: ProjectData, withDicts = false) {
  saved = {
    files: new Map(localFiles(p).map((f) => [fileKey(f), f])),
    customs: p.customMarks,
    tags: p.tagSettings,
    dicts: withDicts ? new Map([...dictGroups(p)].map(([d, t]) => [d, dictSignature(t, dictIds(p).get(d))])) : saved.dicts,
    projects: localProjects(p),
  };
}

/** 存檔失敗的原因，翻成看得懂的話（Windows 的錯誤代碼） */
export function saveReason(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e);
  if (/os error 32|os error 33|being used by another process|used by another/i.test(m)) return tx('save.002');
  if (/os error 5\b|access is denied|permission denied/i.test(m)) return tx('save.003');
  if (/os error 123|os error 161|invalid filename|syntax is incorrect/i.test(m)) return tx('save.004');
  if (/os error 112|not enough space|no space/i.test(m)) return tx('save.005');
  if (/os error (2|3)\b|cannot find|not found/i.test(m)) return tx('save.006');
  return m.length > 80 ? m.slice(0, 80) + '…' : m;
}

/** Excel 一格最多 32767 字；超過的格子列出位置 */
/** 存檔時會超過 Excel 一格上限的條目（給人看的位置）；有的話這個檔案存不進去 */
function longCellsOf(f: FileDoc): string[] {
  const out: string[] = [];
  f.sheets.forEach((sh) => sh.entries.forEach((e, i) => {
    if (!entryFits(e)) out.push(tx('save.longAt', { project: f.project, file: f.name, sheet: sh.name, n: i + 1 }));
  }));
  return out;
}

/** 檔案有沒有還沒存的修改（字典另外存，不算在這裡） */
export function isDirty(): boolean {
  const p = useStore.getState().project;
  if (!p) return false;
  if (p.customMarks !== saved.customs || localProjects(p) !== saved.projects || p.tagSettings !== saved.tags) return true;
  const files = localFiles(p);
  if (saved.files.size !== files.length) return true;
  return files.some((f) => saved.files.get(fileKey(f)) !== f);
}

/** 字典有沒有還沒存的修改 */
function dictsDirty(): boolean {
  const p = useStore.getState().project;
  if (!p) return false;
  const groups = dictGroups(p);
  if (saved.dicts.size !== groups.size) return true;
  const ids = dictIds(p);
  return [...groups].some(([d, t]) => saved.dicts.get(d) !== dictSignature(t, ids.get(d)));
}

// 存檔一次只做一件事：檔案和字典的存檔排隊進行，避免同時寫入、互相蓋掉「已存」的紀錄
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

function lastPosition(): LastPosition | undefined {
  const s = useStore.getState();
  if (!s.project || !s.project.files.length) return undefined;
  const { fileDoc, sheet, sel, entry } = currentOf(s);
  return { project: fileDoc.project, file: fileDoc.name, sheet: sheet.name, index: sel, id: entry?.id ?? '' };
}

/**
 * 存檔。成功回傳 true；檔案被 Excel 開著之類的失敗會標成「未存檔」，之後自動重試。
 * ask：可以跳出詢問（同名衝突、格子太長）。自動重試時不問：同名衝突當成取消、也不跳太長提示。
 */
export function saveNow(ask = true): Promise<boolean> {
  return serial(() => saveNowInner(ask));
}

/** 存檔本身（已經在排隊裡時直接呼叫，避免排隊等自己） */
async function saveNowInner(ask = true): Promise<boolean> {
  {
    const ok = await saveAll(ask);
    const s = useStore.getState();
    if (ok && !isDirty()) {
      // 正式檔已經是最新的：記下這個版本（含檔案順序），刪掉暫存復原
      if (s.project) markSaved(s.project);
      // 「要不要恢復」的詢問還開著時不能刪暫存復原（使用者可能要按恢復）
      if (!pendingRecovery) {
        await clearRecovery(s.saveRoot).catch(warnClear);
        resetRec();
      }
    } else {
      // 還有沒存進去的修改：暫存復原馬上改成只剩這些
      requestAutosave();
    }
    return ok;
  }
}

/** 字典改了就馬上存（新增詞條、新字典、修改字典），不等自動存檔 */
export function saveDicts(): Promise<boolean> {
  return serial(async () => {
    const s = useStore.getState();
    const p = s.project;
    if (!p || !s.saveRoot || !dictsDirty()) return true;
    const errors: SaveError[] = [];
    const dicts = new Map(saved.dicts);
    const groups = dictGroups(p);
    for (const k of saved.dicts.keys()) {
      if (groups.has(k)) continue;
      const i = k.indexOf('/');
      // 整個專案被刪掉時，交給檔案存檔一起處理
      if (!p.projects.includes(k.slice(0, i))) continue;
      try { await trashDict(s.saveRoot, k.slice(0, i), k.slice(i + 1)); dicts.delete(k); } catch (e) { errors.push({ target: tx('save.007', { k }), reason: saveReason(e) }); }
    }
    const ids = dictIds(p);
    for (const [k, terms] of groups) {
      const sig = dictSignature(terms, ids.get(k));
      if (saved.dicts.get(k) === sig) continue;
      const i = k.indexOf('/');
      try { await writeDict(s.saveRoot, k.slice(0, i), k.slice(i + 1), terms, ids.get(k)); dicts.set(k, sig); } catch (e) { errors.push({ target: tx('save.007', { k }), reason: saveReason(e) }); }
    }
    saved = { ...saved, dicts };
    if (errors.length) useStore.setState({ saveStatus: 'error', saveErrors: errors });
    return !errors.length;
  });
}

/** 問使用者：新位置已經有別的檔案 */
const askClash = (project: string, name: string) => new Promise<'overwrite' | 'rename' | 'cancel'>((resolve) => {
  useStore.setState({ fileClash: { project, name, resolve: (c) => { useStore.setState({ fileClash: null }); resolve(c); } } });
});

/** 換存檔資料夾時，使用者在同名衝突裡選了「用目前的」的檔案位置：這次換資料夾的存檔直接覆蓋，不再問 */
const overwriteOnSwitch = new Set<string>();

async function saveAll(ask = true): Promise<boolean> {
  const s = useStore.getState();
  if (!s.project || !s.saveRoot) return true;
  // 存檔途中檔案可能被改名（新位置已經有別的檔案時）：p 跟著換成新的
  let p: ProjectData = s.project;
  lastAttempt = Date.now();
  useStore.setState({ saveStatus: 'saving' });
  let ok = true, cancelled = false;
  const errors: SaveError[] = [];
  const fail = (target: string, e: unknown) => { ok = false; errors.push({ target, reason: saveReason(e) }); };
  const done = { files: new Map(saved.files), customs: saved.customs, tags: saved.tags, dicts: new Map(saved.dicts), projects: saved.projects };
  // 刪掉（或搬走）的專案、檔案、字典移到資源回收筒（專案資料夾等全部寫好才移，見最後）
  const gone = saved.projects.filter((x) => !localProjects(p).includes(x));
  const byKey = new Map(p.files.map((f) => [fileKey(f), f]));
  for (const [k, f] of saved.files) {
    if (byKey.has(k)) continue;
    try { if (!gone.includes(f.project)) await trashFile(s.saveRoot, f.project, f.name); done.files.delete(k); } catch (e) { fail(`${f.project} / ${f.name}`, e); }
  }
  const groups = dictGroups(p);
  for (const k of saved.dicts.keys()) {
    if (groups.has(k)) continue;
    const i = k.indexOf('/');
    try { if (!gone.includes(k.slice(0, i))) await trashDict(s.saveRoot, k.slice(0, i), k.slice(i + 1)); done.dicts.delete(k); } catch (e) { fail(tx('save.007', { k }), e); }
  }
  // 還沒有檔案時不必建立專案資料夾（只存字典）
  if (p.files.length || saved.files.size || localProjects(p) !== saved.projects || p.tagSettings !== saved.tags) {
    const customsChanged = p.customMarks !== saved.customs;
    const long: string[] = [];
    // 改名、搬專案的舊位置：等所有檔案都寫好之後才移走（兩個檔案互換名稱時，舊位置正好是另一個檔案的新位置）
    const moved: FileDoc[] = [];
    const ours = new Set([...p.files, ...saved.files.values()].map((f) => f.fid).filter((x): x is string => !!x));
    for (let f of localFiles(p)) {
      // 自訂標記改了名稱也要重寫，因為「標記」欄寫的是名稱
      if (saved.files.get(fileKey(f)) === f && !customsChanged) continue;
      const old = saved.files.get(fileKey(f));
      // 選了「重新命名」避開外部檔案：原本的位置現在是使用者要保留的外部檔案，不能當成舊位置丟掉
      let keepOld = false;
      try {
        // 有格子超過 Excel 的上限：這個檔案存不進去，跳過（其他照存），請使用者縮短。先檢查這個，免得先問了同名衝突、甚至丟掉外部檔，結果還是存不進去
        const tooLong = longCellsOf(f);
        if (tooLong.length) { long.push(...tooLong); cancelled = true; continue; }
        // 要寫的位置上已經有別的檔案（新位置，或原本的檔案在外面被同名的別人的檔案蓋掉了）：問使用者（換資料夾時已經選了覆蓋的不再問）。
        // 每次存檔都看，只讀設定頁的檔案 ID
        if (!overwriteOnSwitch.has(diskKey(f.project, f.name)) && await foreignFileAt(s.saveRoot, f.project, f.name, ours, !!f.fid && freshIds.has(f.fid))) {
          // 自動重試時不問：當成取消，等使用者自己存檔時再問
          if (!ask) { cancelled = true; continue; }
          const choice = await askClash(f.project, f.name);
          if (choice === 'cancel') { cancelled = true; continue; }
          if (choice === 'overwrite') await io.trash(io.join(s.saveRoot, f.project, safeFileName(f.name) + '.xlsx'));
          else {
            const target = diskKey(f.project, f.name);
            f = await renameToFree(s.saveRoot, f);
            if (old && diskKey(old.project, old.name) === target) keepOld = true;
            p = useStore.getState().project!;
          }
        }
        await writeFile(s.saveRoot, f, p.customMarks);
        done.files.set(fileKey(f), f);
        // 改了名稱或搬了專案：記下舊位置（只差大小寫時是同一個檔案，不用移）
        if (old && !keepOld && diskKey(old.project, old.name) !== diskKey(f.project, f.name) && !gone.includes(old.project)) moved.push(old);
      } catch (e) { fail(`${f.project} / ${f.name}`, e); }
    }
    // 舊位置移到資源回收筒；正好是現在某個檔案的位置就不動
    const taken = new Set(p.files.map((f) => diskKey(f.project, f.name)));
    for (const old of moved) {
      if (taken.has(diskKey(old.project, old.name))) continue;
      await trashFile(s.saveRoot, old.project, old.name).catch(() => undefined);
    }
    // 有檔案因為格子太長存不進去：每次存檔都提示（不然使用者不知道為什麼沒存）
    if (long.length && ask) useStore.setState({ longCells: long });
    try { await writeMeta(s.saveRoot, { ...p, projects: localProjects(p) }, lastPosition()); if (ok) { done.customs = p.customMarks; done.projects = localProjects(p); done.tags = p.tagSettings; } } catch (e) { fail(tx('save.009'), e); }
    // 專案只改了大小寫：資料夾名稱也跟著改（Windows 不會自己改）
    try { for (const x of await fixProjectCase(s.saveRoot, localProjects(p))) fail(`${x}`, new Error('rename')); } catch { /* 下次存檔再試 */ }
  }
  const ids = dictIds(p);
  for (const [k, terms] of groups) {
    const sig = dictSignature(terms, ids.get(k));
    if (saved.dicts.get(k) === sig) continue;
    const i = k.indexOf('/');
    try { await writeDict(s.saveRoot, k.slice(0, i), k.slice(i + 1), terms, ids.get(k)); done.dicts.set(k, sig); } catch (e) { fail(tx('save.007', { k }), e); }
  }
  // 刪掉、改名的專案：新位置都寫好了才把舊資料夾移走，寫失敗時舊的還留著（下次存檔再移）。
  // 只改大小寫時新舊是同一個資料夾，不移
  const left = gone.filter((x) => !localProjects(p).some((y) => sameName(x, y)));
  if ((!ok || cancelled) && left.length) done.projects = saved.projects;
  else {
    for (const x of left) {
      try { await trashProject(s.saveRoot, x); } catch (e) { fail(tx('save.008', { x }), e); done.projects = saved.projects; }
    }
  }
  saved = done;
  const dirty = isDirty();
  useStore.setState({ saveStatus: !ok ? 'error' : dirty ? 'dirty' : 'saved', saveErrors: errors });
  return ok && !cancelled;
}

/** 檔案改成「名稱 (2)」這類存檔資料夾和軟體裡都沒用過的名稱；回傳改好名稱的檔案 */
async function renameToFree(root: string, f: FileDoc): Promise<FileDoc> {
  const p = useStore.getState().project!;
  const used = (n: string) => p.files.some((x) => x !== f && x.project === f.project && nameKey(x.name) === nameKey(n));
  let name = f.name;
  for (let k = 2; ; k++) {
    name = `${f.name} (${k})`;
    if (!used(name) && !(await io.exists(io.join(root, f.project, safeFileName(name) + '.xlsx')))) break;
  }
  const renamed = { ...f, name };
  const cur = useStore.getState().project!;
  useStore.setState({ project: { ...cur, files: cur.files.map((x) => (x === f || (f.fid && x.fid === f.fid) ? renamed : x)) } });
  return renamed;
}

/** 手動存檔（儲存鈕、Ctrl+S）：存好後在畫面中間提示 */
export async function manualSave() {
  const ok = await saveNow();
  if (ok) useStore.setState((s) => ({ toast: { text: tx('save.010'), k: (s.toast?.k ?? 0) + 1 } }));
}

// ---- 設定檔 ----
let config: AppConfig = {};
let configTimer: ReturnType<typeof setTimeout> | undefined;

async function persistConfig(patch: Partial<AppConfig> = {}) {
  const s = useStore.getState();
  config = {
    ...config, ...patch,
    saveRoot: s.saveRoot, autosaveMin: s.autosaveMin, uiLang: s.uiLang, devMode: s.devMode, showIds: s.showIds, aiEnabled: s.aiEnabled, setOpen: s.setOpen, localFilters: s.localFilters, localFilterSets: s.localFilterSets, lastDict: s.lastDict, aiSkillTranslate: s.aiSkillTranslate, aiSkillVerify: s.aiSkillVerify, aiExtra: s.aiExtra, theme: s.theme, accent: s.accent, customAccents: s.customAccents, rainbowUnlocked: s.rainbowUnlocked, fonts: s.fonts, recentFonts: s.recentFonts,
    shortcuts: s.shortcuts, checkSettings: s.checkSettings, checksOn: s.checksOn, workBoxes: s.workBoxes, workFit: s.workFit, workH: s.workH ?? undefined, workSplit: s.workSplit, workLayout: s.workLayout, dictOverrides: s.dictOverrides, dictPersonal: s.dictPersonal, filing: s.filing, fileOrder: s.fileOrder, tmMin: s.tmMin, tmAuto: s.tmAuto, quickSearch: s.quickSearch, dictSettings: s.dictSettings, tmOverrides: s.tmOverrides, general: s.general, collapsedProjects: s.collapsedProjects, colWidths: s.colWidths, finishLine: s.finishLine, lengthPresets: s.lengthPresets,
  };
  try { await saveConfig(config); } catch { /* 設定存不下不影響使用 */ }
  // 啟動畫面用：下次一開就知道要鋪什麼底色
  try { localStorage.setItem('verso-boot', JSON.stringify({ theme: s.theme, accent: s.accent, lang: s.uiLang })); } catch { /* 存不下就算了 */ }
}

/** 回到上次的位置；條目被刪了就停在最接近的一條，頁簽不在就回到檔案開頭 */
function restorePosition(p: ProjectData, last?: LastPosition) {
  if (!last) return;
  const f = p.files.findIndex((x) => x.name === last.file && (!last.project || x.project === last.project));
  if (f < 0) return;
  // 有記工作進度的檔案：各頁簽已經在上次的位置，只要換到這個檔案
  if (hasPlace(p.files[f].fid)) { useStore.setState({ file: f }); return; }
  const sh = p.files[f].sheets.findIndex((x) => x.name === last.sheet);
  if (sh < 0) { useStore.setState({ file: f }); return; }
  const entries = p.files[f].sheets[sh].entries;
  let i = last.id ? entries.findIndex((e) => e.id === last.id) : -1;
  if (i < 0) i = Math.min(last.index, Math.max(0, entries.length - 1));
  const s = useStore.getState();
  useStore.setState({ file: f, sheetBy: { ...s.sheetBy, [f]: sh }, selBy: { ...s.selBy, [f + ':' + sh]: i } });
}

/** 啟動：讀設定、載入存檔資料夾裡所有專案的檔案和字典 */
/**
 * 重新掃描主程式資料夾 lang 裡的語言包（開軟體、打開語言選單、按「添加語言包」時）。
 * 正在用的語言包內容變了就重新套用；讀不了的語言包不跳錯誤，全部用英文補。
 */
export async function refreshLangPacks() {
  const found = await appLangDir().then(readLangPacks).catch(() => new Map<string, [string, string][] | null>());
  const lang = useStore.getState().uiLang;
  const changed = setPacks(found, lang);
  useStore.setState({ langPacks: [...found.keys()].sort((a, b) => a.localeCompare(b)) });
  if (changed) { applyLang(lang); useStore.setState((st) => ({ langStamp: st.langStamp + 1 })); }
}

/** 外掛的啟動（registry 的 VersoPlugin 只用到這兩個，避免互相 import） */
interface Boot { start?: (step: (p: number, text: string) => void) => void | Promise<void>; slowStart?: () => Promise<boolean> }

/** 載入時剛配了檔案 ID 的舊檔：磁碟上那份還沒有 ID，存檔時不要當成別人的檔案 */
const freshIds = new Set<string>();

export async function startApp(boots: Boot[] = []) {
  // 先檢查更新：選了更新就會裝好並重開，不必繼續啟動
  if (await checkAtStartup()) return;
  // 外掛啟動要花時間（例如雲端模式讀 Google 表）：存檔資料夾的進度只走到 70%，後面留給外掛
  const slow = (await Promise.all(boots.map((b) => b.slowStart?.().catch(() => false) ?? Promise.resolve(false)))).some(Boolean);
  const local = slow ? 0.7 : 1;
  const step = (p: number, text: string) => useStore.setState({ loading: { p: p * local, text } });
  step(0.05, tx('save.011'));
  config = await loadConfig();
  const saveRoot = config.saveRoot || await io.defaultRoot();
  const st = useStore.getState();
  useStore.setState({
    saveRoot,
    autosaveMin: config.autosaveMin ?? 1,
    theme: config.theme ?? st.theme,
    accent: config.accent ?? st.accent,
    customAccents: config.customAccents ?? [],
    rainbowUnlocked: config.rainbowUnlocked ?? false,
    fonts: withFontDefaults(config.fonts),
    recentFonts: config.recentFonts ?? [],
    shortcuts: config.shortcuts ? { input: { ...st.shortcuts.input, ...migrateSheets(config.shortcuts.input) }, list: { ...st.shortcuts.list, ...migrateSheets(migrateList(config.shortcuts.list)) } } : st.shortcuts,
    checkSettings: config.checkSettings ? { ...st.checkSettings, ...config.checkSettings } : st.checkSettings,
    dictOverrides: config.dictOverrides ?? {},
    dictPersonal: config.dictPersonal ?? {},
    filing: { ...emptyFiling(), ...config.filing },
    fileOrder: config.fileOrder ?? [],
    tmMin: config.tmMin ?? 65,
    tmAuto: config.tmAuto ?? false,
    quickSearch: config.quickSearch ? { ...DEFAULT_QS, ...config.quickSearch } : DEFAULT_QS,
    dictSettings: config.dictSettings ? { ...DEFAULT_DICT, ...config.dictSettings } : DEFAULT_DICT,
    tmOverrides: config.tmOverrides ?? {},
    general: config.general ? { ...DEFAULT_GENERAL, ...config.general, order: [...new Set([...(config.general.order ?? []).filter((b) => DEFAULT_GENERAL.order.includes(b)), ...DEFAULT_GENERAL.order])] } : DEFAULT_GENERAL,
    collapsedProjects: config.collapsedProjects ?? [],
    colWidths: config.colWidths?.length === 4 ? config.colWidths : st.colWidths,
    finishLine: config.finishLine ?? true,
    checksOn: config.checksOn ?? true,
    workBoxes: config.workBoxes ?? {},
    workFit: config.workFit ?? 'auto',
    workH: config.workH ?? null,
    workSplit: config.workSplit && config.workSplit > 0 && config.workSplit < 1 ? config.workSplit : 0.5,
    workLayout: config.workLayout ?? 'auto',
    lengthPresets: config.lengthPresets ?? [],
    // 第一次開啟（設定裡沒有）時跟系統語言
    uiLang: config.uiLang || systemLang(),
    devMode: !!config.devMode,
    showIds: !!config.devMode && !!config.showIds,
    aiEnabled: !!config.devMode && !!config.aiEnabled,
    setOpen: config.setOpen ?? {},
    localFilters: mergeTabFilters(config.localFilters ?? {}),
    localFilterSets: config.localFilterSets ?? {},
    lastDict: config.lastDict ?? {},
    aiSkillTranslate: config.aiSkillTranslate ?? '',
    aiSkillVerify: config.aiSkillVerify ?? '',
    aiExtra: config.aiExtra ?? '',
  });
  setIdMarks(useStore.getState().devMode && useStore.getState().showIds);
  applyLang(useStore.getState().uiLang);

  let project: ProjectData = { files: [], customMarks: [], nextMarkId: 1, glossary: [], dicts: [], projects: sortProjects([]), refs: [] };
  let last: LastPosition | undefined;
  let migrated = false;
  let newIds: string[] = [];
  try {
    try { localStorage.setItem('verso-boot', JSON.stringify({ theme: useStore.getState().theme, accent: useStore.getState().accent, lang: useStore.getState().uiLang })); } catch { /* 存不下就算了 */ }
    // 語言包出錯絕不能擋住載入工作區
    if (!config.langPacksMoved) {
      // 舊版放在存檔資料夾「語言」裡的語言包，複製到主程式資料夾的 lang（原檔不動），之後不再做
      try { await copyOldPacks(saveRoot); config = { ...config, langPacksMoved: true }; await saveConfig(config); } catch { /* 下次再試 */ }
    }
    await refreshLangPacks().catch(() => undefined);
    step(0.12, tx('save.012'));
    const r = await loadWorkspace(saveRoot, step, useStore.getState().dictOverrides);
    project = r.data; last = r.last; migrated = r.remapped; newIds = r.newIds;
    if (r.unreadable.length) useStore.setState({ unreadable: r.unreadable });
  } catch { /* 讀不到就從空的開始 */ }
  // 各檔案的工作進度：先讀好，下面換上專案時就回到記下的位置
  await startPlaces();
  // 先記下已存的內容再換專案，避免監聽到變動時誤判成未存
  markSaved(project, true);
  useStore.setState({ project, file: 0, sheetBy: {}, selBy: {}, history: emptyHistory(), saveStatus: 'saved' });
  // 上次沒有正常關閉，留下了暫存復原：進主畫面後問要不要恢復。
  // 要在排程 saveNow 之前讀好、設好 pendingRecovery，saveNowInner 才看得到，不會在使用者決定前就把暫存復原清掉
  try {
    const r = await readRecovery(saveRoot);
    // 暫存的內容跟正式檔一模一樣（例如存好之後沒來得及清掉）：不用問，直接清掉
    if (r && sameAsOfficial(r, project)) await clearRecovery(saveRoot).catch(warnClear);
    else if (r) { pendingRecovery = r; useStore.setState({ recoveryAsk: true }); }
  } catch { /* 讀不到就當沒有 */ }
  // 舊版的自訂標記合併後要重寫一次（檔案裡的標記編號、工作區設定檔）
  // 格式轉換，不是使用者的修改：直接寫回正式檔
  if (migrated) { saved = { ...saved, files: new Map(), customs: null }; useStore.setState({ saveStatus: 'dirty' }); setTimeout(() => { void saveNow(); }, 0); }
  // 舊檔案剛配了 ID：記成未存，馬上存一次把 ID 寫進去
  if (newIds.length) {
    const ids = new Set(newIds);
    newIds.forEach((x) => freshIds.add(x));
    project.files.forEach((f) => { if (f.fid && ids.has(f.fid)) saved.files.delete(fileKey(f)); });
    project.dicts.forEach((d) => { if (d.did && ids.has(d.did)) saved.dicts.delete(dictKey(d.project, d.name)); });
    setTimeout(() => { void saveNow(); }, 0);
  }
  restorePosition(project, last);
  // 翻譯記憶：讀存檔資料夾的記憶檔
  startTm();
  // 外掛啟動（雲端模式：讀雲端資料、打開上次的檔案、回到上次的條目）做完才進主畫面
  let booted = false;
  for (const b of boots) {
    // 網路很慢時最多等 30 秒就先進主畫面（外掛照樣在背景做完）
    const run = Promise.resolve().then(() => b.start?.((p, text) => !booted && useStore.setState({ loading: { p: local + (1 - local) * Math.min(1, Math.max(0, p)), text } }))).catch(() => undefined);
    await Promise.race([run, new Promise((r) => setTimeout(r, 30_000))]);
  }
  booted = true;
  useStore.setState({ loading: { p: 1, text: tx('save.013') } });
  startFolderWatch();
  trimPlacesLater();
  // 讓進度條停在填滿的樣子一下再進主畫面
  setTimeout(() => useStore.setState({ loading: null }), 220);
  watch();
}

let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  watchDictLoads();
  watchDone();

  // 換語言：之後的文字都用新語言（畫面由 App 整個重畫）
  useStore.subscribe((s, prev) => { if (s.uiLang !== prev.uiLang) applyLang(s.uiLang); });
  // 顯示字句 ID 開關：文字重新產生（藏不藏代號），畫面整個重畫一次
  useStore.subscribe((s, prev) => {
    const on = s.devMode && s.showIds, was = prev.devMode && prev.showIds;
    if (on === was) return;
    setIdMarks(on);
    useStore.setState((st) => ({ langStamp: st.langStamp + 1 }));
  });
  // 換存檔資料夾：語言包也換成新資料夾裡的
  // 內容一有變動就標成未存
  let dictTimer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, prev) => {
    // 字典內容變了：稍等一下（連續修改合成一次）就存
    if (s.project && (s.project.glossary !== prev.project?.glossary || s.project.dicts !== prev.project?.dicts)) {
      clearTimeout(dictTimer);
      dictTimer = setTimeout(() => { void saveDicts(); }, 300);
    }
    if (s.project !== prev.project) {
      if (!recPending) { recPending = true; recSince = Date.now(); }
      if (s.saveStatus !== 'saving') {
        const dirty = isDirty();
        if (dirty && s.saveStatus === 'saved') useStore.setState({ saveStatus: 'dirty' });
        if (!dirty && s.saveStatus === 'dirty') useStore.setState({ saveStatus: 'saved' });
      }
    }
    // 設定改了就存到設定檔
    if (s.theme !== prev.theme || s.accent !== prev.accent || s.customAccents !== prev.customAccents || s.rainbowUnlocked !== prev.rainbowUnlocked || s.fonts !== prev.fonts || s.recentFonts !== prev.recentFonts || s.shortcuts !== prev.shortcuts || s.checkSettings !== prev.checkSettings
      || s.dictOverrides !== prev.dictOverrides || s.dictPersonal !== prev.dictPersonal || s.filing !== prev.filing || s.fileOrder !== prev.fileOrder || s.tmMin !== prev.tmMin || s.tmAuto !== prev.tmAuto || s.quickSearch !== prev.quickSearch || s.dictSettings !== prev.dictSettings || s.tmOverrides !== prev.tmOverrides || s.general !== prev.general || s.collapsedProjects !== prev.collapsedProjects || s.colWidths !== prev.colWidths || s.finishLine !== prev.finishLine || s.checksOn !== prev.checksOn || s.workBoxes !== prev.workBoxes || s.workFit !== prev.workFit || s.workH !== prev.workH || s.workSplit !== prev.workSplit || s.workLayout !== prev.workLayout || s.lengthPresets !== prev.lengthPresets || s.autosaveMin !== prev.autosaveMin || s.saveRoot !== prev.saveRoot || s.uiLang !== prev.uiLang || s.devMode !== prev.devMode || s.showIds !== prev.showIds || s.aiEnabled !== prev.aiEnabled || s.setOpen !== prev.setOpen || s.localFilters !== prev.localFilters || s.localFilterSets !== prev.localFilterSets || s.lastDict !== prev.lastDict || s.aiSkillTranslate !== prev.aiSkillTranslate || s.aiSkillVerify !== prev.aiSkillVerify || s.aiExtra !== prev.aiExtra) {
      clearTimeout(configTimer);
      configTimer = setTimeout(() => void persistConfig(), 400);
    }
  });

  // 定時檢查：到了間隔就自動存到暫存復原；手動儲存失敗的話每 10 秒重試
  setInterval(() => {
    const s = useStore.getState();
    if (s.saveStatus === 'saving' || s.recoveryAsk) return;
    if (s.saveStatus === 'error' && Date.now() - lastAttempt >= 10_000) { void saveNow(false); return; }
    if (recPending && Date.now() - recSince >= s.autosaveMin * 60_000) void serial(autosave);
  }, 5_000);

  // 關閉視窗時，有未存的修改就先問
  if (isTauri()) {
    void getCurrentWindow().onCloseRequested(async (ev) => {
      if (closing) return;
      // AI 還在工作：先問要不要停止，不停止就不關
      if (useStore.getState().aiBusy) {
        ev.preventDefault();
        if (!(await aiAllows())) return;
        // 等 AI 真的停下來（已經寫回的內容收好）再照常關閉，最多等 5 秒
        for (let k = 0; k < 50 && useStore.getState().aiBusy; k++) await new Promise((r) => setTimeout(r, 100));
        useStore.setState({ aiBusy: false });
        void getCurrentWindow().close();
        return;
      }
      if (isDirty() || useStore.getState().saveStatus === 'error') {
        ev.preventDefault();
        useStore.setState({ askSave: { kind: 'close' } });
        return;
      }
      ev.preventDefault();
      await finishAndClose();
    });
  }
}

/** 關閉前記下位置，然後真的關掉視窗 */
async function finishAndClose() {
  closing = true;
  await flushBeforeExit();
  if (isTauri()) await getCurrentWindow().destroy();
}

/** 軟體要結束前（關閉、更新）：字典、專案設定（含目前位置）、軟體設定都寫進去 */
export async function flushBeforeExit() {
  clearInputDrafts();
  await runBeforeExit();
  await saveDicts();
  const p = useStore.getState().project;
  if (p && p.files.length) { try { await writeMeta(useStore.getState().saveRoot, p, lastPosition()); } catch { /* 忽略 */ } }
  await persistConfig();
}

/**
 * 離開目前檔案的總入口：任何會換到別的檔案的操作都經過這裡。
 * 有未存的修改就先問；target 是要去的檔案（新建檔案時是 null），go 拿到那個檔案現在的位置再執行。
 */
export function leaveFile(target: FileDoc | null, go: (index: number) => void) {
  const s = useStore.getState();
  const key = target ? fileKey(target) : null;
  const cur = s.project?.files[s.file];
  if (target && cur && fileKey(cur) === key) { go(s.file); return; }
  if (isDirty()) { useStore.setState({ askSave: { kind: 'leave', target: key, go }, fileMenuOpen: false }); return; }
  go(indexOf(key));
}

const indexOf = (key: string | null) => (key === null ? -1 : useStore.getState().project?.files.findIndex((f) => fileKey(f) === key) ?? -1);

/** 內容已經跟正式檔一樣時，刪掉暫存復原（更新前用） */
export async function dropRecovery() {
  if (isDirty()) return;
  await serial(async () => { await clearRecovery(useStore.getState().saveRoot).catch(warnClear); resetRec(); });
}

/** 會關掉目前內容的動作（例如更新）：有未儲存的修改就先問「儲存／不儲存／取消」，選好了才執行 */
export function askSaveThen(go: () => void, kind: 'update' | 'root' = 'update') {
  if (!isDirty() && useStore.getState().saveStatus !== 'error') { go(); return; }
  useStore.setState({ askSave: { kind, go }, fileMenuOpen: false });
}

/** 檔案選單切換檔案 */
export function requestFile(i: number) {
  const s = useStore.getState();
  if (i === s.file) { s.set({ fileMenuOpen: false }); return; }
  const target = s.project?.files[i];
  if (!target) return;
  leaveFile(target, (idx) => { if (idx >= 0) useStore.getState().setFile(idx); });
}

/**
 * 不儲存：整個退回上次手動儲存的內容（檔案內容、新增刪除改名的檔案、專案、自訂標記），並刪掉暫存復原。
 * 上次儲存的內容一直記在記憶體裡，不用重讀硬碟。字典不受影響。
 */
async function discardChanges(target: string | null) {
  const s = useStore.getState();
  const p = s.project;
  if (!p) return;
  // 雲端檔案不在存檔裡：留著
  const files = [...saved.files.values(), ...p.files.filter((f) => f.cloud)];
  // 雲端才有的專案也不在存檔裡：留著
  const cloudOnly = p.projects.filter((x) => useStore.getState().cloudProjects.includes(x) && !saved.projects.includes(x));
  const next: ProjectData = { ...p, files, customMarks: saved.customs ?? p.customMarks, projects: saved.projects.length ? [...saved.projects, ...cloudOnly] : p.projects };
  const idx = Math.max(0, files.findIndex((f) => fileKey(f) === target));
  // 檔案可能少了，位置一律重設，避免指到不存在的檔案；再照記下的工作進度回到原本的條目
  rememberPlaces();
  useStore.setState({ project: next, file: idx, sheetBy: {}, selBy: {}, cellSel: null, reported: {}, viewOn: false, peek: false, saveStatus: 'saved' });
  applyPlaces();
  markSaved(next);
  // 復原紀錄是退回之前的內容，已經對不上了
  useStore.getState().clearUndo();
  // 跟自動存檔排隊：自動存檔正在寫的時候不能先清掉、再被它寫回已捨棄的內容
  await serial(async () => { await clearRecovery(s.saveRoot).catch(warnClear); resetRec(); });
}

// ---- 開啟時的暫存復原 ----

/** 檔案內容的指紋（不含軟體內部的條目編號）：用來比對暫存復原和正式檔是不是一樣 */
const docSig = (f: FileDoc) => JSON.stringify([f.project, f.name, f.lengthStd ?? null, f.sheets.map((sh) => [sh.name, sh.entries.map((e) => [
  e.id, e.speaker, e.src, e.tgt, e.mark, e.keptMark ?? '', e.note, e.sugg, e.pending, e.skipCheck, e.skipSugg ?? false, e.lengthStd ?? null, e.ver ?? null, e.upd ?? null,
])])]);

/** 暫存復原的內容跟剛讀進來的正式檔是不是完全一樣 */
function sameAsOfficial(r: NonNullable<Awaited<ReturnType<typeof readRecovery>>>, official: ProjectData): boolean {
  if (r.state.files.length !== official.files.length) return false;
  if (JSON.stringify(sortProjects(r.state.projects)) !== JSON.stringify(official.projects)) return false;
  if (JSON.stringify(r.state.customMarks ?? []) !== JSON.stringify(official.customMarks)) return false;
  const byKey = new Map(official.files.map((f) => [fileKey(f), f]));
  return r.state.files.every((x) => {
    const off = byKey.get(x.key);
    if (!off) return false;
    const rec = r.files.get(x.key);
    return !rec || docSig(rec) === docSig(off);
  });
}

let pendingRecovery: Awaited<ReturnType<typeof readRecovery>> = null;

/** 上次沒有正常關閉：恢復暫存的內容（之後要手動儲存才會寫進正式檔），或捨棄 */
export async function resolveRecovery(choice: 'restore' | 'discard') {
  const r = pendingRecovery;
  pendingRecovery = null;
  useStore.setState({ recoveryAsk: false });
  const s = useStore.getState();
  if (!r || !s.project) return;
  if (choice === 'discard') { await serial(async () => { await clearRecovery(s.saveRoot).catch(warnClear); resetRec(); }); return; }
  const official = new Map(s.project.files.map((f) => [fileKey(f), f]));
  const files = r.state.files.map((x) => r.files.get(x.key) ?? official.get(x.key)).filter((f): f is FileDoc => !!f);
  const next: ProjectData = {
    ...s.project, files,
    projects: sortProjects(r.state.projects),
    customMarks: Array.isArray(r.state.customMarks) ? r.state.customMarks : s.project.customMarks,
    nextMarkId: r.state.nextMarkId ?? s.project.nextMarkId,
  };
  // 停在原本開著的檔案
  const curKey = s.project.files[s.file] ? fileKey(s.project.files[s.file]) : null;
  const idx = Math.max(0, files.findIndex((f) => fileKey(f) === curKey));
  // 檔案的順序可能不一樣：位置照檔案換
  useStore.setState({ project: next, file: idx, ...movePos(s.project.files, files, s), cellSel: null, reported: {} });
  useStore.getState().clearUndo();
  // 啟動時可能已經因為別的原因把暫存復原資料夾清掉了：不能假設裡面還有這些檔案，
  // 一律當成沒有暫存過，讓下一次自動存檔把恢復的內容全部重新寫進去
  rec = { files: new Map(), state: '' };
  requestAutosave();
}

/** 詢問對話框的選擇 */
export async function resolveAskSave(choice: 'save' | 'discard' | 'cancel') {
  const ask = useStore.getState().askSave;
  useStore.setState({ askSave: null });
  if (!ask || choice === 'cancel') return;
  if (choice === 'save') {
    const ok = await saveNow();
    if (!ok) return; // 存不進去就不關、不切換，標題列會顯示「未存檔」
  }
  if (choice === 'discard') await discardChanges(ask.kind === 'leave' ? ask.target : null);
  if (ask.kind === 'close') {
    await finishAndClose();
    return;
  }
  if (ask.kind === 'update' || ask.kind === 'root') { ask.go(); return; }
  ask.go(indexOf(ask.target));
}

/** 更換存檔資料夾：之後的存檔都存到新資料夾，目前的內容馬上存一份過去 */
export async function changeSaveRoot(root: string) {
  if (!(await aiAllows())) return;
  // 選到的就是目前的存檔資料夾（換算成實際存放的位置後比，不分大小寫）：提示一下，什麼都不做
  const target = await saveRootFor(root).catch(() => root);
  if (samePath(target, useStore.getState().saveRoot)) { showToast(tx('save.sameRoot')); return; }
  // 有未儲存的修改：先問「儲存／不儲存／取消」，選好了才換
  askSaveThen(() => { void changeSaveRootNow(root); }, 'root');
}

/** 兩個資料夾路徑是不是同一個：不分大小寫、斜線方向，結尾的斜線不算 */
const samePath = (a: string, b: string) => {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
};

async function changeSaveRootNow(picked: string) {
  // 還沒讀的字典先讀進來，才會一起存到新資料夾
  await loadAllDicts();
  // 選的資料夾裡有別的東西：改存到裡面的「Verso」資料夾
  const root = await saveRootFor(picked).catch(() => picked);
  if (root !== picked) showToast(tx('save.014'));
  const p = useStore.getState().project;
  // 新資料夾已有同名的檔案或字典：先列出來讓使用者逐項選
  const items = p ? await findRootConflicts(root, p).catch(() => []) : [];
  if (items.length) { useStore.setState({ rootConflicts: { root, items } }); return; }
  await switchRoot(root);
}

/**
 * 處理同名衝突的選擇：useFolder 裡的項目改用資料夾裡原有的那份（讀進來取代軟體裡的），
 * 其他的用目前軟體裡的（存過去覆蓋）。
 */
export async function resolveRootConflicts(useFolder: RootConflict[]) {
  const s = useStore.getState();
  const rc = s.rootConflicts;
  useStore.setState({ rootConflicts: null });
  if (!rc || !s.project) return;
  let p = s.project;
  for (const c of useFolder) {
    try {
      if (c.kind === 'file') {
        const doc = await reloadFile(rc.root, c.project, c.name, p.customMarks);
        if (doc) p = { ...p, files: p.files.map((f) => (f.project === c.project && f.name === c.name ? doc : f)) };
      } else {
        const terms = await readDict(rc.root, c.project, c.name);
        p = { ...p, glossary: [...p.glossary.filter((g) => !(g.proj === c.project && g.dict === c.name)), ...terms] };
      }
    } catch { /* 讀不到就用軟體裡的 */ }
  }
  useStore.setState({ project: p });
  // 選了「用目前的」的檔案：這次換資料夾存檔時直接覆蓋，不再問同名衝突
  const keep = new Set(useFolder.map((c) => c.kind + ':' + diskKey(c.project, c.name)));
  for (const c of rc.items) if (c.kind === 'file' && !keep.has('file:' + diskKey(c.project, c.name))) overwriteOnSwitch.add(diskKey(c.project, c.name));
  try { await switchRoot(rc.root); } finally { overwriteOnSwitch.clear(); }
}

/** 換存檔資料夾：排隊執行，不跟自動存檔、存檔同時進行 */
function switchRoot(root: string): Promise<void> {
  return serial(() => switchRootNow(root));
}

async function switchRootNow(root: string) {
  useStore.getState().clearUndo();
  // 舊資料夾的暫存復原用不到了
  const oldRoot = useStore.getState().saveRoot;
  if (oldRoot && oldRoot !== root) { await clearRecovery(oldRoot).catch(warnClear); resetRec(); }
  // 新資料夾已經有 Verso 的資料：自訂標記合併（同名當成同一個），檔案順序以資料夾裡原本的為主
  const folder = await readFolderMeta(root).catch(() => null);
  const cur = useStore.getState().project;
  if (folder && cur) {
    const m = mergeMarks(folder.customMarks, folder.nextMarkId, cur.customMarks, cur.nextMarkId ?? 1);
    const remap = (mark: string) => (mark.startsWith('c:') && m.idMap.has(mark.slice(2)) ? 'c:' + m.idMap.get(mark.slice(2)) : mark);
    const files = m.idMap.size ? cur.files.map((f) => ({ ...f, sheets: f.sheets.map((sh) => ({ ...sh, entries: sh.entries.map((e) => {
      const mark = remap(e.mark), kept = e.keptMark ? remap(e.keptMark) : e.keptMark;
      // 驗證模式自動疑慮前記著的標記（ver.prev、ver.prevKept）也是標記編號，要一起換
      const prev = e.ver?.prev ? remap(e.ver.prev) : e.ver?.prev, prevKept = e.ver?.prevKept ? remap(e.ver.prevKept) : e.ver?.prevKept;
      const ver = e.ver && (prev !== e.ver.prev || prevKept !== e.ver.prevKept) ? { ...e.ver, prev: prev as typeof e.ver.prev, ...(prevKept ? { prevKept } : {}) } : e.ver;
      return mark === e.mark && kept === e.keptMark && ver === e.ver ? e : { ...e, mark: mark as typeof e.mark, keptMark: kept, ver };
    }) })) })) : cur.files;
    // 各模式「標記並下一條」留下的標記也是編號
    const stamps = Object.fromEntries(Object.entries(useStore.getState().stamps).map(([k, v]) => [k, v ? remap(v) : v]));
    useStore.setState({ project: { ...cur, files, customMarks: m.customs, nextMarkId: m.nextMarkId }, stamps });
  }
  useStore.setState({ saveRoot: root });
  saved = { files: new Map(), customs: null, tags: undefined, dicts: new Map(), projects: [] };
  await persistConfig();
  await saveNowInner();
  if (folder?.orders.size) {
    // 把資料夾裡原本的檔案讀進來，再照資料夾原本的順序排（目前多出來的接在後面），存一次寫回順序
    await syncFolder();
    const p = useStore.getState().project;
    if (p) {
      const rank = (f: FileDoc) => { const o = folder.orders.get(f.project); const i = o ? o.indexOf(safeFileName(f.name)) : -1; return i < 0 ? 1e9 : i; };
      const first = new Map<string, number>();
      p.files.forEach((f, i) => { if (!first.has(f.project)) first.set(f.project, i); });
      const files = p.files.map((f, i) => ({ f, i })).sort((a, b) => first.get(a.f.project)! - first.get(b.f.project)! || rank(a.f) - rank(b.f) || a.i - b.i).map((x) => x.f);
      // 檔案換了位置：目前檔案、各檔案的頁簽和選到的條目跟著換（做法同 deleteFile）
      const st = useStore.getState();
      const to = new Map(p.files.map((f, i) => [i, files.indexOf(f)]));
      const map = (i: number) => to.get(i) ?? i;
      const sheetBy: Record<number, number> = {};
      Object.entries(st.sheetBy).forEach(([k, v]) => { sheetBy[map(Number(k))] = v; });
      const selBy: Record<string, number> = {};
      Object.entries(st.selBy).forEach(([k, v]) => { const [fi, sh] = k.split(':').map(Number); selBy[map(fi) + ':' + sh] = v; });
      useStore.setState({ project: { ...p, files }, file: map(st.file), sheetBy, selBy });
      await saveNowInner();
    }
  }
}

/** 讓使用者選新的存檔資料夾 */
export async function pickSaveRoot() {
  const r = await io.pickFolder(useStore.getState().saveRoot);
  if (r) await changeSaveRoot(r);
}

// ---- 監看存檔資料夾：資料夾裡多了檔案或字典就載入，軟體裡有、資料夾裡不見了就提示並在下次存檔寫回 ----

/** 比對資料夾裡的名稱用：不分大小寫，特殊符號照存檔時的換法 */
const diskKey = (project: string, name: string) => project.toLowerCase() + '/' + nameKey(name);
const splitKey = (k: string) => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)] as const; };

async function syncFolder() {
  const s0 = useStore.getState();
  if (!s0.project || !s0.saveRoot || s0.loading) return;
  const root = s0.saveRoot;
  let scan: Awaited<ReturnType<typeof scanFolder>>;
  try { scan = await scanFolder(root); } catch { return; }

  // 已知的：軟體裡有的，以及剛在軟體裡刪掉、還沒從資料夾移走的
  const known = () => {
    const p = useStore.getState().project!;
    return {
      files: new Set([...localFiles(p), ...saved.files.values()].map((f) => diskKey(f.project, f.name))),
      dicts: new Set([...p.dicts.map((d) => diskKey(d.project, d.name)), ...[...saved.dicts.keys()].map((k) => diskKey(...splitKey(k)))]),
      projects: new Set([...p.projects, ...saved.projects].map((x) => x.toLowerCase())),
    };
  };
  let k = known();
  const customs = useStore.getState().project!.customMarks;
  const added: FileDoc[] = [];
  for (const f of scan.files) {
    if (k.files.has(diskKey(f.project, f.name))) continue;
    // 讀不到（例如還在複製中）就先略過，下次有變動時再試
    try { const doc = await reloadFile(root, f.project, f.name, customs); if (doc) added.push(doc); } catch { /* 下次再試 */ }
  }
  const addedDicts: { info: DictInfo; terms: GlossaryTerm[] }[] = [];
  for (const d of scan.dicts) {
    if (k.dicts.has(diskKey(d.project, d.name))) continue;
    try { const book = await readDictFull(root, d.project, d.name); addedDicts.push({ info: { ...d, ...(book.did ? { did: book.did } : {}) }, terms: book.terms }); } catch { /* 下次再試 */ }
  }

  // 讀檔期間使用者可能改了東西：用最新的內容再比一次
  if (useStore.getState().saveRoot !== root) return;
  const p = useStore.getState().project!;
  k = known();
  const files = added.filter((f) => !k.files.has(diskKey(f.project, f.name)));
  const dicts = addedDicts.filter((d) => !k.dicts.has(diskKey(d.info.project, d.info.name)));
  const newProjects = scan.projects.filter((x) => !k.projects.has(x.toLowerCase()));

  // 存過、但資料夾裡不見了：留在軟體裡，下次存檔寫回去
  const onDisk = new Set(scan.files.map((f) => diskKey(f.project, f.name)));
  const gone = p.files.filter((f) => saved.files.get(fileKey(f)) === f && !onDisk.has(diskKey(f.project, f.name)));
  const dictsOnDisk = new Set(scan.dicts.map((d) => diskKey(d.project, d.name)));
  const goneDicts = p.dicts.filter((d) => saved.dicts.has(dictKey(d.project, d.name)) && !dictsOnDisk.has(diskKey(d.project, d.name)));

  // 在外面改名或搬到別的專案資料夾：同一個 ID 就是同一個檔案，只改軟體裡的名稱，不會變成兩份
  // （軟體裡的內容為準，條目的修改紀錄等也都保留）。舊檔案還沒有 ID 時，內容完全一樣才算同一個。
  const renamed: { from: FileDoc; to: FileDoc }[] = [];
  const copies: FileDoc[] = [];
  for (const f of [...files]) {
    const same = f.fid ? p.files.find((x) => x.fid === f.fid) : undefined;
    if (!same) continue;
    files.splice(files.indexOf(f), 1);
    if (!onDisk.has(diskKey(same.project, same.name))) {
      renamed.push({ from: same, to: f });
      if (gone.includes(same)) gone.splice(gone.indexOf(same), 1);
    } else {
      // 原本的還在：這是在外面複製出來的，當成新檔案、給新的 ID（存檔時寫進去）
      copies.push({ ...f, fid: newFileId() });
    }
  }
  for (const g of [...gone]) {
    const sig = fileSignature(g);
    const j = files.findIndex((f) => !f.fid && fileSignature(f) === sig);
    if (j < 0) continue;
    renamed.push({ from: g, to: files[j] });
    files.splice(j, 1);
    gone.splice(gone.indexOf(g), 1);
  }
  const renamedDicts: { from: DictInfo; to: DictInfo }[] = [];
  for (const d of [...dicts]) {
    const same = d.info.did ? p.dicts.find((x) => x.did === d.info.did) : undefined;
    if (!same) continue;
    if (!dictsOnDisk.has(diskKey(same.project, same.name))) {
      dicts.splice(dicts.indexOf(d), 1);
      renamedDicts.push({ from: same, to: { ...d.info, did: same.did } });
      if (goneDicts.includes(same)) goneDicts.splice(goneDicts.indexOf(same), 1);
    } else {
      // 複製出來的字典：給新的 ID
      d.info = { ...d.info, did: newFileId() };
    }
  }
  for (const g of [...goneDicts]) {
    const sig = dictSignature(p.glossary.filter((t) => t.proj === g.project && t.dict === g.name));
    const j = dicts.findIndex((d) => !d.info.did && dictSignature(d.terms) === sig);
    if (j < 0) continue;
    renamedDicts.push({ from: g, to: { ...dicts[j].info, did: g.did } });
    dicts.splice(j, 1);
    goneDicts.splice(goneDicts.indexOf(g), 1);
  }

  if (!files.length && !copies.length && !dicts.length && !newProjects.length && !gone.length && !goneDicts.length && !renamed.length && !renamedDicts.length) return;

  gone.forEach((f) => saved.files.delete(fileKey(f)));
  goneDicts.forEach((d) => saved.dicts.delete(dictKey(d.project, d.name)));
  files.forEach((f) => saved.files.set(fileKey(f), f));
  // 剛讀進來、本來就有 ID 的字典算已存；新配 ID 的（沒有 ID、或複製出來的）等存檔寫進去
  dicts.forEach((d) => { if (d.info.did && addedDicts.some((a) => a.info.did === d.info.did && a.info.name === d.info.name)) saved.dicts.set(dictKey(d.info.project, d.info.name), dictSignature(d.terms, d.info.did)); });
  // 改名的檔案：沿用軟體裡的內容，只換名稱與專案；本來沒有未存修改的，記成已存（資料夾裡已經是新名稱）
  const renamedDocs = new Map(renamed.map(({ from, to }) => [from, { ...from, fid: from.fid ?? to.fid ?? newFileId(), name: to.name, project: to.project }]));
  renamed.forEach(({ from, to }) => {
    const doc = renamedDocs.get(from)!;
    const wasSaved = saved.files.get(fileKey(from)) === from;
    saved.files.delete(fileKey(from));
    // 資料夾裡那份的 ID 跟軟體裡的一樣，才算已存（不然要存一次把 ID 寫進去）
    if (wasSaved && doc.fid === to.fid) saved.files.set(fileKey(doc), doc);
  });
  renamedDicts.forEach(({ from, to: t }) => {
    const sig = saved.dicts.get(dictKey(from.project, from.name));
    saved.dicts.delete(dictKey(from.project, from.name));
    if (sig !== undefined && from.did) saved.dicts.set(dictKey(t.project, t.name), sig);
  });
  const moved = [...renamed.map((r) => r.to.project), ...renamedDicts.map((r) => r.to.project)];
  const projects = files.length || dicts.length || newProjects.length || moved.length
    ? sortProjects([...p.projects, ...newProjects, ...files.map((f) => f.project), ...dicts.map((d) => d.info.project), ...moved])
    : p.projects;
  // 專案清單本來沒有未存的修改，加進來的專案也算已存
  if (saved.projects === localProjects(p)) saved = { ...saved, projects: localProjects({ ...p, projects }) };
  const isRenamedDict = (project: string, name: string) => renamedDicts.find((r) => r.from.project === project && r.from.name === name)?.to;
  useStore.setState({
    project: {
      ...p, projects,
      files: [...p.files.map((f) => renamedDocs.get(f) ?? f), ...files, ...copies],
      dicts: [...p.dicts.map((d) => isRenamedDict(d.project, d.name) ?? d), ...dicts.map((d) => d.info)],
      glossary: [
        ...(renamedDicts.length ? p.glossary.map((t) => { const to = isRenamedDict(t.proj, t.dict); return to ? { ...t, proj: to.project, dict: to.name } : t; }) : p.glossary),
        ...dicts.flatMap((d) => d.terms),
      ],
    },
  });
  const names = [...files.map((f) => f.name), ...copies.map((f) => f.name), ...dicts.map((d) => d.info.name)];
  const renames = [...renamed.map((r) => `${r.from.name} → ${r.to.name}`), ...renamedDicts.map((r) => `${r.from.name} → ${r.to.name}`)];
  const toastText = [names.length ? tx('save.015', { v1: names.slice(0, 3).join(tx('common.sep')), v2: names.length > 3 ? tx('common.moreItems', { n: names.length }) : '' }) : '', renames.length ? tx('save.016', { v1: renames.slice(0, 2).join(tx('common.sep')), v2: renames.length > 2 ? tx('common.moreItems', { n: renames.length }) : '' }) : ''].filter(Boolean).join(tx('common.join'));
  if (toastText) useStore.setState((st) => ({ toast: { text: toastText, k: (st.toast?.k ?? 0) + 1 } }));
  const goneNames = [...gone.map((f) => `${f.project} / ${f.name}`), ...goneDicts.map((d) => tx('save.017', { project: d.project, name: d.name }))];
  if (goneNames.length) useStore.setState((st) => ({ goneFiles: [...new Set([...(st.goneFiles ?? []), ...goneNames])] }));
  // 不見的字典馬上寫回（排在這次檢查之後）
  if (goneDicts.length) void saveDicts();
}

/** 比對檔案內容用：頁簽名稱與每一條的 id、發話者、原文、譯文、備註 */
const fileSignature = (f: FileDoc) => JSON.stringify(f.sheets.map((sh) => [sh.name, sh.entries.map((e) => [e.id, e.speaker, e.src, e.tgt, e.note])]));

let syncTimer: ReturnType<typeof setTimeout> | undefined;
/** 稍等一下再檢查資料夾（連續的變動合成一次），和存檔排隊、不同時進行 */
function requestSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { void serial(syncFolder); }, 300);
}

let stopWatch: (() => void) | null = null;
let watchedRoot = '';
let folderWatchOn = false;

async function watchRoot(root: string) {
  if (root === watchedRoot) return;
  stopWatch?.();
  stopWatch = null;
  watchedRoot = root;
  try {
    await io.mkdir(root);
    const stop = await io.watch(root, requestSync);
    // 等待期間又換了資料夾：這個監看不要了
    if (watchedRoot !== root) stop(); else stopWatch = stop;
  } catch { /* 監看不了時，至少切回軟體時會檢查 */ }
}

function startFolderWatch() {
  if (folderWatchOn) return;
  folderWatchOn = true;
  void watchRoot(useStore.getState().saveRoot);
  useStore.subscribe((s, prev) => {
    if (s.saveRoot !== prev.saveRoot) { void watchRoot(s.saveRoot); requestSync(); }
  });
  // 監看漏掉時的保險：切回軟體時也檢查一次
  window.addEventListener('focus', requestSync);
}
