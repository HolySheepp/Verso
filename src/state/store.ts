import { tx, dictVersion } from '../i18n';
import { AI_AUTHOR } from '../model/aiNote';
import { DEFAULT_DICT, type DictSettings } from '../model/skipTerm';
import { bootLang } from '../i18n/lang';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { effectiveStd, type LengthStd, type StdValue } from '../model/length';
import { emptyHistory, recordText, selectSlot, type HistoryStore } from '../model/history';
import { effectiveMark, findCustom, toStoredMark } from '../model/marks';
import { TGT_COL, cellKey, parseKey, rectKeys, type Cell, type CellCol } from '../model/cells';
import { DEFAULT_FONTS, type FontSettings } from '../model/fonts';
import { defaultBindings, type ActionId, type Bindings, type ShortcutContext } from '../model/shortcuts';
import { defaultCheckSettings, enabledIssues, normalizeDots, type CheckId, type CheckSettings, type Issue, setChecksEnabled } from '../model/checks';
import { applyFiling, catOf, emptyFiling, fileMeta, renameFiling, type Filing, type FilingOp } from '../model/filing';
import { filingHook } from '../plugins/hooks';
import { SHARED, dictKey, newFileId, projectTag, type CustomMark, type Entry, type FileDoc, type GlossaryTerm, type MarkId, type Mode, type ProjectData, type Sheet } from '../model/types';
import { sortProjects, type RootConflict } from '../data/persist';
import { DICT_DIR, safeName, sameName, sheetNameError } from '../model/names';
import { compose, editsOf, type VEdit } from '../model/verify';
import { DEFAULT_QS, type QuickSearch } from '../model/quickSearch';
import { composeNote, mergeComments, parseNote, type CommentThread } from '../model/comments';
import { maxOf, minOf } from '../model/num';
import { absorbVerified, buildDisplay, createGroup, findChains, mergeGroups, newGroupId, normalizeGroups, splitGroup, spreadEdit, stripTagDigits, fillBareTags, fillTemplate, type Chain, type EntryGroup } from '../model/entrySets';
import { tidyOnLeave } from '../model/aiNote';
import { matchedKeys, type CustomFilter } from '../model/customFilter';
import { EMPTY_FILTER, dropKeys, filterOn, passes, usedKeys, type Filter, type FilterSet } from '../model/filterExpr';
export type { Filter } from '../model/filterExpr';
import { advHit, rangesIn, replaceSpans, DEFAULT_ADV, type AdvOpts, type SearchCtx } from '../model/advSearch';
import { colText } from '../model/customFilter';
import { setCell } from '../model/cells';
import { entryFits } from '../model/cellLimit';
import { wordEdits } from '../model/wordDiff';

/** 篩選「有已解決的對話」（雲端檔案的留言） */
export const hasResolved = (e: Entry) => !!e.comments?.some((t) => t.resolved || t.replies.some((r) => r.resolved));
/** 一條在篩選下看不看得到（條件清單照且／或算） */
export function passesFilter(f: Filter, mark: string, issues: boolean, note = false, talk = false, extra: string[] = []): boolean {
  return passes(f, (k) => k === mark || (k === 'issues' ? issues : k === 'note' ? note : k === 'talk' ? talk : extra.includes(k)));
}
/** 換檔案時：篩選回到空的默認篩選器 */
export const NO_FILTER = { filter: EMPTY_FILTER, filterTab: '', filterDrafts: {} as Record<string, Filter> };
/** 新增詞條預設加到哪裡：這個專案上次加的字典（還在的話），不然是這個專案的第一本字典 */
export function termTarget(s: State): { proj: string; dict: string } {
  const current = currentProjectOf(s);
  const last = s.lastDict[current];
  const dicts = s.project?.dicts ?? [];
  if (last && dicts.some((d) => d.project === last.proj && d.name === last.dict)) return last;
  return { proj: current, dict: dicts.find((d) => d.project === current)?.name ?? '' };
}

/** 目前檔案的自訂篩選條件（整個檔案共用；雲端檔案記在資料表、跟同事共享，本機檔案記在自己的電腦） */
export function currentFilters(s: Pick<State, 'project' | 'file' | 'sheetBy' | 'selBy' | 'localFilters'> & { cloudMode?: boolean }): CustomFilter[] {
  const { fileDoc } = currentOf(s);
  return fileDoc.cloud ? fileDoc.filters ?? NO_FILTERS : s.localFilters[fileKeyOf(fileDoc)] ?? NO_FILTERS;
}
const NO_FILTERS: CustomFilter[] = [];
/** 記在自己電腦上的篩選設定用哪個名字認檔案 */
export const fileKeyOf = (f: FileDoc) => f.fid ?? f.project + '/' + f.name;
/** 目前檔案存起來的篩選器（公開的記在資料表，本機的記在自己的電腦），照建立的順序 */
export function currentFilterSets(s: Pick<State, 'project' | 'file' | 'sheetBy' | 'selBy' | 'localFilterSets'>): FilterSet[] {
  const { fileDoc } = currentOf(s);
  const mine = s.localFilterSets[fileKeyOf(fileDoc)] ?? NO_SETS;
  const pub = fileDoc.cloud ? fileDoc.filterSets ?? [] : [];
  if (!pub.length) return mine;
  // 同樣的兩份清單給同一個結果（畫面用 useShallow 比對，每次新物件會一直重畫）
  const hit = setsMemo.get(pub);
  if (hit && hit.mine === mine) return hit.out;
  const out = [...pub.map((x) => pubMark(x)), ...mine.filter((x) => !pub.some((y) => y.id === x.id))].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  setsMemo.set(pub, { mine, out });
  return out;
}
const NO_SETS: FilterSet[] = [];
const setsMemo = new WeakMap<FilterSet[], { mine: FilterSet[]; out: FilterSet[] }>();
const pubMarked = new WeakMap<FilterSet, FilterSet>();
/** 公開的篩選器加上 pub（同一個物件給同一個結果） */
function pubMark(x: FilterSet): FilterSet {
  let y = pubMarked.get(x);
  if (!y) { y = { ...x, pub: true }; pubMarked.set(x, y); }
  return y;
}
/** 篩選「有備註」（條目左邊的單個對話氣泡）：雲端檔案看原本的備註、另外抓的欄，本機檔案看備註有沒有字 */
export const hasNote = (e: Entry) => (e.comments ? !!e.noteBase?.trim() || !!e.extraNotes?.some((x) => x.text.trim()) : !!e.note.trim());
/** 篩選「有未解決的對話」（雲端檔案，條目左邊的兩個對話氣泡） */
export const hasTalk = (e: Entry) => !!e.comments?.some((t) => !t.resolved);
export type SideTab = 'general' | 'dict' | 'tm' | 'search' | 'web' | 'ref';

/** 綜合分頁的區塊 */
export type GeneralBlock = 'dict' | 'tm' | 'search';
export interface GeneralLayout { order: GeneralBlock[]; h: Partial<Record<GeneralBlock, number>>; closed: GeneralBlock[] }
export const DEFAULT_GENERAL: GeneralLayout = { order: ['dict', 'tm', 'search'], h: {}, closed: [] };

/** 翻譯記憶（state/tm.ts）接上條目確認：store 不直接 import 記憶，免得互相引用 */
export const tmHook: { confirm?: (e: Entry, f: FileDoc, sheet: Sheet, verified: boolean) => void } = {};
/** 條目確認時寫進記憶（下一條、標已翻譯、已驗證）；驗證模式下一條、標已驗證算驗證通過 */
function tmConfirm(s: State, indices: number[], verified: (e: Entry) => boolean) {
  if (!tmHook.confirm || !s.project) return;
  const { fileDoc, sheet } = currentOf(s);
  if (fileDoc === EMPTY_FILE) return;
  // 技能檔案：拿掉標籤數字再存（同一個條目串的每一條都一樣，只會存成一條）
  const skill = !!fileDoc.skill && setsOn(s, fileDoc);
  for (const i of indices) {
    const e = sheet.entries[i];
    if (!e || !e.tgt.trim()) continue;
    tmHook.confirm(skill ? { ...e, src: stripTagDigits(shownSrc(e)), upd: undefined, tgt: stripTagDigits(e.tgt) } : e, fileDoc, sheet, verified(e));
  }
}
export type Theme = 'dark' | 'light' | 'system';
export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * 有未存修改時要先問使用者：關閉 App，或離開目前的檔案。
 * leave：target 是要去的檔案（專案/檔名），新建檔案時是 null；決定後呼叫 go，帶入那個檔案現在的位置（找不到是 -1）。
 */
export type AskSave = { kind: 'close' } | { kind: 'leave'; target: string | null; go: (index: number) => void } | { kind: 'update'; go: () => void } | { kind: 'root'; go: () => void };


/** keys：用快捷鍵打開的選單，可以按數字選取 */
/** indices：從條目欄右鍵打開時，一次改這幾條的標記 */
export interface RowMenu { index: number; x: number; y: number; keys?: boolean; active?: number; indices?: number[] }

/** 「標記並下一條」在各模式下不能選的標記 */
export const STAMP_EXCLUDE: Record<Mode, MarkId[]> = {
  translate: ['untranslated', 'translated'],
  verify: ['untranslated', 'translated', 'verified'],
  view: ['untranslated', 'translated'],
  source: ['untranslated', 'translated'],
};

export interface SaveError { target: string; reason: string }

/** 「更改專案」的對象 */
export type FilingDialog = { kind: 'file'; fids: string[] } | { kind: 'cat'; id: string } | { kind: 'project'; name: string } | { kind: 'newCat'; project: string; fids?: string[] } | { kind: 'newProject' } | { kind: 'edit'; fid: string };
export type MoveTarget = { kind: 'file'; index: number } | { kind: 'dict'; project: string; name: string };

export interface TermDraft {
  id: string | null;
  term: string; en: string; note: string; dict: string; proj: string;
  /** 編輯的是別的視窗裡還沒儲存的一列（管理字典、貼入字典）：儲存、刪除交回那個視窗；fixed：不能換字典 */
  local?: { save(d: { term: string; en: string; note: string; proj: string; dict: string }): void; remove(): void; fixed?: boolean };
}

const selKey = (f: number, sh: number) => f + ':' + sh;

/** 某個檔案的頁簽位置改了：selBy 裡「檔案:頁簽」的 key 跟著換；map 回傳 -1 代表那個頁簽不在了 */
function shiftSheetSel(selBy: Record<string, number>, file: number, map: (sh: number) => number): Record<string, number> {
  const out: Record<string, number> = {};
  Object.entries(selBy).forEach(([k, v]) => {
    const [f, sh] = k.split(':').map(Number);
    if (f !== file) { out[k] = v; return; }
    const n = map(sh);
    if (n >= 0) out[selKey(f, n)] = v;
  });
  return out;
}

/** 需要檢查的條目：有譯文、沒標忽略、沒按略過 */
const checkable = (e: Entry) => !!e.tgt && e.mark !== 'ignore' && !e.skipCheck;

/** 檢查用的譯文：有驗證修改時檢查修改框的內容 */
export function checkText(e: Entry): string {
  const ed = editsOf(e);
  return ed.length ? compose(e.tgt, ed) : e.tgt;
}

/**
 * 要顯示的問題：只顯示檢查當下報過、而且現在還存在的問題。
 * 所以改對了警示馬上消失，但打字途中新出現的問題要等離開這條時才報。
 */
const NO_ISSUES: Issue[] = [];
/** 檢查結果快取：條目是不可變更新，條目沒改參照就不變；報過的問題或檢查設定換了就重算 */
const issueCache = new WeakMap<Entry, { keys: string[]; settings: CheckSettings; fileStd?: StdValue; lang: number; out: Issue[] }>();

/**
 * 全形符號、重複標點、中文引號這三種會把好幾個字元合成一個問題：改掉其中一個字元時，
 * 問題的內容變了，但剩下的字元還是之前報過的問題，要繼續顯示。
 */
const MULTI_CHECKS = new Set(['fullwidth', 'repeatPunct', 'curlyQuotes']);
function stillReported(key: string, reported: string[]): boolean {
  const i = key.indexOf(':');
  const check = key.slice(0, i), detail = key.slice(i + 1);
  if (!MULTI_CHECKS.has(check) || !detail) return false;
  return reported.some((r) => r.startsWith(check + ':') && Array.from(detail).every((ch) => r.slice(check.length + 1).includes(ch)));
}

export function visibleIssues(e: Entry, reported: Record<string, string[]>, settings: CheckSettings, fileStd?: StdValue): Issue[] {
  const keys = reported[e.uid];
  if (!keys || !checkable(e)) return NO_ISSUES;
  const hit = issueCache.get(e);
  if (hit && hit.keys === keys && hit.settings === settings && hit.fileStd === fileStd && hit.lang === dictVersion()) return hit.out;
  const found = enabledIssues(shownSrc(e), checkText(e), settings, effectiveStd(e.lengthStd, fileStd)).filter((i) => keys.includes(i.key) || stillReported(i.key, keys));
  // 沒有問題時回傳同一個空陣列，條目欄的行元件才不會因為「新的空陣列」重畫
  const out = found.length ? found : NO_ISSUES;
  issueCache.set(e, { keys, settings, fileStd, lang: dictVersion(), out });
  return out;
}

interface State {
  project: ProjectData | null;
  history: HistoryStore;

  /** 目前的檔案 */
  file: number;
  /** 各檔案目前的頁簽 */
  sheetBy: Record<number, number>;
  /** 各頁簽目前選到的條目，key 為「檔案:頁簽」 */
  selBy: Record<string, number>;
  /** 目前的篩選（正在看的篩選器的條件清單，可能還沒儲存） */
  filter: Filter;
  /** 正在看哪個篩選器：'' 是默認，其他是篩選器 id */
  filterTab: string;
  /** 其他篩選器還沒儲存的修改（換篩選器頁籤時記著，換檔案時清掉） */
  filterDrafts: Record<string, Filter>;
  side: SideTab;
  mode: Mode;
  /** 各模式「標記並下一條」要留下的標記 */
  stamps: Partial<Record<Mode, MarkId>>;
  theme: Theme;
  /** 主題色：內建色的名稱，或自訂的 #rrggbb */
  accent: string;
  /** 使用者存下來的自訂主題色（最多 5 個） */
  customAccents: string[];
  /** 字體：系統字、原文、譯文 */
  fonts: FontSettings;
  /** 近期用過的字形（三條共用） */
  recentFonts: string[];
  /** 彩蛋：解鎖「迷幻」主題色 */
  rainbowUnlocked: boolean;
  /** 色盤拖動中的預覽色（還沒儲存） */
  accentPreview: string | null;
  hideNav: boolean;
  hideSide: boolean;
  /** 收起工作欄（右上角的按鈕） */
  hideWork: boolean;
  /** 工作欄高度：auto 自動調整（框跟內容一樣高），fixed 固定欄高（workH） */
  workFit: 'auto' | 'fixed';
  /** 各模式顯示哪些輸入框（工作欄右鍵切換）；沒記的照預設：原文、譯文顯示，修改框有修改或驗證模式才顯示 */
  workBoxes: Partial<Record<Mode, { src?: boolean; tgt?: boolean; mod?: boolean }>>;
  /** 工作欄左右排列時，原文佔的比例（0–1） */
  workSplit: number;
  /** 工作欄排列方式：auto 看原文有幾個換行，col 一律上下，row 一律左右 */
  workLayout: 'auto' | 'col' | 'row';
  sideW: number | null;
  workH: number | null;
  dictQuery: string;
  searchQuery: string;
  /** 搜尋分頁的範圍（每次開 Verso 都從當前頁簽開始，不記住） */
  searchScope: 'sheet' | 'file' | 'project' | 'all';
  /** 搜尋分頁用進階搜尋（綜合分頁一直是基礎搜尋） */
  searchAdv: boolean;
  /** 進階搜尋的欄位和比對方式 */
  advOpts: AdvOpts;
  /** 進階搜尋的條件設定收起來了 */
  advCollapsed: boolean;
  /** 進階搜尋的取代文字（空的就是刪掉命中的字） */
  replaceText: string;
  /** 取代框前的勾選框：打勾才會取代 */
  replaceOn: boolean;
  suggClosed: boolean;
  noteClosed: boolean;
  /** 右側欄下方「建議翻譯＋備註」整區的高度（拖上方的分隔線調整） */
  notesH: number;
  /** 雲端模式留言用的用戶名（存在這台電腦的雲端設定） */
  userName: string;
  /** 正在問用戶名：輸入好了（或取消，null）就 resolve */
  userNameAsk: { resolve(name: string | null): void } | null;
  /** 查看修改：切換模式 */
  viewOn: boolean;
  /** 查看修改：按住預覽 */
  peek: boolean;

  fileMenuOpen: boolean;
  rowMenu: RowMenu | null;
  stampOpen: boolean;
  settingsOpen: boolean;
  /** 開設定時要直接顯示的分頁；開完就清掉 */
  settingsSection: string | null;
  termDraft: TermDraft | null;
  pasteOpen: boolean;
  /** 匯入檔案視窗 */
  importOpen: boolean;
  /** 拖進軟體視窗的檔案：交給匯入視窗讀 */
  importFile: File | null;
  /** 手動填入視窗用來在現有檔案插入頁簽時：插在第幾個頁簽後面 */
  pasteInsert: { after: number } | null;
  /** 更新原文（實驗性功能）：正在更新哪個頁簽 */
  srcUpdate: number | null;
  /** 開啟時發現上次留下的暫存復原：問要恢復還是捨棄 */
  recoveryAsk: boolean;
  /** 按住快捷鍵查看舊原文 */
  srcPeek: boolean;
  dictPasteOpen: boolean;
  /** 畫面中間短暫出現的提示 */
  /** warn：警告（驚嘆號圖示、一直留著，點了才關） */
  toast: { text: string; k: number; warn?: boolean; action?: { label: string; run(): void } } | null;
  /** 檔案、分類、專案的設定視窗；fileEdit 是編輯內容（本地檔案） */
  filingDialog: FilingDialog | null;
  /** 換存檔資料夾時，新資料夾已有同名內容：讓使用者逐項選要用哪一份 */
  rootConflicts: { root: string; items: RootConflict[] } | null;
  /** 啟動時讀不到的檔案、字典 */
  unreadable: string[] | null;
  /** 軟體裡有、但存檔資料夾裡不見了的檔案、字典（下次存檔會寫回） */
  goneFiles: string[] | null;
  /** 存檔時發現超過 Excel 單格上限的格子（給人看的位置） */
  longCells: string[] | null;
  /** 啟動載入中：進度（0–1）與正在做的事；載入完是 null */
  /** 啟動畫面的進度；cancel 有值時顯示「取消」（下載更新時） */
  loading: { p: number; text: string; cancel?: () => void } | null;
  /** 存檔時新位置已經有別的檔案：問要覆蓋、重新命名還是取消（resolve 傳回選擇） */
  fileClash: { project: string; name: string; resolve(choice: 'overwrite' | 'rename' | 'cancel'): void } | null;
  /** 問使用者要不要更新到新版本（resolve 傳回選擇） */
  updatePrompt: { version: string; resolve(yes: boolean): void } | null;
  /** 背景查到的新版本：標題列顯示小圖示 */
  updateAvailable: string | null;
  /** 上次存檔失敗的項目與原因 */
  saveErrors: SaveError[];
  manageDictsOpen: boolean;
  moveTarget: MoveTarget | null;
  /** 用下一條、快捷鍵移動選取時遞增，條目列表據此保留前後 3 條可見（滑鼠點選不算） */
  moveSeq: number;
  moveDir: 1 | -1 | 2;
  /** 手動開關字典：key 是「目前專案>專案/字典」，沒有設定的照預設（目前專案和共用的字典啟用） */
  dictOverrides: Record<string, boolean>;
  /** 自己在字典頁籤改過的開關（檔案 ID → 字典 ID → 開關），只存在這台電腦；dictOverrides 是舊版按專案記的 */
  dictPersonal: Record<string, Record<string, boolean>>;
  /** 檔案分類、已完成、設定：本地檔案的（存在這台電腦）、雲端檔案的（資料表讀來的） */
  filing: Filing;
  filingCloud: Filing;
  /** 檔案選單裡檔案、分類的順序（ID），只存在這台電腦 */
  fileOrder: string[];
  /** 翻譯記憶：相似度下限（%） */
  tmMin: number;
  /** 翻譯記憶：100% 相符時自動填入譯文框 */
  tmAuto: boolean;
  /** 快速搜尋（開發者選項）：開關、快捷鍵、圓環選單的格子 */
  quickSearch: QuickSearch;
  /** 字典設定：功能開關、命中高亮、略過文字方框的默認勾選 */
  dictSettings: DictSettings;
  /** 快速搜尋的管理視窗開著 */
  qsManage: boolean;
  /** 翻譯記憶：手動勾選要查的專案記憶，key 是「目前專案>記憶的專案」（沒設定的照預設：目前專案和共用） */
  tmOverrides: Record<string, boolean>;
  /** 綜合分頁：區塊的順序、高度（像素）、收起來的區塊 */
  general: GeneralLayout;
  /** 檔案選單裡收起來的專案 */
  collapsedProjects: string[];
  /** 條目欄 #、發話者、原文、譯文的欄寬比例，會跟著條目欄的寬度縮放 */
  colWidths: number[];

  checkSettings: CheckSettings;
  /** 譯文框接近長度上限時顯示終點線 */
  finishLine: boolean;
  /** 介面語言：zh、en，或語言包的名稱 */
  uiLang: string;
  /** 存檔資料夾「語言」資料夾裡的語言包（檔名） */
  langPacks: string[];
  /** 目前用的語言包內容變了就加一，整個畫面重畫 */
  langStamp: number;
  /** 開發者模式（連點設定標題 5 次開關） */
  devMode: boolean;
  /** 開發者選項：滑鼠移到介面文字上就顯示它的字句 ID */
  showIds: boolean;
  /** 開發者選項：AI 協助（關掉時按鈕不出現） */
  aiEnabled: boolean;
  /** 收起組、條目串展開了哪些（setKey → 1；沒記的是收起） */
  setOpen: Record<string, 1>;
  /** 收起組名稱正在輸入的那一組（剛建立時） */
  groupNaming: string | null;
  /** 本機檔案的自訂篩選條件（檔案 → 條件） */
  localFilters: Record<string, CustomFilter[]>;
  /** 記在自己電腦上的篩選器（檔案 → 篩選器） */
  localFilterSets: Record<string, FilterSet[]>;
  /** 各專案上次新增詞條時加到哪個專案的哪本字典 */
  lastDict: Record<string, { proj: string; dict: string }>;
  /** 打開貼入字典視窗時預先填好的原文、譯文 */
  dictPasteInit: { src: string[]; tgt: string[] } | null;
  /** 打開新增詞條視窗，填好原文、譯文，專案、字典用這個專案上次加的 */
  openTerm(term: string, en: string): void;
  /** 打開貼入字典視窗，填好原文、譯文 */
  openDictPaste(pairs: [string, string][]): void;
  /** 換掉目前檔案的自訂篩選條件（拿掉的條件也從篩選裡拿掉） */
  setFileFilters(list: CustomFilter[]): void;
  /** 換到某個篩選器頁籤（'' 是默認）；目前的修改先記著 */
  selectFilterTab(id: string): void;
  /** 新增或儲存一個篩選器（pub 決定存在資料表還是自己的電腦） */
  saveFilterSet(set: FilterSet): void;
  deleteFilterSet(id: string): void;
  /** 選到的條目收成一組；回傳新組的 id（不能收時是 null） */
  collapseRows(indices: number[]): string | null;
  renameGroup(id: string, name: string): void;
  /** 展開或收起（收起組用 g:id、條目串用 c:id）；收起時目前的條目在裡面、或 jump 時，換到它下面那一條 */
  toggleSet(key: string, open?: boolean, jump?: boolean): void;
  /** 收起的條目串：編輯串的譯文（拿掉標籤數字的寫法），格式一樣的每一條照各自的數字填回去 */
  editChainTgt(text: string): void;
  /** 從這一條的下方切開（在收起組裡切收起組，在條目串裡切條目串） */
  splitAt(index: number): void;
  /** 合併收起組 */
  mergeSets(groupIds: string[]): void;
  /** 合併相鄰的條目串（拿掉中間切割過的地方） */
  mergeChains(chainIds: string[]): void;
  setGroupAuto(id: string, on: boolean): void;
  dissolveGroup(id: string): void;
  /** 雲端模式（雲端外掛設定）：只顯示 Google 試算表的檔案；關掉時只顯示本地檔案 */
  cloudMode: boolean;
  /** 自動檢查的總開關（設定 > 檢查最上面）；關掉時什麼都不檢查，檢查項目也不顯示 */
  checksOn: boolean;
  /** 雲端模式：各專案的雲端字典檔（專案名稱 → 試算表 ID）；有的專案新增字典時是雲端字典 */
  cloudDictFile: Record<string, string>;
  /** 雲端模式：各專案預設的長度標準（雲端檔案沒設定自己的長度標準時用） */
  cloudProjectStd: Record<string, StdValue>;
  /** 雲端模式才有的專案（只在雲端資料裡，不存進存檔資料夾） */
  cloudProjects: string[];
  /** 雲端模式：雲端專案表裡的全部專案名稱（照表上的順序） */
  cloudProjectNames: string[];
  /** AI 正在處理 */
  aiBusy: boolean;
  /** AI 正在處理的條目（不能改） */
  aiLocked: string[];
  /** 狀態列的 AI 進度（null 是沒有在工作） */
  aiProgress: { done: number; total: number } | null;
  /** 關閉 Verso、換存檔資料夾、改名或刪除專案前問一下（AI 還在工作時）；回傳 true 才繼續 */
  aiGuard: (() => Promise<boolean>) | null;
  /** 「AI 還在工作，要停止嗎？」的詢問 */
  aiStopAsk: ((stop: boolean) => void) | null;
  /** 開發者選項：翻譯、驗證時要 AI 用的 skill 名稱（空白是不指定） */
  aiSkillTranslate: string;
  aiSkillVerify: string;
  /** 開發者選項：AI 的額外指示（全部專案共用，每次翻譯、驗證都加上；空白是沒有） */
  aiExtra: string;
  /** 存起來的常用長度標準 */
  lengthPresets: { name: string; std: LengthStd }[];
  /** 長度標準設定視窗：設定檔案的標準，或只設定目前這一條 */
  lengthDialog: 'file' | 'entry' | null;
  shortcuts: Bindings;

  /** 存檔資料夾 */
  saveRoot: string;
  /** 自動存檔間隔（分鐘） */
  autosaveMin: number;
  saveStatus: SaveStatus;
  askSave: AskSave | null;
  /** 刪除自訂標記前，問要不要一起清掉條目上的標記 */
  askDeleteMark: string | null;
  /** 條目欄選到的格子；null 時就是目前這條的譯文格 */
  cellSel: { keys: string[]; anchor: Cell; focus?: Cell } | null;
  /** 各條目在檢查當下報出的問題（以條目 uid 為 key），不存進檔案 */
  reported: Record<string, string[]>;
}

interface Actions {
  set(p: Partial<State>): void;
  closePopups(): void;
  setFile(f: number): void;
  setSheet(sh: number): void;
  select(f: number, sh: number, i: number): void;
  next(): void;
  prev(): void;
  updateEntry(patch: Partial<Entry>): void;
  /** keepUpd：按「下一條」這類自動留下的標記，不影響「原文更新」標記 */
  setEntryMark(index: number, id: MarkId, keepUpd?: boolean): void;
  /** 套用目前頁簽暫存的新原文：沒給 indices 時套用全部（條目欄復原時算一步） */
  applyAllNewSources(indices?: number[]): void;
  /** 一次改好幾條的標記（復原時算一步） */
  setEntryMarks(indices: number[], id: MarkId): void;
  /** 開始在工作欄輸入框編輯：這段編輯結束時算條目欄復原的一步 */
  beginEdit(): void;
  /** 離開工作欄輸入框：有改動就把這次編輯記成一步 */
  endEdit(): void;
  record(text?: string): void;
  pickSlot(slot: number): void;
  useShownSlot(): void;
  applySuggestion(): void;
  /** 雲端模式：改這條的留言（備註格的內容跟著重組；條目欄復原算一步）；index 不給就是目前這條 */
  setComments(uid: string, update: (latest: CommentThread[]) => CommentThread[]): void;
  /** 套用這條的全部驗證修改（自己算一步） */
  applyAllEdits(): void;
  /** 忽略這條的全部修改（自己算一步） */
  ignoreAllEdits(): void;
  /** 更新原文：把對齊好的結果套用到頁簽（條目欄復原時算一步） */
  applySrcUpdate(sheet: number, entries: Entry[]): void;
  /** 套用暫存的新原文：原文換成新的，舊原文清掉 */
  applyNewSource(): void;
  /** 驗證模式：改這一條的修改（可同時改譯文，例如套用）；有修改時自動標疑慮，修改都沒了再取消 */
  setVerify(edits: VEdit[], tgt?: string): void;
  saveTerm(d: TermDraft): void;
  deleteTerm(id: string): void;
  addCustomMark(c: CustomMark): void;
  /** clear：一起清掉條目上的這個標記；不清的話保留在檔案裡、畫面不顯示 */
  deleteCustomMark(id: string, clear: boolean): void;
  addFile(f: FileDoc): void;
  addTerms(project: string, dict: string, pairs: [string, string, string?][]): void;

  /** 設定目前檔案的長度標準；undefined 是清掉 */
  setFileStd(std: StdValue | undefined): void;
  /** 設定目前條目的特殊標準；undefined 是改回檔案標準 */
  setEntryStd(std: StdValue | undefined): void;
  addProject(name: string): void;
  /** keepDicts：字典移到共用；否則一起刪除 */
  deleteProject(name: string, keepDicts: boolean): void;
  deleteFile(i: number): void;
  /** 丟掉某個檔案的復原紀錄（雲端檔案收到別人的修改時，免得 Ctrl+Z 把別人的修改退掉） */
  dropUndo(fid: string): void;
  moveFile(i: number, project: string): void;
  addDict(project: string, name: string): void;
  renameProject(from: string, to: string): void;
  renameFile(i: number, name: string): void;
  /** 管理專案裡編輯完整個檔案的頁簽與條目 */
  setFileSheets(i: number, sheets: Sheet[]): void;
  renameDict(project: string, from: string, to: string): void;
  deleteDict(project: string, name: string): void;
  moveDict(project: string, name: string, to: string): void;
  /** 整本字典的詞條換成 rows */
  setDictTerms(project: string, name: string, rows: { term: string; en: string; note: string }[]): void;
  checkAll(): void;
  /** 字型載入好之後：已經報過問題的條目重新檢查一次（例如超出行長是用還沒載好的字型量的） */
  recheckReported(): void;
  /** 這些檔案整個重新檢查（長度標準改了） */
  recheckFiles(fids: string[]): void;
  skipCheck(): void;
  setCheck(id: CheckId, on: boolean): void;
  setBinding(ctx: ShortcutContext, action: ActionId, combos: string[]): void;
  /** 主要按鈕：驗證模式是驗證並下一條，其他模式是下一條 */
  mainNext(): void;
  stampNext(): void;
  /** 在目前篩選下看得到的條目間移動，不留標記 */
  step(delta: 1 | -1): void;
  /** 跳到上／下一個待處理條目：有問題、標了疑慮或未翻譯 */
  stepPending(delta: 1 | -1): void;
  /**
   * 條目欄的方向鍵：移動選取格。extend：從原本的格子往該方向擴大選取；
   * jump：左右跳到最左／最右一欄，上下跳到上／下一個待處理條目（只在擴大選取時）。
   */
  navCell(dir: 'left' | 'right' | 'up' | 'down', extend: boolean, jump: boolean): void;
  /** 選取格子；工作欄顯示選取範圍的第一條 */
  selectCells(keys: string[], anchor: Cell, first: number, focus?: Cell): void;
  /** 修改目前頁簽的條目（可用 Ctrl+Z 復原） */
  /** 改目前頁簽的條目（at：改指定檔案的指定頁簽，不動選取） */
  /** force：雲端檔案也照樣增刪、搬動條目（雲端外掛自己已經改好 Google 上的列時用） */
  editSheet(fn: (entries: Entry[]) => { entries: Entry[]; keys?: string[] }, at?: { file: number; sheet: number }, force?: boolean): void;
  /** 進階搜尋的取代：每個目標是一條（field、start 指定只換那一欄的那一處）；每個檔案算一步復原。回傳換了幾條 */
  replaceSearch(targets: ReplaceTarget[]): number;
  undoSheet(): void;
  /** 清空條目欄的復原／重做紀錄（不儲存、恢復暫存、換存檔資料夾時，舊紀錄已經對不上） */
  clearUndo(): void;
  /** AI 寫回一條（不管鎖定、不算一步復原；整批做完時由 aiFinish 算成一步） */
  /** spread：收起的條目串的代表條目改了譯文時，套到整串 */
  aiPatch(fid: string, sheet: number, uid: string, fn: (e: Entry) => Entry, spread?: boolean): void;
  /** AI 做完：這次改過的條目合成一步復原（before 是改之前的樣子） */
  aiFinish(fid: string, sheet: number, before: Record<string, Entry>): void;
  /** 改某個標籤的設定（patch 合併；欄位是 undefined 就刪掉） */
  /** 改檔案分類、設定；cloud 沒給就照目前的模式。雲端的會寫進資料表 */
  patchFiling(ops: FilingOp[], cloud?: boolean): void;
  setTagSettings(tag: string, patch: Partial<import('../model/types').TagSettings>): void;
  redoSheet(): void;
  renameSheet(i: number, name: string): void;
  /** 清除頁簽：拿掉所有條目，頁簽保留 */
  clearSheet(i: number): void;
  deleteSheet(i: number): void;
  /** 在目前檔案的第 after 個頁簽後面插入新頁簽 */
  insertSheets(after: number, sheets: Sheet[]): void;
}

export type Store = State & Actions;

/** 檔案用的長度標準：檔案自己有設定就用檔案的，沒有就用專案設定的預設 */
export function fileStdFor(p: ProjectData | null | undefined, f: FileDoc | undefined): StdValue | undefined {
  if (!f) return undefined;
  // 自己選的 → 分類的 → 專案的
  const st = useStore.getState();
  const F = f.cloud ? st.filingCloud : st.filing;
  const cat = fileMeta(F, f).std === 'project' ? undefined : catOf(F, f);
  // 雲端檔案：專案預設的長度標準記在雲端資料裡
  return f.lengthStd ?? (cat ? F.cats[cat].std : undefined) ?? (f.cloud ? useStore.getState().cloudProjectStd[f.project] : p?.tagSettings?.[projectTag(f.project)]?.lengthStd);
}
/** 目前檔案用的長度標準 */
export const currentFileStd = (s: Pick<State, 'project' | 'file' | 'sheetBy' | 'selBy'>) => fileStdFor(s.project, currentOf(s).fileDoc);

/** 要關掉、換掉目前內容之前：AI 還在工作時先問要不要停止；回傳 true 才繼續 */
export async function aiAllows(): Promise<boolean> {
  const g = useStore.getState().aiGuard;
  return g ? g() : true;
}

/** 畫面下方短暫顯示一行提示 */
export function showToast(text: string, opts: { warn?: boolean; action?: { label: string; run(): void } } = {}) {
  useStore.setState((st) => ({ toast: { text, k: (st.toast?.k ?? 0) + 1, warn: opts.warn, ...(opts.action ? { action: opts.action } : {}) } }));
}

/** 設標記；手動選「已翻譯」時，剛貼入待確認的條目也一起確認 */
const withMark = (e: Entry, id: MarkId, keepUpd = false): Entry => ({
  ...e, mark: toStoredMark(id), keptMark: undefined, ...(id === 'translated' ? { pending: false } : {}),
  // 手動改了標記，之後修改清空時就不自動改回去
  ...(e.ver?.prev !== undefined ? { ver: { base: e.ver.base, edits: e.ver.edits } } : {}),
  // 手動選了標記：「原文更新」標記不再顯示，新原文留著（套用過的就直接清掉）
  ...(e.upd && !keepUpd && id !== 'srcupd' ? (e.upd.applied ? { upd: undefined } : { upd: { ...e.upd, hidden: true } }) : {}),
});

/**
 * 字典開關的 key 是「目前專案>字典專案/字典名稱」：專案或字典改名、搬移、刪除時跟著改。
 * fn 回傳 null 代表刪掉這個 key。
 */
function remapOverrides(o: Record<string, boolean>, fn: (cur: string, dictProject: string, dictName: string) => [string, string, string] | null): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(o)) {
    const gt = k.indexOf('>');
    const dk = k.slice(gt + 1);
    const sl = dk.indexOf('/');
    const r = gt < 0 || sl < 0 ? [k.slice(0, gt), '', ''] as [string, string, string] : fn(k.slice(0, gt), dk.slice(0, sl), dk.slice(sl + 1));
    if (!r) continue;
    out[gt < 0 || sl < 0 ? k : r[0] + '>' + dictKey(r[1], r[2])] = v;
  }
  return out;
}

/** 拿掉同一本字典裡完全一樣的詞條（原文、譯文、備註都一樣，頭尾的空格、換行也要一樣），留第一筆；不同字典的不算重複 */
export function dedupeGlossary(glossary: GlossaryTerm[]): GlossaryTerm[] {
  const seen = new Set<string>();
  const out = glossary.filter((g) => {
    const k = JSON.stringify([g.proj, g.dict, g.term, g.en, g.note]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return out.length === glossary.length ? glossary : out;
}

/** 只清這一本字典裡完全重複的詞條（跟管理字典的「清除重複詞條」一樣，留第一筆），其他字典不動 */
export function dedupeDict(glossary: GlossaryTerm[], proj: string, dict: string): GlossaryTerm[] {
  const seen = new Set<string>();
  const out = glossary.filter((g) => {
    if (g.proj !== proj || g.dict !== dict) return true;
    const k = JSON.stringify([g.term, g.en, g.note]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return out.length === glossary.length ? glossary : out;
}

/**
 * 修改都沒了：自動標上的疑慮取消，回到原本的標記，拿掉修改記錄。
 * 建議翻譯還有內容時保留疑慮，原本的標記繼續記著（等建議翻譯也清空再退回）。
 */
function revertAutoDoubt(e: Entry): Entry {
  const next: Entry = { ...e };
  const v = e.ver;
  if (v?.prev !== undefined && e.mark === 'doubt') {
    if (e.sugg.trim()) { next.ver = { base: e.tgt, edits: [], prev: v.prev, ...(v.prevKept ? { prevKept: v.prevKept } : {}) }; return next; }
    next.mark = v.prev;
    next.keptMark = v.prevKept;
  }
  delete next.ver;
  return next;
}

/**
 * 改建議翻譯（打字、貼上、AI 寫入、使用建議翻譯後清空）：
 * 從空的變成有內容時馬上標疑慮，記住原本的標記；清空、也沒有修改時退回原本的標記。
 */
export function withSugg(e: Entry, sugg: string): Entry {
  const had = !!e.sugg.trim(), has = !!sugg.trim();
  const next: Entry = { ...e, sugg };
  if (has && !had && e.mark !== 'doubt') {
    next.ver = { base: e.ver?.base ?? e.tgt, edits: e.ver?.edits ?? [], prev: e.mark, ...(e.keptMark ? { prevKept: e.keptMark } : {}) };
    next.mark = 'doubt';
    next.keptMark = undefined;
  } else if (had && !has && !editsOf(e).length) return revertAutoDoubt(next);
  return next;
}

/** 有建議翻譯時一定是疑慮：改成別的標記會被擋下 */
const suggHoldsDoubt = (e: Entry, id: MarkId) => !!e.sugg.trim() && id !== 'doubt';

/** 有還沒套用的原文更新：暫存的新原文，或新版已移除 */
export const hasPendingUpdate = (e: Entry) => e.upd?.src !== undefined || !!e.upd?.removed;

/**
 * 套用暫存的新原文：原文換成新的，舊原文清掉。
 * 標記還在的，等按下一條或改譯文才清掉；使用者已經改過標記的，直接清掉。
 */
function withNewSource(e: Entry): Entry {
  const src = e.upd!.src!;
  if (e.upd!.hidden) { const { upd: _u, ...rest } = e; void _u; return { ...rest, src, src0: src }; }
  return { ...e, src, src0: src, upd: { applied: true } };
}

const noPopups = { fileMenuOpen: false, rowMenu: null, stampOpen: false } as const;
const noView = { viewOn: false, peek: false } as const;

const EMPTY_FILE: FileDoc = { name: '', project: SHARED, sheets: [{ name: '', entries: [] }] };

/** 專案清單加上 name（已有就不變），共用排最後 */
export function withProject(projects: string[], name: string) {
  return projects.includes(name) ? projects : sortProjects([...projects, name]);
}

function withDict(p: ProjectData, project: string, dict: string, did?: string): ProjectData {
  const projects = withProject(p.projects, project);
  const has = p.dicts.some((d) => d.project === project && d.name === dict);
  // 雲端模式、這個專案有雲端字典檔：新字典是雲端字典（雲端外掛會在字典檔裡建新頁簽；gid -1 代表還沒建）
  const st = useStore.getState();
  const sid = st.cloudMode ? st.cloudDictFile[project] : undefined;
  return { ...p, projects, dicts: has ? p.dicts : [...p.dicts, { project, name: dict, did: did ?? newFileId(), ...(sid ? { cloud: { sid, gid: -1 } } : {}) }] };
}

export const DEFAULT_COL_WIDTHS = [9, 12, 39.5, 39.5];

/** 工具欄搜尋：原文、譯文（不分大小寫）或 id 有包含搜尋字 */
/** 畫面上顯示的原文：有暫存的新原文時就是新原文（字典命中、檢查、搜尋都用這個） */
export const shownSrc = (e: Entry) => e.upd?.src ?? e.src;

/** 取代用的目標：第幾個檔案、頁簽、條目；field、start 指定只換某一欄的某一處 */
export interface ReplaceTarget { f: number; sh: number; i: number; field?: string; start?: number; /** 雲端留言：哪一則 */ msg?: string }
/** 搜尋結果看得到嗎（搜尋分頁開著，或綜合分頁的搜尋區塊沒收起） */
export const searchVisible = (s: Pick<State, 'side' | 'general' | 'hideSide'>) => (s.side === 'search' || (s.side === 'general' && !s.general.closed.includes('search'))) && !s.hideSide;
/** 目前的搜尋（看不到搜尋結果、沒打字時是 null）：條目欄、工作欄用它畫命中的字 */
export function searchCtxOf(s: Pick<State, 'side' | 'general' | 'hideSide' | 'searchAdv' | 'searchQuery' | 'advOpts'>): SearchCtx | null {
  const q = searchText(s);
  if (!q || !searchVisible(s)) return null;
  return { q, adv: advOn(s) ? s.advOpts : null };
}
/** 可以取代嗎：進階搜尋、不是唯讀模式 */
export const canReplace = (s: Pick<State, 'searchAdv' | 'side' | 'hideSide' | 'mode' | 'replaceOn'>) => advOn(s) && s.mode !== 'view' && s.replaceOn;
/** 這個模式可以改哪些欄（取代只換這些欄）：原文、ID、發話者只有原文修正模式；譯文是翻譯、驗證模式；備註是唯讀以外（雲端的留言不算） */
export function replaceableFields(mode: Mode, _e?: Entry): string[] {
  if (mode === 'view') return [];
  const note = ['note'];
  return mode === 'source' ? ['id', 'speaker', 'src', ...note] : mode === 'translate' || mode === 'verify' ? ['tgt', ...note] : note;
}
/** 雲端留言裡可以取代的：自己寫的、AI 寫的（跟編輯留言的規則一樣） */
const myMsg = (author: string, me: string) => author === AI_AUTHOR || (!!me && author === me);
/**
 * 取代一條裡命中的字；picks 指定只換哪些（沒有 field 是整條）。換不了就回傳原本的條目
 * 雲端檔案的備註是留言：只換自己寫的留言（msg 指定只換那一則）
 */
export function replaceIn(ctx: SearchCtx, mode: Mode, me: string, e: Entry, rep: string, picks: Omit<ReplaceTarget, 'f' | 'sh' | 'i'>[] = [{}]): Entry {
  let x = e;
  for (const field of replaceableFields(mode, e)) {
    const ps = picks.filter((t) => !t.field || t.field === field);
    if (!ps.length) continue;
    const only = ps.every((t) => t.start !== undefined) ? ps : null;
    const pick = (spans: { start: number; end: number }[], msg?: string) => (only ? spans.filter((sp) => only.some((t) => t.start === sp.start && t.msg === msg)) : spans);
    if (field === 'note' && x.comments?.length) {
      let changed = false;
      const fix = <T extends { id: string; author: string; text: string; edited?: boolean }>(m: T): T => {
        if (!myMsg(m.author, me)) return m;
        const use = pick(rangesIn(ctx, x, 'note', m.text), m.id);
        if (!use.length) return m;
        changed = true;
        return { ...m, text: replaceSpans(m.text, use, rep), edited: true };
      };
      const list = x.comments.map((t) => { const t2 = fix(t); const replies = t.replies.map(fix); return t2 === t && replies.every((r, k) => r === t.replies[k]) ? t : { ...t2, replies }; });
      if (changed) {
        const base = x.noteBase ?? parseNote(x.note, x.comments).base;
        x = { ...x, comments: list, noteBase: base, note: composeNote(base, list) };
      }
      continue;
    }
    const text = colText(x, field);
    const use = pick(rangesIn(ctx, x, field, text));
    if (!use.length) continue;
    x = setField(x, field, replaceSpans(text, use, rep));
  }
  return x;
}
/** 改一欄 */
function setField(e: Entry, field: string, v: string): Entry {
  if (field === 'id') return setCell(e, 0, v);
  if (field === 'speaker') return setCell(e, 1, v);
  if (field === 'src') return setCell(e, 2, v);
  if (field === 'tgt') return { ...setCell(e, 3, v), pending: false };
  if (field === 'note') return { ...e, note: v };
  return e;
}
/** 現在用進階搜尋嗎（搜尋分頁開著、切到進階） */
export const advOn = (s: Pick<State, 'searchAdv' | 'side' | 'hideSide'>) => s.searchAdv && s.side === 'search' && !s.hideSide;
/** 進階搜尋時，有篩選就只搜目前檔案裡通過篩選的條目 */
export const searchScopeOf = (s: Pick<State, 'searchAdv' | 'side' | 'hideSide' | 'filter' | 'searchScope'>) => (advOn(s) && filterOn(s.filter) ? 'filter' as const : s.searchScope);
/** 目前的搜尋字（進階搜尋不去頭尾空白；只有空白就是沒有在搜） */
export const searchText = (s: Pick<State, 'searchAdv' | 'side' | 'hideSide' | 'searchQuery'>) => (advOn(s) ? (s.searchQuery.trim() ? s.searchQuery : '') : s.searchQuery.trim());
/** 一條符不符合目前的搜尋（基礎或進階） */
export function searchTester(s: Pick<State, 'searchAdv' | 'side' | 'hideSide' | 'searchQuery' | 'advOpts'>): ((e: Entry) => boolean) | null {
  const q = searchText(s);
  if (!q) return null;
  if (advOn(s)) { const o = s.advOpts; return (e) => advHit(e, q, o); }
  return (e) => searchHit(e, q);
}
/** 搜尋：原文、譯文、ID；打「#」開頭（例如 #1130）只找 ID */
export const searchHit = (e: Entry, q: string) => {
  if (!q) return false;
  const lq = q.toLowerCase();
  if (q.startsWith('#') && q.length > 1) return e.id.toLowerCase().includes(lq.slice(1));
  return shownSrc(e).toLowerCase().includes(lq) || e.tgt.toLowerCase().includes(lq) || e.id.toLowerCase().includes(lq);
};

/** 上次的色彩模式與主題色（存在瀏覽器裡），啟動畫面一開始就用它鋪底色，不用等設定檔讀完 */
export function bootLook(): { theme: Theme; accent: string } {
  try {
    const v = JSON.parse(localStorage.getItem('verso-boot') ?? '{}');
    return { theme: v.theme ?? 'dark', accent: v.accent ?? 'blue' };
  } catch { return { theme: 'dark', accent: 'blue' }; }
}

/** 名稱重複時加上編號 */
export function uniqueName(name: string, taken: string[]) {
  let n = name, k = 2;
  while (taken.some((t) => sameName(t, n))) n = `${name} (${k++})`;
  return n;
}

/** 目前檔案所屬的專案；還沒有檔案時是共用 */
export function currentProjectOf(s: Pick<State, 'project' | 'file' | 'sheetBy' | 'selBy'>) {
  return s.project?.files.length ? currentOf(s).fileDoc.project : SHARED;
}

/** 目前的頁簽、條目位置 */
/** 這個檔案在目前的模式看得到嗎：雲端模式只看得到雲端檔案，平常只看得到本地檔案 */
export const isShown = (s: { cloudMode?: boolean }, f: FileDoc) => !!f.cloud === !!s.cloudMode;
/** 目前的模式看得到幾個檔案 */
export const shownCount = (s: { cloudMode?: boolean; project: ProjectData | null }) => s.project?.files.filter((f) => isShown(s, f)).length ?? 0;

export function currentOf(s: Pick<State, 'project' | 'file' | 'sheetBy' | 'selBy'> & { cloudMode?: boolean }) {
  // 檔案被移除時退回第一個檔案；專案裡還沒有檔案時給一個空的，避免畫面整個壞掉。
  // 目前的檔案在這個模式看不到（例如剛開雲端模式）：也給空的
  const f0 = s.project!.files[s.file] ?? s.project!.files[0];
  const fileDoc = f0 && isShown({ cloudMode: s.cloudMode ?? useStore.getState().cloudMode }, f0) ? f0 : EMPTY_FILE;
  // 頁簽被刪掉時，記著的位置可能超出範圍：夾回有效範圍，修改才會寫到看得到的那個頁簽
  const sheetIdx = Math.max(0, Math.min(s.sheetBy[s.file] ?? 0, fileDoc.sheets.length - 1));
  const sheet: Sheet = fileDoc.sheets[sheetIdx] ?? fileDoc.sheets[0];
  const sel = Math.min(s.selBy[selKey(s.file, sheetIdx)] ?? 0, Math.max(0, sheet.entries.length - 1));
  return { fileDoc, sheetIdx, sheet, sel, entry: sheet.entries[sel] as Entry | undefined };
}

// ---- 收起組與條目串（雲端模式） ----

/** 這個檔案有沒有用群組、技能串（正式功能：雲端模式的雲端檔案一直開著） */
export const setsOn = (s: { cloudMode: boolean }, f: FileDoc) => s.cloudMode && !!f.cloud;
/** 收起組、條目串在自己電腦上記展開狀態用的名字（檔案、頁簽、組或串） */
export const setKey = (f: FileDoc, sheetIdx: number, sh: Sheet, id: string) => `${f.fid ?? f.name}|${sh.gid ?? sheetIdx}|${id}`;

export interface SheetLayout { groups: EntryGroup[]; chains: Chain[]; chainOf: Map<number, Chain> }
const NO_LAYOUT: SheetLayout = { groups: [], chains: [], chainOf: new Map() };
const layoutCache = new WeakMap<Sheet, { skill: boolean; L: SheetLayout }>();
/** 頁簽的收起組（整理過，只留相鄰的）和條目串；同一個頁簽物件只算一次 */
export function sheetLayout(f: FileDoc, sh: Sheet, on: boolean): SheetLayout {
  if (!on) return NO_LAYOUT;
  const c = layoutCache.get(sh);
  if (c && c.skill === !!f.skill) return c.L;
  const groups = normalizeGroups(sh.entries, sh.groups ?? []);
  const gOf = new Map<string, string>();
  groups.forEach((g) => g.uids.forEach((u) => gOf.set(u, g.id)));
  const chains = f.skill ? findChains(sh.entries, new Set(sh.chainCuts ?? []), (u) => gOf.get(u)) : [];
  const chainOf = new Map<number, Chain>();
  chains.forEach((ch) => ch.idx.forEach((i) => chainOf.set(i, ch)));
  const L = { groups, chains, chainOf };
  layoutCache.set(sh, { skill: !!f.skill, L });
  return L;
}

/** 收起的條目串在條目欄是一列（代表它的那一條）：對它操作就是對整串 */
export function chainRows(s: Pick<State, 'cloudMode' | 'setOpen'>, f: FileDoc, sheetIdx: number, sh: Sheet, rows: number[]): number[] {
  const L = sheetLayout(f, sh, setsOn(s, f));
  return [...new Set(rows.flatMap((i) => {
    const c = L.chainOf.get(i);
    return c && i === c.rep && !s.setOpen[setKey(f, sheetIdx, sh, 'c:' + c.id)] ? c.idx : [i];
  }))].sort((a, b) => a - b);
}

/**
 * 收起的條目串只有一條的譯文被改（貼上、AI 翻譯、清除這些整批操作只改到代表的那一條）：
 * 照它的標籤對照套到串裡其他條（格式不同的疑慮條目不動）；串裡改到不只一條就不動
 */
function spreadChains(s: State, f: FileDoc, sheetIdx: number, sh: Sheet, next: Entry[]): Entry[] {
  if (!f.skill || !setsOn(s, f) || next.length !== sh.entries.length) return next;
  const L = sheetLayout(f, sh, true);
  let out = next;
  for (const c of L.chains) {
    if (s.setOpen[setKey(f, sheetIdx, sh, 'c:' + c.id)]) continue;
    const members = c.idx.filter((i) => !c.outliers.has(sh.entries[i].uid));
    const changed = members.filter((i) => next[i]?.uid === sh.entries[i].uid && next[i].tgt !== sh.entries[i].tgt);
    if (changed.length !== 1 || members.some((i) => next[i]?.uid !== sh.entries[i].uid)) continue;
    const k = changed[0], old = sh.entries[k], now = next[k];
    const tpl = stripTagDigits(now.tgt);
    const ref = now.tgt.trim() ? { src: now.src, tgt: now.tgt } : undefined;
    for (const i of members) {
      if (i === k) continue;
      const e = out[i];
      const tgt = fillTemplate(tpl, e.src, ref);
      if (tgt === e.tgt) continue;
      if (out === next) out = [...next];
      // 那一條的標記跟著改了（例如 AI 翻譯）就一起改；不然跟手動改整串一樣拿掉 AI 標記
      const mark = now.mark !== old.mark ? now.mark : e.mark === 'ai' ? '' as const : e.mark;
      out[i] = { ...e, tgt, pending: false, mark };
    }
  }
  return out;
}

/** 收起組裡原文更新過的條目：使用者展開再收起之後就不再單獨顯示（setKey → uid） */
const dismissedUpd = new Map<string, Set<string>>();
/** 原文更新、還沒驗證的條目：收起時也單獨顯示 */
const updShown = (e: Entry) => (hasPendingUpdate(e) || !!e.upd?.applied) && e.mark !== 'verified';

/** 目前頁簽要顯示的清單（收起組、條目串、條目）；pass 是篩選條件（沒有篩選時是 null），hit 是工具欄搜尋命中 */
export function displayOf(s: State, pass: ((i: number) => boolean) | null, hit: ((i: number) => boolean) | null = null) {
  const { fileDoc, sheetIdx, sheet } = currentOf(s);
  const L = sheetLayout(fileDoc, sheet, setsOn(s, fileDoc));
  const key = (id: string) => setKey(fileDoc, sheetIdx, sheet, id);
  return buildDisplay(sheet.entries, L.groups, L.chains, {
    filtering: !!pass,
    pass: pass ?? (() => true),
    reveal: (i) => {
      const e = sheet.entries[i];
      if (hit?.(i)) return true;
      if (!updShown(e)) return false;
      const g = L.groups.find((x) => x.uids.includes(e.uid));
      return !(g && dismissedUpd.get(key('g:' + g.id))?.has(e.uid));
    },
    revealInChain: (i) => hasPendingUpdate(sheet.entries[i]),
    groupOpen: (id) => !!s.setOpen[key('g:' + id)],
    chainOpen: (id) => !!s.setOpen[key('c:' + id)],
  });
}

export const useStore = create<Store>((set, get) => {
  /** 對目前頁簽的某一條做不可變更新 */
  const patchEntry = (index: number, fn: (e: Entry) => Entry) => patchEntries(new Set([index]), fn);

  /** 一次改目前頁簽的好幾條：整個頁簽只走一次、只 set 一次 */
  const patchEntries = (indices: Set<number>, fn: (e: Entry) => Entry) => {
    const s = get();
    if (!s.project || !indices.size) return;
    const { sheetIdx, sheet } = currentOf(s);
    // AI 正在處理的條目不能改
    if (s.aiLocked.length) for (const i of [...indices]) if (sheet.entries[i] && s.aiLocked.includes(sheet.entries[i].uid)) indices.delete(i);
    if (!indices.size) return;
    const fileDoc = s.project.files[s.file];
    let entries = sheet.entries.map((e, i) => (indices.has(i) ? fn(e) : e));
    let groups = sheet.groups;
    if (fileDoc && setsOn(s, fileDoc)) ({ entries, groups } = afterSetEdit(s, fileDoc, sheetIdx, sheet, entries));
    const files = s.project.files.map((f, fi) => fi !== s.file ? f : {
      ...f,
      sheets: f.sheets.map((sh, si) => si !== sheetIdx ? sh : { ...sh, entries, ...(groups !== sh.groups ? { groups } : {}) }),
    });
    set({ project: { ...s.project, files } });
  };

  /**
   * 收起組、條目串：改了條目之後
   * - 收起的條目串裡改了一條（格式跟大多數一樣的）：其他格式一樣的條目跟著改（譯文、原文的標籤換成各自的數字；備註、標記照抄）
   * - 打開「自動收納已驗證條目」的組：下面連著的條目變成已驗證就收進來
   */
  const afterSetEdit = (s: State, f: FileDoc, sheetIdx: number, sheet: Sheet, next: Entry[]): { entries: Entry[]; groups: EntryGroup[] | undefined } => {
    const old = sheet.entries;
    const L = sheetLayout(f, sheet, true);
    let out = next;
    if (L.chains.length) {
      const patch = new Map<string, Partial<Entry>>();
      old.forEach((o, i) => {
        const n = next[i];
        if (n === o || n.uid !== o.uid) return;
        const c = L.chainOf.get(i);
        if (!c || c.outliers.has(o.uid) || s.setOpen[setKey(f, sheetIdx, sheet, 'c:' + c.id)]) return;
        const add = (uid: string, p: Partial<Entry>) => patch.set(uid, { ...patch.get(uid), ...p });
        for (const field of ['tgt', 'src', 'note'] as const) {
          if (n[field] === o[field]) continue;
          spreadEdit(old, c, o.uid, n[field], field).forEach((v, uid) => add(uid, field === 'tgt' ? { tgt: v, pending: false } : { [field]: v }));
        }
        if (n.mark !== o.mark) c.uids.forEach((u) => { if (u !== o.uid && !c.outliers.has(u)) add(u, { mark: n.mark, keptMark: n.keptMark }); });
      });
      if (patch.size) {
        out = next.map((e) => {
          const p = patch.get(e.uid);
          if (!p) return e;
          const r = { ...e, ...p };
          if (p.tgt !== undefined && r.mark === 'ai' && p.mark === undefined) r.mark = '';
          return r;
        });
        // 編輯途中跟著改了別條：這一步復原時那些條目也要一起退回（雲端原本只記正在編輯的那一條）
        if (editSnap) editSnap = { ...editSnap, uid: undefined };
      }
    }
    const groups0 = sheet.groups;
    const groups = groups0?.some((g) => g.auto) ? absorbVerified(out, normalizeGroups(out, groups0), (e) => e.mark === 'verified') : groups0;
    return { entries: out, groups };
  };

  /** 目前選的條目在這些條目裡：換到它們後面（沒有就前面）第一條 */
  const moveSelOut = (uids: string[], force = false) => {
    const { sheet, sheetIdx, sel } = cur();
    const set0 = new Set(uids);
    if (!force && (!sheet.entries[sel] || !set0.has(sheet.entries[sel].uid))) return;
    const pos = sheet.entries.map((e, i) => (set0.has(e.uid) ? i : -1)).filter((i) => i >= 0);
    const after = Math.max(...pos) + 1, before = Math.min(...pos) - 1;
    const to = after < sheet.entries.length ? after : before;
    // 跟 Enter 一樣捲動：這條放在下面、底下留三條看得到（moveDir 2）
    if (to >= 0) { get().select(get().file, sheetIdx, to); set({ moveSeq: get().moveSeq + 1, moveDir: 2 }); }
  };

  /** 改目前頁簽的收起組或條目串切割（不算一步復原；雲端外掛會寫進資料表） */
  const setLayout = (fn: (sh: Sheet, entries: Entry[]) => Partial<Sheet>) => {
    const s = get();
    if (!s.project) return;
    const { sheetIdx, sheet } = currentOf(s);
    const patch = fn(sheet, sheet.entries);
    // 算一步復原：記下改之前的收起組、條目串切割（Ctrl+Z 退回、Ctrl+Y 重做）
    const f0 = s.project.files[s.file];
    if (f0) {
      const st = stacksOf(docId(f0));
      st.undo.push({ file: s.file, id: docId(f0), doc: f0, sheet: sheetIdx, keys: [], layout: { sheet: sheetIdx, groups: sheet.groups, chainCuts: sheet.chainCuts } });
      if (st.undo.length > 100) st.undo.shift();
      st.redo.length = 0;
      lastEdit = null;
    }
    const files = s.project.files.map((f, fi) => fi !== s.file ? f : { ...f, sheets: f.sheets.map((sh, si) => (si !== sheetIdx ? sh : { ...sh, ...patch })) });
    set({ project: { ...s.project, files } });
  };

  const cur = () => currentOf(get());

  /** 換到沒有長度標準的檔案時，自動套上一個檔案的標準 */
  const inheritStd = (from: number, to: number) => {
    const p = get().project;
    const prev = p?.files[from]?.lengthStd, next = p?.files[to];
    if (!p || !next || next.lengthStd !== undefined || prev === undefined) return;
    set({ project: { ...p, files: p.files.map((f, i) => (i === to ? { ...f, lengthStd: prev } : f)) } });
  };

  // 條目欄與頁簽操作的復原／重做：每個檔案各自一份紀錄，換檔案再換回來還在。
  // 記下整個檔案的頁簽，但復原時只換回頁簽和條目內容；檔名、所屬專案、長度標準不跟著退。
  // id：用檔案 ID 認檔案，不靠位置（檔案增刪、不儲存之後位置會變）
  // 雲端檔案不記整個檔案：只記自己改了哪幾條、每條改前改後（changes），復原時只動那幾條，
  // 別人同時改的其他條目不受影響；那條被別人改過也照樣退回自己改之前（跟 Google 試算表一樣）
  type Change = { uid: string; before: Entry; after: Entry };
  type Snap = { file: number; id: string; doc: FileDoc; sheet: number; keys: string[]; uid?: string; changes?: Change[];
    /** 收起組、條目串切割的一步：只換回這個頁簽的收起組和切割 */
    layout?: { sheet: number; groups?: EntryGroup[]; chainCuts?: string[] } };
  const docId = (f: FileDoc) => f.fid ?? f.project + '/' + f.name;
  const stacks = new Map<string, { undo: Snap[]; redo: Snap[] }>();
  const stacksOf = (id: string) => { let st = stacks.get(id); if (!st) { st = { undo: [], redo: [] }; stacks.set(id, st); } return st; };
  /** 目前這個檔案的紀錄 */
  const currentStacks = () => { const f = get().project?.files[get().file]; return f ? stacksOf(docId(f)) : null; };

  const snapNow = (): Snap => {
    const s = get();
    const doc = s.project!.files[s.file];
    return { file: s.file, id: docId(doc), doc, sheet: currentOf(s).sheetIdx, keys: s.cellSel?.keys ?? [] };
  };
  const pushSnap = (snap: Snap) => {
    lastEdit = null;
    const st = stacksOf(snap.id);
    const add = (x: Snap) => {
      st.undo.push(x);
      if (st.undo.length > 100) st.undo.shift();
      st.redo.length = 0;
    };
    if (!get().project?.files.find((f) => docId(f) === snap.id)?.cloud) { add(snap); return; }
    // 雲端：這一步的修改做完（同一輪程式跑完）再比對改了哪幾條；沒改到內容（例如只增刪列）就不算一步
    queueMicrotask(() => {
      const now = get().project?.files.find((f) => docId(f) === snap.id);
      const changes = now ? diffOf(snap.doc, now, snap.uid) : [];
      if (changes.length) add({ ...snap, changes });
    });
  };
  /** 兩個版本之間內容有變的條目（用 uid 對；新增、刪掉的不算）；only：只看這一條 */
  const diffOf = (a: FileDoc, b: FileDoc, only?: string): Change[] => {
    const old = new Map<string, Entry>();
    a.sheets.forEach((sh) => sh.entries.forEach((e) => old.set(e.uid, e)));
    const out: Change[] = [];
    b.sheets.forEach((sh) => sh.entries.forEach((e) => {
      const o = old.get(e.uid);
      if (o && o !== e && (!only || e.uid === only) && JSON.stringify(o) !== JSON.stringify(e)) out.push({ uid: e.uid, before: o, after: e });
    }));
    return out;
  };
  const pushUndo = () => pushSnap(snapNow());

  // 工作欄輸入框的編輯：進輸入框時記下當時的檔案，離開時有改動就把整段編輯算成一步
  let editSnap: Snap | null = null;
  // 最後一步是不是剛剛在輸入框裡改這一條（離開條目時的自動整理併進那一步）
  let lastEdit: string | null = null;

  const replaceFile = (fileIdx: number, doc: FileDoc) => {
    const p = get().project!;
    set({ project: { ...p, files: p.files.map((f, fi) => (fi === fileIdx ? doc : f)) } });
  };

  const replaceSheet = (fileIdx: number, sheetIdx: number, entries: Entry[]) => {
    const f = get().project!.files[fileIdx];
    replaceFile(fileIdx, { ...f, sheets: f.sheets.map((sh, si) => (si !== sheetIdx ? sh : { ...sh, entries })) });
  };

  /**
   * 雲端復原一條：只把這一步改過的欄位（before 和 after 不同的）放回 before，其他欄位用現在的（例如之後同步進來的別人的修改）；
   * 留言用三方合併：只撤回這一步的增刪改，別人後來加的留言留著
   */
  const undoFields = (now: Entry, c: Change): Entry => {
    const out: Record<string, unknown> = { ...now };
    const b = c.before as unknown as Record<string, unknown>, a = c.after as unknown as Record<string, unknown>;
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
      if (k === 'comments' || k === 'note' || JSON.stringify(b[k]) === JSON.stringify(a[k])) continue;
      if (b[k] === undefined) delete out[k]; else out[k] = b[k];
    }
    if (JSON.stringify(c.before.comments ?? []) !== JSON.stringify(c.after.comments ?? [])) {
      const comments = mergeComments(c.after.comments ?? [], c.before.comments ?? [], now.comments ?? []);
      const base = now.noteBase ?? parseNote(now.note, now.comments ?? []).base;
      Object.assign(out, { comments, noteBase: base, note: composeNote(base, comments) });
    } else if (c.before.note !== c.after.note) out.note = c.before.note;
    return out as unknown as Entry;
  };

  const restore = (from: Snap[], to: Snap[]) => {
    const popped = from.pop();
    const p = get().project;
    if (!popped || !p) return;
    // 用檔案 ID 找回那個檔案；找不到（已經不在了）就丟掉這一步
    const fi = p.files.findIndex((f) => docId(f) === popped.id);
    if (fi < 0) return;
    if (popped.layout) {
      const f = p.files[fi];
      const L = popped.layout;
      const sh = f.sheets[L.sheet];
      if (!sh) return;
      to.push({ ...popped, file: fi, layout: { sheet: L.sheet, groups: sh.groups, chainCuts: sh.chainCuts } });
      replaceFile(fi, { ...f, sheets: f.sheets.map((x, i) => (i !== L.sheet ? x : { ...x, groups: L.groups, chainCuts: L.chainCuts })) });
      set({ file: fi, sheetBy: { ...get().sheetBy, [fi]: L.sheet }, cellSel: null });
      return;
    }
    if (popped.changes) {
      // 雲端：只把記下的那幾條換回去（找不到的條目，例如整列被刪了，就略過）
      const f = p.files[fi];
      const map = new Map(popped.changes.map((c) => [c.uid, c]));
      const back: Change[] = [];
      let at: { sheet: number; i: number } | null = null;
      const sheets = f.sheets.map((sh, si) => {
        if (!sh.entries.some((e) => map.has(e.uid))) return sh;
        return { ...sh, entries: sh.entries.map((e, i) => {
          const c = map.get(e.uid);
          if (!c) return e;
          at ??= { sheet: si, i };
          const next = undoFields(e, c);
          back.push({ uid: e.uid, before: e, after: next });
          return next;
        }) };
      });
      if (!at) return;
      const pos: { sheet: number; i: number } = at;
      to.push({ ...popped, file: fi, changes: back });
      replaceFile(fi, { ...f, sheets });
      set({
        file: fi, sheetBy: { ...get().sheetBy, [fi]: pos.sheet }, selBy: { ...get().selBy, [selKey(fi, pos.sheet)]: pos.i },
        cellSel: null, ...noPopups, ...noView,
      });
      return;
    }
    const snap = { ...popped, file: fi };
    const s = get();
    to.push({ file: fi, id: popped.id, doc: p.files[fi], sheet: s.file === fi ? currentOf(s).sheetIdx : snap.sheet, keys: s.cellSel?.keys ?? [] });
    // 只換回頁簽和條目；檔名、專案等檔案本身的設定用現在的
    replaceFile(fi, { ...p.files[fi], sheets: snap.doc.sheets });
    const sheet = Math.min(snap.sheet, snap.doc.sheets.length - 1);
    const n = snap.doc.sheets[sheet]?.entries.length ?? 0;
    const keys = snap.keys.filter((k) => parseKey(k).i < n);
    set({
      file: snap.file, sheetBy: { ...get().sheetBy, [snap.file]: sheet },
      cellSel: keys.length ? { keys, anchor: parseKey(keys[0]) } : null,
      ...noPopups, ...noView,
    });
  };

  /** 檢查條目並記下當下的問題；沒有問題就清掉記錄 */
  const checkEntries = (entries: Entry[], fileStd = currentFileStd(get())) => {
    const s = get();
    const reported = { ...s.reported };
    entries.forEach((e) => {
      const issues = checkable(e) ? enabledIssues(shownSrc(e), checkText(e), s.checkSettings, effectiveStd(e.lengthStd, fileStd)) : [];
      if (issues.length) {
        const keys = issues.map((i) => i.key);
        reported[e.uid] = keys;
        // 剛算好的結果直接放進顯示用的快取，畫面不必再檢查一次
        issueCache.set(e, { keys, settings: s.checkSettings, fileStd, lang: dictVersion(), out: issues });
      } else delete reported[e.uid];
    });
    set({ reported });
  };

  /**
   * 離開條目時自動整理 AI 留下的東西（翻譯、驗證模式才做）：跟建議翻譯一樣的就刪掉建議翻譯，
   * 沒有修改也沒有建議翻譯了就把 AI 的備註算處理完。跟剛剛在輸入框裡的修改算同一步，Ctrl+Z 一起復原
   */
  const tidyCurrent = () => {
    const s = get();
    if (s.mode !== 'translate' && s.mode !== 'verify') return;
    const { entry, sel } = cur();
    if (!entry || s.aiLocked.includes(entry.uid)) return;
    const next = tidyOnLeave(entry, (x) => withSugg(x, ''));
    if (next === entry) return;
    if (editSnap) { patchEntry(sel, () => next); return; }
    const st = currentStacks();
    const last = st?.undo[st.undo.length - 1];
    if (last && lastEdit === entry.uid) {
      // 剛剛那一步：本機記的是改之前的整個檔案，復原時自然一起退回；雲端記的是改前改後，把改後換成整理後的
      patchEntry(sel, () => next);
      const c = last.changes?.find((x) => x.uid === entry.uid);
      if (c) c.after = next;
      return;
    }
    pushUndo();
    patchEntry(sel, () => next);
  };

  /** 離開目前條目時：整理 AI 留下的東西，再檢查它 */
  /**
   * 技能檔案：離開條目串裡的一條時，譯文裡沒有數字的標籤（例如直接打了串上顯示的 {A%}）換成這一條原文裡的實際標籤。
   * 打字當下不換，免得游標跳走
   */
  const fillOwnTags = () => {
    const s = get();
    const { fileDoc, sheet, sel, entry } = cur();
    if (!entry || !fileDoc.skill || !setsOn(s, fileDoc) || s.aiLocked.includes(entry.uid)) return;
    if (!sheetLayout(fileDoc, sheet, true).chainOf.get(sel)) return;
    const t = fillBareTags(entry.tgt, entry.src);
    if (t === entry.tgt) return;
    const files = s.project!.files.map((f, fi) => fi !== s.file ? f : { ...f, sheets: f.sheets.map((sh) => (sh !== sheet ? sh : { ...sh, entries: sh.entries.map((e, i) => (i === sel ? { ...e, tgt: t } : e)) })) });
    set({ project: { ...s.project!, files } });
  };

  /** 整句只有刪節號的譯文（驗證模式是修改後的句子）：離開時統一成剛好 6 個點 */
  const fixDots = () => {
    const s = get();
    const { entry, sel } = cur();
    if (!entry || s.aiLocked.includes(entry.uid) || (s.mode !== 'translate' && s.mode !== 'verify')) return;
    if (s.mode === 'translate' || !editsOf(entry).length) {
      if (s.mode !== 'translate') return;
      const t = normalizeDots(entry.tgt);
      if (t !== entry.tgt) patchEntry(sel, (e) => ({ ...e, tgt: t }));
      return;
    }
    const shown = checkText(entry), t = normalizeDots(shown);
    if (t !== shown) patchEntry(sel, (e) => ({ ...e, ver: { ...e.ver!, base: e.tgt, edits: wordEdits(e.tgt, t) } }));
  };

  const leaveCurrent = () => {
    fixDots();
    fillOwnTags();
    tidyCurrent();
    lastEdit = null;
    const { entry } = cur();
    if (entry) checkEntries([entry]);
  };

  return {
    project: null,
    history: emptyHistory(),
    file: 0,
    sheetBy: {},
    selBy: {},
    ...NO_FILTER,
    side: 'general',
    mode: 'translate',
    stamps: {},
    theme: bootLook().theme,
    accent: bootLook().accent,
    customAccents: [],
    rainbowUnlocked: false,
    fonts: DEFAULT_FONTS,
    recentFonts: [],
    accentPreview: null,
    hideNav: false,
    hideSide: false,
    hideWork: false,
    workFit: 'auto',
    workBoxes: {},
    workSplit: 0.5,
    workLayout: 'auto',
    sideW: null,
    workH: null,
    dictQuery: '',
    searchQuery: '',
    searchScope: 'file',
    searchAdv: false,
    advOpts: DEFAULT_ADV,
    advCollapsed: false,
    replaceText: '',
    replaceOn: false,
    suggClosed: false,
    noteClosed: false,
    notesH: 300,
    userName: '',
    userNameAsk: null,
    viewOn: false,
    peek: false,
    fileMenuOpen: false,
    rowMenu: null,
    stampOpen: false,
    settingsOpen: false,
    settingsSection: null,
    termDraft: null,
    pasteOpen: false,
    importOpen: false,
    importFile: null,
    pasteInsert: null,
    srcUpdate: null,
    recoveryAsk: false,
    srcPeek: false,
    dictPasteOpen: false,
    toast: null,
    filingDialog: null,
    longCells: null,
    unreadable: null,
    goneFiles: null,
    rootConflicts: null,
    saveErrors: [],
    loading: { p: 0, text: tx('store.001') },
    updatePrompt: null,
    fileClash: null,
    updateAvailable: null,
    manageDictsOpen: false,
    moveTarget: null,
    moveSeq: 0,
    moveDir: 1,
    dictOverrides: {},
    dictPersonal: {},
    filing: emptyFiling(),
    filingCloud: emptyFiling(),
    fileOrder: [],
    tmMin: 65,
    tmAuto: false,
    quickSearch: DEFAULT_QS,
    dictSettings: DEFAULT_DICT,
    qsManage: false,
    tmOverrides: {},
    general: DEFAULT_GENERAL,
    collapsedProjects: [],
    colWidths: DEFAULT_COL_WIDTHS,
    checkSettings: defaultCheckSettings(),
    finishLine: true,
    uiLang: bootLang(),
    langPacks: [],
    langStamp: 0,
    devMode: false,
    showIds: false,
    aiEnabled: false,
    setOpen: {},
    groupNaming: null,
    localFilters: {},
    localFilterSets: {},
    lastDict: {},
    dictPasteInit: null,
    cloudMode: false,
    checksOn: true,
    cloudDictFile: {},
    cloudProjectStd: {},
    cloudProjects: [],
    cloudProjectNames: [],
    aiBusy: false,
    aiLocked: [],
    aiProgress: null,
    aiGuard: null,
    aiStopAsk: null,
    aiSkillTranslate: '',
    aiSkillVerify: '',
    aiExtra: '',
    lengthPresets: [],
    lengthDialog: null,
    shortcuts: defaultBindings(),
    reported: {},
    saveRoot: '',
    autosaveMin: 1,
    saveStatus: 'saved',
    askSave: null,
    askDeleteMark: null,
    cellSel: null,

    set: (p) => set(p),
    closePopups: () => set(noPopups),

    setFile(f) {
      const n = get().project?.files.length ?? 0;
      if (f < 0 || f >= n) return;
      if (f !== get().file) { leaveCurrent(); inheritStd(get().file, f); }
      // 換檔案時篩選回到全部（同一個檔案裡換頁簽才保留）
      set({ file: f, cellSel: null, ...(f !== get().file ? NO_FILTER : {}), ...noPopups, ...noView });
    },

    setSheet(sh) {
      const s = get();
      const n = s.project?.files[s.file].sheets.length ?? 0;
      if (sh < 0 || sh >= n) return;
      if (sh !== currentOf(s).sheetIdx) leaveCurrent();
      set({ sheetBy: { ...s.sheetBy, [s.file]: sh }, cellSel: null, ...noPopups, ...noView });
    },

    select(f, sh, i) {
      const c = cur();
      if (f !== get().file || sh !== c.sheetIdx || i !== c.sel) leaveCurrent();
      if (f !== get().file) inheritStd(get().file, f);
      const s = get();
      // 換條目時，選取跟著移到那條的同一欄
      const col = s.cellSel?.anchor.c ?? TGT_COL;
      set({
        file: f, sheetBy: { ...s.sheetBy, [f]: sh }, selBy: { ...s.selBy, [selKey(f, sh)]: i },
        cellSel: { keys: [cellKey(i, col)], anchor: { i, c: col } },
        ...noPopups, ...noView,
      });
    },

    selectCells(keys, anchor, first, focus) {
      const s = get();
      const { sheetIdx, sel } = cur();
      if (first !== sel) s.select(s.file, sheetIdx, first);
      set({ cellSel: { keys, anchor, ...(focus ? { focus } : {}) } });
    },

    editSheet(fn, at, force) {
      const s = get();
      if (!s.project) return;
      // 雲端檔案：條目的增刪、順序只能用右鍵的整列刪除、插入、移動（要同時改 Google 上的列），其他操作只能改內容
      const structural = (a: Entry[], b: Entry[]) => a.length !== b.length || a.some((e, i) => e.uid !== b[i].uid);
      const blocked = (f: FileDoc | undefined, a: Entry[], b: Entry[]) => !force && !!f?.cloud && structural(a, b);
      if (at && (at.file !== s.file || at.sheet !== cur().sheetIdx)) {
        const f = s.project.files[at.file], sh = f?.sheets[at.sheet];
        if (!sh) return;
        const r = fn(sh.entries);
        if (r.entries === sh.entries) return;
        if (blocked(f, sh.entries, r.entries)) { showToast(tx('cloud.rowsOnly'), { warn: true }); return; }
        if (!force) r.entries = spreadChains(s, f, at.sheet, sh, r.entries);
        pushSnap({ file: at.file, id: docId(f), doc: f, sheet: at.sheet, keys: [] });
        replaceSheet(at.file, at.sheet, r.entries);
        return;
      }
      const { sheetIdx, sheet } = cur();
      const r = fn(sheet.entries);
      if (r.entries === sheet.entries) return;
      if (blocked(s.project.files[s.file], sheet.entries, r.entries)) { showToast(tx('cloud.rowsOnly'), { warn: true }); return; }
      // AI 正在處理的條目：不能刪、不能改（整批操作時這幾條維持原樣）
      if (s.aiLocked.length) {
        const locked = new Set(s.aiLocked);
        const old = new Map(sheet.entries.filter((e) => locked.has(e.uid)).map((e) => [e.uid, e]));
        if ([...old.keys()].some((u) => !r.entries.some((e) => e.uid === u))) { showToast(tx('ai.locked')); return; }
        r.entries = r.entries.map((e) => old.get(e.uid) ?? e);
      }
      if (!force) r.entries = spreadChains(s, s.project.files[s.file], sheetIdx, sheet, r.entries);
      pushUndo();
      replaceSheet(s.file, sheetIdx, r.entries);
      if (r.keys?.length) {
        const first = minOf(r.keys.map((k) => parseKey(k).i));
        set({ cellSel: { keys: r.keys, anchor: parseKey(r.keys[0]) }, selBy: { ...get().selBy, [selKey(s.file, sheetIdx)]: first } });
      }
    },

    replaceSearch(targets) {
      const s = get();
      const p = s.project;
      const ctx = searchCtxOf(s);
      if (!p || !ctx || !canReplace(s)) return 0;
      const locked = new Set(s.aiLocked);
      // 照檔案、頁簽分組
      const by = new Map<number, Map<number, ReplaceTarget[]>>();
      for (const t of targets) {
        const m = by.get(t.f) ?? new Map<number, ReplaceTarget[]>();
        m.set(t.sh, [...(m.get(t.sh) ?? []), t]);
        by.set(t.f, m);
      }
      let n = 0, tooLong = false;
      for (const [fi, sheets] of by) {
        const f = get().project!.files[fi];
        if (!f) continue;
        let changed = false;
        const nextSheets = f.sheets.map((sh, si) => {
          const ts = sheets.get(si);
          if (!ts) return sh;
          const want = new Map<number, ReplaceTarget[]>();
          ts.forEach((t) => want.set(t.i, [...(want.get(t.i) ?? []), t]));
          let any = false;
          const entries = sh.entries.map((e, i) => {
            const tl = want.get(i);
            if (!tl || locked.has(e.uid)) return e;
            const x = replaceIn(ctx, s.mode, s.userName.trim(), e, s.replaceText, tl);
            if (x === e) return e;
            if (!entryFits(x)) { tooLong = true; return e; }
            any = true; n++;
            return x;
          });
          if (!any) return sh;
          changed = true;
          return { ...sh, entries };
        });
        if (!changed) continue;
        pushSnap({ file: fi, id: docId(f), doc: f, sheet: fi === s.file ? currentOf(s).sheetIdx : 0, keys: [] });
        replaceFile(fi, { ...f, sheets: nextSheets });
      }
      if (tooLong) showToast(tx('work.tooLong'));
      return n;
    },

    aiPatch(fid, sheet, uid, fn, spread) {
      const p = get().project;
      const fi = p?.files.findIndex((f) => f.fid === fid) ?? -1;
      const sh = fi >= 0 ? p!.files[fi].sheets[sheet] : undefined;
      if (!sh) return;
      const i = sh.entries.findIndex((e) => e.uid === uid);
      if (i < 0) return;
      const next = sh.entries.map((e, k) => (k === i ? fn(e) : e));
      replaceSheet(fi, sheet, spread ? spreadChains(get(), p!.files[fi], sheet, sh, next) : next);
    },

    setTagSettings(tag, patch) {
      const p = get().project;
      if (!p) return;
      const cur = { ...(p.tagSettings?.[tag] ?? {}), ...patch } as Record<string, unknown>;
      for (const k of Object.keys(cur)) if (cur[k] === undefined) delete cur[k];
      const all = { ...(p.tagSettings ?? {}) };
      if (Object.keys(cur).length) all[tag] = cur; else delete all[tag];
      set({ project: { ...p, tagSettings: all } });
    },

    aiFinish(fid, sheet, before) {
      const p = get().project;
      const fi = p?.files.findIndex((f) => f.fid === fid) ?? -1;
      const f = fi >= 0 ? p!.files[fi] : undefined;
      if (!f || !f.sheets[sheet] || !Object.keys(before).length) return;
      // 復原點：現在的檔案，只把 AI 改過的條目換回改之前（同時間在別條做的修改不受影響）
      const changed = f.sheets[sheet].entries.some((e) => before[e.uid] && before[e.uid] !== e);
      if (!changed) return;
      const doc = { ...f, sheets: f.sheets.map((sh, si) => (si !== sheet ? sh : { ...sh, entries: sh.entries.map((e) => before[e.uid] ?? e) })) };
      pushSnap({ file: fi, id: docId(f), doc, sheet, keys: [] });
    },

    undoSheet() { if (get().aiBusy) { showToast(tx('list.aiLocked')); return; } const st = currentStacks(); if (st) restore(st.undo, st.redo); },
    clearUndo() { stacks.clear(); editSnap = null; },
    redoSheet() { if (get().aiBusy) { showToast(tx('list.aiLocked')); return; } const st = currentStacks(); if (st) restore(st.redo, st.undo); },

    renameSheet(i, name) {
      const s = get();
      const f = s.project?.files[s.file];
      if (!f || !f.sheets[i] || !name.trim() || f.sheets[i].name === name.trim()) return;
      if (sheetNameError(name, f.sheets.filter((_, j) => j !== i).map((x) => x.name))) return;
      pushUndo();
      replaceFile(s.file, { ...f, sheets: f.sheets.map((sh, j) => (j === i ? { ...sh, name: name.trim() } : sh)) });
    },

    clearSheet(i) {
      const s = get();
      const f = s.project?.files[s.file];
      if (!f || !f.sheets[i]) return;
      pushUndo();
      replaceFile(s.file, { ...f, sheets: f.sheets.map((sh, j) => (j === i ? { ...sh, entries: [] } : sh)) });
      set({ selBy: { ...get().selBy, [selKey(s.file, i)]: 0 }, cellSel: null });
    },

    deleteSheet(i) {
      const s = get();
      // AI 處理中：頁簽的位置不能變（AI 用位置記它在處理哪個頁簽）
      if (s.aiBusy) { showToast(tx('list.aiLocked')); return; }
      const f = s.project?.files[s.file];
      if (!f || f.sheets.length <= 1 || !f.sheets[i]) return;
      pushUndo();
      const curIdx = currentOf(s).sheetIdx;
      replaceFile(s.file, { ...f, sheets: f.sheets.filter((_, j) => j !== i) });
      const next = Math.max(0, Math.min(curIdx > i ? curIdx - 1 : curIdx, f.sheets.length - 2));
      // 後面頁簽記著的選取位置跟著往前移
      const selBy = shiftSheetSel(get().selBy, s.file, (sh) => (sh === i ? -1 : sh > i ? sh - 1 : sh));
      set({ sheetBy: { ...get().sheetBy, [s.file]: next }, selBy, cellSel: null, ...noPopups, ...noView });
    },

    insertSheets(after, sheets) {
      const s = get();
      // AI 處理中：頁簽的位置不能變（AI 用位置記它在處理哪個頁簽）
      if (s.aiBusy) { showToast(tx('list.aiLocked')); return; }
      const f = s.project?.files[s.file];
      if (!f || !sheets.length) return;
      pushUndo();
      replaceFile(s.file, { ...f, sheets: [...f.sheets.slice(0, after + 1), ...sheets, ...f.sheets.slice(after + 1)] });
      // 插入位置後面的頁簽，記著的選取位置跟著往後移；新頁簽從第一條開始
      const selBy = shiftSheetSel(get().selBy, s.file, (sh) => (sh > after ? sh + sheets.length : sh));
      set({ selBy, sheetBy: { ...get().sheetBy, [s.file]: after + 1 }, cellSel: null, pasteInsert: null, pasteOpen: false, ...noPopups, ...noView });
    },

    next() {
      const s = get();
      const { sheet, sheetIdx, sel, entry } = cur();
      // 翻譯、驗證模式下按下一條，代表確認了這條
      if (entry?.pending && (s.mode === 'translate' || s.mode === 'verify')) patchEntry(sel, (e) => ({ ...e, pending: false }));
      // 按下一條：AI 翻譯算確認了
      if (entry?.mark === 'ai' && (s.mode === 'translate' || s.mode === 'verify')) patchEntry(sel, (e) => (e.mark === 'ai' ? { ...e, mark: '' } : e));
      // 按下一條：「原文更新」標記清掉（還沒套用的新原文留著，不會幫忙套用）
      if (entry?.upd && !entry.upd.hidden && (s.mode === 'translate' || s.mode === 'verify')) {
        patchEntry(sel, (e) => { if (e.upd?.applied) { const { upd: _u, ...rest } = e; void _u; return rest; } return { ...e, upd: { ...e.upd!, hidden: true } }; });
      }
      if (entry && (s.mode === 'translate' || s.mode === 'verify')) tmConfirm(get(), [sel], (e) => e.mark === 'verified' || (s.mode === 'verify' && e.mark !== 'doubt'));
      // 走到目前篩選下看得到的下一條；這條自己被篩掉了（例如翻完就不再是未翻譯）也一樣往後找
      const target = visibleRows(get()).find((i) => i > sel);
      void sheet;
      if (target !== undefined) { get().select(s.file, sheetIdx, target); set({ moveSeq: get().moveSeq + 1, moveDir: 1 }); }
      else { leaveCurrent(); set({ stampOpen: false }); }
    },

    prev() {
      get().step(-1);
    },

    updateEntry(patch) {
      // 不是在輸入框裡打字（例如按清除譯文、套用建議）：這一下就算一步
      if (!editSnap) pushUndo();
      // 第一次改動譯文前（這條還沒有記錄時），自動記下原本的譯文
      const { entry } = cur();
      if (entry && patch.tgt !== undefined && patch.tgt !== entry.tgt && entry.tgt && !get().history.byEntry[entry.uid]) {
        set({ history: recordText(get().history, entry.uid, entry.tgt) });
      }
      patchEntry(cur().sel, (e) => {
        let next = { ...e, ...patch, sugg: e.sugg };
        if (patch.sugg !== undefined && patch.sugg !== e.sugg) next = withSugg(next, patch.sugg);
        // 翻譯模式建議翻譯清空、也沒有修改：還是疑慮就改成已翻譯
        if (patch.sugg !== undefined && get().mode === 'translate' && next.mark === 'doubt' && !next.sugg.trim() && !editsOf(next).length) next = withMark(next, 'translated');
        if (patch.tgt !== undefined && patch.tgt !== e.tgt) {
          next.pending = false;
          // 改過譯文：AI 翻譯算確認了
          if (next.mark === 'ai') next.mark = '';
          // 套用新原文之後改了譯文：原文更新算處理完了
          if (e.upd?.applied) delete next.upd;
          // 譯者直接改掉了所有修改：跟清除修改一樣，自動標的疑慮取消
          if (e.ver && editsOf(e).length && !editsOf(next).length) next = revertAutoDoubt(next);
        }
        return next;
      });
    },

    setEntryMark(index, id, keepUpd) {
      const e = cur().sheet.entries[index];
      // 有建議翻譯：維持疑慮（已經是疑慮就不動，建議翻譯清空時才能自動退回）
      if (e?.sugg.trim()) { if (id !== 'doubt') showToast(tx('mark.suggHoldsDoubt')); if (e.mark === 'doubt' || id !== 'doubt') return; }
      // 改標記也算一步
      pushUndo();
      patchEntry(index, (e) => withMark(e, id, keepUpd));
      if (id === 'translated' || id === 'verified') tmConfirm(get(), [index], () => id === 'verified');
    },

    applyAllNewSources(indices) {
      const s = get();
      const { sheet, sheetIdx, sel } = cur();
      const pick = indices ? new Set(indices) : null;
      const hit = (e: Entry, i: number) => hasPendingUpdate(e) && (!pick || pick.has(i));
      if (!s.project || s.mode === 'view' || !sheet.entries.some(hit)) return;
      pushUndo();
      // 新版已移除的條目：套用就是把整條刪掉
      const next = sheet.entries.flatMap((e, i) => (!hit(e, i) ? [e] : e.upd!.removed ? [] : [withNewSource(e)]));
      replaceSheet(s.file, sheetIdx, next);
      if (next.length !== sheet.entries.length) {
        set({ cellSel: null, selBy: { ...get().selBy, [selKey(s.file, sheetIdx)]: Math.max(0, Math.min(sel, next.length - 1)) } });
      }
    },

    setEntryMarks(indices, id) {
      // 有建議翻譯的條目維持疑慮，其他照改
      const entries = cur().sheet.entries;
      const keep = indices.filter((i) => entries[i] && (suggHoldsDoubt(entries[i], id) || (entries[i].sugg.trim() && entries[i].mark === 'doubt')));
      if (keep.some((i) => suggHoldsDoubt(entries[i], id))) showToast(tx('mark.suggHoldsDoubt'));
      const pick = indices.filter((i) => !keep.includes(i));
      if (!pick.length) return;
      pushUndo();
      patchEntries(new Set(pick), (e) => withMark(e, id));
      if (id === 'translated' || id === 'verified') tmConfirm(get(), pick, () => id === 'verified');
    },

    beginEdit() {
      // 雲端檔案只看正在編輯的這一條：編輯途中同步進來的別人的修改不算自己的一步
      if (!editSnap && get().project?.files[get().file]) editSnap = { ...snapNow(), uid: cur().entry?.uid };
    },

    endEdit() {
      const snap = editSnap;
      editSnap = null;
      if (snap && get().project?.files[snap.file] !== snap.doc) { pushSnap(snap); lastEdit = snap.uid ?? cur().entry?.uid ?? null; }
    },

    record(text) {
      const { entry } = cur();
      if (!entry) return;
      // 驗證模式記錄的是修改框的內容
      const t = text ?? (get().mode === 'verify' ? checkText(entry) : entry.tgt);
      if (!t) return;
      set({ history: recordText(get().history, entry.uid, t) });
    },

    pickSlot(slot) {
      const { entry } = cur();
      if (!entry) return;
      set({ history: selectSlot(get().history, entry.uid, slot) });
    },

    useShownSlot() {
      const { entry } = cur();
      if (!entry) return;
      const h = get().history.byEntry[entry.uid];
      if (!h) return;
      get().updateEntry({ tgt: h.texts[h.slot] });
      set(noView);
    },

    setVerify(edits, tgt) {
      if (!editSnap) pushUndo();
      // 套用修改（譯文跟著換）：先把套用前的句子記進譯文記錄
      const before = cur().entry;
      if (before && tgt !== undefined && tgt !== before.tgt && before.tgt && !get().aiLocked.includes(before.uid)) get().record(before.tgt);
      patchEntry(cur().sel, (e) => {
        const had = editsOf(e).length > 0;
        const text = tgt ?? e.tgt;
        const next: Entry = { ...e, tgt: text, pending: false };
        if (edits.length) {
          let prev = e.ver?.prev;
          let prevKept = e.ver?.prevKept;
          // 第一次修改：自動標上疑慮，記下原本的標記（連同暫存的「認不得的自訂標記」）
          if (!had && e.mark !== 'doubt') { prev = e.mark; prevKept = e.keptMark; next.mark = 'doubt'; next.keptMark = undefined; }
          next.ver = { base: text, edits, ...(prev !== undefined ? { prev } : {}), ...(prevKept ? { prevKept } : {}) };
        } else {
          // 修改全部套用或清除：自動標的疑慮取消，回到原本的標記
          const r = revertAutoDoubt(next);
          // 翻譯模式修改清空（套用或清除）、也沒有建議翻譯：還是疑慮就改成已翻譯
          if (get().mode === 'translate' && r.mark === 'doubt' && !r.sugg.trim()) return withMark(r, 'translated');
          return r;
        }
        return next;
      });
    },

    applySrcUpdate(sheet, entries) {
      const s = get();
      if (!s.project) return;
      // 套用後用條目編號找回原本選的那條（順序可能變了）
      const k = selKey(s.file, sheet);
      const oldSel = s.selBy[k] ?? 0;
      const uid = s.project.files[s.file]?.sheets[sheet]?.entries[oldSel]?.uid;
      pushUndo();
      replaceSheet(s.file, sheet, entries);
      const found = uid ? entries.findIndex((e) => e.uid === uid) : -1;
      const sel = found >= 0 ? found : Math.min(oldSel, Math.max(0, entries.length - 1));
      set({ srcUpdate: null, cellSel: null, selBy: { ...get().selBy, [k]: sel } });
    },

    applyNewSource() {
      const { entry, sel, sheet, sheetIdx } = cur();
      // 檢視模式不能改
      if (!entry || !hasPendingUpdate(entry) || get().mode === 'view') return;
      // 正在輸入框裡編輯：先結束那段編輯，套用自己算一步
      const editing = !!editSnap;
      if (editing) get().endEdit();
      pushUndo();
      if (entry.upd!.removed) {
        // 新版已移除：套用就是把這條刪掉
        const next = sheet.entries.filter((_, i) => i !== sel);
        replaceSheet(get().file, sheetIdx, next);
        set({ cellSel: null, selBy: { ...get().selBy, [selKey(get().file, sheetIdx)]: Math.max(0, Math.min(sel, next.length - 1)) } });
      } else patchEntry(sel, withNewSource);
      if (editing) get().beginEdit();
    },

    applyAllEdits() {
      const { entry } = cur();
      if (!entry || get().mode === 'view') return;
      const ed = editsOf(entry);
      if (!ed.length) return;
      // 正在輸入框裡編輯：先結束那段編輯，套用自己算一步
      const editing = !!editSnap;
      if (editing) get().endEdit();
      get().setVerify([], compose(entry.tgt, ed));
      if (editing) get().beginEdit();
    },

    ignoreAllEdits() {
      const { entry } = cur();
      if (!entry || get().mode === 'view' || !editsOf(entry).length) return;
      const editing = !!editSnap;
      if (editing) get().endEdit();
      get().setVerify([]);
      if (editing) get().beginEdit();
    },

    setComments(uid, update) {
      // 用 uid 找條目（不用目前選取的那條：填名字的期間可能換了條）
      const { sheet } = cur();
      const at = sheet.entries.findIndex((e) => e.uid === uid);
      const e = sheet.entries[at];
      if (!e) return;
      const list = update(e.comments ?? []);
      pushUndo();
      const base = e.noteBase ?? parseNote(e.note, e.comments ?? []).base;
      patchEntry(at, (x) => ({ ...x, comments: list, noteBase: base, note: composeNote(base, list) }));
    },

    // ---- 收起組與條目串 ----
    setFileFilters(list) {
      const s = get();
      const { fileDoc } = cur();
      if (!s.project) return;
      // 拿掉的條件也從目前的篩選裡拿掉
      const ids = new Set(list.map((f) => 'u:' + f.id));
      const gone = (k: string) => k.startsWith('u:') && !ids.has(k);
      if (fileDoc.cloud) {
        const p = s.project;
        set({ project: { ...p, files: p.files.map((f, i) => (i === s.file ? { ...f, filters: list.length ? list : undefined } : f)) } });
      } else set({ localFilters: { ...s.localFilters, [fileKeyOf(fileDoc)]: list } });
      set({ filter: dropKeys(get().filter, gone), filterDrafts: Object.fromEntries(Object.entries(get().filterDrafts).map(([k, v]) => [k, dropKeys(v, gone)])) });
    },

    selectFilterTab(id) {
      const s = get();
      if (id === s.filterTab) return;
      const saved = currentFilterSets(s).find((x) => x.id === id)?.expr;
      const drafts = { ...s.filterDrafts, [s.filterTab]: s.filter };
      const filter = drafts[id] ?? saved ?? EMPTY_FILTER;
      delete drafts[id];
      set({ filterTab: id, filter, filterDrafts: drafts, cellSel: null });
    },

    saveFilterSet(fs) {
      const s = get();
      const { fileDoc } = cur();
      const p = s.project;
      if (!p) return;
      const key = fileKeyOf(fileDoc);
      const pub = !!fileDoc.cloud && !!fs.pub;
      const clean: FilterSet = { id: fs.id, name: fs.name, expr: fs.expr };
      const mine = (s.localFilterSets[key] ?? []).filter((x) => x.id !== fs.id);
      const shared = (fileDoc.filterSets ?? []).filter((x) => x.id !== fs.id);
      const upsert = (list: FilterSet[], old: FilterSet[]) => { const at = old.findIndex((x) => x.id === fs.id); return at >= 0 ? [...list.slice(0, at), clean, ...list.slice(at)] : [...list, clean]; };
      const nextMine = pub ? mine : upsert(mine, s.localFilterSets[key] ?? []);
      const nextShared = pub ? upsert(shared, fileDoc.filterSets ?? []) : shared;
      if (nextMine.length !== (s.localFilterSets[key] ?? []).length || !pub) set({ localFilterSets: { ...s.localFilterSets, [key]: nextMine } });
      if (fileDoc.cloud && (pub || shared.length !== (fileDoc.filterSets ?? []).length)) {
        set({ project: { ...p, files: p.files.map((f, i) => (i === s.file ? { ...f, filterSets: nextShared.length ? nextShared : undefined } : f)) } });
      }
    },

    deleteFilterSet(id) {
      const s = get();
      const { fileDoc } = cur();
      const p = s.project;
      if (!p) return;
      const key = fileKeyOf(fileDoc);
      if ((s.localFilterSets[key] ?? []).some((x) => x.id === id)) set({ localFilterSets: { ...s.localFilterSets, [key]: s.localFilterSets[key].filter((x) => x.id !== id) } });
      if (fileDoc.filterSets?.some((x) => x.id === id)) {
        const left = fileDoc.filterSets.filter((x) => x.id !== id);
        set({ project: { ...p, files: p.files.map((f, i) => (i === s.file ? { ...f, filterSets: left.length ? left : undefined } : f)) } });
      }
      const drafts = { ...get().filterDrafts };
      delete drafts[id];
      // 刪掉正在看的篩選器：回到默認
      if (s.filterTab === id) set({ filterTab: '', filter: drafts[''] ?? EMPTY_FILTER, filterDrafts: Object.fromEntries(Object.entries(drafts).filter(([k]) => k !== '')) });
      else set({ filterDrafts: drafts });
    },

    collapseRows(indices) {
      const s = get();
      const { fileDoc, sheetIdx, sheet } = cur();
      if (!setsOn(s, fileDoc)) return null;
      const L = sheetLayout(fileDoc, sheet, true);
      // 收起的條目串在條目欄是一列：選到它就是整串
      const idx = indices.flatMap((i) => { const c = L.chainOf.get(i); return c && !s.setOpen[setKey(fileDoc, sheetIdx, sheet, 'c:' + c.id)] ? c.idx : [i]; });
      const next = createGroup(sheet.entries, L.groups, idx, '');
      if (!next) { showToast(tx('sets.cannotCollapse')); return null; }
      const id = next[next.length - 1].id;
      setLayout(() => ({ groups: next }));
      moveSelOut(next[next.length - 1].uids);
      set({ groupNaming: id, cellSel: null });
      return id;
    },

    renameGroup(id, name) {
      setLayout((sh) => ({ groups: (sh.groups ?? []).map((g) => (g.id === id ? { ...g, name: name.trim() } : g)) }));
      if (get().groupNaming === id) set({ groupNaming: null });
    },

    editChainTgt(text) {
      const s = get();
      const { fileDoc, sheetIdx, sheet, sel } = cur();
      const c = setsOn(s, fileDoc) ? sheetLayout(fileDoc, sheet, true).chainOf.get(sel) : undefined;
      if (!c || s.setOpen[setKey(fileDoc, sheetIdx, sheet, 'c:' + c.id)]) { get().updateEntry({ tgt: text }); return; }
      if (!editSnap) pushUndo();
      const tpl = stripTagDigits(text);
      const idx = new Set(c.idx.filter((i) => !c.outliers.has(sheet.entries[i].uid)));
      // 代表的那條（改之前的譯文）當參考：照它的標籤對照填，語序調換也不會填錯
      const rep = sheet.entries[c.rep];
      const ref = rep?.tgt.trim() ? { src: rep.src, tgt: rep.tgt } : undefined;
      patchEntries(idx, (e) => {
        const tgt = fillTemplate(tpl, e.src, ref);
        if (tgt === e.tgt) return e;
        return { ...e, tgt, pending: false, ...(e.mark === 'ai' ? { mark: '' as const } : {}) };
      });
    },

    toggleSet(id, open, jump) {
      const s = get();
      const { fileDoc, sheetIdx, sheet } = cur();
      const k = setKey(fileDoc, sheetIdx, sheet, id);
      const now = !!s.setOpen[k];
      const next = open ?? !now;
      if (next === now) return;
      const setOpen = { ...s.setOpen };
      if (next) setOpen[k] = 1; else delete setOpen[k];
      set({ setOpen });
      if (next) return;
      const L = sheetLayout(fileDoc, sheet, true);
      if (id.startsWith('g:')) {
        const g = L.groups.find((x) => x.id === id.slice(2));
        if (!g) return;
        // 收起時：原文更新過的條目之後不再單獨顯示；目前選的條目在組裡的話，換到組外面
        dismissedUpd.set(k, new Set(g.uids.filter((u) => { const e = sheet.entries.find((x) => x.uid === u); return !!e && updShown(e); })));
        moveSelOut(g.uids, jump);
      } else {
        const c = L.chains.find((x) => x.id === id.slice(2));
        if (c) moveSelOut(c.uids, jump);
      }
    },

    splitAt(index) {
      const s = get();
      const { fileDoc, sheetIdx, sheet } = cur();
      if (!setsOn(s, fileDoc)) return;
      const e = sheet.entries[index];
      if (!e) return;
      const L = sheetLayout(fileDoc, sheet, true);
      const g = L.groups.find((x) => x.uids.includes(e.uid));
      if (g) {
        if (g.uids[g.uids.length - 1] === e.uid) return;
        const nid = newGroupId();
        setLayout(() => ({ groups: splitGroup(L.groups, e.uid, nid) }));
        // 切出來的下半跟原本那組一樣展開或收起
        const k = (id: string) => setKey(fileDoc, sheetIdx, sheet, 'g:' + id);
        if (s.setOpen[k(g.id)]) set({ setOpen: { ...get().setOpen, [k(nid)]: 1 } });
        return;
      }
      const c = L.chainOf.get(index);
      if (!c || c.uids[c.uids.length - 1] === e.uid) return;
      setLayout((sh) => ({ chainCuts: [...new Set([...(sh.chainCuts ?? []), e.uid])] }));
    },

    mergeSets(ids) {
      const { fileDoc, sheet } = cur();
      if (!setsOn(get(), fileDoc)) return;
      const L = sheetLayout(fileDoc, sheet, true);
      setLayout((_, entries) => ({ groups: mergeGroups(entries, L.groups, ids) }));
    },

    mergeChains(ids) {
      const { fileDoc, sheet } = cur();
      if (!setsOn(get(), fileDoc)) return;
      // 選到的範圍裡切割過的地方都拿掉（最後一條的下方不算）
      const pos = new Map(sheet.entries.map((e, i) => [e.uid, i]));
      const idx = ids.map((u) => pos.get(u)).filter((i): i is number => i !== undefined);
      if (idx.length < 2) return;
      const a = Math.min(...idx), b = Math.max(...idx);
      const drop = new Set(sheet.entries.slice(a, b).map((e) => e.uid));
      setLayout((sh) => ({ chainCuts: (sh.chainCuts ?? []).filter((u) => !drop.has(u)) }));
    },

    setGroupAuto(id, on) {
      setLayout((sh, entries) => {
        const groups = (sh.groups ?? []).map((g) => (g.id !== id ? g : on ? { ...g, auto: true } : (({ auto: _a, ...rest }) => rest)(g)));
        return { groups: on ? absorbVerified(entries, normalizeGroups(entries, groups), (e) => e.mark === 'verified') : groups };
      });
    },

    dissolveGroup(id) {
      setLayout((sh) => ({ groups: (sh.groups ?? []).filter((g) => g.id !== id) }));
    },

    applySuggestion() {
      const { entry } = cur();
      if (!entry?.sugg) return;
      if (get().mode === 'verify') {
        // 驗證模式：建議翻譯寫成修改（譯文不直接蓋掉），建議翻譯清空；有修改就維持疑慮
        const edits = wordEdits(entry.tgt, entry.sugg);
        if (edits.length && !entryFits({ ...entry, ver: { ...entry.ver, base: entry.tgt, edits } })) { showToast(tx('work.tooLong')); return; }
        if (!editSnap) pushUndo();
        patchEntry(cur().sel, (e) => {
          if (!edits.length) return withSugg(e, '');
          return { ...e, sugg: '', pending: false, ver: { ...e.ver, base: e.tgt, edits } };
        });
        set(noView);
        return;
      }
      if (entry.tgt) get().record(entry.tgt);
      // 套用後建議翻譯清空，標記退回原本的
      get().updateEntry({ tgt: entry.sugg, sugg: '' });
      set(noView);
    },

    openTerm(term, en) {
      const { proj, dict } = termTarget(get());
      // 自動帶入的文字：頭尾多選到的空格拿掉（按兩下選字會多選到後面的空格），換行留著
      const tidy = (x: string) => x.replace(/^[ \t]+|[ \t]+$/g, '');
      set({ termDraft: { id: null, term: tidy(term), en: tidy(en), note: '', dict, proj } });
    },

    openDictPaste(pairs) {
      set({ dictPasteOpen: true, dictPasteInit: { src: pairs.map((p) => p[0]), tgt: pairs.map((p) => p[1]) } });
    },

    saveTerm(d) {
      const project = get().project;
      if (!project) return;
      const dictName = d.dict.trim() ? safeName(d.dict) : '未分類';
      const projName = d.proj.trim() ? safeName(d.proj) : SHARED;
      // 新增詞條：記下這個專案這次加到哪本字典，下次預先選好
      if (!d.id) set({ lastDict: { ...get().lastDict, [currentProjectOf(get())]: { proj: projName, dict: dictName } } });
      const data = { term: d.term, en: d.en, note: d.note, dict: dictName, proj: projName };
      if (!data.term.trim() || !data.en.trim()) return;
      const glossary: GlossaryTerm[] = d.id
        ? project.glossary.map((g) => (g.id === d.id ? { ...g, ...data } : g))
        : [...project.glossary, { id: 'u' + Date.now(), ...data }];
      // 新增詞條後：這本字典自動清一次完全重複的詞條
      set({ project: { ...withDict(project, projName, dictName), glossary: d.id ? glossary : dedupeDict(glossary, projName, dictName) }, termDraft: null });
    },

    deleteTerm(id) {
      const project = get().project;
      if (!project) return;
      set({ project: { ...project, glossary: project.glossary.filter((g) => g.id !== id) }, termDraft: null });
    },

    addCustomMark(c) {
      const project = get().project;
      if (!project) return;
      // 自訂標記用編號記錄，改名不影響
      const used = project.customMarks.map((m) => Number(m.id)).filter((n) => !Number.isNaN(n));
      const next = maxOf(used.map((n) => n + 1), project.nextMarkId ?? 1);
      set({ project: { ...project, customMarks: [...project.customMarks, { ...c, id: String(next) }], nextMarkId: next + 1 } });
    },

    deleteCustomMark(id, clear) {
      const project = get().project;
      if (!project) return;
      const mid = 'c:' + id;
      const files = project.files.map((f) => ({
        ...f,
        sheets: f.sheets.map((sh) => ({
          ...sh,
          entries: sh.entries.map((e) => {
            // 自動疑慮前記著的就是這個標記：一起改掉，之後還原時才不會冒出已刪除的標記
            const ver = e.ver?.prev === mid ? { ...e.ver, prev: '' as const, ...(clear ? {} : { prevKept: mid }) } : e.ver;
            const out = ver === e.ver ? e : { ...e, ver };
            return out.mark !== mid ? out : clear ? { ...out, mark: '' as const } : { ...out, mark: '' as const, keptMark: mid };
          }),
        })),
      }));
      // 篩選裡若有這個標記的條件，一起清掉，免得條目全被篩光、面板卻看不到是哪個條件
      const filter = dropKeys(get().filter, (k) => k === mid);
      set({ project: { ...project, files, customMarks: project.customMarks.filter((c) => c.id !== id) }, askDeleteMark: null, filter });
      // 復原紀錄裡可能還有這個標記：清掉，免得 Ctrl+Z 把已刪除的標記復原出來
      get().clearUndo();
    },

    addFile(f) {
      const project = get().project;
      if (!project) return;
      // 同一個專案裡同名的檔案加上編號
      let name = f.name, k = 2;
      while (project.files.some((x) => x.project === f.project && sameName(x.name, name))) name = `${f.name} (${k++})`;
      const idx = project.files.length;
      // 新檔案沒有長度標準時，沿用剛才那個檔案的
      const prevStd = project.files[get().file]?.lengthStd;
      const lengthStd = f.lengthStd ?? prevStd;
      // 檔案 ID：沒有的、或跟現有檔案重複（例如匯入同一個檔案的複本）就給新的
      const fid = f.fid && !project.files.some((x) => x.fid === f.fid) ? f.fid : newFileId();
      set({
        project: { ...project, projects: withProject(project.projects, f.project), files: [...project.files, { ...f, fid, name, ...(lengthStd ? { lengthStd } : {}) }] },
        file: idx, sheetBy: { ...get().sheetBy, [idx]: 0 }, pasteOpen: false, importOpen: false, ...NO_FILTER,
        ...noPopups, ...noView,
      });
    },

    addTerms(proj, dict, pairs) {
      const project = get().project;
      if (!project) return;
      set({ lastDict: { ...get().lastDict, [currentProjectOf(get())]: { proj, dict } }, dictPasteInit: null });
      const base = Date.now().toString(36);
      const terms: GlossaryTerm[] = pairs.map(([term, en, note], i) => ({
        id: 'p' + base + i, term, en, note: note ?? '', dict, proj,
      }));
      // 只拿這次貼入的跟目標字典比，重複的不加；其他字典完全不動
      const target = project.glossary.filter((g) => g.proj === proj && g.dict === dict);
      const fresh = dedupeGlossary([...target, ...terms]).slice(target.length);
      // 加完之後：這本字典自動清一次完全重複的詞條（原本就重複的也一起清）
      set({
        project: { ...withDict(project, proj, dict), glossary: dedupeDict([...project.glossary, ...fresh], proj, dict) },
        dictPasteOpen: false,
      });
    },


    setFileStd(std) {
      const s = get();
      const f = s.project?.files[s.file];
      if (!s.project || !f) return;
      const doc = { ...f, lengthStd: std };
      set({ project: { ...s.project, files: s.project.files.map((x, i) => (i === s.file ? doc : x)) }, lengthDialog: null });
      // 套用到檔案全部條目：整個檔案重新檢查
      checkEntries(doc.sheets.flatMap((sh) => sh.entries), std);
    },

    setEntryStd(std) {
      const { sel, entry } = cur();
      if (!entry) return;
      pushUndo();
      patchEntry(sel, (e) => {
        const { lengthStd: _drop, ...rest } = e;
        void _drop;
        return std === undefined ? rest : { ...rest, lengthStd: std };
      });
      set({ lengthDialog: null });
      const after = cur().entry;
      if (after) checkEntries([after]);
    },

    addProject(name) {
      const p = get().project;
      if (!p || !name.trim()) return;
      set({ project: { ...p, projects: withProject(p.projects, name.trim()) } });
    },

    deleteProject(name, keepDicts) {
      const p = get().project;
      if (!p || name === SHARED) return;
      // 先拿掉這個專案的檔案（檔案位置會跟著調整）
      for (let i = p.files.length - 1; i >= 0; i--) if (p.files[i].project === name) get().deleteFile(i);
      let q = get().project!;
      // 專案設定一起拿掉
      if (q.tagSettings?.[projectTag(name)]) { const { [projectTag(name)]: _gone, ...rest } = q.tagSettings; void _gone; q = { ...q, tagSettings: rest }; }
      if (keepDicts) {
        for (const d of q.dicts.filter((x) => x.project === name)) get().moveDict(name, d.name, SHARED);
        q = get().project!;
      } else {
        q = { ...q, dicts: q.dicts.filter((d) => d.project !== name), glossary: q.glossary.filter((g) => g.proj !== name) };
      }
      set({
        project: { ...q, projects: q.projects.filter((x) => x !== name) },
        collapsedProjects: get().collapsedProjects.filter((x) => x !== name),
        // 分類、專案的字典設定一起拿掉
        filing: { files: get().filing.files, cats: Object.fromEntries(Object.entries(get().filing.cats).filter(([, c]) => c.project !== name)), projs: Object.fromEntries(Object.entries(get().filing.projs).filter(([k]) => k !== name)) },
        dictOverrides: remapOverrides(get().dictOverrides, (cur, dp, dn) => (cur === name || dp === name ? null : [cur, dp, dn])),
      });
    },

    dropUndo(fid) {
      stacks.delete(fid);
    },

    deleteFile(i) {
      const s = get();
      const p = s.project;
      if (!p || !p.files[i]) return;
      // 檔案位置往前移一格；刪掉的那個不再有位置
      const map = (f: number) => (f === i ? -1 : f > i ? f - 1 : f);
      const sheetBy: Record<number, number> = {};
      Object.entries(s.sheetBy).forEach(([k, v]) => { const f = map(Number(k)); if (f >= 0) sheetBy[f] = v; });
      const selBy: Record<string, number> = {};
      Object.entries(s.selBy).forEach(([k, v]) => {
        const [f, sh] = k.split(':').map(Number);
        if (map(f) >= 0) selBy[selKey(map(f), sh)] = v;
      });
      // 刪掉的檔案：它的復原紀錄也不要了（其他檔案的紀錄用 ID 認，不受位置影響）
      stacks.delete(docId(p.files[i]));
      const file = s.file === i ? Math.max(0, Math.min(i, p.files.length - 2)) : map(s.file);
      set({
        project: { ...p, files: p.files.filter((_, j) => j !== i) },
        file, sheetBy, selBy, cellSel: s.file === i ? null : s.cellSel, ...(s.file === i ? NO_FILTER : {}), ...noPopups, ...noView,
      });
    },

    moveFile(i, to) {
      const p = get().project;
      const f = p?.files[i];
      if (!p || !f || f.project === to) return;
      const name = uniqueName(f.name, p.files.filter((x) => x.project === to).map((x) => x.name));
      set({ project: { ...p, projects: withProject(p.projects, to), files: p.files.map((x, j) => (j === i ? { ...x, project: to, name } : x)) } });
    },

    patchFiling(ops, cloud = !!get().cloudMode) {
      if (!ops.length) return;
      if (cloud) { set({ filingCloud: applyFiling(get().filingCloud, ops) }); filingHook.write?.(ops); }
      else set({ filing: applyFiling(get().filing, ops) });
    },

    renameProject(from, to) {
      const p = get().project;
      if (!p || from === SHARED || !to || from === to || sameName(to, DICT_DIR) || p.projects.some((x) => x !== from && sameName(x, to))) return;
      const r = (x: string) => (x === from ? to : x);
      // 字典開關：「在哪個專案」和「哪本字典」兩邊的專案名稱都要跟著改
      set({ dictOverrides: remapOverrides(get().dictOverrides, (cur, dp, dn) => [r(cur), r(dp), dn]) });
      // 專案設定跟著改名
      const tags = p.tagSettings?.[projectTag(from)];
      let tagSettings = p.tagSettings;
      if (tags) { const { [projectTag(from)]: _old, ...rest } = p.tagSettings!; void _old; tagSettings = { ...rest, [projectTag(to)]: tags }; }
      set({
        project: {
          ...p,
          ...(tagSettings ? { tagSettings } : {}),
          projects: sortProjects(p.projects.map(r)),
          files: p.files.map((f) => (f.project === from ? { ...f, project: to } : f)),
          dicts: p.dicts.map((d) => (d.project === from ? { ...d, project: to } : d)),
          glossary: p.glossary.map((g) => (g.proj === from ? { ...g, proj: to } : g)),
        },
        collapsedProjects: get().collapsedProjects.map(r),
        filing: renameFiling(get().filing, from, to),
      });
    },

    renameFile(i, name) {
      const p = get().project;
      const f = p?.files[i];
      if (!p || !f || !name || f.name === name) return;
      if (p.files.some((x, j) => j !== i && x.project === f.project && sameName(x.name, name))) return;
      set({ project: { ...p, files: p.files.map((x, j) => (j === i ? { ...x, name } : x)) } });
    },

    setFileSheets(i, sheets) {
      const s = get();
      // AI 處理中：頁簽的位置不能變（AI 用位置記它在處理哪個頁簽）
      if (s.aiBusy) { showToast(tx('list.aiLocked')); return; }
      const f = s.project?.files[i];
      if (!f || !sheets.length) return;
      // 管理專案裡改的內容存回來算一步：Ctrl+Z 先退回這次，不會連前面的修改一起退
      pushSnap({ file: i, id: docId(f), doc: f, sheet: s.sheetBy[i] ?? 0, keys: [] });
      replaceFile(i, { ...f, sheets });
      // 頁簽變少了：目前停的頁簽、選的條目夾回有效範圍
      const sh = Math.min(s.sheetBy[i] ?? 0, sheets.length - 1);
      const k = selKey(i, sh);
      const sel = Math.min(s.selBy[k] ?? 0, Math.max(0, sheets[sh].entries.length - 1));
      set({ sheetBy: { ...get().sheetBy, [i]: sh }, selBy: { ...get().selBy, [k]: sel } });
      if (s.file === i) set({ cellSel: null, ...noView });
    },

    renameDict(project, from, to) {
      const p = get().project;
      if (!p || !to || from === to || p.dicts.some((d) => d.project === project && d.name !== from && sameName(d.name, to))) return;
      set({ dictOverrides: remapOverrides(get().dictOverrides, (cur, dp, dn) => [cur, dp, dp === project && dn === from ? to : dn]) });
      set({ project: {
        ...p,
        dicts: p.dicts.map((d) => (d.project === project && d.name === from ? { ...d, name: to } : d)),
        glossary: p.glossary.map((g) => (g.proj === project && g.dict === from ? { ...g, dict: to } : g)),
      } });
    },

    addDict(project, name) {
      const p = get().project;
      if (!p || !name.trim()) return;
      set({ project: withDict(p, project, name.trim()) });
    },

    deleteDict(project, name) {
      const p = get().project;
      if (!p) return;
      set({ dictOverrides: remapOverrides(get().dictOverrides, (cur, dp, dn) => (dp === project && dn === name ? null : [cur, dp, dn])) });
      set({ project: {
        ...p,
        dicts: p.dicts.filter((d) => !(d.project === project && d.name === name)),
        glossary: p.glossary.filter((g) => !(g.proj === project && g.dict === name)),
      } });
    },

    moveDict(project, name, to) {
      const p = get().project;
      if (!p || project === to) return;
      // 雲端字典是專案字典檔裡的一個頁簽，不能搬到別的專案
      if (p.dicts.find((d) => d.project === project && d.name === name)?.cloud) { showToast(tx('dict.cloudNoMove'), { warn: true }); return; }
      const n = uniqueName(name, p.dicts.filter((d) => d.project === to).map((d) => d.name));
      // 搬到別的專案還是同一本字典：ID 不變
      const did = p.dicts.find((d) => d.project === project && d.name === name)?.did;
      const q = withDict({ ...p, dicts: p.dicts.filter((d) => !(d.project === project && d.name === name)) }, to, n, did);
      set({ dictOverrides: remapOverrides(get().dictOverrides, (cur, dp, dn) => (dp === project && dn === name ? [cur, to, n] : [cur, dp, dn])) });
      set({ project: { ...q, glossary: p.glossary.map((g) => (g.proj === project && g.dict === name ? { ...g, proj: to, dict: n } : g)) } });
    },

    setDictTerms(project, name, rows) {
      const p = get().project;
      if (!p) return;
      const base = Date.now().toString(36);
      const terms: GlossaryTerm[] = rows.map((r, i) => ({ id: 'm' + base + i, ...r, dict: name, proj: project }));
      // 放回這本字典原本在清單裡的位置（不要每次儲存都跑到最後面，影響命中的先後）
      const mine = (g: GlossaryTerm) => g.proj === project && g.dict === name;
      const at = p.glossary.findIndex(mine);
      const others = p.glossary.filter((g) => !mine(g));
      const pos = at < 0 ? others.length : p.glossary.slice(0, at).filter((g) => !mine(g)).length;
      set({ project: { ...withDict(p, project, name), glossary: [...others.slice(0, pos), ...terms, ...others.slice(pos)] } });
    },

    recheckFiles(fids) {
      const p = get().project;
      const set = new Set(fids);
      p?.files.forEach((f) => { if (f.fid && set.has(f.fid)) checkEntries(f.sheets.flatMap((sh) => sh.entries), fileStdFor(p, f)); });
    },

    recheckReported() {
      const p = get().project;
      if (!p || !Object.keys(get().reported).length) return;
      const rep = get().reported;
      p.files.forEach((f) => {
        const list = f.sheets.flatMap((sh) => sh.entries.filter((e) => rep[e.uid]));
        if (list.length) checkEntries(list, fileStdFor(p, f));
      });
    },

    checkAll() {
      leaveCurrent();
      checkEntries(cur().sheet.entries);
    },

    skipCheck() {
      const { entry } = cur();
      if (!entry) return;
      get().updateEntry({ skipCheck: true });
      const reported = { ...get().reported };
      delete reported[entry.uid];
      set({ reported });
    },

    setBinding(ctx, action, combos) {
      const b = get().shortcuts;
      set({ shortcuts: { ...b, [ctx]: { ...b[ctx], [action]: combos } } });
    },

    mainNext() {
      const s = get();
      if (s.mode === 'verify') {
        const e = cur().entry;
        // 有修改或建議翻譯：疑慮並下一條（已經是疑慮就不動，修改清空時才能自動取消）
        if (e && (editsOf(e).length || e.sugg.trim())) { if (e.mark !== 'doubt') s.setEntryMark(cur().sel, 'doubt', true); }
        else s.setEntryMark(cur().sel, 'verified', true);
      }
      get().next();
    },

    stampNext() {
      const s = get();
      if (s.mode === 'view') return;
      s.setEntryMark(cur().sel, currentStamp(s), true);
      get().next();
    },

    step(delta) {
      const s = get();
      const rows = visibleRows(s);
      const { sel, sheetIdx } = cur();
      const pos = rows.indexOf(sel);
      let target: number | undefined;
      if (pos >= 0) target = rows[pos + delta];
      else target = delta > 0 ? rows.find((i) => i > sel) : [...rows].reverse().find((i) => i < sel);
      if (target !== undefined) { s.select(s.file, sheetIdx, target); set({ moveSeq: get().moveSeq + 1, moveDir: delta }); }
    },

    stepPending(delta) {
      const s = get();
      const { sel, sheetIdx } = cur();
      const target = pendingTarget(s, sel, delta);
      if (target !== undefined && target !== sel) { s.select(s.file, sheetIdx, target); set({ moveSeq: get().moveSeq + 1, moveDir: delta }); }
    },

    navCell(dir, extend, jump) {
      const s = get();
      const { sel } = cur();
      const visible = visibleRows(s);
      if (!visible.length) return;
      const anchor: Cell = s.cellSel?.anchor ?? { i: sel, c: TGT_COL };
      const from: Cell = extend ? (s.cellSel?.focus ?? anchor) : anchor;
      let { i, c } = from;
      const pos = visible.indexOf(i);
      if (dir === 'left' || dir === 'right') {
        const d = dir === 'left' ? -1 : 1;
        c = (jump ? (d < 0 ? 0 : TGT_COL) : Math.max(0, Math.min(TGT_COL, c + d))) as CellCol;
      } else {
        const d = dir === 'up' ? -1 : 1;
        if (jump) {
          const t = pendingTarget(s, i, d);
          if (t === undefined || t === i) return;
          i = t;
        } else {
          let p: number;
          if (pos >= 0) p = pos + d;
          else if (d > 0) p = visible.findIndex((x) => x > i);
          else { p = visible.length - 1; while (p >= 0 && visible[p] >= i) p--; }
          if (p < 0 || p >= visible.length) return;
          i = visible[p];
        }
      }
      const to: Cell = { i, c: c as CellCol };
      if (!extend) {
        s.selectCells([cellKey(to.i, to.c)], to, to.i);
        if (to.i !== sel) set({ moveSeq: get().moveSeq + 1, moveDir: to.i > sel ? 1 : -1 });
        return;
      }
      // 擴大選取：起點不動，另一個角移到新位置；工作欄顯示最上面那條
      const keys = rectKeys(visible, anchor, to);
      const top = visible.find((x) => x === anchor.i || x === to.i) ?? to.i;
      s.selectCells(keys, anchor, top, to);
    },

    setCheck(id, on) {
      set({ checkSettings: { ...get().checkSettings, [id]: on } });
    },
  };
});

/** 目前「標記並下一條」會留下的標記 */
export function currentStamp(s: Pick<State, 'mode' | 'stamps' | 'project'>): MarkId {
  const exclude = STAMP_EXCLUDE[s.mode];
  const fallback: MarkId = s.mode === 'verify' ? 'doubt' : 'think';
  const stamp = s.stamps[s.mode] ?? fallback;
  if (exclude.includes(stamp) || (stamp.startsWith('c:') && !findCustom(s.project?.customMarks ?? [], stamp))) return fallback;
  return stamp;
}

/** 看得到的條目裡待處理的：未翻譯、疑慮或有問題（驗證模式另加已翻譯還沒驗證的） */
function pendingRows(s: State): number[] {
  const { sheet, fileDoc } = currentOf(s);
  return visibleRows(s).filter((i) => {
    const e = sheet.entries[i];
    const m = effectiveMark(e);
    // 驗證模式：已翻譯還沒驗證的也要處理
    return m === 'untranslated' || m === 'doubt' || m === 'srcupd' || (s.mode === 'verify' && m === 'translated') || visibleIssues(e, s.reported, s.checkSettings, fileStdFor(s.project, fileDoc)).length > 0;
  });
}

/** 從 from 往上／下找下一個待處理條目；沒有的話就到最上／最下面那條 */
function pendingTarget(s: State, from: number, delta: number): number | undefined {
  const pending = pendingRows(s);
  let t = delta > 0 ? pending.find((i) => i > from) : [...pending].reverse().find((i) => i < from);
  // 收起組、條目串：頭尾也算節點。在組（串）裡面時是它的第一條、最後一條；在外面時是前一組最後一條的下一條、下一組第一條的上一條
  const { fileDoc, sheet } = currentOf(s);
  if (setsOn(s, fileDoc)) {
    const L = sheetLayout(fileDoc, sheet, true);
    const pos = new Map(sheet.entries.map((e, i) => [e.uid, i]));
    // 展開的組（串）：頭尾兩條是節點（從外面也會停在它的第一條、最後一條）；收起的：它前面一條、後面一條是節點
    const { sheetIdx } = currentOf(s);
    const open = (id: string) => !!s.setOpen[setKey(fileDoc, sheetIdx, sheet, id)];
    const spans: [number, number, boolean][] = [
      ...L.groups.map((g): [number, number, boolean] => [pos.get(g.uids[0]) ?? -1, pos.get(g.uids[g.uids.length - 1]) ?? -1, open('g:' + g.id)]),
      ...L.chains.map((c): [number, number, boolean] => [c.idx[0], c.idx[c.idx.length - 1], open('c:' + c.id)]),
    ].filter(([a, b]) => a >= 0 && b >= 0);
    const vis = new Set(visibleRows(s));
    const nodes = spans.flatMap(([a, b, o]) => (o || (from >= a && from <= b) ? [a, b] : [a - 1, b + 1])).filter((n) => n !== from && vis.has(n));
    const b = delta > 0 ? Math.min(...nodes.filter((n) => n > from)) : Math.max(...nodes.filter((n) => n < from));
    if (Number.isFinite(b) && (t === undefined || (delta > 0 ? b < t : b > t))) t = b;
  }
  if (t !== undefined) return t;
  const visible = visibleRows(s);
  return delta > 0 ? visible[visible.length - 1] : visible[0];
}

/** 目前篩選下，條目列表裡看得到的條目 */
/** 某個頁簽的條目通不通過目前的篩選（沒有篩選時是 null） */
export function filterPassOf(s: State, fileDoc: FileDoc, sheet: Sheet): ((i: number) => boolean) | null {
  if (!filterOn(s.filter)) return null;
  const cfs = currentFilters(s);
  const L = setsOn(s, fileDoc) ? sheetLayout(fileDoc, sheet, true) : null;
  const inGroup = new Set(L?.groups.flatMap((g) => g.uids) ?? []);
  const useIssues = usedKeys(s.filter).has('issues');
  const fileStd = fileStdFor(s.project, fileDoc);
  return (i) => {
    const e = sheet.entries[i];
    const tags = [...(cfs.length ? matchedKeys(e, cfs) : []), ...(hasResolved(e) ? ['resolved'] : []), ...(inGroup.has(e.uid) ? ['group'] : []), ...(L?.chainOf.has(i) ? ['chain'] : []), ...(hasPendingUpdate(e) ? ['srcupd'] : [])];
    const issues = useIssues && visibleIssues(e, s.reported, s.checkSettings, fileStd).length > 0;
    return passesFilter(s.filter, effectiveMark(e), issues, hasNote(e), hasTalk(e), tags);
  };
}

/** 目前頁簽通過篩選的條目（收起的也算），沒有篩選時是 null。資料沒變就用上次的結果 */
export function filteredRows(s: State): number[] | null {
  if (!filterOn(s.filter)) return null;
  const { sheet, fileDoc } = currentOf(s);
  const key = [sheet, fileDoc, s.project, s.filter, s.reported, s.checkSettings, currentFilters(s), setsOn(s, fileDoc)];
  if (filteredCache && key.every((k, i) => k === filteredCache!.key[i])) return filteredCache.rows;
  const pass = filterPassOf(s, fileDoc, sheet)!;
  const rows: number[] = [];
  sheet.entries.forEach((_, i) => { if (pass(i)) rows.push(i); });
  filteredCache = { key, rows };
  return rows;
}
let filteredCache: { key: unknown[]; rows: number[] } | null = null;

export function visibleRows(s: State): number[] {
  const { sheet, fileDoc } = currentOf(s);
  const pass = filterPassOf(s, fileDoc, sheet);
  // 收起組、條目串：收起來的不算（收起的串算一列，就是代表它的那一條）
  if (setsOn(s, fileDoc)) return displayOf(s, pass).rows;
  const out: number[] = [];
  sheet.entries.forEach((_, i) => { if (!pass || pass(i)) out.push(i); });
  return out;
}

/**
 * 只訂閱列出的欄位：其中任一個換了（參照不同）才重畫。
 * 回傳的型別只有這些欄位，少列了用到的欄位會直接編譯錯誤，不會漏訂。
 */
export function useStorePick<K extends keyof Store>(...keys: K[]): Pick<Store, K> {
  return useStore(useShallow((s: Store) => {
    const o = {} as Pick<Store, K>;
    for (const k of keys) o[k] = s[k];
    // currentOf 要知道是不是雲端模式（哪些檔案看得到）：每個區塊都帶著，切換時也會重畫
    (o as { cloudMode?: boolean }).cloudMode = s.cloudMode;
    return o;
  }));
}

// 字型載入好時（量測快取已經清掉）：重新檢查已經報過問題的條目，行長結果才會照新字型算
if (typeof document !== 'undefined' && document.fonts) document.fonts.addEventListener('loadingdone', () => useStore.getState().recheckReported());

// 自動檢查總開關：跟著設定（檢查結果的快取靠 checkSettings 換成新的物件重算）
setChecksEnabled(useStore.getState().checksOn);
useStore.subscribe((s, prev) => { if (s.checksOn !== prev.checksOn) setChecksEnabled(s.checksOn); });

/** 雲端模式留言前確認有用戶名：沒有就彈出視窗請使用者輸入（取消回傳 null） */
export function ensureUserName(): Promise<string | null> {
  const n = useStore.getState().userName.trim();
  if (n) return Promise.resolve(n);
  return new Promise((resolve) => useStore.setState({ userNameAsk: { resolve } }));
}

/** 翻譯模式選到收起的技能串：回傳那串（工作欄顯示拿掉標籤數字的寫法），不然是 null */
export function collapsedChain(s: State) {
  const { fileDoc, sheet, sheetIdx, sel } = currentOf(s);
  if (s.mode !== 'translate' || !fileDoc?.skill || !sheet || !setsOn(s, fileDoc)) return null;
  const c = sheetLayout(fileDoc, sheet, true).chainOf.get(sel);
  if (!c || s.setOpen[setKey(fileDoc, sheetIdx, sheet, 'c:' + c.id)] || c.outliers.has(sheet.entries[sel]?.uid ?? '')) return null;
  return c;
}

/** 字典比對用的原文：收起的技能串用拿掉標籤數字的寫法，不然是畫面上顯示的原文 */
export function hitSrc(s: State): string {
  const c = collapsedChain(s);
  if (c) return c.src;
  const e = currentOf(s).entry;
  return e ? shownSrc(e) : '';
}

/** 技能檔案（雲端模式）：字典比對時原文標籤裡的數字不算 */
export const skillHits = (s: State) => { const f = currentOf(s).fileDoc; return !!f?.skill && setsOn(s, f); };
