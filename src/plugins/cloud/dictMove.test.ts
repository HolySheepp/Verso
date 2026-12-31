import { describe, expect, it, vi } from 'vitest';
vi.mock('@tauri-apps/api/core', async () => { const f = await import('./fake'); return { isTauri: () => false, invoke: async (cmd: string, a: any) => f.invoke(cmd, a) }; });
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => '/app', join: async (...p: string[]) => p.join('/') }));
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: async () => false, mkdir: async () => {}, readTextFile: async () => '', writeTextFile: async () => {}, readDir: async () => [], remove: async () => {} }));
import { books, mk } from './fake';
const A = 'A'.repeat(25), B = 'B'.repeat(25);
const head = ['原文', '譯文', '備註'];

async function boot() {
  vi.resetModules(); books.clear();
  mk(A, { 主: [head, ['a', '1', 'n'], ['b', '2', '']], 角: [head] });
  mk(B, { 主: [head, ['x', '9', '']] });
  const { useStore } = await import('../../state/store');
  const dicts = await import('./dicts');
  const ops = await import('../../state/filingOps');
  const { installOps } = await import('./manage');
  installOps();
  useStore.setState({ cloudMode: true, cloudDictFile: { P: A, Q: B }, project: { files: [], customMarks: [], glossary: [], dicts: [], projects: ['P', 'Q', 'R', '共用'], refs: [] } as any });
  await dicts.listDicts();
  return { useStore, dicts, ops };
}
const tab = (sid: string, t: string) => books.get(sid)!.tabs.find((x) => x.title === t)?.rows.map((r) => r.slice(0, 3));

describe('雲端字典搬到別的專案', () => {
  it('沒讀過的先讀；新頁簽有全部內容、舊頁簽刪掉、同名自動加編號，設定裡的 ID 跟著換', async () => {
    const { useStore, dicts, ops } = await boot();
    const old = `${books.get(A)!.tabs[0].gid}@${A}`;
    useStore.setState({ filingCloud: { files: {}, cats: { k: { project: 'P', name: 'c', dicts: [old] } }, projs: {} }, dictPersonal: { f: { [old]: false } } });
    const name = await ops.moveDictTo('P', '主', 'Q');
    expect(name).toBe('主 (2)');
    await dicts.flushDicts();
    expect(tab(B, '主 (2)')).toEqual([head, ['a', '1', 'n'], ['b', '2', '']]);
    expect(books.get(A)!.tabs.map((t) => t.title)).toEqual(['角']);
    expect(tab(B, '主')).toEqual([head, ['x', '9', '']]);
    const now = `${books.get(B)!.tabs[1].gid}@${B}`;
    expect(useStore.getState().filingCloud.cats.k.dicts).toEqual([now]);
    expect(useStore.getState().dictPersonal).toEqual({ f: { [now]: false } });
  });
  it('新專案沒有字典檔、只剩一個頁簽：不搬', async () => {
    const { ops, useStore } = await boot();
    expect(await ops.moveDictTo('P', '主', 'R')).toBeNull();
    expect(await ops.moveDictTo('Q', '主', 'P')).toBeNull();
    expect(useStore.getState().project!.dicts.map((d) => d.project)).toEqual(['P', 'P', 'Q']);
  });
});
