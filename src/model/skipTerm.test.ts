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
