// 檔案整理（分類、已完成、設定）的狀態：雲端檔案用資料表讀來的那份，本地檔案用這台電腦的那份
import { autoDone, catOf, dictDefaultOn, dictIdOf, emptyFiling, fileMeta, teamDictOn, type Filing } from '../model/filing';
import { fileDone } from '../model/progress';
import { dictKey, SHARED, type DictInfo, type FileDoc } from '../model/types';
import { useStore, type Store } from './store';

type Side = Pick<Store, 'filing' | 'filingCloud'>;
/** 這個檔案（或目前的模式）用的那份 */
export const filingOf = (s: Side & { cloudMode?: boolean }, f?: { cloud?: unknown }): Filing => ((f ? f.cloud : s.cloudMode) ? s.filingCloud : s.filing);

/** 目前的檔案啟用哪些字典：團隊設定，加上自己在字典頁籤改過的。內容一樣時是同一個物件，可以拿來判斷有沒有變 */
export interface DictCtx { on(d: DictInfo): boolean; /** 團隊設定（不看自己改的） */ team(d: DictInfo): boolean; /** 自己改過的有沒有跟團隊設定不一樣 */ fid: string; project: string }
type CtxState = Side & Pick<Store, 'project' | 'file' | 'cloudMode' | 'dictOverrides' | 'dictPersonal'>;
const recent: { key: unknown[]; ctx: DictCtx }[] = [];

export function dictCtxOf(s: CtxState): DictCtx {
  const file: FileDoc | undefined = s.project?.files[s.file];
  const fid = file?.fid ?? '', project = file?.project ?? SHARED;
  const filing = filingOf(s, file);
  const mine = s.dictPersonal[fid];
  const key = [fid, project, filing, mine, s.dictOverrides, !!file?.cloud];
  const hit = recent.find((x) => x.key.every((k, i) => k === key[i]));
  if (hit) return hit.ctx;
  const ref = { fid, project };
  // 雲端檔案的團隊設定只管雲端字典；自己電腦上的本地字典照預設和自己的開關
  const team = (d: DictInfo) => (file?.cloud && !d.cloud ? dictDefaultOn(project, d) : teamDictOn(filing, ref, d));
  const ctx: DictCtx = {
    fid, project, team,
    // 舊版的開關是按專案記的：當成自己的開關繼續用，按過「恢復團隊設定」的檔案就不看
    on: (d) => mine?.[dictIdOf(d)] ?? (mine?.[RESET] ? undefined : s.dictOverrides[project + '>' + dictKey(d.project, d.name)]) ?? team(d),
  };
  recent.unshift({ key, ctx });
  recent.length = Math.min(recent.length, 6);
  return ctx;
}
/** dictPersonal 裡的記號：這個檔案按過「恢復團隊設定」 */
export const RESET = '*';

/** 在字典頁籤開關一本字典：只影響自己，按檔案記住；跟團隊設定一樣就不記 */
export function toggleMyDict(d: DictInfo) {
  const s = useStore.getState();
  const ctx = dictCtxOf(s);
  const next = !ctx.on(d), id = dictIdOf(d);
  const mine = { ...s.dictPersonal[ctx.fid] };
  const legacy = mine[RESET] ? undefined : s.dictOverrides[ctx.project + '>' + dictKey(d.project, d.name)];
  if (next === (legacy ?? ctx.team(d))) delete mine[id]; else mine[id] = next;
  const { [ctx.fid]: _old, ...rest } = s.dictPersonal; void _old;
  s.set({ dictPersonal: Object.keys(mine).length ? { ...rest, [ctx.fid]: mine } : rest });
}

/** 恢復團隊設定：這個檔案自己改過的都不要了 */
export function resetMyDicts() {
  const s = useStore.getState();
  const { fid } = dictCtxOf(s);
  s.set({ dictPersonal: { ...s.dictPersonal, [fid]: { [RESET]: true } } });
}

/** 檔案的長度標準是依照哪裡：自己選的回傳 undefined */
export function inheritedStd(s: Side, f: FileDoc) {
  const F = filingOf(s, f);
  const cat = fileMeta(F, f).std === 'project' ? undefined : catOf(F, f);
  return cat ? F.cats[cat].std : undefined;
}

/** 全部條目「變成」完成的那一刻標成已完成；自動標的又出現沒完成的條目就取消（啟動時裝一次） */
export function watchDone() {
  useStore.subscribe((s, prev) => {
    if (!s.project || !prev.project || s.project.files === prev.project.files) return;
    let old: Map<string, FileDoc> | undefined;
    for (const f of s.project.files) {
      if (!f.fid || prev.project.files.includes(f) || f.cloud?.stub) continue;
      old ??= new Map(prev.project.files.map((x) => [x.fid ?? '', x]));
      const o = old.get(f.fid);
      if (!o || o.sheets === f.sheets) continue;
      const now = fileDone(f) && f.sheets.some((sh) => sh.entries.length > 0);
      // 剛讀進來的雲端檔案跟資料表記的進度比，只處理「又出現沒完成的」（原本就完成的不會一打開就被移走）
      const was = o.cloud?.stub ? (o.cloud.progress?.done && !now ? true : undefined) : fileDone(o) && o.sheets.some((sh) => sh.entries.length > 0);
      const patch = autoDone(fileMeta(filingOf(s, f), f), was, now);
      if (patch) s.patchFiling([{ kind: 'file', id: f.fid, patch }], !!f.cloud);
    }
  });
}
export { emptyFiling };
