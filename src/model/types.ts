import type { StdValue } from './length';
import type { VerifyData } from './verify';
import type { CommentThread } from './comments';
// 資料模型。之後接真正的檔案讀寫時，讀寫層只需要產生/接收這些型別。
// 結構：專案 → 檔案 → 頁簽 → 條目

/** 內建標記 id */
export type BuiltinMarkId = 'untranslated' | 'translated' | 'verified' | 'doubt' | 'think' | 'ignore' | 'srcupd' | 'ai';

/** 顯示用的標記 id：內建標記，或 `c:<自訂標記 id>` */
export type MarkId = BuiltinMarkId | `c:${string}`;

/**
 * 會被存下來的標記：只有使用者刻意標的。
 * 「已翻譯／未翻譯」由有無譯文推算，不存；空字串代表沒有刻意標記。
 */
/** 'ai'：AI 翻譯（還沒確認；按下一條、改譯文或手動改標記就算確認） */
export type StoredMark = '' | 'verified' | 'doubt' | 'think' | 'ignore' | 'ai' | `c:${string}`;

export interface Entry {
  /** 內部唯一編號，只給程式用 */
  uid: string;
  /** 對話 id，通常是純數字，顯示在 # 欄 */
  id: string;
  speaker: string;
  /** 目前原文（原文修正模式可改） */
  src: string;
  /** 匯入時的原文，原文修正時保留 */
  src0: string;
  tgt: string;
  /** 匯入時的譯文，驗證模式「還原譯文」用 */
  tgt0: string;
  mark: StoredMark;
  /**
   * 待確認：貼入的條目一律先算未翻譯，就算已經有譯文。
   * 在翻譯或驗證模式按下一條、標記並下一條，或修改譯文之後才解除。
   */
  pending: boolean;
  /** 標點檢測誤報時按「略過」，之後不再檢查這條 */
  skipCheck: boolean;
  /** 這一條的特殊長度標準；沒有就用檔案標準 */
  lengthStd?: StdValue;
  /**
   * 檔案裡記著、但目前認不得（或刪除時選擇保留）的自訂標記。
   * 畫面上當作沒有標記，存檔時照樣寫回去；使用者重新標記時就清掉。
   */
  keptMark?: string;
  /** 我的備註（雲端模式：Google 備註格的內容＝原備註＋沒解決的留言） */
  note: string;
  /** 雲端模式：留言（完整資料存在 Verso 資料表） */
  comments?: CommentThread[];
  /** 雲端模式：備註格裡原本就有、不是留言的內容（原備註，唯讀） */
  noteBase?: string;
  /** 雲端模式：設定 Google 表時另外抓的欄（名稱、內容），唯讀 */
  extraNotes?: { name: string; text: string }[];
  /** 建議翻譯 */
  sugg: string;
  /** 建議翻譯的檢查誤報時按「略過」，之後不再檢查建議翻譯 */
  skipSugg?: boolean;
  /** 驗證模式的修改（沒有修改時不設） */
  ver?: VerifyData;
  /**
   * 原文更新（系統標記，優先顯示）：src 是暫存的新原文；removed 是新版已移除；
   * applied 是新原文已套用，等按下一條或改譯文才清掉。
   */
  upd?: SrcUpdate;
}

/** hidden：使用者改了標記，「原文更新」標記不再顯示（新原文還在，仍可查看、套用） */
/** cloudNew：雲端檔案（R15）的 Google 上已經是新原文，src 是新原文、條目的 src 是舊原文 */
export interface SrcUpdate { src?: string; removed?: boolean; applied?: boolean; hidden?: boolean; cloudNew?: boolean }

export interface Sheet {
  name: string;
  entries: Entry[];
  /** 雲端模式：Google 試算表的分頁 ID（gid） */
  gid?: number;
  /** 雲端模式：還沒選欄位範圍的分頁（R15 表裡沒對應原檔的頁簽），點開時選範圍 */
  setup?: boolean;
  /** 雲端模式：收起組（跟同事共享） */
  groups?: import('./entrySets').EntryGroup[];
  /** 雲端模式的技能檔案：條目串切割過的地方（在這些條目的下方切開；跟同事共享） */
  chainCuts?: string[];
  /** 雲端模式：這個頁簽的自訂篩選條件（跟同事共享；本機檔案的存在設定裡） */
  filters?: import('./customFilter').CustomFilter[];
}

/** 雲端檔案記在資料表的進度（還沒讀的檔案用它顯示）：翻譯／驗證模式各自的「完成、總數」，done 是整個檔案打勾 */
export interface CloudProgress { t: [number, number]; v: [number, number]; done: boolean }

export interface FileDoc {
  /** 檔案 ID：軟體內部靠它認檔案；在外面改名、搬專案也還是同一個檔案（檔名只是顯示用） */
  fid?: string;
  /** 雲端模式的檔案（Google 試算表）：不存進存檔資料夾，只在雲端模式顯示 */
  cloud?: { sid: string; stub?: boolean; progress?: CloudProgress };
  name: string;
  /** 檔案的長度標準（套用到全部條目）；沒設定是 undefined */
  lengthStd?: StdValue;
  /** 所屬專案 */
  project: string;
  sheets: Sheet[];
  /** 雲端模式：技能檔案（拿掉標籤數字、自動組成條目串；跟同事共享） */
  skill?: boolean;
  /** 雲端模式：這個檔案的自訂篩選條件（跟同事共享；本機檔案的存在設定裡） */
  filters?: import('./customFilter').CustomFilter[];
  /** 雲端模式：公開的篩選器（跟同事共享） */
  filterSets?: import('./filterExpr').FilterSet[];
}

export type SymbolId =
  | 'star' | 'heart' | 'diamond' | 'square' | 'bolt' | 'bookmark'
  | 'bell' | 'eye' | 'chat' | 'pin' | 'hash' | 'question';

export type CustomMark =
  | { id: string; name: string; kind: 'sym'; sym: SymbolId; color: string }
  | { id: string; name: string; kind: 'text'; text: string; color: string };

export interface GlossaryTerm {
  id: string;
  term: string;
  en: string;
  dict: string;
  note: string;
  proj: string;
}

export interface RefDoc {
  name: string;
  desc: string;
}

/** 字典：名稱加上所屬專案才能確定是哪一本 */
export interface DictInfo {
  project: string;
  name: string;
  /** 字典 ID：在外面改名、搬專案也認得出是同一本 */
  did?: string;
  /** 還沒讀內容（沒啟用的字典只列名字，打開開關時才讀）；沒讀的字典存檔時不碰 */
  unloaded?: boolean;
  /** 雲端字典（Google 試算表的一個分頁）：不存進存檔資料夾 */
  cloud?: { sid: string; gid: number };
}

/** 新的檔案、字典 ID */
export const newFileId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

/** 共用專案：一定存在、不能刪除 */
export const SHARED = '共用';

export const dictKey = (project: string, name: string) => project + '/' + name;

/**
 * 整個工作區：所有專案的檔案、字典都一起載入。
 * 標籤目前只有「專案」一種，掛在檔案（FileDoc.project）和字典（DictInfo.project）上；
 * 詞條跟著所屬字典的專案走（GlossaryTerm.proj）。
 */
export interface ProjectData {
  /** 下一個自訂標記的編號（自訂標記不分專案） */
  nextMarkId?: number;
  files: FileDoc[];
  customMarks: CustomMark[];
  glossary: GlossaryTerm[];
  dicts: DictInfo[];
  /** 所有專案名稱，共用放最後 */
  projects: string[];
  refs: RefDoc[];
  /** 掛在標籤上的設定（key 是「project:專案名稱」；以後多標籤時加別種） */
  tagSettings?: Record<string, TagSettings>;
}

/** 掛在標籤上的設定 */
export interface TagSettings {
  /** 預設長度標準（檔案自己有設定時以檔案為準） */
  lengthStd?: import('./length').StdValue;
  /** AI 設定（翻譯、驗證用的 skill、模型、effort） */
  /** AI：翻譯、驗證準則檔的路徑（舊版是 skill 名稱，已不用）、模型、effort */
  ai?: { guideTranslate?: string; guideVerify?: string; skillTranslate?: string; skillVerify?: string; model?: string; effort?: string };
}

/** 專案標籤的 key */
export const projectTag = (name: string) => 'project:' + name;

/** 譯文記錄：每條最多 3 段，全部最多 3 條（見 history.ts） */
export interface EntryHistory {
  texts: string[];
  slot: number;
}

export type Mode = 'translate' | 'verify' | 'view' | 'source';
