import { describe, expect, it } from 'vitest';
import { fillPlaces, locate, movePos, recordPlaces, trimPlaces, type Places } from './places';
import type { FileDoc, Sheet } from './types';

const sheet = (name: string, ids: string[], gid?: number) => ({ name, entries: ids.map((id) => ({ id, uid: id })), ...(gid !== undefined ? { gid } : {}) }) as unknown as Sheet;
const file = (fid: string, sheets: Sheet[], cloud?: FileDoc['cloud']): FileDoc => ({ fid, name: fid, project: 'P', sheets, ...(cloud ? { cloud } : {}) });
const none = { sheetBy: {}, selBy: {} };

describe('工作進度', () => {
  it('找回那一條：沒動、前後移動、被刪掉、沒有 ID', () => {
    const e = (s: string) => [...s].map((id) => ({ id }));
    expect(locate(e('abcd'), { n: 2, id: 'c' })).toBe(2);
    expect(locate(e('xxabcd'), { n: 2, id: 'c' })).toBe(4);
    expect(locate(e('abd'), { n: 2, id: 'c' })).toBe(1);
    expect(locate([{ id: '' }, { id: '' }], { n: 1, id: '' })).toBe(1);
    expect(locate(e('a'), { n: 9, id: 'z' })).toBe(0);
  });

  it('每個檔案的每個頁簽分開記，下次回到原本的位置', () => {
    const files = [file('a', [sheet('一', ['1', '2', '3']), sheet('二', ['4', '5'])]), file('b', [sheet('一', ['6', '7'])])];
    const p = recordPlaces(files, 0, { sheetBy: { 0: 1 }, selBy: { '0:0': 2, '0:1': 1, '1:0': 1 } }, {}, new Map(), 1);
    expect(fillPlaces([files[1], files[0]], none, p)).toEqual({ sheetBy: { 0: 0, 1: 1 }, selBy: { '0:0': 1, '1:0': 2, '1:1': 1 } });
    // 已經有位置的不動；沒有要填的回傳原本那個
    const pos = { sheetBy: { 0: 0 }, selBy: { '0:0': 0 } };
    expect(fillPlaces([files[1]], pos, p)).toBe(pos);
    // 沒變就是原本那份
    expect(recordPlaces(files, 0, { sheetBy: { 0: 1 }, selBy: { '0:0': 2, '0:1': 1, '1:0': 1 } }, p, new Map(), 2)).toBe(p);
  });

  it('雲端檔案：還沒讀只選頁簽，讀完才選條目；頁簽改名照樣認得', () => {
    const p: Places = { 'g:s': { at: 1, sheet: 'g7', tab: 1, sheets: { g7: { n: 1, id: 'y' } } } };
    const stub = file('g:s', [sheet('甲', [], 3), sheet('乙', [], 7)], { sid: 's', stub: true });
    expect(fillPlaces([stub], none, p)).toEqual({ sheetBy: { 0: 1 }, selBy: {} });
    expect(recordPlaces([stub], 0, none, p, new Map(), 2)).toBe(p);
    const doc = file('g:s', [sheet('甲', ['q'], 3), sheet('新名字', ['w', 'x', 'y'], 7)], { sid: 's' });
    expect(fillPlaces([doc], none, p)).toEqual({ sheetBy: { 0: 1 }, selBy: { '0:1': 2 } });
  });

  it('別的頁簽位置沒動但內容移動了：不重記', () => {
    const seen = new Map<string, number>();
    const pos = { sheetBy: { 0: 1 }, selBy: { '0:0': 1, '0:1': 0 } };
    const p = recordPlaces([file('a', [sheet('一', ['1', '2']), sheet('二', ['3'])])], 0, pos, {}, seen, 1);
    const q = recordPlaces([file('a', [sheet('一', ['0', '1', '2']), sheet('二', ['3'])])], 0, pos, p, seen, 2);
    expect(q).toBe(p);
    expect(q.a.sheets['n一']).toEqual({ n: 1, id: '2' });
  });

  it('檔案換位置：照檔案 ID 換', () => {
    const a = file('a', []), b = file('b', []), c = file('c', []);
    expect(movePos([a, b, c], [c, a], { sheetBy: { 0: 1, 1: 2, 2: 3 }, selBy: { '1:0': 5, '2:3': 6 } })).toEqual({ sheetBy: { 1: 1, 0: 3 }, selBy: { '0:3': 6 } });
  });

  it('軟體裡沒有的檔案超過上限才刪最久沒用的；不知道還在不在的不動', () => {
    const r = (at: number) => ({ at, sheet: 'n', tab: 0, sheets: {} });
    const p: Places = { a: r(0), x: r(1), y: r(2), z: r(3), 'g:q': r(0) };
    expect(trimPlaces(p, [file('a', [])], 3)).toBe(p);
    expect(Object.keys(trimPlaces(p, [file('a', [])], 2))).toEqual(['a', 'y', 'z', 'g:q']);
    expect(Object.keys(trimPlaces(p, [file('a', []), file('g:b', [], { sid: 'b' })], 1))).toEqual(['a', 'z']);
    expect(trimPlaces(p, [], 0)).toBe(p);
  });
});
