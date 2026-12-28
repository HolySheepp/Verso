// 工作進度：每個檔案的每個頁簽處理到哪一條（只存在這台電腦）。檔案用檔案 ID 認，頁簽用 Google 的分頁 ID 或名稱認。
import type { FileDoc, Sheet } from './types';

/** 第幾條、對話 ID（條目前後移動時用它找） */
export interface Place { n: number; id: string }
export interface FilePlaces {
  /** 最後一次用到的時間（軟體裡沒有的檔案太多時，先刪最久沒用的） */
  at: number;
  /** 停在哪個頁簽、它是第幾個（頁簽不在了就到上一個） */
  sheet: string;
  tab: number;
  sheets: Record<string, Place>;
}
export type Places = Record<string, FilePlaces>;

/** 軟體裡已經沒有的檔案，最多幫幾個留著進度 */
export const MAX_GONE = 300;

type Pos = { sheetBy: Record<number, number>; selBy: Record<string, number> };

export const sheetKey = (s: Sheet) => (s.gid !== undefined ? 'g' + s.gid : 'n' + s.name);
const isCloud = (fid: string) => fid.startsWith('g:');

/** 記下的那一條現在是第幾條：位置和 ID 都對得上就是它；前後移動了就找同 ID 裡最近的；被刪了就停在上一條 */
export function locate(entries: { id: string }[], p: Place): number {
  if (entries[p.n]?.id === p.id) return p.n;
  let best = -1;
  if (p.id) entries.forEach((e, k) => { if (e.id === p.id && (best < 0 || Math.abs(k - p.n) < Math.abs(best - p.n))) best = k; });
  return best >= 0 ? best : Math.max(0, Math.min(p.n - 1, entries.length - 1));
}

/** 還沒有位置的頁簽填上記下的位置（已經有的不動）；沒有要填的就回傳原本那個 pos */
export function fillPlaces(files: FileDoc[], pos: Pos, places: Places): Pos {
  let { sheetBy, selBy } = pos;
  files.forEach((f, i) => {
    const r = f.fid ? places[f.fid] : undefined;
    if (!r) return;
    if (sheetBy[i] === undefined) {
      let sh = f.sheets.findIndex((s) => sheetKey(s) === r.sheet);
      // 還沒讀的雲端檔案：頁簽不一定齊，讀完再說
      if (sh < 0 && !f.cloud?.stub) sh = Math.max(0, Math.min(r.tab - 1, f.sheets.length - 1));
      if (sh >= 0) sheetBy = { ...sheetBy, [i]: sh };
    }
    if (f.cloud?.stub) return;
    f.sheets.forEach((s, k) => {
      const p = r.sheets[sheetKey(s)], key = i + ':' + k;
      if (p && s.entries.length && selBy[key] === undefined) selBy = { ...selBy, [key]: locate(s.entries, p) };
    });
  });
  return sheetBy === pos.sheetBy && selBy === pos.selBy ? pos : { sheetBy, selBy };
}

/** 檔案換了位置或少了：頁簽和選到的條目照檔案 ID 跟著換 */
export function movePos(from: FileDoc[], to: FileDoc[], pos: Pos): Pos {
  const at = new Map(to.map((f, i) => [f.fid, i]));
  const map = (i: number) => (from[i]?.fid ? at.get(from[i].fid) : undefined);
  const sheetBy: Pos['sheetBy'] = {}, selBy: Pos['selBy'] = {};
  Object.entries(pos.sheetBy).forEach(([k, v]) => { const f = map(Number(k)); if (f !== undefined) sheetBy[f] = v; });
  Object.entries(pos.selBy).forEach(([k, v]) => { const [i, sh] = k.split(':'); const f = map(Number(i)); if (f !== undefined) selBy[f + ':' + sh] = v; });
  return { sheetBy, selBy };
}

/**
 * 記下目前的位置，沒有變就回傳原本那份。seen 是上次記的時候各頁簽停在第幾條：
 * 別的頁簽只有自己換過條目才重記（同事在前面插了列時，位置沒動、那一條已經不是原本那條）
 */
export function recordPlaces(files: FileDoc[], file: number, pos: Pos, places: Places, seen: Map<string, number>, now: number): Places {
  let out = places;
  files.forEach((f, i) => {
    if (!f.fid || f.cloud?.stub || !f.sheets.length) return;
    const old = places[f.fid];
    const here = i === file;
    if (!here && pos.sheetBy[i] === undefined && !f.sheets.some((_, k) => pos.selBy[i + ':' + k] !== undefined)) return;
    const tab = Math.max(0, Math.min(pos.sheetBy[i] ?? 0, f.sheets.length - 1));
    const sheets: Record<string, Place> = {};
    f.sheets.forEach((s, k) => {
      const key = sheetKey(s), sel = pos.selBy[i + ':' + k], sk = f.fid + '\n' + key;
      const was = old?.sheets[key];
      if (was) sheets[key] = was;
      const open = here && k === tab;
      if (!s.entries.length || (sel === undefined && !open) || (!open && seen.get(sk) === sel)) return;
      const n = Math.max(0, Math.min(sel ?? 0, s.entries.length - 1));
      seen.set(sk, sel ?? 0);
      sheets[key] = { n, id: s.entries[n].id };
    });
    const next = { sheet: sheetKey(f.sheets[tab]), tab, sheets };
    const same = !!old && JSON.stringify([old.sheet, old.tab, old.sheets]) === JSON.stringify([next.sheet, next.tab, next.sheets]);
    // 沒換位置、但檔案正開著：隔一小時更新一次時間
    if (same && !(here && now - old.at > 3_600_000)) return;
    if (out === places) out = { ...places };
    out[f.fid] = { at: now, ...next };
  });
  return out;
}

/**
 * 軟體裡沒有的檔案超過上限：刪掉最久沒用的。
 * 雲端模式沒開（或還沒讀到清單）時不知道雲端檔案還在不在，不動它們；本機檔案一樣
 */
export function trimPlaces(places: Places, files: FileDoc[], max = MAX_GONE): Places {
  const have = new Set(files.map((f) => f.fid));
  const knowCloud = files.some((f) => f.cloud), knowLocal = files.some((f) => !f.cloud);
  const gone = Object.keys(places).filter((fid) => !have.has(fid) && (isCloud(fid) ? knowCloud : knowLocal));
  if (gone.length <= max) return places;
  const drop = new Set(gone.sort((a, b) => places[b].at - places[a].at).slice(max));
  return Object.fromEntries(Object.entries(places).filter(([fid]) => !drop.has(fid)));
}
