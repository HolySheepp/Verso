// 條目篩選器的自訂條件：選一欄、一個條件、（需要的話）要比對的內容，取一個名字。
// 整個檔案共用；雲端檔案記在 Verso 資料表跟同事共享，本機檔案記在自己的電腦。
import type { Entry } from './types';
import { commentLine } from './comments';

export type FilterOp = 'blank' | 'contains' | 'word' | 'starts' | 'ends' | 'exact' | 'gt' | 'eq';
export const FILTER_OPS: FilterOp[] = ['blank', 'contains', 'word', 'starts', 'ends', 'exact', 'gt', 'eq'];

export interface CustomFilter {
  id: string;
  name: string;
  /** 比對哪一欄：id、speaker、src、tgt、note，或另外抓的欄（x:名稱） */
  col: string;
  op: FilterOp;
  value: string;
}

export const newFilterId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
/** 篩選條件在篩選器裡的名字（跟標記分開） */
export const filterKey = (id: string) => 'u:' + id;

/** 這一欄的文字 */
export function colText(e: Entry, col: string): string {
  if (col === 'id') return e.id;
  if (col === 'speaker') return e.speaker;
  if (col === 'src') return e.upd?.src ?? e.src;
  if (col === 'tgt') return e.tgt;
  // 備註：雲端檔案連已解決的留言也算（[名字] 內容，回覆是 -[名字] 內容）
  if (col === 'note') {
    if (!e.comments?.length) return e.note;
    return [e.noteBase ?? '', ...e.comments.flatMap((t) => [commentLine(t.author, t.text), ...t.replies.map((r) => commentLine(r.author, r.text, true))])].filter(Boolean).join('\n');
  }
  if (col.startsWith('x:')) return e.extraNotes?.find((n) => n.name === col.slice(2))?.text ?? '';
  return '';
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 數字（去掉千分位逗號）；不是數字是 NaN */
const num = (s: string) => Number(s.replace(/,/g, '').trim() || NaN);

/** 條目符不符合這個條件（大小寫不分） */
export function matchFilter(e: Entry, f: CustomFilter): boolean {
  const text = colText(e, f.col);
  const t = text.toLowerCase(), v = f.value.toLowerCase();
  switch (f.op) {
    case 'blank': return !text.trim();
    case 'contains': return !!v && t.includes(v);
    case 'word': {
      if (!v) return false;
      // 要找的內容沒有可以分出單詞的字（例如中文）：跟「包含」一樣
      if (!/[\p{L}\p{N}]/u.test(v) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(v)) return t.includes(v);
      return new RegExp(`(?<![\\p{L}\\p{N}_])${esc(v)}(?![\\p{L}\\p{N}_])`, 'u').test(t);
    }
    case 'starts': return !!v && t.trimStart().startsWith(v);
    case 'ends': return !!v && t.trimEnd().endsWith(v);
    case 'exact': return t.trim() === v.trim();
    case 'gt': { const a = num(text), b = num(f.value); return !Number.isNaN(a) && !Number.isNaN(b) && a > b; }
    case 'eq': { const a = num(text), b = num(f.value); return !Number.isNaN(a) && !Number.isNaN(b) ? a === b : t.trim() === v.trim(); }
  }
}

/** 條目符合的自訂條件（篩選器的名字） */
export const matchedKeys = (e: Entry, list: CustomFilter[]) => list.filter((f) => matchFilter(e, f)).map((f) => filterKey(f.id));

/** 把幾組自訂條件合成一組：完全一樣的（名字、欄、條件、內容都同）只留第一個 */
export function mergeFilters(lists: CustomFilter[][]): CustomFilter[] {
  const out: CustomFilter[] = [];
  const seen = new Set<string>();
  for (const f of lists.flat()) {
    const k = JSON.stringify([f.name, f.col, f.op, f.value]);
    if (seen.has(k) || out.some((x) => x.id === f.id)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

/** 舊版的自訂條件記在各頁簽（「檔案|頁簽」）：合成整個檔案一組 */
export function mergeTabFilters(m: Record<string, CustomFilter[]>): Record<string, CustomFilter[]> {
  if (!Object.keys(m).some((k) => k.includes('|'))) return m;
  const by = new Map<string, CustomFilter[][]>();
  for (const [k, v] of Object.entries(m)) {
    const f = k.includes('|') ? k.slice(0, k.lastIndexOf('|')) : k;
    by.set(f, [...(by.get(f) ?? []), v]);
  }
  return Object.fromEntries([...by].map(([k, v]) => [k, mergeFilters(v)]));
}
