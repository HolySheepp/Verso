import { describe, expect, it } from 'vitest';
import { applyFiling, autoDone, catOf, dictIdOf, emptyFiling, enableInCatOnly, inverseOps, sortByOrder, teamDictOn, type FilingOp } from './filing';
import type { DictInfo } from './types';

const D = (project: string, name: string): DictInfo => ({ project, name, did: name });
const mine = D('P', '甲'), other = D('Q', '乙'), shared = D('共用', '丙'), fresh = D('P', '新');
const file = { fid: 'f1', project: 'P' };
const base = applyFiling(emptyFiling(), [{ kind: 'cat', id: 'k1', patch: { project: 'P', name: '社群' } }, { kind: 'file', id: 'f1', patch: { cat: 'k1' } }]);

describe('檔案分類與設定', () => {
  it('字典：檔案依照分類、分類依照專案；專案預設是自己的和共用的', () => {
    expect([mine, other, shared].map((d) => teamDictOn(base, file, d))).toEqual([true, false, true]);
    const p = applyFiling(base, [{ kind: 'proj', id: 'P', patch: { dicts: { [dictIdOf(other)]: true } } }]);
    expect(teamDictOn(p, file, other)).toBe(true);
    const c = applyFiling(p, [{ kind: 'cat', id: 'k1', patch: { dicts: [dictIdOf(mine)] } }]);
    expect([mine, other].map((d) => teamDictOn(c, file, d))).toEqual([true, false]);
    // 檔案改成依照專案：不看分類
    expect(teamDictOn(applyFiling(c, [{ kind: 'file', id: 'f1', patch: { dicts: 'project' } }]), file, other)).toBe(true);
  });
  it('新字典只在分類啟用：專案的其他檔案不啟用', () => {
    const f = applyFiling(base, enableInCatOnly(base, 'k1', [mine, other, shared], fresh));
    expect(teamDictOn(f, file, fresh)).toBe(true);
    expect(teamDictOn(f, file, mine)).toBe(true);
    expect(teamDictOn(f, { fid: 'f2', project: 'P' }, fresh)).toBe(false);
  });
  it('檔案換到別的專案：變成未分類', () => {
    expect(catOf(base, file)).toBe('k1');
    expect(catOf(base, { ...file, project: 'Q' })).toBeUndefined();
  });
  it('復原：改回原本的樣子', () => {
    const ops: FilingOp[] = [{ kind: 'file', id: 'f1', patch: { cat: undefined, done: 'manual' } }, { kind: 'file', id: 'f9', patch: { done: 'manual' } }, { kind: 'cat', id: 'k1', patch: null }];
    expect(applyFiling(applyFiling(base, ops), inverseOps(base, ops))).toEqual(base);
  });
  it('已完成：只有變成完成的那一刻才標，手動的不動', () => {
    expect(autoDone({}, false, true)).toEqual({ done: 'auto' });
    expect(autoDone({}, true, true)).toBeNull();
    expect(autoDone({}, undefined, true)).toBeNull();
    expect(autoDone({ done: 'auto' }, true, false)).toEqual({ done: undefined });
    expect(autoDone({ done: 'manual' }, true, false)).toBeNull();
  });
  it('排序：沒排過的放後面', () => {
    expect(sortByOrder(['a', 'b', 'c', 'd'], (x) => x, ['c', 'a'])).toEqual(['c', 'a', 'b', 'd']);
  });
});
