import { describe, expect, it, vi } from 'vitest';
vi.mock('@tauri-apps/api/core', async () => { const f = await import('./fake'); return { isTauri: () => false, invoke: async (cmd: string, a: any) => f.invoke(cmd, a) }; });
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => '/app', join: async (...p: string[]) => p.join('/') }));
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: async () => false, mkdir: async () => {}, readTextFile: async () => '', writeTextFile: async () => {}, readDir: async () => [], remove: async () => {} }));
import { books, mk } from './fake';
const DID = 'D'.repeat(25);

async function boot() {
  vi.resetModules();
  const { useStore } = await import('../../state/store');
  const { useCloud } = await import('./config');
  const filing = await import('./filing');
  const projects = await import('./projects');
  const { filingHook } = await import('../hooks');
  filingHook.write = filing.writeFiling;
  useStore.setState({ cloudMode: true, project: { files: [], customMarks: [], glossary: [], dicts: [], projects: ['P'], refs: [] } as any });
  useCloud.setState({ active: DID, email: 'me@x' });
  await projects.readProjects();
  return { useStore, filing, projects };
}
const rows = () => books.get(DID)!.tabs.find((t) => t.title === 'Verso分類')!.rows;

describe('分類寫進資料表', () => {
  it('建分頁、改同一列、刪除；別台電腦讀得到，也不蓋掉別人改的欄位', async () => {
    books.clear(); mk(DID, {});
    const a = await boot();
    a.useStore.getState().patchFiling([{ kind: 'cat', id: 'k1', patch: { project: 'P', name: '社群' } }, { kind: 'file', id: 'g:x', patch: { cat: 'k1' } }]);
    await a.filing.flushFiling();
    expect(rows().slice(1).map((r) => r.slice(0, 3))).toEqual([['cat', 'k1', '{"project":"P","name":"社群"}'], ['file', 'g:x', '{"cat":"k1"}']]);
    // 別人改了這個檔案的名稱，我還沒同步就改完成狀態：兩邊都留著
    rows()[2][2] = '{"cat":"k1","name":"別名"}';
    a.useStore.getState().patchFiling([{ kind: 'file', id: 'g:x', patch: { done: 'manual' } }]);
    await a.filing.flushFiling();
    expect(JSON.parse(rows()[2][2])).toEqual({ cat: 'k1', name: '別名', done: 'manual' });
    a.useStore.getState().patchFiling([{ kind: 'cat', id: 'k1', patch: null }]);
    await a.filing.flushFiling();
    const b = await boot();
    expect(b.useStore.getState().filingCloud).toEqual({ files: { 'g:x': { cat: 'k1', name: '別名', done: 'manual' } }, cats: {}, projs: {} });
  });
});
