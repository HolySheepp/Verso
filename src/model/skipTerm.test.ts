import { describe, expect, it } from 'vitest';
import { formatSkip, hasBox, parseSkip, skipLabel } from './skipTerm';
import { findHits, findSkillHits } from '../state/dictHits';
import type { GlossaryTerm } from './types';

const g = (term: string, en = 'x'): GlossaryTerm => ({ id: term, term, en, dict: 'D', note: '', proj: 'P' });

describe('略過文字的方框', () => {
  it('讀寫', () => {
    expect(parseSkip('把[...1:LS]給[…2:T]')).toEqual([{ t: 'text', v: '把' }, { t: 'box', n: 1, rules: ['L', 'S'] }, { t: 'text', v: '給' }, { t: 'box', n: 2, rules: ['T'] }]);
    expect(hasBox('\\[...1:LS]')).toBe(false);
    expect(parseSkip('\\[...1:LS]')).toEqual([{ t: 'text', v: '[...1:LS]' }]);
    expect(formatSkip(parseSkip('a\\[...1:LS]b[...2:]'))).toBe('a\\[...1:LS]b[...2:]');
    expect(skipLabel('把[...1:LS]給')).toBe('把[...]1給');
    expect(hasBox('[...1]')).toBe(false);
  });
  it('命中：照順序、取最近、中間要有字', () => {
    const t = [g('把[...1:LS]給')];
    const h = findHits('他把劍給了我，又把書給你', t);
    expect(h).toHaveLength(1);
    expect(h[0].skip!.map((m) => [m.start, m.end])).toEqual([[1, 4], [8, 11]]);
    expect(h[0].spans).toEqual([{ start: 1, end: 2 }, { start: 3, end: 4 }, { start: 8, end: 9 }, { start: 10, end: 11 }]);
    expect(findHits('把給', t)).toHaveLength(0);
    // 取最近的一段
    expect(findHits('把a把b給', t)[0].skip![0].start).toBe(2);
  });
  it('跨換行、跨句子', () => {
    expect(findHits('把劍\n給', [g('把[...1:S]給')])).toHaveLength(0);
    expect(findHits('把劍\n給', [g('把[...1:L]給')])).toHaveLength(1);
    expect(findHits('把劍。給', [g('把[...1:L]給')])).toHaveLength(0);
    expect(findHits('把劍。給', [g('把[...1:LS]給')])).toHaveLength(1);
  });
  it('中間的詞照樣命中', () => {
    const h = findHits('把聖劍給他', [g('把[...1:LS]給'), g('聖劍')]);
    expect(h.map((x) => x.term.term)).toEqual(['把[...1:LS]給', '聖劍']);
  });
});

describe('插入譯文', () => {
  it('選取、專有名詞、要自己填的、空', async () => {
    const { skipInsert, properNames } = await import('../state/skipInsert');
    const terms = [g('聖劍', 'Holy Sword'), g('亞瑟', 'Arthur')];
    const src = '把聖劍給亞瑟和他';
    const m = findHits(src, [g('把[...1:LS]給[...2:LS]和')])[0].skip![0];
    expect(properNames('聖劍 3', terms)).toBe('Holy Sword 3');
    expect(properNames('聖劍呀', terms)).toBeNull();
    const r = skipInsert('give [...1:T] to [...2:] and [...3:]', src, m, '', terms);
    expect(r.text).toBe('give Holy Sword to 亞瑟 and 空');
    expect(r.slots).toEqual([{ start: 19, end: 21 }]);
    expect(skipInsert('give [...1:XT]', src, m, 'it', terms).text).toBe('give it');
  });
  it('固定文字的標籤換成原文的', async () => {
    const { skipInsert } = await import('../state/skipInsert');
    const term = '使自身獲得{G}層【[...1:LST]】，最多{G}層';
    const src = '使自身獲得{1G}層【防火線】，最多{2G}層';
    const m = findSkillHits(src, [g(term)])[0].skip![0];
    const r = skipInsert('Gain {G} stack(s) of [...1:T], up to {G} stack(s).', src, m, '', [g('防火線', 'Fireline')], undefined, term);
    expect(r.text).toBe('Gain {1G} stack(s) of Fireline, up to {2G} stack(s).');
  });
});

describe('方框放在最前面、最後面', () => {
  const g = (term: string, en = 'x') => ({ id: term, term, en, note: '', dict: 'd', proj: 'p' });
  const gap = (src: string, term: string, n = 1, nouns: string[] = []) => findHits(src, [g(term), ...nouns.map((x) => g(x))]).filter((h) => h.skip).flatMap((h) => h.skip!.map((m) => { const p = m.gaps.get(n)!; return src.slice(p.start, p.end); }));
  it('最後面：只略過緊接在後面的專有名詞；不是專有名詞就不算命中', () => {
    expect(gap('攻擊小明然後離開', '攻擊[...1:LS]', 1, ['小明'])).toEqual(['小明']);
    expect(gap('攻擊小明', '攻擊[...1:]', 1, ['小明'])).toEqual(['小明']);
    expect(gap('攻擊2次小明', '攻擊[...1:LS]', 1, ['小明'])).toEqual([]);
    expect(gap('攻擊小明', '攻擊[...1:LS]')).toEqual([]);
    expect(gap('攻擊', '攻擊[...1:LS]', 1, ['小明'])).toEqual([]);
    // 取長的詞；被長詞蓋住的不算
    expect(gap('攻擊小明王', '攻擊[...1:LS]', 1, ['小明', '小明王'])).toEqual(['小明王']);
    expect(gap('攻擊小明天空', '攻擊[...1:LS]', 1, ['小明', '明天空'])).toEqual([]);
    // 後面接的是另一個高級詞條：不算專有名詞
    expect(gap('攻擊把劍給', '攻擊[...1:LS]', 1, ['把[...1:LS]給'])).toEqual(['劍']);
  });
  it('最後面沒勾帶入專有名詞：照樣命中，插入時留原文讓使用者填', async () => {
    const { skipInsert } = await import('../state/skipInsert');
    const terms = [g('攻擊[...1:LS]'), g('小明', 'Ming')];
    const m = findHits('攻擊小明', terms)[0].skip![0];
    expect(skipInsert('Attack [...1:T]', '攻擊小明', m, '', terms)).toEqual({ text: 'Attack Ming', slots: [] });
    expect(skipInsert('Attack [...1:]', '攻擊小明', m, '', terms)).toEqual({ text: 'Attack 小明', slots: [{ start: 7, end: 9 }] });
  });
  it('最前面：只略過緊接在前面的專有名詞；不是專有名詞就不算命中', () => {
    expect(gap('然後小明受到傷害', '[...1:LS]受到傷害', 1, ['小明'])).toEqual(['小明']);
    expect(gap('小明受到傷害', '[...1:]受到傷害', 1, ['小明'])).toEqual(['小明']);
    expect(gap('小明2次受到傷害', '[...1:LS]受到傷害', 1, ['小明'])).toEqual([]);
    expect(gap('小明受到傷害', '[...1:LS]受到傷害')).toEqual([]);
    expect(gap('受到傷害', '[...1:LS]受到傷害', 1, ['小明'])).toEqual([]);
    expect(gap('大小明受到傷害', '[...1:LS]受到傷害', 1, ['小明', '大小明'])).toEqual(['大小明']);
  });
  it('前後都有方框：兩邊都要緊接專有名詞', () => {
    const src = '小明攻擊小華，小明攻擊他，他攻擊小華', term = '[...1:LS]攻擊[...2:LS]', nouns = ['小明', '小華'];
    expect(gap(src, term, 1, nouns)).toEqual(['小明']);
    expect(gap(src, term, 2, nouns)).toEqual(['小華']);
    expect(findHits(src, [g(term), ...nouns.map((x) => g(x))]).find((h) => h.skip)!.skip!.map((m) => [m.start, m.end])).toEqual([[0, 6]]);
  });
  it('出現好幾次：各自算；中間也有方框時一樣', () => {
    expect(gap('攻擊甲攻擊丙攻擊乙', '攻擊[...1:LS]', 1, ['甲', '乙'])).toEqual(['甲', '乙']);
    expect(gap('把劍給他', '把[...1:LS]給[...2:LS]', 2, ['他'])).toEqual(['他']);
  });
  it('只有方框沒有文字的不算；一樣長時高級詞條優先', () => {
    expect(findHits('攻擊', [g('[...1:LS]')])).toEqual([]);
    expect(findHits('攻擊甲', [g('攻擊'), g('攻擊[...1:LS]'), g('甲')]).map((h) => h.term.term)).toEqual(['攻擊[...1:LS]', '甲']);
    expect(findHits('攻擊', [g('攻擊'), g('攻擊[...1:LS]')]).map((h) => h.term.term)).toEqual(['攻擊']);
  });
  it('插入譯文：帶入略過的那段；技能檔案的位置也對', async () => {
    const { skipInsert } = await import('../state/skipInsert');
    const src = '獲得{12#}層力量';
    const h = findSkillHits(src, [g('獲得{#}層[...1:LS]'), g('力量', 'Might')])[0];
    expect(skipInsert('Gain {#} stack(s) of [...1:T]', src, h.skip![0], '', [g('力量', 'Might')], undefined, h.term.term).text).toBe('Gain {12#} stack(s) of Might');
  });
});
