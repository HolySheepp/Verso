import { tx } from '../i18n';
import { notePick, pickIn, takePicks, useCtrlHeld, useFocusId, usePicks, type PickBox } from '../state/textPicks';
import { fillTemplate, pairTags, stripTagDigits, tagSpans } from '../model/entrySets';
import { MAX_CELL_CHARS } from '../model/names';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Splitter } from './Splitter';
import { FinishLine } from './FinishLine';
import { TextMarks, type MarkRange } from './TextMarks';
import { useSearchCtx } from '../state/useSearchCtx';
import { rangesIn } from '../model/advSearch';
import { useActiveTerms, useCurrentHits } from '../state/dictHits';
import { matchIndex, skipInsert } from '../state/skipInsert';
import { locateIssues } from '../model/checks';
import { effectiveStd } from '../model/length';
import { STAMP_EXCLUDE, currentOf, filteredRows, currentStamp, showToast, useStore, useStorePick, visibleIssues, currentFileStd, setsOn, setKey, sheetLayout, checkText, currentProjectOf } from '../state/store';
import { entryFits } from '../model/cellLimit';
import { markName, markVisual } from '../model/marks';
import { keyOf, type ActionId } from '../model/shortcuts';
import type { Mode } from '../model/types';
import { MarkIcon } from './MarkIcon';
import { MarkMenu } from './MarkMenu';
import { ContextMenu } from './ContextMenu';
import { applyChange, applyOne, compose, editsOf, removeOne, spansOf, type VEdit } from '../model/verify';
import { wordEdits } from '../model/wordDiff';
import { verifySession } from '../state/verifySession';
import { shortcutsBlocked } from './Shortcuts';
import { applyMatch, exactMatch, matchText, useTm, useTmMatches } from '../state/tm';
import { srcDiff } from '../model/srcUpdate';
import { fz } from '../model/fonts';
import {
  IconWarn, IconCopyPair, IconRuler,
  IconBraces, IconBook, IconCheck, IconChevD, IconChevL, IconChevR, IconCopy, IconEraser, IconEye, IconFeather, IconLock, IconPen, IconUse,
} from './icons';

/** 原文標籤在標記清單裡的編號從這裡開始（命中詞是 0 起） */
const TAG_REF = 900;
const NO_TAGS: ReturnType<typeof tagSpans> = [];
/** 一段範圍挖掉裡面的標籤，剩下的幾段 */
function cutOut(sp: { start: number; end: number }, tags: { start: number; end: number }[]) {
  const out: { start: number; end: number }[] = [];
  let at = sp.start;
  for (const t of tags) {
    if (t.end <= at || t.start >= sp.end) continue;
    if (t.start > at) out.push({ start: at, end: t.start });
    at = Math.max(at, t.end);
  }
  if (at < sp.end) out.push({ start: at, end: sp.end });
  return out;
}
/** 譯文、修改框每個參數標籤對到原文第幾個（內容一樣的先配，剩下的照拿掉數字後的順序）；名稱一樣就是對應的 */
function tagKeysOf(src: ReturnType<typeof tagSpans>, spans: ReturnType<typeof tagSpans>): string[] {
  return pairTags(src.map((t) => t.text), spans.map((t) => t.text)).map((j, k) => (j >= 0 ? 's' + j : 'x' + k));
}

const MODE_HINTS: Partial<Record<Mode, string>> = {
  get view() { return tx('work.003'); },
  get source() { return tx('work.004'); },
};

const labelRow: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 18 };
/** 標題列左邊：窄的時候不換行，放不下就截掉（上下不截，按鈕比這列高一點） */
const titleSide: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, whiteSpace: 'nowrap', overflowX: 'clip' };
const meta: React.CSSProperties = { display: 'flex', gap: 12, fontSize: fz(11.5), color: 'var(--mute)' };
const smallBtn: React.CSSProperties = { flexShrink: 0, height: 20, padding: '0 8px', background: 'transparent', border: '1px solid var(--line4)', borderRadius: 5, color: 'var(--text2)', fontSize: fz(11) };
const NO_EDITS: VEdit[] = [];

/** 找出滑鼠底下的標記（沒有寬度的小標記左右放寬一點） */
function markUnder(box: HTMLElement | null | undefined, selector: string, x: number, y: number): HTMLElement | null {
  let found: HTMLElement | null = null;
  box?.querySelectorAll<HTMLElement>(selector).forEach((m) => {
    if (found) return;
    const pad = m.classList.contains('tm-gap') ? 5 : 0;
    for (const r of Array.from(m.getClientRects())) {
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top && y <= r.bottom) { found = m; break; }
    }
  });
  return found;
}

/** 原文有這麼多個換行（使用者自己換的行）以上：原文、譯文左右排列 */
const WIDE_BREAKS = 3;
/** 左右排列時每邊至少這麼寬；右邊有修改框時標題列有按鈕，要寬一點 */
const COL_MIN = 200;
const COL_MIN_MOD = 280;
/** 分隔線（含兩邊的空隙）的寬度 */
const COL_GAP = 16;

/** 左右排列時框最矮的高度：放得下最右邊的四顆按鈕 */
const SIDE_TOOLS = 162;

/** 工作欄最矮的高度 */
export const WORK_MIN = 220;

/**
 * 工作欄。height 是使用者拉的高度，當作最小高度；框放不下內容時工作欄會長高（最高到 maxH）。
 * 頁簽清空、沒有條目時，只留空白的框。
 */
export function WorkPanel({ height, maxH }: { height: number; maxH: number }) {
  const hasEntry = useStore((s) => !!currentOf(s).entry);
  const set = useStore((s) => s.set);
  if (!hasEntry) {
    return (
      <>
        <Splitter dir="h" label={tx('work.005')} value={Math.max(height, WORK_MIN)} min={WORK_MIN} max={maxH} onChange={(v) => set({ workFit: 'fixed', workH: v })} />
        <section aria-label={tx('work.006')} style={{ height: Math.max(height, WORK_MIN), flexShrink: 0, boxSizing: 'border-box', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10 }} />
      </>
    );
  }
  return <WorkPanelInner height={height} maxH={maxH} />;
}

/** 每個框上次量到的高度，和量的時候的內容、寬度、字體 */
const measured = new WeakMap<HTMLTextAreaElement, { key: string; h: number }>();

function WorkPanelInner({ height, maxH }: { height: number; maxH: number }) {
  // 只訂閱這個區塊用到的資料（包含 currentOf 等輔助函式間接用到的）
  const s = useStorePick('project', 'file', 'sheetBy', 'selBy', 'mode', 'finishLine', 'beginEdit', 'endEdit', 'stampOpen', 'stamps', 'viewOn', 'peek', 'history', 'shortcuts', 'reported', 'checkSettings', 'set', 'updateEntry', 'record', 'useShownSlot', 'stampNext', 'skipCheck', 'prev', 'pickSlot', 'next', 'mainNext', 'setVerify', 'applyNewSource');
  const project = s.project!;
  const { sheet, sel, entry } = currentOf(s);
  const cur = entry!;
  const [tgtEl, setTgtEl] = useState<HTMLTextAreaElement | null>(null);
  const [srcEl, setSrcEl] = useState<HTMLTextAreaElement | null>(null);
  // 滑鼠停在原文框的哪個命中詞上：只有那一段畫底色，並在滑鼠旁顯示譯名
  const [hover, setHover] = useState<{ hit: number; span: number; x: number; y: number } | null>(null);
  // 技能檔案（雲端模式的收起組與條目串打開時）：原文裡的標籤加底線，點了插入到輸入框（跟命中詞一樣）
  const skillTags = useStore((st) => { const f = currentOf(st).fileDoc; return !!f.skill && setsOn(st, f); });
  // 翻譯模式選到收起的條目串：輸入框裡也是拿掉標籤數字的寫法，改了就是改整串
  const chainView = useStore((st) => {
    const { fileDoc, sheet, sheetIdx, sel } = currentOf(st);
    if (st.mode !== 'translate' || !fileDoc.skill || !setsOn(st, fileDoc)) return null;
    const c = sheetLayout(fileDoc, sheet, true).chainOf.get(sel);
    if (!c || st.setOpen[setKey(fileDoc, sheetIdx, sheet, 'c:' + c.id)] || c.outliers.has(sheet.entries[sel]?.uid ?? '')) return null;
    return c;
  });
  const srcShown = chainView ? chainView.src : cur.src;
  // 按住 Ctrl 在各框選的文字（新增詞條時帶入）：按住 Ctrl 時，不是正在打字的框選的範圍也畫出來（正在打字的框有系統的選取色）
  const picks = usePicks();
  const ctrlHeld = useCtrlHeld();
  const focusId = useFocusId();
  const pickMark = (box: PickBox, text: string): MarkRange[] => {
    if (!ctrlHeld) return [];
    if (focusId === (box === 'src' ? 'verso-source' : box === 'tgt' ? 'verso-target' : 'verso-edit')) return [];
    const p = pickIn(picks, cur.uid, box, text);
    return p ? [{ start: p.start, end: p.end, kind: 'pick' }] : [];
  };
  // 目前這一條原文命中的字典詞（只算這一條；收起的技能串比對拿掉標籤數字的原文）
  const hits = useCurrentHits();
  const activeTerms = useActiveTerms();
  const dictOn = useStore((s) => s.dictSettings.on);
  const hitMarks = useStore((s) => s.dictSettings.highlight);
  const tgtShown = chainView ? stripTagDigits(cur.tgt) : cur.tgt;
  // 原文裡的參數標籤：Ctrl+數字插入第幾個；技能檔案另外加底線、點了插入
  const allTags = useMemo(() => tagSpans(srcShown), [srcShown]);
  const tags = skillTags ? allTags : NO_TAGS;
  // 技能檔案：原文、譯文、修改框裡對應的參數標籤（內容一樣的先配，剩下的照拿掉數字後的順序）加底線，滑鼠移到任一個上，三個框裡對應的一起高亮
  const srcKeys = useMemo(() => tags.map((_, k) => 's' + k), [tags]);
  const tgtTags = useMemo(() => (skillTags ? tagSpans(tgtShown) : NO_TAGS), [skillTags, tgtShown]);
  const tgtKeys = useMemo(() => tagKeysOf(tags, tgtTags), [tags, tgtTags]);
  const [boxTag, setBoxTag] = useState<string | null>(null);
  const hotTag = hover && hover.hit >= TAG_REF ? srcKeys[hover.hit - TAG_REF] ?? null : boxTag;
  /** 一個框裡要標的標籤：原文裡有對應的才標 */
  const tagMarks = (spans: ReturnType<typeof tagSpans>, keys: string[]): MarkRange[] => spans.flatMap((t, k) => (srcKeys.includes(keys[k])
    ? [{ start: t.start, end: t.end, kind: 'hit' as const, ref: (TAG_REF + k) * 1000, on: !!hotTag && keys[k] === hotTag }] : []));
  /** 滑鼠在譯文框、修改框上移動：找出底下是哪個標籤 */
  const tagMove = (ev: React.MouseEvent<HTMLTextAreaElement>, keys: string[]) => {
    if (!skillTags || !keys.length) return;
    const m = markUnder(ev.currentTarget.parentElement, 'mark.tm-hit', ev.clientX, ev.clientY);
    const k = m ? Math.floor(Number(m.dataset.ref) / 1000) - TAG_REF : -1;
    const next = k >= 0 ? keys[k] ?? null : null;
    setBoxTag((h) => (h === next ? h : next));
  };
  const hitRanges = useMemo<MarkRange[]>(() => [
    // 字典命中詞：裡面的標籤挖掉（標籤自己另外標，才不會被蓋住）；關掉命中高亮時不畫（也不能點）
    ...(hitMarks ? hits : []).flatMap((h, i) => h.spans.flatMap((sp, j) => cutOut(sp, tags).map((p) => ({ ...p, kind: 'hit' as const, ref: i * 1000 + j, on: hover?.hit === i && (h.skip ? matchIndex(h.skip, hover.span) === matchIndex(h.skip, j) : hover.span === j) })))),
    // 標籤：編號從 TAG_REF 開始（跟命中詞分開）
    ...tags.map((t, k) => ({ start: t.start, end: t.end, kind: 'hit' as const, ref: (TAG_REF + k) * 1000, on: !!hotTag && srcKeys[k] === hotTag })),
  ], [hits, hitMarks, tags, hover?.hit, hover?.span, chainView, hotTag, srcKeys]);
  // 搜尋中：不能打字的框標出命中搜尋的字（字典、修改、參數的底線先不畫）；可以打字的框不標
  const sctx = useSearchCtx();
  const searchMarks = (field: string, text: string): MarkRange[] => (sctx ? rangesIn(sctx, cur, field, text).map((r) => ({ ...r, kind: 'search' as const })) : []);
  // 有篩選時：第幾條、共幾條都照篩選後的算；目前這條不在篩選結果裡就顯示「–」
  const filtered = useStore(filteredRows);
  const total = filtered ? filtered.length : sheet.entries.length;
  const nth = filtered ? filtered.indexOf(sel) + 1 || '–' : sel + 1;
  const mode = s.mode;
  const customs = project.customMarks;
  const issues = visibleIssues(cur, s.reported, s.checkSettings, currentFileStd(s));
  const issueText = issues.map((i) => i.msg).join(tx('common.sep'));

  const hist = s.history.byEntry[cur.uid];
  const texts = hist?.texts ?? [];
  const slot = hist ? hist.slot : -1;
  const viewOn = s.viewOn && texts.length > 0;
  const showHist = (viewOn || s.peek) && texts.length > 0;

  const srcEditable = mode === 'source';
  const verify = mode === 'verify';
  // 驗證模式不直接改譯文框，在下面的修改框改
  const tgtEditable = mode === 'translate';
  // 能不能放進字典詞：翻譯模式放進譯文框，驗證模式放進修改框
  const canInsert = (verify || tgtEditable) && !showHist;
  // 記錄與查看修改：翻譯模式在譯文框，驗證模式在修改框
  const tgtHist = showHist && !verify;
  const modHist = showHist && verify;

  // 翻譯記憶：100% 相符且譯文框空著時灰字顯示，按 Tab 變成譯文（或設定成自動套用）；有內容時提示有類似句子
  const tmList = useTmMatches();
  const exact = tgtEditable ? exactMatch(tmList) : undefined;
  const ghost = exact && !cur.tgt && !tgtHist ? matchText(exact).text : '';
  // Ctrl+1～9：翻譯模式套用到譯文框，驗證模式套用到修改框
  const tmRef = useRef({ list: tmList, ok: (tgtEditable || verify) && !showHist });
  tmRef.current = { list: tmList, ok: (tgtEditable || verify) && !showHist };
  const tmAuto = useStore((st) => st.tmAuto);
  useEffect(() => {
    if (!tmAuto || !exact || cur.tgt || !tgtEditable) return;
    applyMatch(exact);
  }, [cur.uid, exact?.row.id, tmAuto]);
  // Ctrl+1、Ctrl+2…：把原文裡第幾個參數標籤放進輸入框（字典是 Alt+數字）
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey || !/^Digit[1-9]$/.test(ev.code)) return;
      if (shortcutsBlocked(ev.key)) return;
      ev.preventDefault();
      const t = tagRef.current[Number(ev.code.slice(5)) - 1];
      if (t) insertTerm(t.text);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const tmLoaded = useTm((t) => t.loaded);
  // 已經跟某一條記憶（套用後的樣子）一模一樣就不提示
  const tmHint = tmLoaded && tgtEditable && !!cur.tgt && tmList.length > 0 && !tmList.some((m) => matchText(m).text.trim() === cur.tgt.trim());

  // 驗證修改：每組修改在譯文框和修改框的位置。翻譯模式打開驗證過的條目時也顯示，讓譯者處理
  const edits = verify || mode === 'translate' ? editsOf(cur) : NO_EDITS;
  const showEdits = verify || edits.length > 0;
  // 各模式顯示哪些輸入框（右鍵切換）：沒記的照預設，修改框有修改或驗證模式才出現
  const boxes = useStore((st) => st.workBoxes[st.mode]);
  const showSrc = boxes?.src ?? true;
  const showTgt = boxes?.tgt ?? true;
  const showMod = boxes?.mod ?? showEdits;
  const anyBox = showSrc || showTgt || showMod;
  // 長內容（公告、社群文字等）：原文在左，譯文（和修改）在右；按住看舊原文時不跟著變
  const manyLines = Math.max(srcShown.split('\n').length, (cur.upd?.src ?? '').split('\n').length) > WIDE_BREAKS;
  // 右鍵選單可以固定成上下或左右
  const layout = useStore((st) => st.workLayout);
  const beside = layout === 'row' || (layout === 'auto' && manyLines);
  const wide = beside && showSrc && (showTgt || showMod);
  // 左右排列時原文佔的比例（拖過就記住）；工作欄變寬變窄時照比例縮放
  const split = useStore((st) => st.workSplit);
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState(0);
  const colW = Math.max(1, rowW - COL_GAP);
  const rightMin = showMod ? COL_MIN_MOD : COL_MIN;
  const rightMax = Math.max(rightMin, colW - COL_MIN);
  // 最下面看得到的框：發話者、ID 顯示在它的標題旁；問題提示也放這裡
  const bottom = showMod ? 'mod' : showTgt ? 'tgt' : showSrc ? 'src' : null;
  const spans = useMemo(() => spansOf(edits), [edits]);
  const modText = useMemo(() => compose(cur.tgt, edits), [cur.tgt, edits]);
  // 修改框裡的參數標籤（技能檔案）
  const modTags = useMemo(() => (skillTags && verify ? tagSpans(modText) : NO_TAGS), [skillTags, verify, modText]);
  const modKeys = useMemo(() => tagKeysOf(tags, modTags), [tags, modTags]);
  const [modEl, setModEl] = useState<HTMLTextAreaElement | null>(null);
  // 滑鼠停在哪一組上、正在編輯哪一組（用這組在譯文的起點認）
  const [vHover, setVHover] = useState<number | null>(null);
  const [vActive, setVActive] = useState<string | null>(null);
  const [vMenu, setVMenu] = useState<{ x: number; y: number; i: number } | null>(null);
  const dirty = useRef(false);

  // 原文更新：平常顯示新原文（改過的地方畫底線），按住按鈕或快捷鍵（預設 Ctrl+Shift+D）才看舊原文；按「套用新原文」才真的換掉
  const newSrc = cur.upd?.src;
  const [btnPeek, setSrcPeek] = useState(false);
  const keyPeek = useStore((st) => st.srcPeek);
  const srcPeek = btnPeek || keyPeek;
  useEffect(() => { setSrcPeek(false); }, [cur.uid]);
  const showNewSrc = newSrc !== undefined && !srcPeek;
  const srcDiffRanges = useMemo<MarkRange[]>(
    () => (showNewSrc ? srcDiff(cur.src, newSrc!).map((r) => ({ ...r, kind: 'edit' as const })) : []),
    [showNewSrc, cur.src, newSrc],
  );

  // 框的高度跟內容走：量出每個框放下全部內容要多高
  const sectionRef = useRef<HTMLElement>(null);
  const [boxH, setBoxH] = useState({ src: 42, tgt: 42, mod: 42 });
  const [actualH, setActualH] = useState(height);
  const [oneLine, setOneLine] = useState(42);
  const [blockMin, setBlockMin] = useState<Record<string, number>>({});
  const [minPanel, setMinPanel] = useState(14 * 2 + 40);
  const [widthVer, bump] = useState(0);
  const fonts = useStore((st) => st.fonts);
  useLayoutEffect(() => {
    // 只量內容、寬度或字體有變的框：每次都量會強制整頁重新排版，打字會卡
    const layoutKey = widthVer + '|' + JSON.stringify(fonts) + '|' + (wide ? split : '') + '|';
    const m = (ta: HTMLTextAreaElement | null) => {
      if (!ta) return 42;
      const key = layoutKey + ta.style.padding + '|' + ta.value;
      const known = measured.get(ta);
      if (known && known.key === key) return known.h;
      const prev = ta.style.height;
      ta.style.height = '0px';
      const cs = getComputedStyle(ta);
      const h = ta.scrollHeight + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      ta.style.height = prev;
      measured.set(ta, { key, h: Math.ceil(h) });
      return Math.ceil(h);
    };
    const next = { src: m(srcEl), tgt: m(tgtEl), mod: m(modEl) };
    const ta = srcEl ?? tgtEl ?? modEl;
    if (ta) {
      const cs = getComputedStyle(ta);
      const one = Math.ceil(parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth));
      if (one && one !== oneLine) setOneLine(one);
    }
    setBoxH((o) => (o.src === next.src && o.tgt === next.tgt && o.mod === next.mod ? o : next));
    const rw = rowRef.current?.clientWidth;
    if (rw && rw !== rowW) setRowW(rw);
    const sec = sectionRef.current;
    const h = sec?.offsetHeight;
    if (h && h !== actualH) setActualH(h);
    // 每個框區塊最矮＝標題這些固定的部分＋框只剩一行；工作欄最矮＝全部加起來＋上下的空白、最下排
    if (sec) {
      const mins: Record<string, number> = {};
      let total = 14 * 2 + 40;
      const blocks = sec.querySelectorAll<HTMLElement>('[data-block]');
      blocks.forEach((b) => {
        // 區塊被擠扁時本身的高度不準：用標題列這些子元素的高度（含邊距、間距）加上框最矮的高度
        const kids = [...b.children] as HTMLElement[];
        let m = 6 * (kids.length - 1);
        for (const c of kids) {
          if (c.dataset.box) { m += Number(c.dataset.box); continue; }
          const cs = getComputedStyle(c);
          m += c.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
        }
        mins[b.dataset.block!] = Math.ceil(m);
      });
      // 左右排列：看比較高的那一邊
      const stack = (ks: string[]) => { const hs = ks.flatMap((k) => (k in mins ? [mins[k]] : [])); return hs.reduce((a, b) => a + b, 0) + 6 * Math.max(0, hs.length - 1); };
      if (blocks.length) total += 10 + (wide ? Math.max(stack(['src']), stack(['tgt', 'mod'])) : stack(['src', 'tgt', 'mod']));
      setBlockMin((o) => (JSON.stringify(o) === JSON.stringify(mins) ? o : mins));
      if (total !== minPanel) setMinPanel(total);
    }
  });
  // 寬度變了（換行跟著變）就重新量
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; bump((n) => n + 1); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 內容少時多出來的空間給哪個框：驗證模式給修改框，原文修正模式給原文框，其他給譯文框
  const growPref: keyof typeof boxH = mode === 'verify' ? 'mod' : mode === 'source' ? 'src' : 'tgt';
  // 那個框隱藏時，給看得到的框（譯文、修改、原文的順序）
  const growKey: keyof typeof boxH = { src: showSrc, tgt: showTgt, mod: showMod }[growPref] ? growPref : showTgt ? 'tgt' : showMod ? 'mod' : 'src';
  // 左右排列時原文自己一邊，多出來的空間左右兩邊各有一個框拿
  const grows = (k: keyof typeof boxH) => (wide ? k === 'src' || k === (growKey !== 'src' ? growKey : showTgt ? 'tgt' : 'mod') : k === growKey);
  // 原文框右邊有原文更新的兩個按鈕時，框至少要放得下它們
  const srcButtons = (cur.upd?.src !== undefined ? 1 : 0) + (cur.upd?.removed || cur.upd?.src !== undefined ? (mode === 'view' ? 0 : 1) : 0);
  const srcToolH = srcButtons ? 14 + srcButtons * 26 : 0;
  // 框最矮一行；框右上角有按鈕（記錄、歷史譯文）時至少放得下兩顆按鈕
  const boxMin = (k: keyof typeof boxH) => (k === 'src' && wide ? Math.max(SIDE_TOOLS, srcToolH, oneLine) : k === 'src' && srcToolH ? Math.max(srcToolH, oneLine) : (k === 'tgt' && !verify) || (k === 'mod' && verify) ? Math.max(66, oneLine) : oneLine);
  const boxProps = (k: keyof typeof boxH) => {
    const h = Math.max(boxH[k], boxMin(k));
    return { 'data-box': boxMin(k), style: { position: 'relative', display: 'flex', flex: `${grows(k) ? 1 : 0} 1 ${h}px`, minHeight: boxMin(k) } as React.CSSProperties };
  };
  // 每個框區塊：空間不夠時原文框先縮，主要的框（多出來的空間給它的那個）最後縮；最矮到框剩一行
  const blockStyle = (k: keyof typeof boxH): React.CSSProperties => ({
    display: 'flex', flexDirection: 'column', gap: 6, minHeight: blockMin[k] ?? 0,
    ...(wide && k === 'src' ? { flex: `${split} 1 0px`, minWidth: COL_MIN } : { flex: `${grows(k) ? 1 : 0} ${grows(k) ? 1 : k === 'src' ? 100 : 10} auto` }),
  });
  // 工作欄高度：自動調整＝框跟內容一樣高（最高到 maxH）；固定欄高＝使用者定的高度，換條目不變，放不下的框出現捲動條
  const fixed = useStore((st) => st.workFit === 'fixed');
  const fixedH = Math.min(maxH, Math.max(minPanel, height));
  // 隱藏框時固定欄高少掉那個框隱藏前的高度（按右鍵關掉的那一刻量），再打開時加回去；不知道時當作標題加一行高的框
  const HIDDEN_BLOCK = 36 + 42;
  const blockH = useRef<Partial<Record<Mode, { src?: number; tgt?: number; mod?: number }>>>({});
  const srcBlockRef = useRef<HTMLDivElement>(null);
  const tgtBlockRef = useRef<HTMLDivElement>(null);
  const modBlockRef = useRef<HTMLDivElement>(null);
  // 手動拉工作欄：自動切成固定欄高
  const onDrag = (v: number) => s.set({ workFit: 'fixed', workH: v });
  // 工作欄空白處右鍵：切換顯示原文、譯文、修改框（各模式分開記住）
  const [boxMenu, setBoxMenu] = useState<{ x: number; y: number } | null>(null);
  const toggleBox = (k: 'src' | 'tgt' | 'mod') => {
    const cur0 = { src: showSrc, tgt: showTgt, mod: showMod };
    // 固定欄高：關掉前記下它現在的高度（含框之間的間距），工作欄就剛好縮掉這麼多；打開時加回去
    const el = { src: srcBlockRef, tgt: tgtBlockRef, mod: modBlockRef }[k].current;
    let gaps = 0;
    if (k === 'src') gaps = showTgt || showMod ? 12 : 0; else if (k === 'tgt') gaps = showSrc ? 6 : showMod ? 12 : 0; else gaps = showSrc || showTgt ? 6 : 0;
    if (el && cur0[k] && !wide) blockH.current[mode] = { ...blockH.current[mode], [k]: el.offsetHeight + gaps };
    // 左右排列（切換前或切換後）：少一個框或多一個框，高度不用變
    const next = { ...cur0, [k]: !cur0[k] };
    const delta = wide || (beside && next.src && (next.tgt || next.mod)) ? 0 : blockH.current[mode]?.[k] ?? HIDDEN_BLOCK;
    const all = useStore.getState().workBoxes;
    s.set({
      workBoxes: { ...all, [mode]: { ...(all[mode] ?? {}), [k]: !cur0[k] } },
      ...(fixed ? { workH: Math.max(0, fixedH + (cur0[k] ? -delta : delta)) } : {}),
    });
  };
  const onPanelMenu = (ev: React.MouseEvent) => {
    if ((ev.target as HTMLElement).closest('textarea, button, input, [role=menu]')) return;
    ev.preventDefault();
    setBoxMenu({ x: ev.clientX, y: ev.clientY });
  };
  // 另一個框隱藏時：滑鼠移到修改上，字的上方顯示另一框對應的內容
  const [peekTip, setPeekTip] = useState<{ x: number; y: number; text: string } | null>(null);
  useEffect(() => setPeekTip(null), [mode, cur, showSrc, showTgt, showMod]);

  // 標記並下一條：各模式分別記住選的標記
  const exclude = STAMP_EXCLUDE[mode];
  const stamp = currentStamp(s);
  // 懸停提示：只顯示快捷鍵本身
  const keyTip = (a: ActionId, ctx: 'input' | 'list' = 'input') => keyOf(s.shortcuts, ctx, a) || undefined;
  const stampLabel = tx('work.007', { v1: markName(customs, stamp) });

  const press = useRef<{ t: number } | null>(null);

  // 復原：輸入框裡逐字撤回；離開輸入框時，這段編輯在條目欄算一步
  const editFocus = () => s.beginEdit();
  const editBlur = (ev: React.FocusEvent<HTMLTextAreaElement>) => {
    s.endEdit();
    // 清掉輸入框自己的撤回紀錄：離開再回來後，Ctrl+Z 不會撤回上一段編輯
    const ta = ev.currentTarget, v = ta.value;
    ta.value = '';
    ta.value = v;
  };
  // 在輸入框裡換到別條（例如 Alt+↓）：前一條的編輯先結束，新的一條重新開始
  const editUid = useRef(cur.uid);
  useEffect(() => {
    if (editUid.current === cur.uid) return;
    editUid.current = cur.uid;
    const a = document.activeElement;
    if (a && (a.id === 'verso-target' || a.id === 'verso-source' || a.id === 'verso-edit')) { s.endEdit(); s.beginEdit(); }
    dirty.current = false; verifySession.dirty = false; verifySession.undoToSheet = false;
    setVActive(null); setVHover(null); setVMenu(null);
  }, [cur.uid]);

  /** 確定修改框裡這次的修改：高亮消失，Ctrl+Z 改成撤回整次修改 */
  const commitEdit = () => {
    if (!dirty.current) return;
    dirty.current = false; verifySession.dirty = false;
    setVActive(null);
    s.endEdit();
    const ta = modEl;
    if (ta && document.activeElement === ta) {
      s.beginEdit();
      // 清掉輸入框自己的撤回紀錄
      const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
      ta.value = ''; ta.value = v; ta.setSelectionRange(a, b);
    }
  };
  verifySession.commit = commitEdit;
  const modBlur = (ev: React.FocusEvent<HTMLTextAreaElement>) => {
    dirty.current = false; verifySession.dirty = false;
    setVActive(null);
    editBlur(ev);
  };
  useEffect(() => () => { verifySession.dirty = false; verifySession.commit = () => {}; }, []);

  /** 修改框的內容變了：算出改到哪一組 */
  const onModValue = (value: string, caret: number) => {
    const e = currentOf(useStore.getState()).entry;
    if (!e) return;
    const ed = editsOf(e);
    const old = compose(e.tgt, ed);
    // 一次改了一大段（貼上整句、選取一段後打字或刪掉）：整句以詞為單位重新比對，只有真的不一樣的詞是修改；
    // 平常一個字一個字打或刪，照原本的方式併進正在改的那一組
    let p = 0;
    while (p < old.length && p < value.length && old[p] === value[p]) p++;
    let q = 0;
    while (q < old.length - p && q < value.length - p && old[old.length - 1 - q] === value[value.length - 1 - q]) q++;
    const big = old.length - p - q > 1 || value.length - p - q > 1;
    const r = big ? { edits: wordEdits(e.tgt, value), active: '' } : applyChange(e.tgt, ed, old, value, caret);
    // 譯文和修改會一起存進同一格：超過 Excel 一格的上限就不收這次輸入
    if (r.edits.length && !entryFits({ ...e, ver: { ...e.ver, base: e.tgt, edits: r.edits } })) { showToast(tx('work.tooLong')); return; }
    dirty.current = true; verifySession.dirty = true;
    setVActive(r.active || null);
    s.setVerify(r.edits);
  };

  /** 重新編輯某一組：游標放進修改框，選取這組修改後的內容 */
  const editGroup = (i: number) => {
    const sp = spans[i];
    if (!sp || !modEl) return;
    modEl.focus();
    modEl.setSelectionRange(sp.ms, sp.me);
    setVActive(sp.id);
  };
  /**
   * 套用、忽略、全部套用這類一次完成的動作：自己算一步，不併進正在輸入的那段編輯。
   * 之後在譯文框按 Ctrl+Z 會撤回這一步（直到再打字為止）。
   */
  const asStep = (fn: () => void) => {
    commitEdit();
    const a = document.activeElement as HTMLTextAreaElement | null;
    const inWork = !!a && (a.id === 'verso-target' || a.id === 'verso-edit');
    s.endEdit();
    fn();
    if (inWork) {
      s.beginEdit();
      const v = a.value; a.value = ''; a.value = v;
    }
    verifySession.undoToSheet = true;
  };
  const applyGroup = (i: number) => {
    const sp = spans[i];
    if (!sp) return;
    asStep(() => { const r = applyOne(cur.tgt, edits, sp.id); s.setVerify(r.edits, r.tgt); });
  };
  /** 驗證模式「使用此內容」：把記錄的內容當成修改套進修改框 */
  const useSlotAsEdit = () => {
    const t = texts[slot];
    if (t === undefined) return;
    asStep(() => { const r = applyChange(cur.tgt, edits, modText, t); s.setVerify(r.edits); });
    s.set({ viewOn: false, peek: false });
  };
  const removeGroup = (i: number) => { const sp = spans[i]; if (sp) asStep(() => s.setVerify(removeOne(edits, sp.id))); };

  // 滑鼠移到任一框的修改上：兩邊對應的部分一起高亮
  const vFrame = useRef(0);
  const onVMove = (ev: React.MouseEvent<HTMLTextAreaElement>) => {
    if (!spans.length) return;
    const { clientX, clientY } = ev;
    const box = ev.currentTarget.parentElement;
    if (vFrame.current) return;
    const inMod = ev.currentTarget.id === 'verso-edit';
    vFrame.current = requestAnimationFrame(() => {
      vFrame.current = 0;
      const m = markUnder(box, 'mark.tm-edit, mark.tm-gap', clientX, clientY);
      const i = m ? Number(m.dataset.ref) : null;
      setVHover((h) => (h === i ? h : i));
      // 另一框沒顯示：譯文框上看修改後的內容，修改框上看原本的譯文
      const sp = i !== null ? spans[i] : undefined;
      const other = inMod ? !showTgt : !showMod;
      if (!m || !sp || !other) { setPeekTip((t) => (t ? null : t)); return; }
      const r = m.getBoundingClientRect();
      const text = (inMod ? cur.tgt.slice(sp.s, sp.e) : sp.t) || tx('cloud.empty');
      setPeekTip((t) => (t && t.text === text && t.x === r.left && t.y === r.top ? t : { x: r.left, y: r.top - 2, text }));
    });
  };
  const onVLeave = () => { cancelAnimationFrame(vFrame.current); vFrame.current = 0; setVHover(null); setPeekTip(null); };
  // 驗證模式：點譯文框裡的修改到修改框重新編輯；點修改框裡的修改，游標照常放，這組高亮
  // 翻譯模式：點任一框的修改就套用
  const onTgtDown = (ev: React.MouseEvent) => {
    if (!showEdits || ev.button !== 0 || vHover === null) return;
    ev.preventDefault();
    if (verify) editGroup(vHover);
    else { applyGroup(vHover); setVHover(null); }
  };
  const onModDown = (ev: React.MouseEvent) => {
    // 點修改框的別處：先確定剛才的修改（高亮消失，只留底線）
    if (ev.button === 0 && verify) commitEdit();
    if (ev.button !== 0 || vHover === null || !spans[vHover]) return;
    if (!verify) { ev.preventDefault(); applyGroup(vHover); setVHover(null); return; }
    setVActive(spans[vHover].id);
  };
  const onVMenu = (ev: React.MouseEvent) => {
    if (!showEdits || vHover === null) return;
    ev.preventDefault();
    commitEdit();
    setVMenu({ x: ev.clientX, y: ev.clientY, i: vHover });
  };
  const isOn = (i: number) => vHover === i || (vActive !== null && spans[i].id === vActive);
  const tgtEditRanges: MarkRange[] = spans.map((sp, i) => ({ start: sp.s, end: sp.e, kind: 'edit', ref: i, on: isOn(i) }));
  const modRanges: MarkRange[] = spans.map((sp, i) => ({ start: sp.ms, end: sp.me, kind: 'edit', ref: i, on: isOn(i) }));

  const onTarget = (v: string) => {
    if (!tgtEditable || showHist) return;
    // 收起的條目串：改的是整串的譯文
    if (chainView) { useStore.getState().editChainTgt(v); return; }
    // 改到修改的部分：那組修改算處理過了（顯示時自動移除，在輸入框 Ctrl+Z 改回來就又出現）
    verifySession.undoToSheet = false;
    // 存檔時譯文會跳脫特殊寫法、和驗證修改一起算長度：超過 Excel 一格的上限就不收這次輸入
    const e = currentOf(useStore.getState()).entry;
    if (e && !entryFits({ ...e, tgt: v })) { showToast(tx('work.tooLong')); return; }
    s.updateEntry({ tgt: v });
  };

  // 問題的位置：只標畫面上正在顯示的問題
  const issueRanges = useMemo<MarkRange[]>(
    // 有修改框時檢查的是修改框的內容，問題也標在修改框
    () => (issues.length ? locateIssues(showEdits ? modText : cur.tgt, new Set(issues.map((x) => x.check))).map((r) => ({ ...r, kind: 'issue' as const })) : []),
    [issues, cur.tgt, modText, showEdits],
  );

  /**
   * 把譯名放進譯文框的游標位置；有框選文字就取代。
   * 用瀏覽器的插入文字指令，輸入框裡按 Ctrl+Z 可以撤回。
   */
  const insertTerm = (en: string, slots: { start: number; end: number }[] = []) => {
    const { tgtEl: ta, onTarget: put, ok } = altRef.current;
    fillRef.current = null;
    if (!ta || !ok) return;
    const a = ta.selectionStart, b = ta.selectionEnd;
    ta.focus();
    ta.setSelectionRange(a, b);
    // 高級詞條：插入後選起第一個要自己填的位置，Tab 跳下一個
    const after = () => {
      if (!slots.length) return;
      fillRef.current = { slots: slots.map((x) => ({ start: a + x.start, end: a + x.end })), k: 0, len: ta.value.length };
      ta.setSelectionRange(a + slots[0].start, a + slots[0].end);
    };
    if (document.execCommand('insertText', false, en)) { after(); return; }
    put(ta.value.slice(0, a) + en + ta.value.slice(b), a + en.length);
    requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = a + en.length; after(); });
  };
  /** 高級詞條插入後還沒填完的位置（Tab 跳下一個）；len 是選到目前這格時譯文框的長度（算後面的位置位移多少） */
  const fillRef = useRef<{ slots: { start: number; end: number }[]; k: number; len: number } | null>(null);
  useEffect(() => { fillRef.current = null; }, [cur.uid]);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const f = fillRef.current, ta = altRef.current.tgtEl;
      if (!f || ev.key !== 'Tab' || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey || document.activeElement !== ta || !ta) return;
      ev.preventDefault();
      ev.stopPropagation();
      const shift = ta.value.length - f.len;
      const k = f.k + 1;
      if (k >= f.slots.length) { fillRef.current = null; return; }
      const next = { start: f.slots[k].start + shift, end: f.slots[k].end + shift };
      f.slots = f.slots.map((x, j) => (j >= k ? { start: x.start + shift, end: x.end + shift } : x));
      f.k = k; f.len = ta.value.length;
      ta.setSelectionRange(next.start, next.end);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  /** 插入命中詞的譯名：高級詞條照方框規則組出譯文 */
  const insertHit = (hit: (typeof hits)[number], span: number) => {
    const r = altRef.current.hitText(hit, span, hit.term);
    insertTerm(r.text, r.slots);
  };
  /** 點命中詞會插入的譯文（提示框顯示的也是這個）；高級詞條照方框規則組出譯文 */
  function hitText(hit: (typeof hits)[number], span: number, g: (typeof hits)[number]['term']): { text: string; slots: { start: number; end: number }[] } {
    if (!hit.skip) return { text: termText(hit, span, g), slots: [] };
    const m = hit.skip[matchIndex(hit.skip, span)];
    const ta = verify ? modEl : tgtEl;
    const selected = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    return skipInsert(g.en, srcShown, m, selected, activeTerms, currentProjectOf(useStore.getState()), g.term);
  }

  // Ctrl+數字用：目前原文裡的參數標籤
  const tagRef = useRef(allTags);
  tagRef.current = allTags;

  // 滑鼠在原文框上移動：找出底下是哪個命中詞
  const moveFrame = useRef(0);
  const onSrcMove = (ev: React.MouseEvent) => {
    if (!hits.length && !tags.length) return;
    const { clientX, clientY } = ev;
    if (moveFrame.current) return;
    moveFrame.current = requestAnimationFrame(() => {
      moveFrame.current = 0;
      findHover(clientX, clientY);
    });
  };
  const findHover = (clientX: number, clientY: number) => {
    const ev = { clientX, clientY };
    const box = srcEl?.parentElement;
    let found: { hit: number; span: number } | null = null;
    box?.querySelectorAll<HTMLElement>('mark.tm-hit').forEach((m) => {
      if (found) return;
      for (const r of Array.from(m.getClientRects())) {
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
          const ref = Number(m.dataset.ref);
          found = { hit: Math.floor(ref / 1000), span: ref % 1000 };
          break;
        }
      }
    });
    const f = found as { hit: number; span: number } | null;
    // 同一個詞上移動：只更新提示框位置；離開命中詞時才清掉
    setHover((h) => (!f ? (h ? null : h) : { ...f, x: ev.clientX, y: ev.clientY }));
  };
  /**
   * 要插入的譯名：詞條裡有參數標籤時（技能的詞條存的是拿掉數字的標籤），換成原文命中那一段裡的實際標籤，
   * 例如詞條「造成{#}傷害 → Deals {#} damage」、原文命中「造成{12#}傷害」→ 插入「Deals {12#} damage」
   */
  function termText(hit: (typeof hits)[number], span: number, g = hit.term): string {
    const sp = hit.spans[span] ?? hit.spans[0];
    const piece = sp ? srcShown.slice(sp.start, sp.end) : '';
    return /\d/.test(piece) && tagSpans(piece).length ? fillTemplate(g.en, piece, { src: g.term, tgt: g.en }) : g.en;
  }
  // 點命中詞：和快捷鍵一樣插入譯名（譯文框不能編輯時照一般的點擊）
  const onSrcDown = (ev: React.MouseEvent) => {
    if (ev.button !== 0 || !hover || !altRef.current.ok) return;
    // 點標籤：把標籤插進輸入框
    if (hover.hit >= TAG_REF) {
      const t = tags[hover.hit - TAG_REF];
      if (!t) return;
      ev.preventDefault();
      insertTerm(t.text);
      return;
    }
    const hit = hits[hover.hit];
    if (!hit) return;
    ev.preventDefault();
    insertHit(hit, hover.span);
  };
  useEffect(() => { setHover(null); }, [cur.uid]);

  // Alt+1、Alt+2…：把原文第幾個命中詞的譯名放進譯文框；有框選文字就取代
  const putText = (v: string, caret: number) => (verify ? onModValue(v, caret) : onTarget(v));
  const altRef = useRef({ hits, tgtEl: verify ? modEl : tgtEl, onTarget: putText, ok: canInsert, insertHit, hitText });
  altRef.current = { hits, tgtEl: verify ? modEl : tgtEl, onTarget: putText, ok: canInsert, insertHit, hitText };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || !/^Digit[1-9]$/.test(ev.code)) return;
      if (shortcutsBlocked(ev.key)) return;
      const hit = altRef.current.hits[Number(ev.code.slice(5)) - 1];
      ev.preventDefault();
      if (hit) altRef.current.insertHit(hit, 0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 整段貼上（貼上的內容取代全部譯文）時，先記下貼上前的譯文
  const onPaste = (ev: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!tgtEditable || showHist) return;
    const ta = ev.currentTarget;
    const txt = ev.clipboardData.getData('text');
    const whole = ta.selectionStart === 0 && ta.selectionEnd === ta.value.length;
    if (whole && txt && cur.tgt && txt !== cur.tgt) s.record(cur.tgt);
  };

  const issueNote = issues.length > 0 && (
    <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: fz(11.5), color: 'var(--warntx)' }}>
      <IconWarn size={12} sw={2.2} style={{ flexShrink: 0 }} />
      <span title={issueText} style={{ minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{issueText}</span>
      <button type="button" className="ib" onClick={() => s.skipCheck()} style={smallBtn}>{tx('work.008')}</button>
    </span>
  );

  const viewTip = viewOn ? tx('work.009') : texts.length ? tx('work.010') : tx('work.011');
  const who = (
    <span style={{ display: 'flex', gap: 10, minWidth: 0, whiteSpace: 'nowrap', color: 'var(--text)' }}>
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{cur.speaker}</span>{cur.id && <span className="mono">#{cur.id}</span>}
    </span>
  );

  /** 記錄、查看修改的按鈕與記錄槽位：翻譯模式放在譯文框，驗證模式放在修改框 */
  const histUI = (
    <>
            <div role="toolbar" aria-label={tx('work.012')} aria-orientation="vertical" style={{ position: 'absolute', right: 6, top: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <button type="button" className="hb tip" data-tip={[tx('work.013'), keyTip('record')].filter(Boolean).join('  ')} aria-label={tx('work.013')} disabled={!(tgtEditable || verify) || showHist}
                onClick={() => s.record(verify ? modText : undefined)}>
                <IconFeather size={14} />
              </button>
              <button type="button" className="hb tip" data-tip={viewTip} aria-label={tx('work.014')} aria-pressed={viewOn} disabled={!texts.length}
                style={{ color: viewOn ? 'var(--accent2)' : 'var(--mute)', background: viewOn ? 'var(--acc-soft)' : 'transparent' }}
                onPointerDown={(ev) => {
                  if (!texts.length) return;
                  try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* 無法捕捉時照常運作 */ }
                  press.current = { t: Date.now() };
                  s.set({ peek: true });
                }}
                onPointerUp={() => {
                  if (!press.current) return;
                  const long = Date.now() - press.current.t >= 300;
                  press.current = null;
                  // 短按切換查看狀態，長按放開就回到目前譯文
                  s.set(long ? { peek: false } : { peek: false, viewOn: !viewOn });
                }}
                onPointerLeave={() => { if (press.current) { press.current = null; s.set({ peek: false }); } }}
                onClick={(ev) => { if (ev.detail === 0 && texts.length) s.set({ viewOn: !viewOn }); }}>
                <IconEye size={14} sw={2.2} />
              </button>
              {viewOn && (tgtEditable || verify) && (
                <button type="button" className="hb tip" data-tip={tx('work.015')} aria-label={tx('work.015')} style={{ color: 'var(--accent2)' }}
                  onClick={() => (verify ? useSlotAsEdit() : s.useShownSlot())}>
                  <IconUse size={14} sw={2.2} />
                </button>
              )}
            </div>

            {showHist && (
              <div style={{ position: 'absolute', left: 8, bottom: 7, display: 'flex', alignItems: 'center', gap: 6, padding: '3px 4px 3px 8px', background: 'var(--pop)', border: '1px solid var(--line4)', borderRadius: 7 }}>
                <span style={{ fontSize: fz(11), color: 'var(--text2)' }}>{tx('work.013')}</span>
                <div role="radiogroup" aria-label={tx('work.016')} style={{ display: 'flex', gap: 3 }}>
                  {texts.map((_, i) => {
                    const on = i === slot;
                    return (
                      <button key={i} type="button" className="slot mono" role="radio" aria-checked={on} aria-label={tx('work.017', { v1: i + 1 })}
                        onClick={() => s.pickSlot(i)}
                        style={{
                          width: 22, height: 22, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5,
                          fontSize: fz(11), fontWeight: 500, background: on ? 'var(--primary)' : 'var(--chip)', color: on ? '#ffffff' : 'var(--text2)',
                          border: `1px solid ${on ? 'var(--primary)' : 'var(--line4)'}`,
                        }}>{i + 1}</button>
                    );
                  })}
                </div>
              </div>
            )}
    </>
  );

  return (
    <>
    {anyBox ? <Splitter dir="h" label={tx('work.005')} value={actualH} min={minPanel} max={maxH} onChange={onDrag} /> : <div style={{ height: 12, flexShrink: 0 }} />}
    <section ref={sectionRef} aria-label={tx('work.006')} onContextMenu={onPanelMenu} style={{
      position: 'relative', ...(fixed && anyBox ? { height: fixedH } : {}), minHeight: Math.min(minPanel, maxH), maxHeight: maxH, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 10, padding: anyBox ? '14px 16px' : '14px 40px 14px 16px', boxSizing: 'border-box',
      background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10,
    }}>
      {/* 收起工作欄（跟收起檔案欄、右側欄一樣） */}
      <button type="button" className="ib" aria-label={tx('work.hide')} title={tx('work.hide')} onClick={() => s.set({ hideWork: true })}
        style={{ position: 'absolute', top: anyBox ? 6 : 'calc(50% - 10px)', right: 8, width: 26, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--mute)', zIndex: 2 }}>
        <IconChevD size={12} sw={2.4} />
      </button>
      {anyBox && <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', gap: 12 }}>
        <div ref={rowRef} style={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: wide ? 'row' : 'column', gap: wide ? 0 : 6 }}>
          {showSrc && <div ref={srcBlockRef} data-block="src" style={blockStyle('src')}>
          <div style={labelRow}>
            <span style={titleSide}>
              <label htmlFor="verso-source" className="sec-label">{tx('work.018')}</label>
              {bottom === 'src' && who}
              {srcEditable && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: fz(11), color: 'var(--warntx)', padding: '1px 7px', borderRadius: 9, background: 'rgba(240,165,74,0.12)' }}>
                  <IconPen size={10} sw={2.6} />{tx('work.019')}
                </span>
              )}
              {bottom === 'src' && issueNote}
              {cur.upd && (
                <span style={{ fontSize: fz(11), color: 'var(--accent2)', padding: '1px 7px', borderRadius: 9, background: 'var(--acc-soft)' }}>
                  {cur.upd.removed ? tx('work.020') : cur.upd.applied ? tx('work.021') : showNewSrc ? tx('work.022') : tx('work.023')}
                </span>
              )}
            </span>
            <span style={{ ...meta, flexShrink: 0 }}><span>{tx('work.024', { n: (showNewSrc ? newSrc! : cur.src).length })}</span></span>
          </div>
          <div {...boxProps('src')}>
          <textarea maxLength={MAX_CELL_CHARS} id="verso-source" ref={setSrcEl} value={showNewSrc ? newSrc : srcShown} readOnly={!srcEditable || showNewSrc || !!chainView} onFocus={editFocus} onBlur={editBlur}
            onMouseMove={onSrcMove} onMouseLeave={() => { cancelAnimationFrame(moveFrame.current); moveFrame.current = 0; setHover(null); }} onMouseDown={onSrcDown}
            onChange={(ev) => srcEditable && s.updateEntry({ src: ev.target.value })} onSelect={(ev) => notePick(cur.uid, 'src', ev.currentTarget)}
            style={{
              flexGrow: 1, minHeight: 0, resize: 'none', boxSizing: 'border-box', padding: srcButtons > 0 ? '10px 44px 10px 12px' : '10px 12px',
              cursor: hover && canInsert ? 'pointer' : undefined,
              background: srcEditable ? 'var(--bg0)' : 'var(--bgdeep)',
              border: `1px ${showNewSrc ? 'dashed' : 'solid'} ${showNewSrc ? 'var(--accent)' : srcEditable ? 'rgba(240,165,74,0.55)' : 'var(--line)'}`,
              borderRadius: 8, fontSize: 'var(--fs-src)', fontFamily: 'var(--font-src)', lineHeight: 1.6, color: 'var(--text)',
            }} />
            {/* 命中字典的詞標色 */}
            <TextMarks target={srcEl} text={showNewSrc ? newSrc! : srcShown} ranges={sctx
              ? [...(!srcEditable || showNewSrc ? searchMarks('src', showNewSrc ? newSrc! : srcShown) : []), ...pickMark('src', srcShown)]
              : showNewSrc ? srcDiffRanges : newSrc !== undefined ? [] : [...hitRanges, ...pickMark('src', srcShown)]} />
            {srcButtons > 0 && (
              <div role="toolbar" aria-label={tx('work.025')} aria-orientation="vertical" style={{ position: 'absolute', right: 6, top: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
                {newSrc !== undefined && <button type="button" className="hb tip" data-tip={tx('work.026')} aria-label={tx('work.026')} aria-pressed={srcPeek}
                  style={{ color: srcPeek ? 'var(--accent2)' : 'var(--mute)', background: srcPeek ? 'var(--acc-soft)' : 'transparent' }}
                  onPointerDown={(ev) => {
                    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* 無法捕捉時照常運作 */ }
                    setSrcPeek(true);
                  }}
                  onPointerUp={() => setSrcPeek(false)}
                  onPointerCancel={() => setSrcPeek(false)}>
                  <IconEye size={14} sw={2.2} />
                </button>}
                {mode !== 'view' && (
                  <button type="button" className="hb tip" data-tip={cur.upd?.removed ? tx('work.027') : tx('work.028')} aria-label={tx('work.028')} style={{ color: 'var(--accent2)' }}
                    onClick={() => { s.applyNewSource(); setSrcPeek(false); }}>
                    <IconUse size={14} sw={2.2} />
                  </button>
                )}
              </div>
            )}
            {hover && hits[hover.hit] && (
              <div className="hit-tip" style={{ left: hover.x, top: hover.y - 2 }}>{[...new Set(hits[hover.hit].terms.map((t) => hitText(hits[hover.hit], hover.span, t).text))].join(' / ')}</div>
            )}
            {hover && hover.hit >= TAG_REF && tags[hover.hit - TAG_REF] && (
              <div className="hit-tip" style={{ left: hover.x, top: hover.y - 2 }}>{tx('sets.insertTag')}</div>
            )}
          </div>
          </div>}

          {wide && <Splitter dir="v" line={COL_GAP} label={tx('work.split')} value={Math.round(Math.min(rightMax, Math.max(rightMin, colW * (1 - split))))} min={rightMin} max={rightMax} onChange={(v) => s.set({ workSplit: 1 - v / colW })} />}

          {/* 上下排列時這層不佔位置：排法改變時輸入框不會重建，打字不中斷 */}
          <div style={wide ? { flex: `${1 - split} 1 0px`, minWidth: rightMin, display: 'flex', flexDirection: 'column', gap: 6 } : { display: 'contents' }}>
          {showTgt && <div ref={tgtBlockRef} data-block="tgt" style={blockStyle('tgt')}>
          <div style={{ ...labelRow, marginTop: showSrc && !wide ? 6 : 0, gap: 12 }}>
            <span style={titleSide}>
              <label htmlFor="verso-target" className="sec-label">{tx('work.029')}</label>
              {bottom === 'tgt' && who}
              {!tgtEditable && !verify && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: fz(11), color: 'var(--text2)', padding: '1px 7px', borderRadius: 9, background: 'var(--chip)' }}>
                  <IconLock size={10} sw={2.6} />{tx('work.003')}
                </span>
              )}
              {bottom === 'tgt' && issueNote}
              {tmHint && (
                <button type="button" className="ib" onClick={() => { const st = useStore.getState(); if (st.side !== 'general' && st.side !== 'tm') st.set({ side: 'tm', hideSide: false }); else if (st.hideSide) st.set({ hideSide: false }); }}
                  style={{ ...smallBtn, flexShrink: 0 }}>{tx('tm.hasSimilar')}</button>
              )}
            </span>
            <span style={{ ...meta, flexShrink: 0 }}>
              <span>{!verify && texts.length ? tx('work.030', { length: texts.length }) : ''}</span>
              <span>{tx('work.031', { n: cur.tgt.length })}</span>
            </span>
          </div>
          <div {...boxProps('tgt')}>
            <textarea maxLength={MAX_CELL_CHARS} id="verso-target" ref={setTgtEl} onFocus={editFocus} onBlur={editBlur} data-hist={tgtHist ? '1' : '0'} value={tgtHist ? texts[slot] : tgtShown}
              readOnly={!tgtEditable || tgtHist}
              onChange={(ev) => onTarget(ev.target.value)} onPaste={onPaste} placeholder={ghost || undefined} onSelect={(ev) => notePick(cur.uid, 'tgt', ev.currentTarget)}
              onKeyDown={ghost ? (ev) => { if (ev.key === 'Tab' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey && exact) { ev.preventDefault(); applyMatch(exact); } } : undefined}
              onMouseMove={(ev) => { if (edits.length) onVMove(ev); tagMove(ev, tgtKeys); }} onMouseLeave={() => { if (edits.length) onVLeave(); setBoxTag(null); }} onMouseDown={onTgtDown} onContextMenu={onVMenu}
              style={{
                cursor: showEdits && vHover !== null ? 'pointer' : undefined,
                flexGrow: 1, minHeight: 0, resize: 'none', boxSizing: 'border-box', padding: verify ? '10px 12px' : '10px 44px 10px 12px',
                background: tgtEditable ? 'var(--bg0)' : 'var(--bgdeep)',
                border: `1px ${tgtHist ? 'dashed' : 'solid'} ${tgtHist ? 'var(--accent)' : tgtEditable ? 'var(--line4)' : 'var(--line)'}`,
                borderRadius: 8, color: tgtEditable ? 'var(--texthi)' : 'var(--textsoft)', fontSize: 'var(--fs-tgt)', fontFamily: 'var(--font-tgt)', lineHeight: 1.6,
              }} />
            {/* QA 問題的位置標色 */}
            {/* 條目串的輸入框是拿掉數字的寫法：問題的位置對不上，只標參數標籤 */}
            {!tgtHist && <TextMarks target={tgtEl} text={tgtShown} ranges={sctx
              ? [...(!tgtEditable && !chainView ? searchMarks('tgt', tgtShown) : []), ...(showEdits || chainView ? [] : issueRanges), ...pickMark('tgt', tgtShown)]
              : [...(showEdits ? tgtEditRanges : chainView ? [] : issueRanges), ...tagMarks(tgtTags, tgtKeys), ...pickMark('tgt', tgtShown)]} />}
            {s.finishLine && !tgtHist && <FinishLine target={tgtEl} text={cur.tgt} std={effectiveStd(cur.lengthStd, currentFileStd(s))} />}
            {!verify && histUI}
          </div>
          </div>}

          {showMod && (
            <div ref={modBlockRef} data-block="mod" style={blockStyle('mod')}>
              <div style={{ ...labelRow, marginTop: (showSrc && !wide) || showTgt ? 6 : 0, gap: 12 }}>
                {/* 有修改框時檢查的是修改框，問題提示也放在這裡 */}
                <span style={titleSide}>
                  <label htmlFor="verso-edit" className="sec-label">{tx('work.032')}</label>
                  {bottom === 'mod' && who}
                  {bottom === 'mod' && issueNote}
                </span>
                <span style={{ ...meta, flexShrink: 0, alignItems: 'center' }}>
                  <button type="button" className="ib" disabled={!edits.length} onClick={() => asStep(() => s.setVerify([], modText))} title={tx('work.033')}
                    style={{ ...smallBtn, opacity: edits.length ? 1 : 0.5 }}>{tx('work.034')}</button>
                  <button type="button" className="ib" disabled={!edits.length} onClick={() => asStep(() => s.setVerify([]))} title={tx('work.044')}
                    style={{ ...smallBtn, opacity: edits.length ? 1 : 0.5 }}>{tx('work.043')}</button>
                  {verify && texts.length > 0 && <span>{tx('work.035', { n: texts.length })}</span>}
                  <span>{tx('work.031', { n: modText.length })}</span>
                </span>
              </div>
              <div {...boxProps('mod')}>
                {/* 翻譯模式：修改框只給譯者看，不能改 */}
                <textarea maxLength={MAX_CELL_CHARS} id="verso-edit" ref={setModEl} value={modHist ? texts[slot] : modText} readOnly={!verify || modHist} onFocus={verify ? editFocus : undefined} onBlur={verify ? modBlur : undefined}
                  onChange={(ev) => verify && onModValue(ev.target.value, ev.target.selectionEnd)} onSelect={(ev) => notePick(cur.uid, 'mod', ev.currentTarget)}
                  onMouseMove={(ev) => { onVMove(ev); tagMove(ev, modKeys); }} onMouseLeave={() => { onVLeave(); setBoxTag(null); }} onMouseDown={onModDown} onContextMenu={onVMenu}
                  style={{
                    flexGrow: 1, minHeight: 0, resize: 'none', boxSizing: 'border-box', padding: verify ? '10px 44px 10px 12px' : '10px 12px',
                    cursor: !verify && vHover !== null ? 'pointer' : undefined,
                    background: verify ? 'var(--bg0)' : 'var(--bgdeep)', border: `1px ${modHist ? 'dashed' : 'solid'} ${modHist ? 'var(--accent)' : verify ? 'var(--line4)' : 'var(--line)'}`, borderRadius: 8,
                    color: verify ? 'var(--texthi)' : 'var(--textsoft)',
                    fontSize: 'var(--fs-tgt)', fontFamily: 'var(--font-tgt)', lineHeight: 1.6,
                  }} />
                {!modHist && <TextMarks target={modEl} text={modText} ranges={sctx ? [...issueRanges, ...pickMark('mod', modText)] : [...modRanges, ...issueRanges, ...tagMarks(modTags, modKeys), ...pickMark('mod', modText)]} />}
                {s.finishLine && !modHist && <FinishLine target={modEl} text={modText} std={effectiveStd(cur.lengthStd, currentFileStd(s))} />}
                {verify && histUI}
              </div>
            </div>
          )}
          </div>
        </div>

        {/* 右側按鈕目前是示範用的暫代功能，之後再決定 */}
        <div style={{ width: 36, flexShrink: 0, position: 'relative' }}>
        <div role="toolbar" aria-label={tx('work.040')} aria-orientation="vertical" className="no-scrollbar" style={{ position: 'absolute', inset: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 24 }}>
          <button type="button" className="ib btn-side" aria-label={tx('work.041')} title={tx('work.041')}
            onClick={() => { void navigator.clipboard?.writeText((cur.upd?.src ?? cur.src) + '\n' + cur.tgt); }}>
            <IconCopyPair size={15} />
          </button>
          {mode === 'translate' && (
            <button type="button" className="ib btn-side" aria-label={tx('work.042')} title={tx('work.042')} onClick={() => s.updateEntry({ tgt: '' })}>
              <IconEraser size={15} />
            </button>
          )}
          {mode !== 'view' && (
            // 插入標籤：只有外觀，尚未實作
            <button type="button" className="ib btn-side" aria-label={tx('work.045')} title={tx('work.046')}>
              <IconBraces size={15} />
            </button>
          )}
          {/* 加入字典：原文、譯文（有修改就是改好的；收起的技能串是拿掉標籤數字的寫法）填進新增詞條 */}
          {dictOn && (
          <button type="button" className="ib btn-side" aria-label={tx('work.addDict')} title={tx('work.addDict')}
            onClick={() => { const p = takePicks(cur.uid); useStore.getState().openTerm(p ? p.src : srcShown, p ? p.tgt : chainView ? stripTagDigits(checkText(cur)) : checkText(cur)); }}>
            <IconBook size={15} />
          </button>
          )}
          {mode === 'view' && (
            <button type="button" className="ib btn-side" aria-label={tx('work.047')} title={tx('work.048')}
              onClick={() => { void navigator.clipboard?.writeText(cur.tgt); }}>
              <IconCopy size={15} />
            </button>
          )}
        </div>
        </div>
      </div>}
      {vMenu && spans[vMenu.i] && (
        <ContextMenu x={vMenu.x} y={vMenu.y} label={tx('work.032')} onClose={() => setVMenu(null)}
          items={verify
            ? [{ key: 'edit', label: tx('work.036') }, { key: 'del', label: tx('work.037') }, { key: 'apply', label: tx('work.038') }]
            : [{ key: 'apply', label: tx('work.038') }, { key: 'del', label: tx('work.039') }]}
          onPick={(k) => {
            const i = vMenu.i;
            setVMenu(null);
            if (k === 'edit') requestAnimationFrame(() => editGroup(i));
            else if (k === 'del') removeGroup(i);
            else applyGroup(i);
          }} />
      )}
      {peekTip && <div className="hit-tip" style={{ left: peekTip.x, top: peekTip.y }}>{peekTip.text}</div>}
      {boxMenu && (
        <ContextMenu x={boxMenu.x} y={boxMenu.y} label={tx('work.boxes')} onClose={() => setBoxMenu(null)}
          items={[
            { key: 'src', label: tx('work.018'), checked: showSrc },
            { key: 'tgt', label: tx('work.029'), checked: showTgt },
            { key: 'mod', label: tx('work.032'), checked: showMod },
            { key: 'fit', label: tx('work.fit'), sub: [
              { key: 'fit:auto', label: tx('work.fitAuto'), checked: !fixed },
              { key: 'fit:fixed', label: tx('work.fitFixed'), checked: fixed },
            ] },
            { key: 'layout', label: tx('work.layout'), sub: [
              { key: 'layout:auto', label: tx('work.layoutAuto'), checked: layout === 'auto' },
              { key: 'layout:col', label: tx('work.layoutCol'), checked: layout === 'col' },
              { key: 'layout:row', label: tx('work.layoutRow'), checked: layout === 'row' },
            ] },
          ]}
          onPick={(k) => {
            setBoxMenu(null);
            // 固定欄高：把現在的高度當作固定欄高
            if (k === 'fit:auto') s.set({ workFit: 'auto' });
            else if (k === 'fit:fixed') s.set({ workFit: 'fixed', workH: actualH });
            else if (k.startsWith('layout:')) s.set({ workLayout: k.slice(7) as 'auto' | 'col' | 'row' });
            else toggleBox(k as 'src' | 'tgt' | 'mod');
          }} />
      )}

      <div style={{ height: 40, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0, fontSize: fz(12), color: 'var(--mute)' }}>
          <span>{tx('work.049', { n: nth, total })}</span>{MODE_HINTS[mode] && <span>{MODE_HINTS[mode]}</span>}
          <button type="button" className="ib" aria-label={tx('work.051')} title={tx('work.052')} onClick={() => s.set({ lengthDialog: 'entry' })}
            style={{ height: 24, display: 'flex', alignItems: 'center', gap: 5, padding: '0 6px', margin: '-4px 0', background: 'transparent', border: 0, borderRadius: 6, color: cur.lengthStd !== undefined ? 'var(--accent2)' : 'var(--mute)', fontSize: fz(12) }}>
            <IconRuler size={14} />{cur.lengthStd !== undefined && tx('work.053')}
          </button>
          {/* 三個框都隱藏：發話者、ID、問題提示顯示在這一行 */}
          {bottom === null && who}
          {bottom === null && issueNote}
        </span>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {mode === 'view' && (
            <button type="button" className="btn btn-ghost btn-std" onClick={() => s.prev()} title={keyTip('prevEntry', 'list')} style={{ gap: 6, padding: '0 16px' }}>
              <IconChevL size={14} sw={2.2} />{tx('work.054')}
            </button>
          )}
          {mode !== 'view' && (
            <div style={{ position: 'relative', display: 'flex' }}>
              <button type="button" className="btn btn-ghost btn-std" aria-haspopup="menu" aria-expanded={s.stampOpen} aria-label={stampLabel} title={stampLabel}
                onClick={() => s.set({ stampOpen: !s.stampOpen, rowMenu: null, fileMenuOpen: false })}
                style={{ width: 38, justifyContent: 'center', padding: 0, borderRadius: '8px 0 0 8px' }}>
                <MarkIcon mark={markVisual(customs, stamp)} size={16} menu />
              </button>
              <button type="button" className="btn btn-ghost btn-std"
                onClick={() => s.stampNext()} title={keyTip('stampNext')}
                style={{ padding: '0 16px', borderLeft: 0, borderRadius: '0 8px 8px 0' }}>{tx('work.055')}</button>
              {s.stampOpen && (
                <MarkMenu title={tx('work.056')} ariaLabel={tx('work.057')} current={stamp} exclude={exclude}
                  style={{ position: 'absolute', bottom: 46, left: 0 }}
                  onPick={(id) => s.set({ stamps: { ...s.stamps, [mode]: id }, stampOpen: false })} />
              )}
            </div>
          )}
          {mode === 'verify' && (
            <button type="button" className="btn btn-primary btn-main" onClick={() => s.mainNext()} title={keyTip('main')}>
              {edits.length || cur.sugg.trim() ? <><IconWarn size={14} sw={2.4} />{tx('work.058')}</> : <><IconCheck size={14} sw={2.6} />{tx('work.059')}</>}
            </button>
          )}
          {mode !== 'verify' && (
            <button type="button" className="btn btn-primary btn-main" onClick={() => s.next()} title={keyTip('main')}>
              {tx('work.060')}<IconChevR size={14} sw={2.2} />
            </button>
          )}
        </div>
      </div>
    </section>
    </>
  );
}
