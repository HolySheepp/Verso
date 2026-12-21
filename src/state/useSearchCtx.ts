// 目前的搜尋（畫命中的字用）：搜尋字、看不看得到、進階設定沒變就是同一個物件
import { useMemo } from 'react';
import { advOn, searchText, searchVisible, useStore } from './store';
import type { SearchCtx } from '../model/advSearch';

export function useSearchCtx(): SearchCtx | null {
  const q = useStore((s) => searchText(s));
  const vis = useStore((s) => searchVisible(s));
  const adv = useStore((s) => (advOn(s) ? s.advOpts : null));
  return useMemo(() => (q && vis ? { q, adv } : null), [q, vis, adv]);
}
