import { describe, expect, it } from 'vitest';
import { advHit, findIn, DEFAULT_ADV } from './advSearch';
import type { Entry } from './types';

const o = (p: Partial<typeof DEFAULT_ADV> = {}) => ({ ...DEFAULT_ADV, ...p });
const e = (p: Partial<Entry>): Entry => ({ uid: 'u', id: 'A1', speaker: 'Bob', src: '你好\n今天天氣不錯', src0: '', tgt: 'Hello cat, category', tgt0: '', mark: '', pending: false, skipCheck: false, note: 'memo', sugg: '', ...p });

describe('進階搜尋', () => {
  it('大小寫、單詞', () => {
    expect(findIn('Hello cat, category', 'Cat', o()).length).toBe(2);
    expect(findIn('Hello cat, category', 'Cat', o({ caseSens: true })).length).toBe(0);
    expect(findIn('Hello cat, category', 'cat', o({ word: true }))).toEqual([{ start: 6, end: 9 }]);
    // 中文不看單詞邊界
    expect(findIn('今天天氣', '天氣', o({ word: true })).length).toBe(1);
  });
  it('完全符合、開頭、文中、結尾', () => {
    expect(findIn('abc', 'ABC', o({ exact: true })).length).toBe(1);
    expect(findIn('abcd', 'abc', o({ exact: true })).length).toBe(0);
    expect(findIn('abcabc', 'abc', o({ pos: 'start' }))).toEqual([{ start: 0, end: 3 }]);
    expect(findIn('abcabc', 'abc', o({ pos: 'end' }))).toEqual([{ start: 3, end: 6 }]);
    expect(findIn('xabcx abc', 'abc', o({ pos: 'mid' }))).toEqual([{ start: 1, end: 4 }]);
  });
  it('換行照字面、欄位', () => {
    expect(advHit(e({}), '好\n今', o())).toBe(true);
    expect(advHit(e({}), '好 今', o())).toBe(false);
    expect(advHit(e({}), 'bob', o({ fields: ['src', 'tgt'] }))).toBe(false);
    expect(advHit(e({}), 'bob', o({ fields: ['speaker'] }))).toBe(true);
    expect(advHit(e({}), 'memo', o())).toBe(true);
  });
});

describe('取代', () => {
  it('全部、單一處、空的就是刪掉', async () => {
    const { rangesIn, replaceSpans } = await import('./advSearch');
    const ent = e({});
    const ctx = { q: '好\n今', adv: o() };
    const sp = rangesIn(ctx, ent, 'src', ent.src);
    expect(replaceSpans(ent.src, sp, '好，今')).toBe('你好，今天天氣不錯');
    const t = 'cat cat';
    const sp2 = rangesIn({ q: 'cat', adv: o() }, ent, 'tgt', t);
    expect(replaceSpans(t, sp2, 'dog', 4)).toBe('cat dog');
    expect(replaceSpans(t, sp2, '')).toBe(' ');
    expect(rangesIn({ q: 'cat', adv: null }, ent, 'note', 'cat')).toEqual([]);
  });
});
