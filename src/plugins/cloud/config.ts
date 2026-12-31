// 雲端模式的設定（這台電腦的 Verso 資料夾裡的 cloud/config.json）：開關、Google 用戶端 ID、設定過的試算表
import type { CloudProgress } from '../../model/types';
import { appDataDir, join } from '@tauri-apps/api/path';
import { exists, mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { create } from 'zustand';
import { emptyFields, rowRuns, type FieldMap, type FieldSel } from '../../model/importSel';
import type { ColKey } from '../../model/paste';
import type { LengthStd, StdValue } from '../../model/length';
import type { CloudProject } from './projects';
import { useStore } from '../../state/store';

/** 一個欄位在 Google 表上的範圍：哪一欄、哪幾段列；open 代表一直到表的最後一列（之後新增的列也算） */
export interface FieldRange { col: number; runs: [number, number][]; open: boolean }
export type Fields = Record<ColKey, FieldRange | null>;
/** extras：另外抓的欄（名稱、第幾欄），跟原文同一列的內容在備註對話框裡顯示成唯讀的虛線區塊 */
export interface CloudTab { gid: number; title: string; fields: Fields; extras?: { name: string; col: number }[] }
/** 設定過的一份試算表：sid 是試算表 ID，tabs 是有設定欄位的分頁 */
export interface CloudSheet {
  sid: string; title: string; project: string; tabs: CloudTab[];
  /** 這個檔案用的長度標準（記在資料表，大家共用） */
  lengthStd?: StdValue;
  /** 移除的頁簽（分頁 ID）和條目（分頁 ID → 「ID 第幾個」）：Verso 不再讀取，Google 上不動；重新設定時清掉 */
  removed?: { tabs?: number[]; rows?: Record<string, string[]> };
  /** 資料表記的檔案進度（寫回條目時更新；還沒讀的檔案用它顯示） */
  progress?: CloudProgress;
  /** 顯示 Google 表上全部的分頁（R15 檔）：沒設定欄位的也列出來，點開時選範圍 */
  allTabs?: boolean;
  /** 技能檔案：拿掉標籤數字、自動組成條目串（記在資料表，大家共用） */
  skill?: boolean;
  /** 收起組、條目串切割過的地方（分頁 ID → …；條目用「ID 第幾個」記，大家共用） */
  sets?: Record<string, CloudSets>;
  /** 整個檔案的自訂篩選條件（大家共用；舊版記在 sets 的各分頁裡） */
  filters?: import('../../model/customFilter').CustomFilter[];
  /** 公開的篩選器（大家共用） */
  filterSets?: import('../../model/filterExpr').FilterSet[];
}
/** 一個分頁的收起組（keys 是組裡條目的「ID 第幾個」）和條目串切割過的地方 */
export interface CloudSets {
  /** 收起組都是相鄰的條目：只記第一條和最後一條（from、to）；舊版記全部條目（keys） */
  groups?: { id: string; name: string; keys?: string[]; from?: string; to?: string; auto?: boolean }[];
  cuts?: string[];
  /** 舊版：這個分頁的自訂篩選條件（讀進來時合成整個檔案一份） */
  filters?: import('../../model/customFilter').CustomFilter[];
}
/** 加入過的團隊（一個團隊一份 Verso 資料表）：nick 是自己取的暱稱（只有自己看得到），name 是上次讀到的團隊名稱 */
export interface CloudTeam { sid: string; nick?: string; name?: string }
export interface CloudConfig {
  on: boolean; clientId: string; clientSecret: string; sheets: CloudSheet[];
  /** Verso 資料表的網址（標記、建議翻譯、修改、各檔案的欄位設定存在這裡，大家共用） */
  dataUrl?: string;
  /** 團隊翻譯記憶表的網址（一個專案一個分頁，只往後加列） */
  tmUrl?: string;
  /** 舊版記在這台電腦的「不再使用」；現在改成全團隊共享（記在資料表），這裡不再看 */
  hidden?: string[];
  /** 留言用的用戶名（個人設定，只存在這台電腦） */
  userName?: string;
  /** 上次打開的試算表（打開雲端模式時先讀這份） */
  last?: string;
  /** 上次停在哪個頁簽（gid、第幾個）、哪一條（第幾條、對話 id）；開雲端模式時回到這裡 */
  lastPos?: { sid: string; gid: number; tab: number; index: number; id: string };
  /** 雲端模式時，這台電腦原本的常用標準（關掉雲端模式時換回來） */
  localPresets?: { name: string; std: LengthStd }[];
  /** 軟體裡的雲端檔案、清單是從哪份資料表來的（資料表換了就全部清掉，照新的資料表重來） */
  activeData?: string;
  /** 加入過的團隊（存在這台電腦） */
  teams?: CloudTeam[];
}

const EMPTY: CloudConfig = { on: false, clientId: '', clientSecret: '', sheets: [] };

/** 設定、登入狀態與對話框（外掛自己的小 store） */
export const useCloud = create<{
  cfg: CloudConfig; loaded: boolean; email: string | null;
  setup: { sid?: string; gid?: number } | null;
  conflicts: Conflict[];
  /** 同步中、上次同步完成的時間、上次同步的錯誤（給同步按鈕顯示） */
  syncing: boolean; lastSync: number | null; syncError: string;
  /** 上次同步之後，軟體裡有還沒寫回 Google 的變更 */
  unsynced: boolean;
  /** Verso 資料表裡記的各檔案欄位設定（同一張資料表的人共用） */
  shared: CloudSheet[];
  /** 這個版本內建了 Google 用戶端（不用自己填 ID、密鑰） */
  builtin: boolean;
  /** 資料表裡的雲端專案 */
  projects: CloudProject[];
  /** 刪除 Google 上的列或分頁之前：預覽內容，確認後才刪 */
  askDelete: { title: string; rows: { row: number; cells: [string, string][] }[]; run(): Promise<void> } | null;
  /** 更新原文（雲端模式）的視窗：哪份試算表、從哪個頁簽打開 */
  srcUpd: { sid: string; sheet: number } | null;
  /** 需要使用者確認的動作（例如移除） */
  confirm: { title: string; body: string; ok: string; run(): Promise<void> } | null;
  /** 目前用的資料表 ID（見 dataSid） */
  active: string;
}>(() => ({ active: '', builtin: false, projects: [], askDelete: null, srcUpd: null, confirm: null, cfg: EMPTY, loaded: false, email: null, setup: null, conflicts: [], syncing: false, lastSync: null, syncError: '', unsynced: false, shared: [] }));

/** 目前用的資料表（打開雲端模式時定下來；設定裡改了網址，要重新進入雲端模式才換） */
export const dataSid = () => useCloud.getState().active;

/** 用得到的試算表：資料表裡共用的設定為準，加上這台電腦自己設定的，扣掉不再使用的 */
export function allSheets(): CloudSheet[] {
  const { cfg, shared } = useCloud.getState();
  const files = useStore.getState().filingCloud.files;
  const gone = (sid: string) => !!files['g:' + sid]?.gone;
  const out = shared.filter((x) => !gone(x.sid));
  cfg.sheets.forEach((x) => { if (!gone(x.sid) && !out.some((y) => y.sid === x.sid)) out.push(x); });
  return out;
}

/** 寫回前發現別人改過：用我的還是用對方的 */
export interface Conflict { sid: string; gid: number; uid: string; id: string; src: string; field: 'tgt' | 'note' | 'speaker' | 'src'; mine: string; theirs: string }

async function file() {
  const dir = await join(await appDataDir(), 'cloud');
  if (!(await exists(dir))) await mkdir(dir, { recursive: true });
  return join(dir, 'config.json');
}

export async function loadConfig(): Promise<CloudConfig> {
  try {
    const f = await file();
    if (await exists(f)) {
      const cfg = { ...EMPTY, ...JSON.parse(await readTextFile(f)) } as CloudConfig;
      useCloud.setState({ cfg, loaded: true });
      return cfg;
    }
  } catch { /* 讀不到就用空的 */ }
  useCloud.setState({ loaded: true });
  return useCloud.getState().cfg;
}

let saving: Promise<void> = Promise.resolve();
export function setConfig(patch: Partial<CloudConfig>) {
  const cfg = { ...useCloud.getState().cfg, ...patch };
  useCloud.setState({ cfg });
  saving = saving.then(async () => { try { await writeTextFile(await file(), JSON.stringify(cfg, null, 2)); } catch { /* 下次再寫 */ } });
}

/** 設定檔寫完（結束前要等它） */
export const configSaved = () => saving;

/** 預覽裡選的範圍 → 記下來的範圍；選到最後一列的算「到底」 */
export function toFields(fields: FieldMap, lastRow: number): Fields {
  const out = {} as Fields;
  (Object.keys(fields) as ColKey[]).forEach((k) => {
    const f = fields[k];
    if (!f) { out[k] = null; return; }
    const runs = rowRuns(f.rows);
    out[k] = { col: f.col, runs, open: runs[runs.length - 1][1] >= lastRow };
  });
  return out;
}

/** 記下來的範圍 → 這次讀到的表上實際的列（「到底」的延伸到最後一列） */
export function toFieldMap(fields: Fields, lastRow: number): FieldMap {
  const out = emptyFields();
  (Object.keys(out) as ColKey[]).forEach((k) => {
    const f = fields[k];
    if (!f) return;
    const rows: number[] = [];
    f.runs.forEach(([a, b], i) => {
      const end = f.open && i === f.runs.length - 1 ? Math.max(b, lastRow) : b;
      for (let r = a; r <= end; r++) rows.push(r);
    });
    out[k] = { col: f.col, rows } satisfies FieldSel;
  });
  return out;
}
