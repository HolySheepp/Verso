import { describe, expect, it } from 'vitest';
import { lookupGlossary } from './ai';
import type { GlossaryTerm } from '../../model/types';

describe('AI 查字典', () => {
  const terms = [
    { term: '蘇青', en: 'Cyan' },
    { term: '蘇青的劍', en: "Cyan's Sword" },
  ] as unknown as GlossaryTerm[];
  it('一樣的詞優先，沒有才找包含的', () => {
    expect(lookupGlossary(['蘇青'], terms)[0].matches).toEqual([{ term: '蘇青', translations: ['Cyan'] }]);
    expect(lookupGlossary(['劍'], terms)[0].matches.map((m) => m.term)).toEqual(['蘇青的劍']);
    expect(lookupGlossary(['王五'], terms)[0].matches).toEqual([]);
  });
  it('詞條有備註時一起帶上', () => {
    const t = [{ term: '師父', en: 'Master', note: '弟子稱呼時' }, { term: '師父', en: 'Mentor', note: '' }] as unknown as GlossaryTerm[];
    expect(lookupGlossary(['師父'], t)[0].matches).toEqual([{ term: '師父', translations: ['Master', 'Mentor'], notes: [{ translation: 'Master', note: '弟子稱呼時' }] }]);
  });
  it('高級詞條的方框寫成 [...]1', () => {
    const t = [{ term: '把[...1:LS]給', en: 'give [...1:T]', note: '' }] as unknown as GlossaryTerm[];
    expect(lookupGlossary(['給'], t)[0].matches).toEqual([{ term: '把[...]1給', translations: ['give [...]1'] }]);
  });
});
