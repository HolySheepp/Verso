import { describe, expect, it } from 'vitest';
import { addCond, dropKeys, makeGroup, passes, removeCond, rowsOf, toggleJoin, toggleNeg, ungroup, EMPTY_FILTER, type Filter } from './filterExpr';

const build = (...keys: string[]) => keys.reduce<{ f: Filter; ids: string[] }>((acc, k) => { const r = addCond(acc.f, k); return { f: r.f, ids: [...acc.ids, r.id] }; }, { f: EMPTY_FILTER, ids: [] });
const has = (...on: string[]) => (k: string) => on.includes(k);

describe('filterExpr', () => {
  it('empty passes everything; default join is or', () => {
    expect(passes(EMPTY_FILTER, has())).toBe(true);
    const { f } = build('a', 'b');
    expect(f.joins).toEqual(['or']);
    expect(passes(f, has('b'))).toBe(true);
    expect(passes(f, has('c'))).toBe(false);
  });
  it('and binds tighter than or', () => {
    // a and b or c
    let { f } = build('a', 'b', 'c');
    f = toggleJoin(f, 0);
    expect(passes(f, has('a'))).toBe(false);
    expect(passes(f, has('a', 'b'))).toBe(true);
    expect(passes(f, has('c'))).toBe(true);
  });
  it('(A and B) or (not C and B)', () => {
    const r = build('A', 'B', 'C', 'B');
    let f = r.f;
    f = toggleNeg(f, r.ids[2]);
    f = makeGroup(f, [r.ids[0], r.ids[1]]);
    f = makeGroup(f, [r.ids[2], r.ids[3]]);
    expect(f.nodes.length).toBe(2);
    f = toggleJoin(f, 0, (f.nodes[0] as { id: string }).id);
    f = toggleJoin(f, 0, (f.nodes[1] as { id: string }).id);
    expect(passes(f, has('A', 'B'))).toBe(true);
    expect(passes(f, has('B'))).toBe(true);
    expect(passes(f, has('B', 'C'))).toBe(false);
    expect(passes(f, has('A', 'C'))).toBe(false);
    expect(rowsOf(f).filter((x) => x.t === 'join').length).toBe(3);
  });
  it('insert after the selected condition, also inside a group', () => {
    const r = build('a', 'b', 'c');
    const g = makeGroup(r.f, [r.ids[0], r.ids[1]]);
    const added = addCond(g, 'x', r.ids[0]);
    expect(rowsOf(added.f).filter((x) => x.t === 'cond').map((x) => x.t === 'cond' && x.c.key)).toEqual(['a', 'x', 'b', 'c']);
    expect(added.f.nodes.length).toBe(2);
  });
  it('remove and ungroup keep joins aligned', () => {
    const r = build('a', 'b', 'c');
    let f = toggleJoin(r.f, 1);
    f = makeGroup(f, [r.ids[1], r.ids[2]]);
    f = ungroup(f, (f.nodes[1] as { id: string }).id);
    expect(f.joins).toEqual(['or', 'and']);
    f = removeCond(f, r.ids[0]);
    expect(f.joins).toEqual(['and']);
    const g = makeGroup(r.f, [r.ids[0], r.ids[1]]);
    const d = dropKeys(g, (k) => k === 'a');
    expect(d.nodes.length).toBe(2);
    expect(d.joins.length).toBe(1);
  });
  it('not contiguous cannot group', () => {
    const r = build('a', 'b', 'c');
    expect(makeGroup(r.f, [r.ids[0], r.ids[2]])).toBe(r.f);
  });
});
