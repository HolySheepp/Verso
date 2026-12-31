import { describe, expect, it } from 'vitest';
import { deleteRowsAll, insertRowAll, setRowAll, type Col } from './paste';

const c = (...rows: string[]): Col => ({ rows, extra: 0 });
describe('各欄同一列一起改', () => {
  it('刪除整列，刪光的欄變回沒貼', () => {
    const out = deleteRowsAll({ a: c('1', '2', '3'), b: c('x', 'y'), n: c('註') }, [0, 2]);
    expect([out.a?.rows, out.b?.rows, out.n]).toEqual([['2'], ['y'], null]);
  });
  it('插入整列，短的欄先補到一樣長', () => {
    const out = insertRowAll({ a: c('1', '2', '3'), b: c('x'), n: null }, 1);
    expect([out.a?.rows, out.b?.rows, out.n]).toEqual([['1', '2', '', '3'], ['x', '', ''], null]);
  });
  it('改一列：沒貼的欄有字才補', () => {
    const out = setRowAll({ a: c('1', '2'), b: null, n: null }, 1, { a: '二', b: 'two', n: '' });
    expect([out.a?.rows, out.b?.rows, out.n]).toEqual([['1', '二'], ['', 'two'], null]);
  });
});
