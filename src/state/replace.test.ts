import { describe, expect, it } from 'vitest';
import { useStore } from './store';
import { DEFAULT_ADV } from '../model/advSearch';
import type { Entry, FileDoc } from '../model/types';

const e = (i: number, src: string, tgt: string): Entry => ({ uid: 'u' + i, id: String(i), speaker: '', src, src0: src, tgt, tgt0: tgt, mark: '', pending: false, skipCheck: false, note: '', sugg: '' });

function setup(mode: 'translate' | 'source' | 'view') {
  const doc: FileDoc = { fid: 'f1', name: 'A', project: 'P', sheets: [{ name: 'S', entries: [e(0, '你好\n今天', 'cat cat'), e(1, 'cat', 'dog')] }] };
  useStore.setState({ cloudMode: false, mode, project: { files: [doc], customMarks: [], nextMarkId: 1, glossary: [], dicts: [], projects: ['P'], refs: [] }, file: 0, sheetBy: {}, selBy: { '0:0': 0 },
    side: 'search', hideSide: false, searchAdv: true, advOpts: DEFAULT_ADV, searchQuery: 'cat', replaceText: 'fox', replaceOn: true, aiLocked: [] });
}
const ents = () => useStore.getState().project!.files[0].sheets[0].entries;

describe('進階搜尋的取代', () => {
  it('翻譯模式只換譯文；一次復原', () => {
    setup('translate');
    expect(useStore.getState().replaceSearch([{ f: 0, sh: 0, i: 0 }, { f: 0, sh: 0, i: 1 }])).toBe(1);
    expect(ents()[0].tgt).toBe('fox fox');
    expect(ents()[1].src).toBe('cat');
    useStore.getState().undoSheet();
    expect(ents()[0].tgt).toBe('cat cat');
  });
  it('只換一處；原文修正模式換原文；換行照字面', () => {
    setup('translate');
    useStore.getState().replaceSearch([{ f: 0, sh: 0, i: 0, field: 'tgt', start: 4 }]);
    expect(ents()[0].tgt).toBe('cat fox');
    setup('source');
    useStore.setState({ searchQuery: '好\n今', replaceText: '好，今' });
    useStore.getState().replaceSearch([{ f: 0, sh: 0, i: 0 }]);
    expect(ents()[0].src).toBe('你好，今天');
  });
  it('唯讀模式不換', () => {
    setup('view');
    expect(useStore.getState().replaceSearch([{ f: 0, sh: 0, i: 0 }])).toBe(0);
  });
});

describe('雲端留言的取代', () => {
  it('只換自己寫的留言', () => {
    setup('translate');
    const ent = { ...e(2, 'x', 'y'), comments: [
      { id: 'm1', author: 'me', time: '', text: 'cat here', replies: [{ id: 'r1', author: 'Amy', time: '', text: 'cat too' }] },
    ] } as unknown as Entry;
    const doc = useStore.getState().project!.files[0];
    useStore.setState({ userName: 'me', project: { ...useStore.getState().project!, files: [{ ...doc, cloud: { sid: 's' }, sheets: [{ name: 'S', entries: [ent] }] }] } });
    expect(useStore.getState().replaceSearch([{ f: 0, sh: 0, i: 0 }])).toBe(1);
    const c = ents()[0].comments!;
    expect(c[0].text).toBe('fox here');
    expect(c[0].replies[0].text).toBe('cat too');
  });
});
