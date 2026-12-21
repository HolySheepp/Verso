// Ctrl+↑／↓：搜尋結果上一筆、下一筆；Ctrl+F：打開右側欄的搜尋頁（基礎搜尋）、範圍設成當前頁簽，游標放進搜尋框；Ctrl+H：打開搜尋頁的進階搜尋
import { useEffect } from 'react';
import { comboOf } from '../model/shortcuts';
import { searchText, searchVisible, useStore } from '../state/store';
import { jumpSearch } from './SidePanel';

export function FindKeys() {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const c = comboOf(ev);
      // Ctrl＋↑、Ctrl＋↓：搜尋結果的上一筆、下一筆（看得到搜尋結果、有搜尋字時）
      if (c === 'Ctrl+↑' || c === 'Ctrl+↓') {
        const s = useStore.getState();
        if (document.querySelector('.scrim') || !searchVisible(s) || !searchText(s)) return;
        ev.preventDefault();
        ev.stopPropagation();
        jumpSearch(c === 'Ctrl+↑' ? -1 : 1);
        return;
      }
      if (c !== 'Ctrl+F' && c !== 'Ctrl+H') return;
      // 對話框開著時不搶（例如設定、匯入）
      if (document.querySelector('.scrim')) return;
      ev.preventDefault();
      useStore.getState().set(c === 'Ctrl+F' ? { side: 'search', hideSide: false, searchScope: 'sheet', searchAdv: false } : { side: 'search', hideSide: false, searchAdv: true, advCollapsed: false });
      // 等搜尋頁畫出來再把游標放進去，原本的字整段選起來方便直接改
      const focus = (n: number) => {
        const el = document.getElementById('verso-search') as HTMLInputElement | null;
        if (el) { el.focus(); el.select(); } else if (n > 0) requestAnimationFrame(() => focus(n - 1));
      };
      requestAnimationFrame(() => focus(10));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return null;
}
