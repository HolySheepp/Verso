// 工作進度的存取：換條目後稍等一下記下來，檔案出現（啟動、雲端檔案讀完、重新加入）時回到記下的位置。
// 存在設定資料夾的 places.json，不進存檔資料夾，也不跟同事共享。
import { io } from '../data/fsio';
import { readTextSafe } from '../data/persist';
import { fillPlaces, recordPlaces, sheetKey, trimPlaces, type Places } from '../model/places';
import type { FileDoc } from '../model/types';
import { beforeExit } from '../plugins/hooks';
import { useStore } from './store';

type S = ReturnType<typeof useStore.getState>;
type Pos = Pick<S, 'sheetBy' | 'selBy'>;

let places: Places = {};
let written: Places = places;
const seen = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined;

const path = async () => (await io.configPath()).replace(/[^\\/]*$/, 'places.json');

let writing: Promise<void> = Promise.resolve();
function write(): Promise<void> {
  writing = writing.then(async () => {
    if (written === places) return;
    const now = places;
    try { await io.writeText(await path(), JSON.stringify(now)); written = now; } catch { /* 下次再寫 */ }
  });
  return writing;
}

const record = (s: S) => { if (s.project) places = recordPlaces(s.project.files, s.file, s, places, seen, Date.now()); };

/** 馬上記下目前的位置（位置要被清掉、檔案要換掉之前） */
export function rememberPlaces() { record(useStore.getState()); }

/** 有沒有記過這個檔案的進度 */
export const hasPlace = (fid?: string) => !!fid && !!places[fid];

/** 這些檔案要停在哪裡：pos 裡還沒有的用記下的位置填 */
export function placesFor(files: FileDoc[], pos: Pos): Pos {
  const out = fillPlaces(files, pos, places);
  if (out.selBy !== pos.selBy) files.forEach((f, i) => f.sheets.forEach((sh, k) => {
    const key = i + ':' + k;
    if (pos.selBy[key] === undefined && out.selBy[key] !== undefined) seen.set(f.fid + '\n' + sheetKey(sh), out.selBy[key]);
  }));
  return { sheetBy: out.sheetBy, selBy: out.selBy };
}

/** 目前的檔案裡還沒有位置的頁簽：回到記下的位置 */
export function applyPlaces() {
  const s = useStore.getState();
  if (!s.project) return;
  const p = placesFor(s.project.files, s);
  if (p.sheetBy !== s.sheetBy || p.selBy !== s.selBy) useStore.setState(p);
}

const slot = (f: FileDoc) => (f.fid ?? '') + (f.cloud?.stub ? '?' : '');

/** 啟動時先讀好（載入檔案之前），之後自動記 */
export async function startPlaces() {
  try {
    const v = JSON.parse(await readTextSafe(await path())) as Places;
    if (v && typeof v === 'object') places = Object.fromEntries(Object.entries(v).filter(([, r]) => r && typeof r === 'object' && r.sheets && typeof r.sheets === 'object'));
  } catch { /* 還沒有，或讀不到：從空的開始 */ }
  written = places;
  useStore.subscribe((s, prev) => {
    const a = prev.project?.files, b = s.project?.files;
    if (b && a !== b) {
      const same = !!a && a.length === b.length && a.every((f, i) => f === b[i] || slot(f) === slot(b[i]));
      if (!same) {
        // 有檔案不見了：趁位置還在，先記下來
        const now = new Set(b.map((f) => f.fid));
        if (a?.some((f) => !now.has(f.fid))) record(prev);
        applyPlaces();
      }
    }
    if (s.file !== prev.file || s.sheetBy !== prev.sheetBy || s.selBy !== prev.selBy) {
      clearTimeout(timer);
      timer = setTimeout(() => { rememberPlaces(); void write(); }, 3000);
    }
  });
  beforeExit.add(() => { rememberPlaces(); return write(); });
}

/** 進主畫面後在背景檢查：軟體裡已經沒有的檔案，留著的進度太多就刪掉最久沒用的 */
export function trimPlacesLater() {
  setTimeout(() => {
    const p = useStore.getState().project;
    if (!p) return;
    places = trimPlaces(places, p.files);
    void write();
  }, 10_000);
}
