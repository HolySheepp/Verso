import { useEffect } from 'react';
import { chainRows, currentOf, useStore, visibleRows } from '../state/store';
import { HOLD_ACTIONS, actionFor, comboOf, createTabHold, type ActionId } from '../model/shortcuts';
import { effectiveMark } from '../model/marks';
import { markMenuIds } from './MarkMenu';
import { rowMenuPos } from './rowMenu';
import { revealRow } from './EntryList';
import { manualSave } from '../state/saver';
import { TGT_COL, cellKey, clearCells, deleteCells, parseKey } from '../model/cells';
import { verifySession } from '../state/verifySession';

/** 工作用的輸入框：翻譯模式是譯文框，驗證模式是修改框，原文修正模式是原文框 */
function isWorkInput(el: Element | null, mode: string) {
  if (!el) return false;
  if (el.id === 'verso-target' || el.id === 'verso-edit') return true;
  return el.id === 'verso-source' && mode === 'source';
}

function isOtherInput(el: Element | null) {
  if (!el) return false;
  // 條目欄用來接收複製貼上的隱藏框不算輸入框
  if (el.classList.contains('list-sink')) return false;
  const t = el.tagName;
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || (el as HTMLElement).isContentEditable;
}

/**
 * 備註、建議翻譯框的按鍵：Enter 回到工作用的輸入框（依模式），Ctrl+Enter 才是換行。
 * 有處理就回傳 true。
 */
export function sideFieldKey(ev: React.KeyboardEvent<HTMLTextAreaElement>, mode: string): boolean {
  if (ev.key !== 'Enter' || ev.nativeEvent.isComposing || ev.altKey || ev.shiftKey || ev.metaKey) return false;
  ev.preventDefault();
  if (ev.ctrlKey) { if (!ev.currentTarget.readOnly) document.execCommand('insertText', false, '\n'); }
  else focusWorkInput(mode);
  return true;
}

const ARROWS: Record<string, 'left' | 'right' | 'up' | 'down'> = { '←': 'left', '→': 'right', '↑': 'up', '↓': 'down' };

/**
 * 條目欄固定的方向鍵。↑/↓ 和 Ctrl+↑/↓ 不在這裡（設定頁可以改鍵）。
 * 回傳 null 代表不是這些組合。
 */
export function listNav(combo: string): { dir: 'left' | 'right' | 'up' | 'down'; extend: boolean; jump: boolean } | null {
  const parts = combo.split('+');
  const dir = ARROWS[parts[parts.length - 1]];
  if (!dir) return null;
  const mods = parts.slice(0, -1).join('+');
  const horiz = dir === 'left' || dir === 'right';
  if (mods === '' && horiz) return { dir, extend: false, jump: false };
  if (mods === 'Ctrl' && horiz) return { dir, extend: false, jump: true };
  if (mods === 'Shift') return { dir, extend: true, jump: false };
  if (mods === 'Ctrl+Shift') return { dir, extend: true, jump: true };
  return null;
}

/** 條目欄固定、不能改的組合（復原、重做、方向鍵）：錄快捷鍵時不能拿來用 */
export const isFixedListCombo = (combo: string) => combo === 'Ctrl+Z' || combo === 'Ctrl+Y' || combo === 'Ctrl+Shift+Z' || !!listNav(combo);

/** 擴大選取時，讓移動中的那一角看得到（條目欄只畫看得到的條目，由條目欄照位置捲動） */
function revealFocus() {
  setTimeout(() => {
    const f = useStore.getState().cellSel?.focus;
    if (f) revealRow(f.i);
  }, 0);
}

/**
 * 有對話框或選單開著，或焦點在按鈕上按 Enter／空白鍵（條目欄的按鈕除外）：條目欄和工作欄的快捷鍵都不處理。
 * 例如「有未儲存的修改」焦點在「儲存」時按 Enter，要按到那個按鈕，而不是跳下一條。
 */
/** 選到的格子裡目前篩選下看得到的；都看不到時就是目前這條的譯文格 */
function visibleKeys(s: ReturnType<typeof useStore.getState>, sel: number): string[] {
  const vis = new Set(visibleRows(s));
  const keys = (s.cellSel?.keys ?? []).filter((k) => vis.has(parseKey(k).i));
  return keys.length ? keys : [cellKey(sel, TGT_COL)];
}

export function shortcutsBlocked(key?: string): boolean {
  const s = useStore.getState();
  if (s.settingsOpen || s.termDraft || s.pasteOpen || s.srcUpdate !== null || s.recoveryAsk || s.importOpen || s.dictPasteOpen
    || s.filingDialog || s.manageDictsOpen || s.moveTarget || s.lengthDialog || s.askSave || s.updatePrompt || s.rootConflicts
    || s.longCells?.length || s.unreadable?.length || s.goneFiles?.length) return true;
  // 檔案欄的刪除確認、複製前的確認、右鍵選單這些只存在畫面上的對話框
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return true;
  const el = document.activeElement as HTMLElement | null;
  // 焦點在按鈕上（點過按鈕之後焦點會留在那裡）：只有 Enter、空白鍵是留給按鈕自己的，其他快捷鍵照常
  return !!el?.closest('button') && !el.closest('.rw') && (key === 'Enter' || key === ' ');
}

/** 把游標放進工作用的輸入框最後面 */
function focusWorkInput(mode: string) {
  const el = document.getElementById(mode === 'source' ? 'verso-source' : mode === 'verify' ? 'verso-edit' : 'verso-target') as HTMLTextAreaElement | null;
  if (!el || el.readOnly) return;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

/** 全域快捷鍵：依焦點是否在譯文框分成兩種情境 */
export function Shortcuts() {
  useEffect(() => {
    const tab = createTabHold();
    // 按住型的快捷鍵：記下是哪個主鍵，放開主鍵或修飾鍵就結束
    let holding: { key: string; mods: string[] } | null = null;
    const stopHold = () => {
      if (!holding) return;
      holding = null;
      useStore.getState().set({ peek: false, srcPeek: false });
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing) return;
      const s = useStore.getState();
      if (!s.project) return;

      // 擋掉瀏覽器的重新整理，避免整個軟體被刷新、內容遺失
      if (ev.key === 'F5' || ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyR')) ev.preventDefault();

      // 對話框開著時只處理 Esc 關閉設定與詞條視窗；貼入視窗怕內容遺失，不用 Esc 關
      if (s.settingsOpen || s.termDraft || s.pasteOpen || s.srcUpdate !== null || s.recoveryAsk || s.importOpen || s.dictPasteOpen || s.filingDialog || s.manageDictsOpen || s.moveTarget || s.lengthDialog) {
        if (ev.key === 'Escape' && s.moveTarget) { ev.preventDefault(); s.set({ moveTarget: null }); return; }
        if (ev.key === 'Escape' && s.termDraft && !s.settingsOpen) { ev.preventDefault(); s.set({ termDraft: null }); return; }
        if (ev.key === 'Escape' && s.lengthDialog) { ev.preventDefault(); s.set({ lengthDialog: null }); return; }
        if (ev.key === 'Escape' && s.filingDialog && s.filingDialog.kind !== 'edit') { if (!document.querySelector('[role="alertdialog"]')) { ev.preventDefault(); s.set({ filingDialog: null }); } return; }
        // 編輯內容、管理字典裡可能有還沒存的修改，不用 Esc 關
        if (ev.key === 'Escape' && !s.pasteOpen && !s.importOpen && !s.dictPasteOpen && !s.manageDictsOpen && !s.filingDialog) {
          ev.preventDefault();
          s.set({ settingsOpen: false, termDraft: null, accentPreview: null });
        }
        return;
      }

      // 用快捷鍵打開的標記選單：按數字直接選，或用上下鍵移動、Enter 確認
      if (s.rowMenu?.keys && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        const ids = markMenuIds(s.project.customMarks);
        const menu = s.rowMenu;
        const pick = (id: string | undefined) => {
          if (id) s.setEntryMark(menu.index, id as (typeof ids)[number]);
          s.set({ rowMenu: null });
        };
        if (/^Digit[1-9]$/.test(ev.code)) { ev.preventDefault(); pick(ids[Number(ev.code.slice(5)) - 1]); return; }
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          const d = ev.key === 'ArrowDown' ? 1 : -1;
          s.set({ rowMenu: { ...menu, active: ((menu.active ?? 0) + d + ids.length) % ids.length } });
          return;
        }
        if (ev.key === 'Enter') { ev.preventDefault(); pick(ids[menu.active ?? 0]); return; }
      }

      // 檔案選單開著：↑↓ 只在選單裡移動，不傳給條目欄
      if (s.fileMenuOpen && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        ev.preventDefault();
        const items = Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"] button:not([disabled])'));
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = at < 0 ? (ev.key === 'ArrowDown' ? 0 : items.length - 1) : (at + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
        return;
      }
      // Ctrl+Tab 按住時等下一個鍵（例如 →），不直接動作
      if (tab.down(ev)) { ev.preventDefault(); return; }
      // Esc 先關掉開著的選單
      if (ev.key === 'Escape' && (s.rowMenu || s.stampOpen || s.fileMenuOpen)) {
        ev.preventDefault();
        s.closePopups();
        return;
      }

      const combo = comboOf(ev, tab.held());
      if (!combo) return;
      if (tab.held()) { tab.markUsed(); ev.preventDefault(); }
      if (handle(combo, ev.key)) ev.preventDefault();
    };

    /** 依目前焦點的情境執行快捷鍵，有執行就回傳 true */
    const handle = (combo: string, key?: string) => {
      const s = useStore.getState();
      if (!s.project || shortcutsBlocked(key)) return false;
      const el = document.activeElement;
      const inWork = isWorkInput(el, s.mode);
      // 在備註、搜尋框之類的地方，只有存檔快捷鍵有效
      if (!inWork && isOtherInput(el)) {
        // 存檔和套用新原文在哪裡都能按
        const a = actionFor(s.shortcuts, 'list', combo);
        if (a === 'applySrc') { s.applyNewSource(); return true; }
        // 按住查看譯文／修改框的記錄、舊原文
        if (a === 'peek' || a === 'peekSrc') {
          const parts = combo.split('+');
          holding = { key: parts[parts.length - 1], mods: parts.slice(0, -1) };
          run(a, el as HTMLElement | null);
          return true;
        }
        if (a !== 'save') return false;
        void manualSave();
        return true;
      }
      // 不在輸入框時，Ctrl+Z／Ctrl+Y 復原或重做條目欄與頁簽的操作
      if (!inWork && combo === 'Ctrl+Z') { s.undoSheet(); return true; }
      if (!inWork && (combo === 'Ctrl+Y' || combo === 'Ctrl+Shift+Z')) { s.redoSheet(); return true; }
      // 修改框：已經確定的修改用 Ctrl+Z 撤回整次（還在編輯中時照輸入框逐字撤回）
      if ((el?.id === 'verso-edit' && !verifySession.dirty) || (el?.id === 'verso-target' && verifySession.undoToSheet)) {
        if (combo === 'Ctrl+Z') { s.undoSheet(); return true; }
        if (combo === 'Ctrl+Y' || combo === 'Ctrl+Shift+Z') { s.redoSheet(); return true; }
      }
      // 條目欄的方向鍵（固定，不能改鍵）：←/→ 換欄、Shift 擴大選取、Ctrl 跳到最左／最右或待處理條目
      if (!inWork) {
        const nav = listNav(combo);
        if (nav) {
          s.navCell(nav.dir, nav.extend, nav.jump);
          revealFocus();
          return true;
        }
      }
      const action = actionFor(s.shortcuts, inWork ? 'input' : 'list', combo);
      if (!action) return false;
      // 用滑鼠點過的條目按鈕留著焦點時會顯示外框，用鍵盤移動前先放掉
      if (!inWork && (el as HTMLElement | null)?.closest?.('.rw')) (el as HTMLElement).blur();
      if (HOLD_ACTIONS.includes(action)) {
        const parts = combo.split('+');
        holding = { key: parts[parts.length - 1], mods: parts.slice(0, -1) };
      }
      run(action, el as HTMLElement | null);
      return true;
    };

    // 只按 Ctrl+Tab 就放開時，放開那一刻才算
    const onKeyUp = (ev: KeyboardEvent) => {
      if (holding) {
        const released = comboOf({ key: ev.key, code: ev.code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false });
        const modReleased = (ev.key === 'Control' || ev.key === 'Meta') ? 'Ctrl' : ev.key;
        if (released === holding.key || holding.mods.includes(modReleased)) stopHold();
      }
      const combo = tab.up(ev);
      if (combo) handle(combo, ev.key);
    };
    const onBlur = () => { tab.reset(); stopHold(); };

    const run = (action: ActionId, el: HTMLElement | null) => {
      const s = useStore.getState();
      const { sel, entry } = currentOf(s);
      switch (action) {
        case 'main':
          // 修改框編輯中：第一次先確定修改，再按一次才是下一條
          if (el?.id === 'verso-edit' && verifySession.dirty) verifySession.commit();
          else s.mainNext();
          break;
        case 'stampNext': s.stampNext(); break;
        case 'prevEntry': s.step(-1); break;
        case 'nextEntry': s.step(1); break;
        case 'prevPending': s.stepPending(-1); break;
        case 'nextPending': s.stepPending(1); break;
        case 'record': s.record(); break;
        case 'leaveInput': el?.blur(); break;
        case 'editEntry': focusWorkInput(s.mode); break;
        case 'clearTgt': {
          // 清除選取的格子（沒特別選時就是這條的譯文）；檢視模式不能改
          if (s.mode === 'view') break;
          const keys = visibleKeys(s, sel);
          // 收起的條目串：清除整串
          const { fileDoc, sheetIdx, sheet } = currentOf(s);
          const all = keys.flatMap((x) => { const { i, c } = parseKey(x); return chainRows(s, fileDoc, sheetIdx, sheet, [i]).map((j) => cellKey(j, c)); });
          s.editSheet((es) => ({ entries: clearCells(es, all), keys }));
          break;
        }
        case 'deleteCells': {
          // 刪除選取的格子，同一欄下面的往上補；檢視模式不能改
          if (s.mode === 'view') break;
          const keys = visibleKeys(s, sel);
          s.editSheet((es) => ({ entries: deleteCells(es, keys), keys }));
          break;
        }
        case 'prevSheet': s.setSheet(currentOf(s).sheetIdx - 1); break;
        case 'nextSheet': s.setSheet(currentOf(s).sheetIdx + 1); break;
        case 'close': s.closePopups(); break;
        case 'save': void manualSave(); break;
        // 開發者模式才有作用：開關「顯示字句 ID」
        case 'toggleIds': if (s.devMode) s.set({ showIds: !s.showIds }); break;
        case 'applySrc': s.applyNewSource(); break;
        case 'peekSrc': if (entry?.upd?.src !== undefined) s.set({ srcPeek: true }); break;
        case 'applyEdits': verifySession.commit(); s.applyAllEdits(); break;
        case 'ignoreEdits': verifySession.commit(); s.ignoreAllEdits(); break;
        case 'peek': {
          const h = entry && s.history.byEntry[entry.uid];
          if (h?.texts.length) s.set({ peek: true });
          break;
        }
        case 'newline': {
          const ta = el as HTMLTextAreaElement | null;
          if (!ta || ta.readOnly) break;
          // 當成打字插入：才會進復原記錄（Ctrl+Z / Ctrl+Y），修改框也才會算進修改
          if (document.execCommand('insertText', false, '\n') || ta.id === 'verso-edit') break;
          ta.setRangeText('\n', ta.selectionStart, ta.selectionEnd, 'end');
          if (ta.id === 'verso-target') s.updateEntry({ tgt: ta.value });
          else s.updateEntry({ src: ta.value });
          break;
        }
        case 'markMenu': {
          if (!entry) break;
          // 目前這條可能被捲到畫面外（沒有畫）：先捲回來畫好，再找它的標記按鈕
          revealRow(sel);
          const btn = document.querySelector<HTMLElement>('.rw[aria-current="true"] .mk');
          const pos = btn ? rowMenuPos(btn, s.project!.customMarks.length) : { x: 40, y: 120 };
          const ids = markMenuIds(s.project!.customMarks);
          const active = Math.max(0, ids.indexOf(effectiveMark(currentOf(s).sheet.entries[sel])));
          s.set({ rowMenu: { index: sel, ...pos, keys: true, active }, stampOpen: false, fileMenuOpen: false });
          break;
        }
      }
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
  return null;
}
