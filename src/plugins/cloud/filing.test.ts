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

describe('不再使用', () => {
  const FILE_HEAD = ['試算表ID', '名稱', '專案', '分頁設定'];
  const TABS = JSON.stringify([{ gid: 0, title: 't', fields: {} }]);
  const setup = async (n: number, gone: number) => {
    books.clear();
    const ids = Array.from({ length: n }, (_, i) => 'S' + String(i).padStart(24, '0'));
    const meta = ids.slice(0, gone).map((id, i) => ['file', 'g:' + id, JSON.stringify({ gone: `2026-01-${String(i + 1).padStart(2, '0')}`, cat: 'k' }), '', '']);
    mk(DID, { 'Verso檔案': [FILE_HEAD, ...ids.map((id) => [id, id, 'P', TABS])], 'Verso分類': [['種類', 'ID', '內容', '更新者', '更新時間'], ...meta], ...Object.fromEntries(ids.map((id) => [id, [['x']]])) });
    const a = await boot();
    const sync = await import('./sync');
    const manage = await import('./manage');
    manage.installOps();
    await sync.readShared();
    sync.ensureStubs();
    return { ...a, sync, manage, ids };
  };
  const titles = () => books.get(DID)!.tabs.map((t) => t.title);

  it('從清單拿掉；超過 10 個從最早的清，使用中的不動；清掉的不會被加回來', async () => {
    const a = await setup(14, 10);
    const shown = () => a.useStore.getState().project!.files.map((f) => f.cloud!.sid);
    expect(shown()).toEqual(a.ids.slice(10));
    await a.manage.retire(['g:' + a.ids[12]]);
    expect(shown()).toEqual([a.ids[10], a.ids[11], a.ids[13]]);
    // 最早按的那個：分頁刪掉、那一列清空、留記號
    expect(titles()).not.toContain(a.ids[0]);
    expect(a.ids.slice(1).every((id) => titles().includes(id))).toBe(true);
    const list = books.get(DID)!.tabs.find((t) => t.title === 'Verso檔案')!.rows;
    expect(list[1].join('')).toBe('');
    expect(list[2][0]).toBe(a.ids[1]);
    expect(a.useStore.getState().filingCloud.files['g:' + a.ids[0]]).toEqual({ gone: '2026-01-01', purged: true });
    await a.sync.readShared(); await a.projects.readProjects(); a.sync.ensureStubs();
    expect(shown()).toEqual([a.ids[10], a.ids[11], a.ids[13]]);
  });

  it('重新加入：設定都還在', async () => {
    const a = await setup(2, 1);
    a.manage.revive(a.ids[0]);
    await a.filing.flushFiling();
    expect(JSON.parse(rows()[1][2])).toEqual({ cat: 'k' });
    a.sync.ensureStubs();
    expect(a.useStore.getState().project!.files.map((f) => f.cloud!.sid).sort()).toEqual(a.ids);
  });

  it('一次把好幾個檔案換專案、改長度標準', async () => {
    const a = await setup(3, 0);
    await a.sync.putMeta(a.ids.slice(0, 2).map((sid) => ({ sid, project: 'Q', lengthStd: 'none' as const })));
    const list = books.get(DID)!.tabs.find((t) => t.title === 'Verso檔案')!.rows;
    expect(list.slice(1).map((r) => [r[2], r[6] ?? ''])).toEqual([['Q', expect.stringMatching(/.+/)], ['Q', expect.stringMatching(/.+/)], ['P', '']]);
    expect(a.useStore.getState().project!.files.map((f) => f.project)).toEqual(['Q', 'Q', 'P']);
  });
});
