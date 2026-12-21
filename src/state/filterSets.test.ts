import { describe, expect, it } from 'vitest';
import { currentFilterSets, currentFilters, useStore } from './store';
import { EMPTY_FILTER, addCond } from '../model/filterExpr';
import type { FileDoc } from '../model/types';

function setup(cloud: boolean) {
  const sh = (name: string) => ({ name, entries: [] });
  const doc: FileDoc = { fid: 'f1', name: 'A', project: 'P', sheets: [sh('S1'), sh('S2')], ...(cloud ? { cloud: { sid: 'x' } } : {}) };
  useStore.setState({ cloudMode: cloud, project: { files: [doc], customMarks: [], nextMarkId: 1, glossary: [], dicts: [], projects: ['P'], refs: [] }, file: 0, sheetBy: {}, selBy: {}, filter: EMPTY_FILTER, filterTab: '', filterDrafts: {}, localFilters: {}, localFilterSets: {} });
}

describe('篩選器、自訂條件整個檔案共用', () => {
  it('自訂條件換頁簽還在；拿掉的條件從篩選裡拿掉', () => {
    setup(false);
    const st = useStore.getState();
    st.setFileFilters([{ id: 'a', name: 'A', col: 'tgt', op: 'contains', value: 'x' }]);
    useStore.setState({ filter: addCond(EMPTY_FILTER, 'u:a').f });
    useStore.getState().setSheet(1);
    expect(currentFilters(useStore.getState()).length).toBe(1);
    expect(useStore.getState().filter.nodes.length).toBe(1);
    useStore.getState().setFileFilters([]);
    expect(useStore.getState().filter.nodes.length).toBe(0);
  });
  it('公開的篩選器存在檔案上，切回本地搬到自己的電腦', () => {
    setup(true);
    const fs = { id: 'n1', name: 'X', expr: EMPTY_FILTER };
    useStore.getState().saveFilterSet({ ...fs, pub: true });
    let s = useStore.getState();
    expect(s.project!.files[0].filterSets?.map((x) => x.id)).toEqual(['n1']);
    expect(s.localFilterSets.f1 ?? []).toEqual([]);
    expect(currentFilterSets(s)[0].pub).toBe(true);
    useStore.getState().saveFilterSet({ ...fs, pub: false });
    s = useStore.getState();
    expect(s.project!.files[0].filterSets).toBeUndefined();
    expect(s.localFilterSets.f1.map((x) => x.id)).toEqual(['n1']);
    useStore.getState().selectFilterTab('n1');
    useStore.getState().deleteFilterSet('n1');
    s = useStore.getState();
    expect(s.filterTab).toBe('');
    expect(currentFilterSets(s)).toEqual([]);
  });
});

describe('公開篩選器清單', () => {
  it('同樣的資料給同一個陣列（不會一直重畫）', async () => {
    const { currentFilterSets } = await import('./store');
    const doc = { fid: 'c1', name: 'A', project: 'P', cloud: { sid: 'x' }, filterSets: [{ id: 'a', name: 'A', expr: { nodes: [], joins: [] } }], sheets: [{ name: 'S', entries: [] }] };
    useStore.setState({ project: { files: [doc as never], customMarks: [], nextMarkId: 1, glossary: [], dicts: [], projects: ['P'], refs: [] }, file: 0, sheetBy: {}, selBy: {}, localFilterSets: {} });
    const a = currentFilterSets(useStore.getState()), b = currentFilterSets(useStore.getState());
    expect(a).toBe(b);
    expect(a[0].pub).toBe(true);
  });
});
