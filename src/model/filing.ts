// 檔案的整理方式：專案 → 分類 → 檔案，加上已完成、顯示名稱、啟用哪些字典等設定。
// 雲端檔案的記在 Verso 資料表（全團隊共享），本地檔案的記在這台電腦；兩邊格式一樣。
import type { StdValue } from './length';
import { SHARED, dictKey, type DictInfo, type FileDoc } from './types';

/** 一個檔案的設定；沒寫的欄位都是預設（依照分類，沒有分類就依照專案） */
export interface FileMeta {
  /** 所在的分類；分類不在了、或分類不是這個專案的，就當成未分類 */
  cat?: string;
  /** 已完成：auto 是全部條目完成時自動標的（又出現沒完成的條目會自動取消），manual 是自己標的 */
  done?: 'auto' | 'manual';
  /** 顯示名稱（不改 Google 檔名） */
  name?: string;
  /** 啟用的字典：沒寫是依照分類，'project' 是依照專案，陣列是自己選的（字典 ID） */
  dicts?: 'project' | string[];
  /** 長度標準依照專案、不看分類（自己選的標準記在檔案的 lengthStd） */
  std?: 'project';
  /** 不再使用（全團隊）：什麼時候按的 */
  gone?: string;
  /** 不再使用、內容也已經清掉的：只留這一筆，免得別台電腦又把它加回來 */
  purged?: true;
}
export interface CatMeta {
  project: string; name: string;
  /** 沒寫是依照專案 */
  dicts?: string[];
  std?: StdValue;
}
export interface ProjMeta {
  /** 跟預設（自己專案和共用的字典啟用）不一樣的那幾本 */
  dicts?: Record<string, boolean>;
}
export interface Filing { files: Record<string, FileMeta>; cats: Record<string, CatMeta>; projs: Record<string, ProjMeta> }
export const emptyFiling = (): Filing => ({ files: {}, cats: {}, projs: {} });

/** 一次改好幾筆：patch 裡 undefined 的欄位是拿掉；整個 null 是刪掉這一筆 */
export type FilingOp =
  | { kind: 'file'; id: string; patch: Partial<FileMeta> | null }
  | { kind: 'cat'; id: string; patch: Partial<CatMeta> | null }
  | { kind: 'proj'; id: string; patch: Partial<ProjMeta> | null };
const TABLE = { file: 'files', cat: 'cats', proj: 'projs' } as const;

export const newCatId = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** 把修改合進一筆設定；全部欄位都拿掉了就是 undefined */
export function mergeMeta(old: object | undefined, patch: object | null): Record<string, unknown> | undefined {
  if (!patch) return undefined;
  const out: Record<string, unknown> = { ...old, ...patch };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : undefined;
}

export function applyFiling(f: Filing, ops: FilingOp[]): Filing {
  const out = { files: { ...f.files }, cats: { ...f.cats }, projs: { ...f.projs } };
  for (const op of ops) {
    const t = out[TABLE[op.kind]] as Record<string, object>;
    const next = mergeMeta(t[op.id], op.patch);
    if (next) t[op.id] = next; else delete t[op.id];
  }
  return out;
}

/** 專案改名：分類、專案設定跟著改 */
export function renameFiling(f: Filing, from: string, to: string): Filing {
  const { [from]: p, ...projs } = f.projs;
  return { files: f.files, cats: Object.fromEntries(Object.entries(f.cats).map(([id, c]) => [id, c.project === from ? { ...c, project: to } : c])), projs: p ? { ...projs, [to]: p } : projs };
}

/** 復原用：把 ops 改到的欄位改回現在的樣子 */
export function inverseOps(f: Filing, ops: FilingOp[]): FilingOp[] {
  return ops.map((op) => {
    const old = (f[TABLE[op.kind]] as Record<string, Record<string, unknown>>)[op.id];
    if (!op.patch) return { ...op, patch: old ?? null } as FilingOp;
    if (!old && op.kind !== 'file') return { ...op, patch: null } as FilingOp;
    return { ...op, patch: Object.fromEntries(Object.keys(op.patch).map((k) => [k, old?.[k]])) } as FilingOp;
  }).reverse();
}

type FileRef = Pick<FileDoc, 'fid' | 'project'>;
export const fileMeta = (f: Filing, file: FileRef | undefined): FileMeta => (file?.fid ? f.files[file.fid] : undefined) ?? {};
/** 檔案所在的分類；未分類是 undefined */
export function catOf(f: Filing, file: FileRef | undefined): string | undefined {
  const id = fileMeta(f, file).cat;
  return id && f.cats[id]?.project === file?.project ? id : undefined;
}
export const catsOf = (f: Filing, project: string) => Object.keys(f.cats).filter((id) => f.cats[id].project === project);
/** 畫面上顯示的檔名 */
export const shownName = (f: Filing, file: FileDoc) => fileMeta(f, file).name || file.name;

// ---- 字典 ----
/** 認字典用的 ID：改名、搬專案都不變 */
export const dictIdOf = (d: DictInfo) => (d.cloud && d.cloud.gid >= 0 ? `${d.cloud.gid}@${d.cloud.sid}` : d.did ?? 'l:' + dictKey(d.project, d.name));
/** 專案沒特別設定時：自己專案和共用的字典啟用 */
export const dictDefaultOn = (project: string, d: DictInfo) => d.project === project || d.project === SHARED;

export const projDictOn = (f: Filing, project: string, d: DictInfo) => f.projs[project]?.dicts?.[dictIdOf(d)] ?? dictDefaultOn(project, d);
export function catDictOn(f: Filing, cat: string, d: DictInfo): boolean {
  const c = f.cats[cat];
  return c?.dicts ? c.dicts.includes(dictIdOf(d)) : projDictOn(f, c?.project ?? SHARED, d);
}
/** 檔案的團隊設定（不看個人的開關） */
export function teamDictOn(f: Filing, file: FileRef, d: DictInfo): boolean {
  const own = fileMeta(f, file).dicts;
  if (Array.isArray(own)) return own.includes(dictIdOf(d));
  const cat = own === 'project' ? undefined : catOf(f, file);
  return cat ? catDictOn(f, cat, d) : projDictOn(f, file.project, d);
}

/** 專案的字典開關改一本：跟預設一樣就不記 */
export function projDictsWith(f: Filing, project: string, d: DictInfo, on: boolean): ProjMeta['dicts'] {
  const out = { ...f.projs[project]?.dicts };
  if (on === dictDefaultOn(project, d)) delete out[dictIdOf(d)]; else out[dictIdOf(d)] = on;
  return Object.keys(out).length ? out : undefined;
}
/** 目前啟用的字典，改一本之後的清單（分類、檔案取消「依照」時用） */
export const dictListWith = (dicts: DictInfo[], isOn: (d: DictInfo) => boolean, d: DictInfo, on: boolean) =>
  dicts.filter((x) => (dictIdOf(x) === dictIdOf(d) ? on : isOn(x))).map(dictIdOf);

/** 新字典只在一個分類啟用：專案關掉，這個分類改成自己選的 */
export function enableInCatOnly(f: Filing, cat: string, dicts: DictInfo[], d: DictInfo): FilingOp[] {
  const project = f.cats[cat].project;
  return [
    { kind: 'cat', id: cat, patch: { dicts: dictListWith(dicts.some((x) => dictIdOf(x) === dictIdOf(d)) ? dicts : [...dicts, d], (x) => catDictOn(f, cat, x), d, true) } },
    { kind: 'proj', id: project, patch: { dicts: projDictsWith(f, project, d, false) } },
  ];
}

/** 字典換了 ID（新的雲端字典建好分頁、搬到別的專案）：設定裡記的跟著換 */
export function dictIdOps(f: Filing, from: string, to: string): FilingOp[] {
  const ops: FilingOp[] = [];
  const swap = (l: string[]) => l.map((x) => (x === from ? to : x));
  for (const [id, m] of Object.entries(f.files)) if (Array.isArray(m.dicts) && m.dicts.includes(from)) ops.push({ kind: 'file', id, patch: { dicts: swap(m.dicts) } });
  for (const [id, c] of Object.entries(f.cats)) if (c.dicts?.includes(from)) ops.push({ kind: 'cat', id, patch: { dicts: swap(c.dicts) } });
  for (const [id, p] of Object.entries(f.projs)) if (p.dicts && from in p.dicts) { const { [from]: v, ...rest } = p.dicts; ops.push({ kind: 'proj', id, patch: { dicts: { ...rest, [to]: v } } }); }
  return ops;
}

// ---- 已完成 ----
/** 「變成」全部完成的那一刻標成已完成；自動標的又出現沒完成的條目就取消。手動標的不動；was 不知道時不算變化 */
export function autoDone(meta: FileMeta, was: boolean | undefined, now: boolean): Partial<FileMeta> | null {
  if (was === undefined || was === now) return null;
  if (now) return meta.done ? null : { done: 'auto' };
  return meta.done === 'auto' ? { done: undefined } : null;
}

/** 照自己排的順序；沒排過的照原本的順序放在後面 */
export function sortByOrder<T>(list: T[], idOf: (x: T) => string, order: string[]): T[] {
  const at = new Map(order.map((id, i) => [id, i]));
  return list.map((x, i) => ({ x, i, k: at.get(idOf(x)) ?? Infinity })).sort((a, b) => (a.k === b.k ? a.i - b.i : a.k - b.k)).map((y) => y.x);
}
