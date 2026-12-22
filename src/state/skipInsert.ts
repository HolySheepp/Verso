// 高級詞條（有略過文字的方框）插入譯文：方框照規則換成選取的文字、專有名詞的譯名或原文略過的那段
import { parseSkip, type SkipMatch } from '../model/skipTerm';
import { fillTemplate, tagSpans } from '../model/entrySets';
import { tx } from '../i18n';
import { findHits } from './dictHits';
import type { GlossaryTerm } from '../model/types';

export interface SkipInsert {
  text: string;
  /** 要使用者自己填的位置（放的是原文略過的那段，先選起來，Tab 跳下一個），照順序 */
  slots: { start: number; end: number }[];
}

/**
 * 那一段全部由字典詞、數字、參數標籤（和空白）組成時，照原文順序換成譯名（有多個譯名用第一個），中間加空格；不是的話回傳 null
 */
export function properNames(text: string, terms: GlossaryTerm[], current?: string): string | null {
  if (!text.trim()) return null;
  const pieces: { start: number; end: number; v: string }[] = [];
  for (const h of findHits(text, terms, current)) if (!h.skip) h.spans.forEach((sp) => pieces.push({ ...sp, v: h.term.en }));
  for (const t of tagSpans(text)) pieces.push({ start: t.start, end: t.end, v: t.text });
  const covered = new Array(text.length).fill(false);
  pieces.forEach((p) => { for (let k = p.start; k < p.end; k++) covered[k] = true; });
  // 數字
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    if (covered.slice(m.index!, m.index! + m[0].length).some(Boolean)) continue;
    pieces.push({ start: m.index!, end: m.index! + m[0].length, v: m[0] });
    for (let k = m.index!; k < m.index! + m[0].length; k++) covered[k] = true;
  }
  for (let k = 0; k < text.length; k++) if (!covered[k] && !/\s/.test(text[k])) return null;
  return pieces.sort((a, b) => a.start - b.start).map((p) => p.v).join(' ');
}

/**
 * 組出要插入的譯文：en 是詞條譯文（含方框），m 是原文命中的那一處，selected 是譯文框選取的文字。
 * 譯文方框的編號就是對應原文第幾個；原文沒有那個方框的填「空」。
 * term 是詞條原文：固定文字裡的參數標籤換成原文命中那段的實際標籤（{G} → {1G}）
 */
export function skipInsert(en: string, src: string, m: SkipMatch, selected: string, terms: GlossaryTerm[], current?: string, term?: string): SkipInsert {
  let text = '';
  const slots: SkipInsert['slots'] = [];
  let usedSel = false;
  const parts = parseSkip(en);
  // 固定文字的標籤：方框先換成記號，整段一起對照填，再拆回每一段
  const PH = '\u0000';
  const texts = (ps: ReturnType<typeof parseSkip>) => ps.flatMap((p) => (p.t === 'text' ? [p.v] : [])).join(PH);
  const srcFixed = m.fixed.map((f) => src.slice(f.start, f.end)).join(PH);
  const filled = (tagSpans(srcFixed).length
    ? fillTemplate(parts.map((p) => (p.t === 'text' ? p.v : PH)).join(''), srcFixed, term ? { src: texts(parseSkip(term)), tgt: texts(parts) } : undefined)
    : parts.map((p) => (p.t === 'text' ? p.v : PH)).join('')).split(PH);
  let seg = 0;
  for (const p of parts) {
    if (p.t === 'text') { text += filled[seg] ?? p.v; continue; }
    seg++;
    const g = m.gaps.get(p.n);
    if (!g) { text += tx('dict.skipEmpty'); continue; }
    const piece = src.slice(g.start, g.end);
    // 兩項都勾時先用選取的文字，沒有選取才帶入專有名詞
    if (p.rules.includes('X') && selected && !usedSel) { usedSel = true; text += selected; continue; }
    const names = p.rules.includes('T') ? properNames(piece, terms, current) : null;
    if (names !== null) { text += names; continue; }
    slots.push({ start: text.length, end: text.length + piece.length });
    text += piece;
  }
  return { text, slots };
}

/** 高級詞條的第幾個底線（固定文字）屬於第幾處命中 */
export function matchIndex(skip: SkipMatch[], span: number): number {
  let n = span;
  for (let i = 0; i < skip.length; i++) { if (n < skip[i].fixed.length) return i; n -= skip[i].fixed.length; }
  return 0;
}
