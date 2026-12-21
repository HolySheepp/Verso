// 進階搜尋：選要搜的欄、區分大小寫、包含／包含單詞、完全符合，或限定出現在開頭／文中／結尾。
// 換行照字面比對（打了換行就只找有換行的地方）。
import type { Entry } from './types';
import { colText } from './customFilter';

export type SearchPos = 'any' | 'start' | 'mid' | 'end';
export interface AdvOpts {
  /** 要搜的欄（id、speaker、src、tgt、note、x:名稱）；null 是全部 */
  fields: string[] | null;
  caseSens: boolean;
  /** 包含單詞：前後不能接著英數字 */
  word: boolean;
  /** 完全符合：整欄的內容等於輸入的字 */
  exact: boolean;
  pos: SearchPos;
}
export const DEFAULT_ADV: AdvOpts = { fields: null, caseSens: false, word: false, exact: false, pos: 'any' };
export const BASE_FIELDS = ['id', 'speaker', 'src', 'tgt', 'note'];

/** 拼音文字的字母、數字（中日韓文字不算：它們沒有用空格分詞，包含單詞時不看它們） */
const WORDCH = /[\p{L}\p{N}_]/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const isWord = (ch: string | undefined) => !!ch && WORDCH.test(ch) && !CJK.test(ch);

/** 這段文字裡符合的位置（不重疊） */
export function findIn(text: string, q: string, o: AdvOpts): { start: number; end: number }[] {
  if (!q || !text) return [];
  const t = o.caseSens ? text : text.toLowerCase();
  const k = o.caseSens ? q : q.toLowerCase();
  if (t.length !== text.length || k.length !== q.length) return t.includes(k) && !o.exact ? [{ start: 0, end: text.length }] : t === k ? [{ start: 0, end: text.length }] : [];
  if (o.exact) return t === k ? [{ start: 0, end: text.length }] : [];
  const out: { start: number; end: number }[] = [];
  for (let at = t.indexOf(k); at >= 0; at = t.indexOf(k, at + 1)) {
    const end = at + k.length;
    if (o.word && ((isWord(q[0]) && isWord(text[at - 1])) || (isWord(q[q.length - 1]) && isWord(text[end])))) continue;
    if (o.pos === 'start' && at !== 0) continue;
    if (o.pos === 'end' && end !== text.length) continue;
    if (o.pos === 'mid' && (at === 0 || end === text.length)) continue;
    if (out.length && at < out[out.length - 1].end) continue;
    out.push({ start: at, end });
  }
  return out;
}

/** 這一條要搜哪些欄 */
export function fieldsOf(e: Entry, o: AdvOpts): string[] {
  if (o.fields) return o.fields;
  return [...BASE_FIELDS, ...(e.extraNotes?.map((n) => 'x:' + n.name) ?? [])];
}

/** 欄的文字（原文是目前顯示的原文：有原文更新時是新的） */
export const fieldText = (e: Entry, col: string) => colText(e, col);

/** 這一條有沒有符合 */
export function advHit(e: Entry, q: string, o: AdvOpts): boolean {
  if (!q) return false;
  return fieldsOf(e, o).some((c) => findIn(fieldText(e, c), q, o).length > 0);
}
