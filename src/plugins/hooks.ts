// 外掛掛在主程式流程上的接點（不載入外掛本身，主程式哪裡都能安心引用）

/** 雲端檔案的整列操作（刪除、插入、上移、下移）：外掛接手時回傳 true，主程式就不自己改 */
export const rowHook: { fn?: (kind: 'delete' | 'insert' | 'up' | 'down' | 'remove', rows: number[], count: number) => boolean } = {};

/** 雲端檔案的頁簽操作（改名、刪除、插入）：外掛接手時回傳 true */
export const tabHook: {
  rename?: (i: number, name: string) => boolean;
  delete?: (i: number) => boolean;
  insert?: (after: number, sheets: { name: string; entries: import('../model/types').Entry[] }[]) => boolean;
  srcUpdate?: (i: number) => boolean;
  /** 移除頁簽（雲端模式：不再讀取，Google 上不動） */
  remove?: (i: number) => boolean;
} = {};

/** 雲端檔案的分類、設定改了：外掛寫進資料表 */
export const filingHook: { write?: (ops: import('../model/filing').FilingOp[]) => void } = {};

/** 檔案、專案設定裡跟 Google 有關的動作（雲端外掛裝上去；本地檔案用不到） */
export const cloudOps: {
  /** 改檔案的專案、長度標準（null 是不自己選） */
  setMeta?: (list: { fid: string; project?: string; lengthStd?: import('../model/length').StdValue | null }[]) => Promise<void>;
  setSkill?: (fids: string[], on: boolean) => void;
  /** 重新設定範圍 */
  resetup?: (fid: string) => void;
  /** 不再使用（全團隊） */
  retire?: (fids: string[]) => Promise<void>;
  /** 讀進一本還沒讀的雲端字典 */
  loadDict?: (d: import('../model/types').DictInfo) => Promise<void>;
  dictUrl?: (project: string) => string;
  addProject?: (name: string) => Promise<void>;
  setProject?: (name: string, patch: { dictUrl?: string; std?: import('../model/length').StdValue | null }) => Promise<void>;
  renameProject?: (from: string, to: string) => Promise<void>;
  deleteProject?: (name: string) => Promise<void>;
} = {};

/** 軟體結束前要做完的事（例如雲端模式把還沒寫回的譯文寫回去）；每件最多等 8 秒 */
export const beforeExit = new Set<() => Promise<void>>();

export async function runBeforeExit() {
  await Promise.all([...beforeExit].map((fn) => Promise.race([fn().catch(() => undefined), new Promise((r) => setTimeout(r, 8000))])));
}
