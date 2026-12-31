// AI 協助：Verso 開一個本機 MCP 服務，按鈕在背景執行 Claude Code，Claude 透過服務的工具讀寫條目。
// 工具在這裡處理（條目資料在畫面這邊）。Claude 只能讀條目、讀字典、寫譯文、寫修改、寫建議翻譯、寫備註；
// 不能存檔、改原文、刪條目。
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { stripIds, tx } from '../../i18n';
import { enabledIssues, normalizeDots } from '../../model/checks';
import { effectiveStd, type LengthStd } from '../../model/length';
import { measure } from '../../model/measure';
import { TGT_COL, parseKey } from '../../model/cells';
import { appendNote } from '../../model/paste';
import { composeNote, newCommentId, parseNote } from '../../model/comments';
import { ratio } from '../../model/srcUpdate';
import { editsOf } from '../../model/verify';
import { wordEdits } from '../../model/wordDiff';
import { AI_AUTHOR, aiNoteLine } from '../../model/aiNote';
import { PACK } from '../../i18n/lang';
import { dictKey, projectTag, type Entry, type GlossaryTerm } from '../../model/types';
import { findHits, findSkillHits, foldText } from '../../state/dictHits';
import { hasBox, skipLabel, type SkipMatch } from '../../model/skipTerm';
import { dictCtxOf } from '../../state/filing';
import { chainRows, checkText, fileStdFor, currentOf, currentProjectOf, setsOn, shownSrc, showToast, useStore, withSugg } from '../../state/store';

/** 整句換掉的程度：新舊譯文相似度低於這個，就放進「建議翻譯」，不放修改框 */
const BIG_CHANGE = 0.5;
/** get_task 一次給幾條（太多會超過 Claude Code 單一工具回傳的上限，內容就到不了 AI） */
const BATCH = 25;
const BATCH_MAX = 40;
/** 前後各附幾條當上下文 */
const CONTEXT = 5;
/** 超過這麼多條先問要不要繼續 */
export const AI_ASK_OVER = 50;

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const idx = { type: 'integer', description: 'The entry index from get_task' };

/** 給 Claude 看的工具 */
const TOOLS = [
  {
    name: 'get_task',
    description: 'Get the task in batches: the mode ("translate" or "verify"), total (how many entries the task has), remaining (how many come after this batch), next_offset (pass it as offset to get the next batch; null when this is the last one) '
      + 'and this batch of entries. Each entry has index, id, speaker, source text (src), current translation (tgt; it already includes the translator\'s edits that are not applied yet, and then tgt_before_edits is the translation without them), suggestion, note, '
      + 'extra (other columns of the sheet, as name and text; reference material to consider when translating and checking; left out when there are none), '
      + 'the 5 entries before and after it (context: id, speaker, src, tgt with edits applied, and suggestion when there is one, then tgt_before_edits too; entries that are themselves in this batch are left out of the context, look at them in entries), the glossary terms found in its source text (glossary: term, its required translations, and notes: the glossary\'s notes on when or how to use a translation, left out when there are none), '
      + 'A glossary term with [...]1, [...]2… is a pattern: each [...]N stands for some text it skips over in the source, and matched_text gives the part of the source it matched. In its translations [...]N is where the translation of the text the source\'s [...]N skipped goes; a translation box whose number the term does not have stays empty. '
      + 'context_glossary (glossary terms found in the surrounding entries and the speakers but not in its own source text: names and terms you may need when the translation has to add words the source leaves out, such as an implied subject; left out when there are none), '
      + 'length_limit (max_lines the English must fit in, at the given width and font; null when there is no limit), '
      + 'checks (problems Verso\'s checks already find in the current translation, with the edits applied; for overflows also max_lines, lines_now and about_chars_to_cut) '
      + 'and suggestion_checks (the same for the suggestion). Both are left out when there is nothing to report.',
    inputSchema: obj({
      offset: { type: 'integer', description: 'Where this batch starts (0 for the first batch, then next_offset from the previous call)' },
      limit: { type: 'integer', description: `How many entries to get (default ${BATCH}, at most ${BATCH_MAX})` },
    }),
  },
  {
    name: 'lookup_glossary',
    description: 'Look up words in the glossary, for words the translation needs that are not in glossary or context_glossary (for example a name you have to add because the source leaves the subject out). '
      + 'Give the words in the source language. For each word it gives the glossary terms that match it (term, its required translations, and notes when the glossary has any); an empty list means the glossary has nothing for it.',
    inputSchema: obj({ words: { type: 'array', items: { type: 'string' }, description: 'Source-language words or names to look up' } }, ['words']),
  },
  {
    name: 'get_checks',
    description: 'After writing, call this to see which task entries still have problems found by Verso\'s checks, for the text you wrote. '
      + 'For entries that overflow the length limit it gives max_lines, the lines the text takes now, and roughly how many characters to cut. '
      + 'Rewrite those entries (same write tool again) and call get_checks again until nothing is left or a problem cannot be fixed without losing important meaning (then explain in write_note).',
    inputSchema: obj({}),
  },
  {
    name: 'write_translation',
    description: 'Translate mode: give the full translation of one entry. Verso fills it in (or puts it in the edit box when the entry already has a translation) and marks it "AI 翻譯".',
    inputSchema: obj({ index: idx, text: { type: 'string', description: 'The full translated text' } }, ['index', 'text']),
  },
  {
    name: 'write_revision',
    description: 'Verify mode: give the full corrected translation of one entry. Only call this when the current translation needs changes. '
      + 'Verso shows small changes as underlined edits and large rewrites as a suggestion.',
    inputSchema: obj({ index: idx, text: { type: 'string', description: 'The full corrected translation' } }, ['index', 'text']),
  },
  {
    name: 'undo_change',
    description: 'Throw away everything you wrote for one entry in this task (translation, edits, suggestion and note), putting it back exactly as it was before. Use it when a change turns out to be wrong and you are not replacing it.',
    inputSchema: obj({ index: idx }, ['index']),
  },
  {
    name: 'write_note',
    description: 'Set your final note for one entry: why you changed it, or something the translator should check. Write it in the note language given in your instructions, even when the existing notes, the source text or the guidelines are in another language. '
      + 'Only write it once the entry is final (after get_checks). Calling it again for the same entry replaces your earlier note; the translator only sees your last one. Verso adds the prefix "AI：".',
    inputSchema: obj({ index: idx, text: { type: 'string' } }, ['index', 'text']),
  },
];

/** notes：AI 的備註先記在這裡，做完才寫進條目（同一條寫第二次就換掉，譯者只看到最後的） */
interface Job { fid: string; sheet: number; mode: 'translate' | 'verify'; indices: number[]; uids: string[]; before: Record<string, Entry>; wrote: Record<string, 'tgt' | 'sugg'>; notes: Record<string, string>;
  /** AI 已經看過（處理完）的條數：拿下一批代表前面都看完了；寫到第幾條也算看到那裡；查檢查結果代表全部看完 */
  reached: number }
/** 這次 AI 在處理的檔案、頁簽和條目（按下按鈕時記下，中途換頁簽也寫回原本那頁） */
let job: Job | null = null;

/** 這次處理的是技能檔案：字典比對時標籤裡的數字不算 */
function skillOf(j: Job) {
  const s = useStore.getState();
  const f = s.project?.files.find((x) => x.fid === j.fid);
  return !!f?.skill && setsOn(s, f);
}

function sheetOf(j: Job) {
  const p = useStore.getState().project;
  const f = p?.files.find((x) => x.fid === j.fid);
  return f?.sheets[j.sheet];
}

/**
 * AI 看到的 index 是按下按鈕時的列號。處理中使用者可能把條目移動、插入、刪除，
 * 所以一律先用 job 記的清單換成 uid，再到現在的工作表找這條真正的位置；找不到回傳 -1
 */
function rowOf(j: Job, sheet: { entries: Entry[] }, k: number): number {
  const uid = j.uids[k];
  return uid ? sheet.entries.findIndex((e) => e.uid === uid) : -1;
}

/** 啟用中的字典詞條（跟字典頁一樣的規則） */
function activeTerms() {
  const s = useStore.getState();
  const p = s.project!;
  const current = currentProjectOf(s);
  const ctx = dictCtxOf(s);
  // 字典功能關掉：不給 AI 字典
  const on = new Set(s.dictSettings.on ? p.dicts.filter((d) => ctx.on(d)).map((d) => dictKey(d.project, d.name)) : []);
  return { terms: p.glossary.filter((g) => g.term.trim() && on.has(dictKey(g.proj, g.dict))), current };
}

/** 給 AI 的一個詞條：譯法，有備註時也帶上（哪個譯法的備註） */
const glossItem = (term: string, ts: GlossaryTerm[], hit?: { src: string; skip?: SkipMatch[] }) => {
  // 高級詞條（有略過文字的方框）：方框寫成 [...]1，另外給原文裡命中的那幾段
  const show = (s: string) => (hasBox(s) ? skipLabel(s) : s);
  const notes = ts.filter((t) => t.note?.trim()).map((t) => ({ translation: show(t.en), note: t.note.trim() }));
  const matched = hit?.skip?.map((m) => hit.src.slice(m.start, m.end));
  return { term: show(term), translations: [...new Set(ts.map((t) => show(t.en)))], ...(notes.length ? { notes } : {}), ...(matched?.length ? { matched_text: matched } : {}) };
};

/** 查字典：一樣的詞（不分大小寫、全形半形），沒有的話是包含它或被它包含的詞條，每個詞最多 10 條 */
export function lookupGlossary(words: string[], terms = activeTerms().terms) {
  return words.slice(0, 50).map((w) => {
    const q = foldText(w.trim());
    if (!q) return { word: w, matches: [] };
    const group = (pick: (t: string) => boolean) => {
      const m = new Map<string, GlossaryTerm[]>();
      for (const g of terms) { const t = foldText(g.term); if (pick(t)) { const list = m.get(g.term) ?? []; list.push(g); m.set(g.term, list); } }
      return [...m].slice(0, 10).map(([term, ts]) => glossItem(term, ts));
    };
    const exact = group((t) => t.trim() === q);
    return { word: w, matches: exact.length ? exact : group((t) => t.includes(q) || q.includes(t)) };
  });
}

/** 有修改時是修改後的句子；沒有修改時是 undefined */
const editedOf = (e: Entry) => { const t = checkText(e); return t !== e.tgt ? t : undefined; };
/** 另外抓的欄（雲端設定 Google 表時另外抓的），沒有內容的不給 */
const extraOf = (e: Entry) => { const x = (e.extraNotes ?? []).filter((n) => n.text.trim()).map((n) => ({ name: n.name, text: n.text })); return x.length ? { extra: x } : {}; };

/**
 * 一條的上下文（只給 AI 參考）：有修改的只給修改後的句子；
 * 有建議翻譯的，給建議翻譯，也給原句
 */
const brief = (e: Entry) => {
  const edited = editedOf(e);
  return {
    id: e.id, speaker: e.speaker, src: shownSrc(e), tgt: edited ?? e.tgt,
    ...(e.sugg.trim() ? { suggestion: e.sugg, ...(edited !== undefined ? { tgt_before_edits: e.tgt } : {}) } : {}),
  };
};

/** 這條要用的長度標準（條目自己的，沒有就用檔案的） */
function stdOf(j: Job, e: Entry): LengthStd | null {
  const p = useStore.getState().project;
  return effectiveStd(e.lengthStd, fileStdFor(p, p?.files.find((x) => x.fid === j.fid))) ?? null;
}

const limitOf = (std: LengthStd | null) => (std ? { max_lines: std.lines, width_px: std.width, font: `${std.family} ${std.size}pt` } : null);

/**
 * 一段文字的檢查結果（照使用者開的檢查項目，跟工作欄報的一樣）：超框的附上限、現在幾行、大約要刪幾個字元。
 * 沒有問題回傳 null
 */
function issuesOf(j: Job, e: Entry, text: string) {
  if (!text.trim()) return null;
  const std = stdOf(j, e);
  const issues = enabledIssues(shownSrc(e), text, useStore.getState().checkSettings, std);
  if (!issues.length) return null;
  const m = std && issues.some((x) => x.check === 'overflow') ? measure(text, std) : null;
  return {
    problems: issues.map((x) => ({ check: x.check, message: stripIds(x.msg) })),
    ...(m && std ? { overflow: { max_lines: std.lines, lines_now: m.lines, about_chars_to_cut: Math.max(1, text.length - m.fitLen) } } : {}),
  };
}

/** 譯文要不要檢查：使用者按過「略過」或標成忽略的不給 AI 看 */
const tgtChecked = (e: Entry) => e.mark !== 'ignore' && !e.skipCheck;

/** AI 寫的文字有沒有過檢查（略過的條目不報） */
function getChecks(j: Job) {
  const sheet = sheetOf(j)!;
  const out: unknown[] = [];
  for (let k = 0; k < j.indices.length; k++) {
    const i = j.indices[k];
    const e = sheet.entries[rowOf(j, sheet, k)];
    if (!e || !j.wrote[e.uid]) continue;
    // 驗證時改很多的放在建議翻譯：檢查建議翻譯；其他檢查譯文（有修改的話是改好之後的樣子）
    const sugg = j.wrote[e.uid] === 'sugg';
    if (sugg ? e.skipSugg : !tgtChecked(e)) continue;
    const text = sugg ? e.sugg : checkText(e);
    const found = issuesOf(j, e, text);
    if (found) out.push({ index: i, text, ...found });
  }
  return out.length ? out : 'No problems.';
}

/** get_task 附上目前的檢查結果：譯文（套用修改後）和建議翻譯各一份，略過的、沒問題的不給 */
function checksOf(j: Job, e: Entry) {
  const tgt = tgtChecked(e) ? issuesOf(j, e, checkText(e)) : null;
  const sugg = !e.skipSugg ? issuesOf(j, e, e.sugg) : null;
  return { ...(tgt ? { checks: tgt } : {}), ...(sugg ? { suggestion_checks: sugg } : {}) };
}

/** 分批給：offset 從第幾條開始，limit 給幾條；同一批裡的條目不再重複放進前後文 */
function getTask(j: Job, offset = 0, limit = BATCH) {
  const sheet = sheetOf(j)!;
  const { terms, current } = activeTerms();
  const find = skillOf(j) ? findSkillHits : findHits;
  const from = Math.max(0, Math.min(Math.floor(offset) || 0, j.indices.length));
  const n = Math.max(1, Math.min(Math.floor(limit) || BATCH, BATCH_MAX));
  const ks = j.indices.map((_, k) => k).slice(from, from + n);
  const rows = new Set(ks.map((k) => rowOf(j, sheet, k)));
  const ctx = (a: number, b: number) => sheet.entries.slice(a, b).flatMap((x, d) => (rows.has(a + d) ? [] : [brief(x)]));
  const end = from + ks.length;
  return {
    mode: j.mode,
    total: j.indices.length,
    offset: from,
    remaining: j.indices.length - end,
    next_offset: end < j.indices.length ? end : null,
    entries: ks.map((k) => {
      const i = j.indices[k];
      const row = rowOf(j, sheet, k);
      const e = sheet.entries[row];
      if (!e) return null;
      const hits = find(shownSrc(e), terms, current);
      // 前後文和說話者命中、這條原文沒有的詞條：譯文要補原文沒寫的詞（例如省略的主詞）時用
      const own = new Set(hits.map((h) => h.term.term));
      // 逐段比對（高級詞條的略過文字不能跨條目命中），同一個詞只留一次
      const around = [e.speaker, ...sheet.entries.slice(Math.max(0, row - CONTEXT), row + 1 + CONTEXT).flatMap((x) => [x.speaker, shownSrc(x)])].filter(Boolean);
      const seen = new Set(own);
      const near = around.flatMap((t) => find(t, terms, current)).filter((h) => { if (seen.has(h.term.term)) return false; seen.add(h.term.term); return true; });
      return {
        // 有還沒套用的修改：tgt 給修改後的句子（檢查結果也是照這句算），原句另外給
        index: i, id: e.id, speaker: e.speaker, src: shownSrc(e), tgt: editedOf(e) ?? e.tgt,
        ...(editedOf(e) !== undefined ? { tgt_before_edits: e.tgt } : {}),
        suggestion: e.sugg, note: e.note, ...extraOf(e),
        context_before: ctx(Math.max(0, row - CONTEXT), row),
        context_after: ctx(row + 1, row + 1 + CONTEXT),
        glossary: hits.map((h) => glossItem(h.term.term, h.terms, { src: shownSrc(e), skip: h.skip })),
        ...(near.length ? { context_glossary: near.map((h) => glossItem(h.term.term, h.terms)) } : {}),
        length_limit: limitOf(stdOf(j, e)),
        ...checksOf(j, e),
      };
    }).filter(Boolean),
  };
}

/** 譯文放進修改框（驗證模式的修改：底線，可以套用或忽略） */
function withEdits(e: Entry, text: string): Entry {
  // 整句比對：以詞為單位算出一組一組的修改，中間沒改的地方不算修改
  // AI 是在修改後的句子上改的，所以跟原句比：使用者原本的修改也包含在算出來的修改裡
  const edits = wordEdits(e.tgt, text);
  if (!edits.length) return editsOf(e).length ? { ...e, ver: undefined } : e;
  const next: Entry = { ...e, ver: { base: e.tgt, edits, ...(e.ver?.prev !== undefined ? { prev: e.ver.prev } : {}) } };
  return next;
}

function callTool(name: string, args: Record<string, unknown>): unknown {
  const j = job;
  if (!j) throw new Error('No AI job is running.');
  const sheet = sheetOf(j);
  if (!sheet) throw new Error('The file or sheet is no longer open in Verso.');
  if (name === 'get_task') { j.reached = Math.max(j.reached, Math.min(j.indices.length, Math.floor(Number(args.offset ?? 0)) || 0)); progress(j); return getTask(j, Number(args.offset ?? 0), Number(args.limit ?? BATCH)); }
  if (name === 'lookup_glossary') return lookupGlossary(Array.isArray(args.words) ? args.words.map(String) : []);
  if (name === 'get_checks') { j.reached = j.indices.length; progress(j); return getChecks(j); }
  const k = j.indices.indexOf(Number(args.index));
  if (k >= 0 && k + 1 > j.reached) j.reached = k + 1;
  const e = k < 0 ? undefined : sheet.entries[rowOf(j, sheet, k)];
  if (!e) throw new Error('This entry is not part of the task.');
  // 整句只有刪節號的譯文：統一成剛好 6 個點（跟手動輸入一樣）
  const text = normalizeDots(String(args.text ?? '').replace(/\r\n?/g, '\n'));
  const { aiPatch } = useStore.getState();
  if (name === 'write_note') {
    if (!text.trim()) throw new Error('Empty note.');
    j.notes[e.uid] = text.trim();
    return 'ok (shown to the translator when the task ends)';
  }
  if (name === 'undo_change') {
    const b = j.before[e.uid];
    aiPatch(j.fid, j.sheet, e.uid, (x) => ({ ...x, tgt: b.tgt, ver: b.ver, sugg: b.sugg, mark: b.mark, keptMark: b.keptMark, pending: b.pending }), true);
    delete j.wrote[e.uid];
    delete j.notes[e.uid];
    progress(j);
    return 'reverted';
  }
  if (!text.trim()) throw new Error('Empty text.');
  if (name === 'write_translation') {
    if (j.mode !== 'translate') throw new Error('This task is verify mode; use write_revision.');
    // 空的直接填進譯文，已經有譯文的放進修改框；都標「AI 翻譯」
    // 已經寫過一次（例如照檢查結果重寫）：空的那種直接換掉譯文，有原譯文的那種重算修改
    const fresh = j.wrote[e.uid] ? j.before[e.uid] : undefined;
    const filled = fresh ? !fresh.tgt.trim() : !e.tgt.trim();
    aiPatch(j.fid, j.sheet, e.uid, (x) => (filled
      ? { ...x, tgt: text, pending: false, mark: 'ai' }
      : { ...withEdits(x, text), mark: 'ai' }), true);
    j.wrote[e.uid] = 'tgt';
    progress(j);
    return 'ok';
  }
  if (name === 'write_revision') {
    if (j.mode !== 'verify') throw new Error('This task is translate mode; use write_translation.');
    // 已經寫過一次（例如照檢查結果又改）：先還原成任務開始時的樣子，再套新的內容，舊的建議翻譯、疑慮、修改框不會留著
    const again = !!j.wrote[e.uid];
    const base = again ? j.before[e.uid] : e;
    const reset = (x: Entry): Entry => (again ? { ...x, tgt: base.tgt, ver: base.ver, sugg: base.sugg, mark: base.mark, keptMark: base.keptMark, pending: base.pending } : x);
    // AI 拿到的是修改後的句子：交回一樣的句子就是不用改（使用者的修改照舊留著）
    if (text === checkText(base)) {
      if (again) { aiPatch(j.fid, j.sheet, e.uid, reset); delete j.wrote[e.uid]; progress(j); }
      return 'unchanged';
    }
    // 整句換掉或改很多：放進建議翻譯；小幅修改：放進修改框（跟驗證模式一樣自動標疑慮）
    if (ratio(checkText(base), text) < BIG_CHANGE) {
      // 跟手動填建議翻譯一樣：標疑慮，記住原本的標記
      aiPatch(j.fid, j.sheet, e.uid, (x) => withSugg(reset(x), text));
      j.wrote[e.uid] = 'sugg';
      progress(j);
      return 'saved as suggestion';
    }
    j.wrote[e.uid] = 'tgt';
    progress(j);
    aiPatch(j.fid, j.sheet, e.uid, (x0) => {
      const x = reset(x0);
      const had = editsOf(x).length > 0;
      const y = withEdits(x, text);
      if (y === x || had || x.mark === 'doubt') return y;
      return { ...y, mark: 'doubt', ver: { ...y.ver!, prev: x.mark } };
    });
    return 'saved as edits';
  }
  throw new Error('Unknown tool: ' + name);
}

/** 做完或停止：寫上最後的備註、解除鎖定，這次改過的條目合成一步復原 */
function finish() {
  const j = job;
  job = null;
  if (j) {
    const { aiPatch } = useStore.getState();
    // 雲端檔案：AI 的備註是一則作者叫「AI」的留言；本機檔案照舊接在備註後面
    for (const [uid, text] of Object.entries(j.notes)) aiPatch(j.fid, j.sheet, uid, (x) => {
      // 本機備註：AI 那一行不換行，離開條目自動清掉時才不會刪到使用者自己的字
      if (!x.comments) return { ...x, note: appendNote(x.note, aiNoteLine(text)) };
      const comments = [...x.comments, { id: newCommentId(), author: AI_AUTHOR, time: new Date().toISOString(), text, replies: [] }];
      const base = x.noteBase ?? parseNote(x.note, x.comments).base;
      return { ...x, comments, noteBase: base, note: composeNote(base, comments) };
    });
    useStore.getState().aiFinish(j.fid, j.sheet, j.before);
  }
  useStore.setState({ aiBusy: false, aiLocked: [], aiProgress: null });
}

/** 狀態列的進度：寫過幾條／共幾條 */
/** 進度：AI 實際看到第幾條（驗證時沒改的條目也算看過），不是只算改了幾條 */
const progress = (j: Job) => useStore.setState({ aiProgress: { done: Math.min(j.uids.length, Math.max(j.reached, Object.keys(j.wrote).length)), total: j.uids.length } });

/** 失敗的原因，用一句看得懂的話說（不顯示原始錯誤） */
function failReason(text: string): string {
  if (/authenticat|oauth|log ?in|logged out|unauthori[sz]ed|\b401\b|session expired|credentials/i.test(text)) return tx('ai.errLogin');
  if (/usage limit|limit reached|rate.?limit|quota|credit balance|out of (usage|credits)|\b429\b|token/i.test(text)) return tx('ai.errQuota');
  return tx('ai.errOther');
}

let started = false;
/** 開 AI 協助：開本機服務、接上工具呼叫（只做一次） */
export async function startAi() {
  if (started || !isTauri()) return;
  started = true;
  await invoke('ai_server_start', { tools: TOOLS });
  await listen<{ id: number; name: string; arguments: Record<string, unknown> }>('ai-call', (ev) => {
    const { id, name, arguments: args } = ev.payload;
    let result: unknown, isError = false;
    try { result = callTool(name, args ?? {}); } catch (e) { result = String((e as Error)?.message ?? e); isError = true; }
    void invoke('ai_reply', { id, result, isError });
  });
  await listen<{ ok: boolean; output: string; error: string }>('ai-done', (ev) => {
    const stopped = stopping;
    stopping = false;
    finish();
    if (stopped) showToast(tx('ai.stopped'));
    else if (ev.payload.ok) showToast(tx('ai.done'));
    else showToast(failReason(ev.payload.error + '\n' + ev.payload.output), { warn: true });
  });
  // 關閉 Verso、換存檔資料夾、改名或刪除專案前：AI 還在工作就先問
  useStore.setState({ aiGuard: () => {
    if (!useStore.getState().aiBusy) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => useStore.setState({ aiStopAsk: async (stop) => {
      useStore.setState({ aiStopAsk: null });
      if (stop) {
        stopping = true; void invoke('ai_stop');
        // 等 AI 真的停下來（已經寫回的內容收好）再放行，最多等 5 秒
        for (let k = 0; k < 50 && useStore.getState().aiBusy; k++) await new Promise((r) => setTimeout(r, 100));
      }
      resolve(stop);
    } }));
  } });
}


let stopping = false;

/** 這次要處理的條目，以及是翻譯還是驗證：選到譯文欄就是驗證，只選原文欄就是翻譯 */
export function aiTarget() {
  const s = useStore.getState();
  const keys = s.cellSel?.keys ?? [];
  const cells = keys.map(parseKey);
  const rows = [...new Set(cells.map((c) => c.i))].sort((a, b) => a - b);
  const { sel } = currentOf(s);
  return {
    mode: (!cells.length || cells.some((c) => c.c === TGT_COL) ? 'verify' : 'translate') as 'translate' | 'verify',
    indices: rows.length ? rows : [sel],
  };
}

/** 條目有檢查結果時一定要處理 */
const CHECKS_RULE = 'If get_task lists checks for an entry, that entry must be fixed even when its meaning is fine (for example, shorten it until it fits the length limit); only if it cannot be fixed without losing important meaning, leave it and explain why in write_note.';

/**
 * 額外指示（開發者選項填的，放在訊息裡）：跟固定指示、準則衝突時照額外指示，
 * 但必要的流程（拿任務、寫入、查檢查結果、最後才寫備註）不能被改掉
 */
const EXTRA_RULE = 'The user message may start with <extra_instructions> from the translator. Where they conflict with these instructions or the guidelines, follow the extra instructions. '
  + 'They can never change the required workflow: get the entries with get_task batch by batch, write with write_translation / write_revision (or undo_change), call get_checks and fix what it reports, and only at the end write notes with write_note.';

/** 分批拿條目：每批做完再拿下一批 */
const BATCH_RULE = 'The task comes in batches: the first batch is in the user message (you can also get it with get_task offset 0). Finish the entries of one batch, then call get_task with offset = next_offset, until next_offset is null.';

/**
 * 給 Claude 的內容分兩段：每次都一樣的（固定指示、翻譯準則）放進系統指示，跨次可以快取；
 * 每次不同的（第一批條目）放在訊息裡。get_task 還是可以用，之後的批次照 next_offset 拿
 */
const systemOf = (fixed: string, guide: string) => fixed + (guide ? '\n\n<guidelines>\n' + guide.trim() + '\n</guidelines>' : '');
const taskMessage = (first: unknown, extra: string) => (extra.trim() ? '<extra_instructions>\n' + extra.trim() + '\n</extra_instructions>\n\n' : '')
  + 'The first batch of the task (the same as get_task with offset 0):\n<task>\n' + JSON.stringify(first).replace(/</g, '\\u003c') + '\n</task>';

/**
 * AI 備註用的語言：跟使用者選的介面語言（中文介面用繁體中文、English 介面用英文、語言包用那個語言包的名稱）；
 * 額外指示或準則另有要求時照那邊
 */
function noteLang(): string {
  const l = useStore.getState().uiLang;
  if (l === 'zh') return 'Traditional Chinese';
  if (l.startsWith(PACK)) return `the language of the translator's interface language pack "${l.slice(PACK.length)}"`;
  return 'English';
}

/**
 * 備註的語言要講死：條目裡已經有別人（別的介面語言）留的備註、準則用別的語言寫時，AI 會跟著那個語言寫。
 * 只有額外指示或準則明確寫了備註要用什麼語言才照那邊
 */
const noteLangRule = () => `Write every note in ${noteLang()}. Do not switch to the language of the existing notes (they may have been written by another translator or an earlier AI run in a different language), the source text or the guidelines; only use another language for notes when the extra instructions or the guidelines explicitly say which language notes must be in.`;

/** 譯文要補原文沒寫的人名、專有名詞時：先用前後文的詞條，沒有就查字典，查不到才自己翻 */
const GLOSSARY_RULE = 'When the translation has to include a name or term that is not in the entry\'s src (for example an implied subject or a character named elsewhere), use its translation from context_glossary; if it is not there, call lookup_glossary with the source-language word first, and only translate it yourself when the glossary has nothing for it. When a glossary term has notes, follow them (for example which translation to use in which situation).';

const prompts = {
  translate: (guide: string) => [
    'You are helping a game translator inside Verso, a translation tool. Use only the verso MCP tools.',
    guide ? 'Follow the translation guidelines below.' : 'Translate from the source language into English unless the entries clearly show another target language.',
    BATCH_RULE,
    EXTRA_RULE,
    'For every entry, translate its src, following the glossary translations, the speaker, the note, its extra columns and the surrounding context, then call write_translation(index, text) with the full translation.',
    GLOSSARY_RULE,
    'When all entries are written, call get_checks and rewrite the entries it reports (especially length overflows) until nothing is left.',
    CHECKS_RULE,
    `Only after that, for entries that need the translator's attention (or a problem you could not fix without losing important meaning), call write_note(index, text) once with your final note. Never write notes about intermediate attempts. Do not do anything else.`,
    noteLangRule(),
  ].join(' '),
  verify: (guide: string) => [
    'You are reviewing a game translation inside Verso, a translation tool. Use only the verso MCP tools.',
    guide ? 'Follow the review guidelines below.' : '',
    BATCH_RULE,
    EXTRA_RULE,
    'For every entry, check its tgt against src, the glossary, the speaker, the note, its extra columns and the surrounding context.',
    GLOSSARY_RULE,
    'If the translation needs changes, call write_revision(index, text) with the full corrected translation. If it is fine, leave it alone.',
    CHECKS_RULE,
    'Then call get_checks and fix what it reports for the entries you revised (especially length overflows): rewrite them, or call undo_change(index) if your change was wrong and the original should stay.',
    `Only when every revision is final, call write_note(index, text) once per revised entry with the final reason. Never write notes about intermediate attempts or ask the translator to ignore your own change. Do not do anything else.`,
    noteLangRule(),
  ].filter(Boolean).join(' '),
};

/**
 * 按下 AI 按鈕：處理中就停止，否則把選取的條目交給 Claude。
 * 超過 50 條而且還沒問過時回傳 'ask'，由畫面先問要不要繼續。
 */
export async function runAi(confirmed = false): Promise<'ask' | void> {
  const s = useStore.getState();
  if (s.aiBusy) { stopping = true; void invoke('ai_stop'); return; }
  if (!isTauri()) { showToast(tx('ai.desktopOnly'), { warn: true }); return; }
  const { mode, indices } = aiTarget();
  if (indices.length > AI_ASK_OVER && !confirmed) return 'ask';
  // 啟動途中（還沒設 aiBusy）再按一次：直接略過，免得第二個任務蓋掉第一個
  if (launching) return;
  launching = true;
  try { await launchAi(s, mode, indices); } finally { launching = false; }
}

let launching = false;

async function launchAi(s: ReturnType<typeof useStore.getState>, mode: 'translate' | 'verify', indices: number[]) {
  await startAi();
  const cur0 = currentOf(s);
  const fid = cur0.fileDoc.fid ?? '';
  const ps = s.project?.tagSettings?.[projectTag(cur0.fileDoc.project)]?.ai ?? {};
  // 準則檔：專案設定選的檔案，讀出內容直接放進指示（不用 skill）
  const guidePath = ((mode === 'translate' ? ps.guideTranslate : ps.guideVerify) || '').trim();
  let guide = '';
  if (guidePath) {
    try { guide = await invoke<string>('ai_read_text', { path: guidePath }); } catch { showToast(tx('ai.errGuide'), { warn: true }); return; }
  }
  // 讀完檔案才記下條目：按下按鈕到鎖住之間使用者改的內容，不會在結束或還原時被舊的快照蓋掉
  const fresh = useStore.getState();
  const doc = fresh.project?.files.find((x) => (x.fid ?? '') === fid);
  const sheet = doc?.sheets[cur0.sheetIdx];
  if (!doc || !sheet) return;
  const sheetIdx = cur0.sheetIdx;
  const pairs = indices.map((i) => ({ i, e: sheet.entries[i] })).filter((x) => x.e);
  const list = pairs.map((x) => x.e);
  // 收起的技能串只交給 AI 代表的那一條，寫回時套到整串：整串的條目都記下改之前的樣子（復原用）
  const spread = chainRows(fresh, doc, sheetIdx, sheet, pairs.map((x) => x.i)).map((i) => sheet.entries[i]).filter(Boolean);
  job = { fid, sheet: sheetIdx, mode, indices: pairs.map((x) => x.i), uids: list.map((e) => e.uid), before: Object.fromEntries([...spread, ...list].map((e) => [e.uid, e])), wrote: {}, notes: {}, reached: 0 };
  const model = ps.model || 'opus', effort = ps.effort || 'medium';
  try {
    useStore.setState({ aiBusy: true, aiLocked: job.uids });
    progress(job);
    await invoke('ai_run', { system: systemOf(prompts[mode](guide), guide), prompt: taskMessage(getTask(job, 0, BATCH), fresh.aiExtra), model, effort });
  } catch (e) {
    job = null;
    useStore.setState({ aiBusy: false, aiLocked: [] });
    const msg = String(e);
    useStore.setState({ aiProgress: null });
    showToast(msg === 'not-installed' ? tx('ai.errNotInstalled') : tx('ai.errOther'), { warn: true });
  }
}
