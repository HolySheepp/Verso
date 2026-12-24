// 目前這一條原文裡命中字典的詞：給原文框標色、Alt+數字插入譯名、字典頁的命中清單共用。
// 只算目前選中的這一條，其他條目不比對。
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { SHARED, dictKey, type DictInfo, type GlossaryTerm } from '../model/types';
import { hitSrc, currentProjectOf, dictEnabledIn, skillHits, useStore } from './store';
import { stripTagDigits, tagSpans } from '../model/entrySets';
import { compileSkip, findSkip, hasBox, type Nouns, type SkipMatch } from '../model/skipTerm';

export interface DictHit {
  /** 第一個譯名（Alt+數字插入這個）：目前專案的字典優先 */
  term: GlossaryTerm;
  /** 同一個原文在各本字典裡的所有譯名，順序同上 */
  terms: GlossaryTerm[];
  /** 在原文裡出現的所有位置（高級詞條是固定文字的位置，畫底線用） */
  spans: { start: number; end: number }[];
  /** 高級詞條（有略過文字的方框）：每一處命中的整段和各方框略過的文字 */
  skip?: SkipMatch[];
}

let lastActive: { glossary: GlossaryTerm[]; dicts: DictInfo[]; overrides: Record<string, boolean>; current: string; out: GlossaryTerm[] } | null = null;
/**
 * 啟用中的詞條。輸入的參照都一樣就回傳同一個陣列：
 * 工作欄和字典側欄各自呼叫時拿到同一個，以陣列為 key 的整理快取才能共用，不必各做一次。
 */
export function activeTermsOf(glossary: GlossaryTerm[], dicts: DictInfo[], overrides: Record<string, boolean>, current: string): GlossaryTerm[] {
  const l = lastActive;
  if (l && l.glossary === glossary && l.dicts === dicts && l.overrides === overrides && l.current === current) return l.out;
  const on = new Set(dicts.filter((d) => dictEnabledIn(current, overrides, d)).map((d) => dictKey(d.project, d.name)));
  const out = glossary.filter((g) => g.term.trim() && on.has(dictKey(g.proj, g.dict)));
  lastActive = { glossary, dicts, overrides, current, out };
  return out;
}

/** 啟用中的字典詞條；字典內容或開關變了才重算 */
export function useActiveTerms(): GlossaryTerm[] {
  const { glossary, dicts, overrides, current, on } = useStore(useShallow((s) => ({
    glossary: s.project!.glossary,
    dicts: s.project!.dicts,
    overrides: s.dictOverrides,
    current: currentProjectOf(s),
    on: s.dictSettings.on,
  })));
  // 字典功能關掉：沒有任何詞條（不命中、不插入）
  return useMemo(() => (on ? activeTermsOf(glossary, dicts, overrides, current) : []), [glossary, dicts, overrides, current, on]);
}

/**
 * 找出原文裡的命中詞，依第一次出現的位置排序（第 1 個就是 Alt+1）。
 * 長的詞優先：「石像鬼王」命中時，裡面的「石像鬼」不再另外算。
 */
export function findHits(src: string, terms: GlossaryTerm[], current?: string): DictHit[] {
  if (!src) return [];
  const words = prepared(terms, current);
  // 同一份字典、同一段原文（工作欄和字典頁同時要）：直接用上次的結果
  const last = lastHits.get(words);
  if (last && last.src === src) return last.hits;
  // 比對時不分大小寫、全形半形（長度不變，找到的位置就是原文裡的位置）
  const text = foldText(src);
  const taken: boolean[] = new Array(src.length).fill(false);
  const hits: DictHit[] = [];
  // 普通詞條命中的位置：句首、句尾的略過文字要緊接這些詞；用到才算
  let found: Nouns | undefined;
  const nouns = () => (found ??= nounSpans(text, words));
  // 長的詞優先：只用來排除被長詞蓋住的位置
  for (const { word, variants, skip } of words) {
    if (skip) {
      // 高級詞條：固定文字照順序出現；固定文字的位置被長詞擋住就不算，中間略過的文字不擋別的詞
      const ms = findSkip(text, skip, src, nouns).filter((m) => !m.fixed.some((f) => taken.slice(f.start, f.end).some(Boolean)));
      if (!ms.length) continue;
      ms.forEach((m) => m.fixed.forEach((f) => { for (let k = f.start; k < f.end; k++) taken[k] = true; }));
      hits.push({ term: variants[0], terms: variants, spans: ms.flatMap((m) => m.fixed), skip: ms });
      continue;
    }
    if (!text.includes(word)) continue;
    const spans = takeWord(text, word, taken);
    if (!spans.length) continue;
    hits.push({ term: variants[0], terms: variants, spans });
  }
  const out = hits.sort((a, b) => a.spans[0].start - b.spans[0].start);
  lastHits.set(words, { src, hits: out });
  return out;
}

/** 一個詞出現的所有位置；被長詞擋住（taken）的不算，算到的位置記進 taken */
function takeWord(text: string, word: string, taken: boolean[]): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (let at = text.indexOf(word); at >= 0;) {
    const end = at + word.length;
    // 這個位置被長詞擋住：從下一個字繼續找
    if (taken.slice(at, end).some(Boolean)) { at = text.indexOf(word, at + 1); continue; }
    for (let k = at; k < end; k++) taken[k] = true;
    spans.push({ start: at, end });
    at = text.indexOf(word, end);
  }
  return spans;
}

/** 只看普通詞條（沒有略過文字的）時命中的位置 */
function nounSpans(text: string, words: Prepared[]): Nouns {
  const taken: boolean[] = new Array(text.length).fill(false);
  const out: Nouns = { from: new Map(), to: new Map() };
  for (const { word, skip } of words) if (!skip && text.includes(word)) takeWord(text, word, taken).forEach((s) => { out.from.set(s.start, s.end); out.to.set(s.end, s.start); });
  return out;
}

/**
 * 比對用的文字：全形英數和符號換成半形、全形空白換成半形、英文字母換成小寫。
 * 每個字元換成一個字元，長度不變。
 */
export function foldText(s: string): string {
  let out = '';
  for (let k = 0; k < s.length; k++) {
    let c = s.charCodeAt(k);
    if (c >= 0xff01 && c <= 0xff5e) c -= 0xfee0;
    else if (c === 0x3000) c = 0x20;
    const ch = String.fromCharCode(c);
    const low = ch.toLowerCase();
    out += low.length === 1 ? low : ch;
  }
  return out;
}

interface Prepared { word: string; variants: GlossaryTerm[]; skip?: ReturnType<typeof compileSkip>; len: number }
/** 字典整理好的樣子：同一個原文的詞條放一起，長的詞排前面；字典內容或目前專案變了才重做 */
const preparedCache = new WeakMap<GlossaryTerm[], { current?: string; words: Prepared[] }>();
const lastHits = new WeakMap<Prepared[], { src: string; hits: DictHit[] }>();
function prepared(terms: GlossaryTerm[], current?: string): Prepared[] {
  const hit = preparedCache.get(terms);
  if (hit && hit.current === current) return hit.words;
  const groups = new Map<string, GlossaryTerm[]>();
  for (const g of terms) {
    if (!g.term.trim()) continue;
    // 只差大小寫、全形半形的詞條算同一個詞
    const w = foldText(g.term);
    const list = groups.get(w);
    if (list) list.push(g); else groups.set(w, [g]);
  }
  // 目前專案的字典排前面，再來是共用
  const rank = (g: GlossaryTerm) => (g.proj === current ? 0 : g.proj === SHARED ? 1 : 2);
  const words: Prepared[] = [...groups].flatMap(([word, list]): Prepared[] => {
    const variants = list.sort((a, b) => rank(a) - rank(b));
    if (!hasBox(variants[0].term)) return [{ word, variants, len: word.length }];
    // 高級詞條：比的是固定文字（長度照固定文字加起來算）；方框不完整的不比
    const skip = compileSkip(variants[0].term, foldText);
    return skip ? [{ word, variants, skip, len: skip.segs.join('').length }] : [];
    // 一樣長時高級詞條優先（「攻擊[...]1」比「攻擊」具體）
  }).sort((a, b) => b.len - a.len || Number(!!b.skip) - Number(!!a.skip));
  preparedCache.set(terms, { current, words });
  return words;
}

/** 目前這一條原文的命中詞 */
export function useCurrentHits(): DictHit[] {
  const terms = useActiveTerms();
  // 畫面上顯示的原文（有新原文時用新原文；收起的技能串用拿掉標籤數字的寫法）
  const src = useStore(hitSrc);
  const current = useStore((s) => currentProjectOf(s));
  // 技能檔案：標籤裡的數字不算
  const skill = useStore(skillHits);
  return useMemo(() => (skill ? findSkillHits : findHits)(src, terms, current), [src, terms, current, skill]);
}

/**
 * 技能檔案的命中詞：原文標籤裡的數字拿掉再比對（字典裡的詞是拿掉數字的寫法），
 * 找到的位置換回原文裡的位置
 */
export function findSkillHits(src: string, terms: GlossaryTerm[], current?: string): DictHit[] {
  const stripped = stripTagDigits(src);
  if (stripped === src) return findHits(src, terms, current);
  // 拿掉數字後第 k 個字在原文的位置
  const pos: number[] = [];
  let at = 0;
  for (const t of tagSpans(src)) {
    for (let k = at; k < t.start; k++) pos.push(k);
    for (let k = t.start; k < t.end; k++) if (!/\d/.test(src[k])) pos.push(k);
    at = t.end;
  }
  for (let k = at; k < src.length; k++) pos.push(k);
  const back = (k: number) => (k < pos.length ? pos[k] : src.length);
  const key = src + '\u0000' + current;
  const hit = skillCache.get(terms);
  if (hit?.key === key) return hit.out;
  const map = (sp: { start: number; end: number }) => (sp.end > sp.start ? { start: back(sp.start), end: back(sp.end - 1) + 1 } : { start: back(sp.start), end: back(sp.start) });
  const out = findHits(stripped, terms, current).map((h) => ({ ...h, spans: h.spans.map(map),
    ...(h.skip ? { skip: h.skip.map((m) => ({ ...map(m), fixed: m.fixed.map(map), gaps: new Map([...m.gaps].map(([n, g]) => [n, map(g)])) })) } : {}) }));
  skillCache.set(terms, { key, out });
  return out;
}
const skillCache = new WeakMap<GlossaryTerm[], { key: string; out: DictHit[] }>();
