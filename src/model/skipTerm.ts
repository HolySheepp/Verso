// 高級字典條目（略過文字）：詞條的原文、譯文裡可以放「方框」，代表中間略過的一段文字。
// 存在文字裡，例如 [...1:LS]：數字是第幾個方框（譯文方框的數字就是對應原文第幾個），冒號後的字母是有勾的規則：
//   L 跨換行、S 跨句子、X 帶入選取文字、T 帶入專有名詞；都沒勾是 [...1:]。「...」和「…」都認得。
// 文字裡本來就有一模一樣的方框寫法時，存檔前面加 \ 區分（\[...1:LS] 是普通文字）。

export type SkipRule = 'L' | 'S' | 'X' | 'T';
export const SKIP_RULES: SkipRule[] = ['L', 'S', 'X', 'T'];
/** 字典設定（只存在自己的電腦）：字典功能、命中高亮、略過文字方框的默認勾選 */
export interface DictSettings { on: boolean; highlight: boolean; skipSrc: SkipRule[]; skipTgt: SkipRule[] }
export const DEFAULT_DICT: DictSettings = { on: true, highlight: true, skipSrc: ['L', 'S'], skipTgt: ['T'] };
export type SkipPart = { t: 'text'; v: string } | { t: 'box'; n: number; rules: SkipRule[] };

const BOX = /(\\?)\[(?:\.\.\.|…)(\d+):([LSXT]*)\]/g;

/** 有沒有方框（高級詞條） */
export function hasBox(s: string): boolean {
  BOX.lastIndex = 0;
  for (let m = BOX.exec(s); m; m = BOX.exec(s)) if (!m[1]) return true;
  return false;
}

/** 讀出文字和方框 */
export function parseSkip(s: string): SkipPart[] {
  const out: SkipPart[] = [];
  const text = (v: string) => { if (!v) return; const last = out[out.length - 1]; if (last?.t === 'text') last.v += v; else out.push({ t: 'text', v }); };
  let at = 0;
  BOX.lastIndex = 0;
  for (let m = BOX.exec(s); m; m = BOX.exec(s)) {
    text(s.slice(at, m.index));
    if (m[1]) text(m[0].slice(1));
    else out.push({ t: 'box', n: Number(m[2]), rules: SKIP_RULES.filter((r) => m![3].includes(r)) });
    at = m.index + m[0].length;
  }
  text(s.slice(at));
  return out;
}

/** 寫回文字（普通文字裡長得像方框的加 \） */
export function formatSkip(parts: SkipPart[]): string {
  return parts.map((p) => (p.t === 'box' ? `[...${p.n}:${SKIP_RULES.filter((r) => p.rules.includes(r)).join('')}]` : p.v.replace(BOX, (m0, esc) => (esc ? '\\' + m0 : '\\' + m0)))).join('');
}

/** 原文裡有哪些方框編號 */
export const srcBoxes = (term: string) => parseSkip(term).flatMap((p) => (p.t === 'box' ? [p.n] : []));

/** 畫面上顯示的寫法：方框是 [...]1 */
export function skipLabel(s: string): string {
  return parseSkip(s).map((p) => (p.t === 'box' ? `[...]${p.n}` : p.v)).join('');
}

/** 句子結束的標點（沒勾「跨句子」時，略過的文字裡不能有） */
const SENT_END = /[。！？!?]|\.(?=\s|$)/;

export interface SkipMatch {
  start: number;
  end: number;
  /** 固定文字的位置（畫底線） */
  fixed: { start: number; end: number }[];
  /** 每個方框略過的那段（原文方框的編號 → 位置）；在開頭、結尾的方框沒有 */
  gaps: Map<number, { start: number; end: number }>;
}

interface Compiled { segs: string[]; gaps: { boxes: number[]; line: boolean; sent: boolean }[] }

/** 整理詞條原文：固定文字（已經 fold 過）和中間的方框；fold 是比對用的文字轉換（不分大小寫、全半形） */
export function compileSkip(term: string, fold: (s: string) => string): Compiled | null {
  const parts = parseSkip(term);
  // 開頭、結尾的方框沒有固定文字夾著：不算
  while (parts.length && parts[0].t === 'box') parts.shift();
  while (parts.length && parts[parts.length - 1].t === 'box') parts.pop();
  const segs: string[] = [];
  const gaps: Compiled['gaps'] = [];
  let pend: { boxes: number[]; line: boolean; sent: boolean } | null = null;
  for (const p of parts) {
    if (p.t === 'box') {
      // 連在一起的方框算同一段；有一個不准跨就不准
      pend ??= { boxes: [], line: true, sent: true };
      pend.boxes.push(p.n);
      pend.line &&= p.rules.includes('L');
      pend.sent &&= p.rules.includes('S');
    } else {
      if (pend) { gaps.push(pend); pend = null; }
      else if (segs.length) { segs[segs.length - 1] += fold(p.v); continue; }
      segs.push(fold(p.v));
    }
  }
  if (segs.length < 2 || segs.some((x) => !x)) return null;
  return { segs, gaps };
}

/** 在（fold 過的）原文裡找高級詞條：固定文字照順序出現，中間要有字，取最近的一段；重疊時短的優先 */
export function findSkip(text: string, c: Compiled, raw: string): SkipMatch[] {
  const cands: SkipMatch[] = [];
  const first = c.segs[0];
  for (let at = text.indexOf(first); at >= 0; at = text.indexOf(first, at + 1)) {
    const fixed = [{ start: at, end: at + first.length }];
    const gaps = new Map<number, { start: number; end: number }>();
    let pos = at + first.length, ok = true;
    for (let k = 1; k < c.segs.length && ok; k++) {
      const g = c.gaps[k - 1];
      // 最近的下一段固定文字（中間至少一個字）
      const next = text.indexOf(c.segs[k], pos + 1);
      if (next < 0) { ok = false; break; }
      const mid = raw.slice(pos, next);
      if ((!g.line && /[\r\n]/.test(mid)) || (!g.sent && SENT_END.test(mid)) || !mid.trim()) { ok = false; break; }
      g.boxes.forEach((n, j) => gaps.set(n, j === 0 ? { start: pos, end: next } : { start: next, end: next }));
      fixed.push({ start: next, end: next + c.segs[k].length });
      pos = next + c.segs[k].length;
    }
    if (ok) cands.push({ start: at, end: pos, fixed, gaps });
  }
  // 短的優先，不重疊
  const out: SkipMatch[] = [];
  for (const m of [...cands].sort((a, b) => a.end - a.start - (b.end - b.start) || a.start - b.start)) {
    if (out.some((o) => m.start < o.end && o.start < m.end)) continue;
    out.push(m);
  }
  return out.sort((a, b) => a.start - b.start);
}
