import { describe, expect, it, vi } from 'vitest';
vi.mock('@tauri-apps/api/core', async () => { const f = await import('./fake'); return { isTauri: () => false, invoke: async (cmd: string, a: any) => f.invoke(cmd, a) }; });
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => '/app', join: async (...p: string[]) => p.join('/') }));
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: async () => false, mkdir: async () => {}, readTextFile: async () => '', writeTextFile: async () => {} }));
import { previewKeys, wholeColumns } from './sync';
import { emptyFields } from '../../model/importSel';

describe('設定 Google 表：整欄＋不再使用', () => {
  const rows = [['id', 'src'], ['A', '一'], ['B', '二'], ['C', '三'], ['D', '四']];
  it('沒選到的列記成不再使用，範圍改成整欄', () => {
    const f = { ...emptyFields(), id: { col: 0, rows: [1, 2, 4] }, src: { col: 1, rows: [1, 2, 4] } };
    const w = wholeColumns(rows, f);
    expect(w.fields.src!.rows).toEqual([1, 2, 3, 4]);
    expect(w.fields.id!.rows).toEqual([1, 2, 3, 4]);
    expect(w.drop).toEqual(previewKeys(rows, w.fields).filter((x) => x.row === 3).map((x) => x.key));
  });
  it('插入同 ID、不同原文的列，不會推動別條的鍵', () => {
    const f = { ...emptyFields(), id: { col: 0, rows: [1, 2] }, src: { col: 1, rows: [1, 2] } };
    const before = previewKeys([['id', 'src'], ['A', '一'], ['A', '二']], f).map((x) => x.key);
    const g = { ...emptyFields(), id: { col: 0, rows: [1, 2, 3] }, src: { col: 1, rows: [1, 2, 3] } };
    const after = previewKeys([['id', 'src'], ['A', '新'], ['A', '一'], ['A', '二']], g).map((x) => x.key);
    expect(after.slice(1)).toEqual(before);
  });
});
