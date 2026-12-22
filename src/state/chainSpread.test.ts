import { describe, expect, it } from 'vitest';
import { useStore } from './store';
import type { Entry, FileDoc } from '../model/types';

const e = (i: number, src: string): Entry => ({ uid: 'u' + i, id: String(i), speaker: '', src, src0: src, tgt: '', tgt0: '', mark: '', pending: false, skipCheck: false, note: '', sugg: '' });
const tgts = () => useStore.getState().project!.files[0].sheets[0].entries.map((x) => x.tgt);

describe('收起的技能串：整批操作改到代表的那一條就套到整串', () => {
  const setup = () => {
    const doc: FileDoc = { fid: 'k1', cloud: { sid: 'x' }, skill: true, name: 'k', project: '共用', sheets: [{ name: 'S', gid: 1, entries: [e(0, '攻擊力增加{1A%}'), e(1, '攻擊力增加{2A%}'), e(2, '攻擊力增加{3A%}'), e(3, '防禦')] }] };
    useStore.setState({ cloudMode: true, setOpen: {}, aiLocked: [], project: { files: [doc], customMarks: [], nextMarkId: 1, glossary: [], dicts: [], projects: ['共用'], refs: [] }, file: 0, sheetBy: {}, selBy: { '0:0': 0 } });
  };
  it('貼上、清除', () => {
    setup();
    useStore.getState().editSheet((es) => ({ entries: es.map((x, k) => (k === 0 ? { ...x, tgt: 'ATK +{1A%}' } : x)) }));
    expect(tgts()).toEqual(['ATK +{1A%}', 'ATK +{2A%}', 'ATK +{3A%}', '']);
    useStore.getState().editSheet((es) => ({ entries: es.map((x, k) => (k === 0 ? { ...x, tgt: '' } : x)) }));
    expect(tgts()).toEqual(['', '', '', '']);
  });
  it('AI 寫入', () => {
    setup();
    useStore.getState().aiPatch('k1', 0, 'u0', (x) => ({ ...x, tgt: 'ATK +{1A%}', mark: 'ai' }), true);
    expect(tgts()).toEqual(['ATK +{1A%}', 'ATK +{2A%}', 'ATK +{3A%}', '']);
    expect(useStore.getState().project!.files[0].sheets[0].entries[2].mark).toBe('ai');
  });
});
