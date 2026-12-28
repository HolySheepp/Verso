import { describe, expect, it, vi } from 'vitest';
const fsFiles = new Map<string, string>();
vi.mock('@tauri-apps/api/core', async () => { const f = await import('./fake'); return { isTauri: () => false, invoke: async (cmd: string, a: any) => f.invoke(cmd, a) }; });
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: async () => '/app', join: async (...p: string[]) => p.join('/') }));
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: async (p: string) => fsFiles.has(p) || p.endsWith('/cache') || p.endsWith('/cloud'), mkdir: async () => {}, readTextFile: async (p: string) => fsFiles.get(p) ?? '', writeTextFile: async (p: string, t: string) => { fsFiles.set(p, t); } }));
import { books, mk } from './fake';
// 假的 Google 試算表（./fake）驗證寫回與重讀
const SID = 'S'.repeat(25), DID = 'D'.repeat(25);
const R = (a: number, b: number) => [[a, b]] as [number, number][];
const F = (n: number) => ({ id: { col: 0, runs: R(1, n), open: true }, speaker: { col: 1, runs: R(1, n), open: true }, src: { col: 2, runs: R(1, n), open: true }, tgt: { col: 3, runs: R(1, n), open: true }, note: { col: 4, runs: R(1, n), open: true } });
const head = ['id', 'sp', 'src', 'tgt', 'note'];
async function boot(rows: string[][] | null, removed?: any) {
  vi.resetModules();
  const { useStore } = await import('../../state/store');
  const { useCloud } = await import('./config');
  const sync = await import('./sync');
  if (rows) { books.clear(); mk(SID, { T1: [head, ...rows] }); mk(DID, {}); }
  const n = books.get(SID)!.tabs[0].rows.length - 1;
  const conf = { sid: SID, title: 'Book ' + SID, project: 'P', tabs: [{ gid: 1, title: 'T1', fields: F(n) }], ...(removed ? { removed } : {}) };
  useStore.setState({ cloudMode: true, file: 0, sheetBy: {}, selBy: {}, project: { files: [], customMarks: [], glossary: [], dicts: [], projects: ['P'], refs: [] } as any });
  useCloud.setState({ cfg: { on: true, clientId: '', clientSecret: '', sheets: [conf as any], dataUrl: DID, activeData: DID }, active: DID, email: 'me@x', shared: [], conflicts: [] });
  sync.watchStore();
  sync.ensureStubs();
  expect(await sync.loadSheet(SID)).toBe(true);
  const ents = () => useStore.getState().project!.files.find((f) => f.fid === 'g:' + SID)!.sheets[0].entries;
  const patch = (uid: string, fn: (e: any) => any) => useStore.getState().aiPatch('g:' + SID, 0, uid, fn);
  return { useStore, useCloud, sync, ents, patch, G: () => books.get(SID)!.tabs[0].rows };
}

describe('雲端寫回後重讀', () => {
  it('剛插入的列設了標記，寫回後重讀還在', async () => {
    fsFiles.clear();
    const a = await boot([['a', '', 'SA', 'ta', ''], ['b', '', 'SB', 'tb', '']]);
    a.useStore.setState({ sheetBy: { 0: 0 }, selBy: { '0:0': 0 } });
    a.sync.rowOp('insert', [0], 1);
    await new Promise((r) => setTimeout(r, 100));
    a.useStore.setState({ selBy: { '0:0': 2 } });
    const n = a.ents()[1];
    a.patch(n.uid, (x) => ({ ...x, id: 'n1', src: 'NS', tgt: 'NT', mark: 'doubt' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(a.ents().map((e) => e.id + '/' + e.mark)).toEqual(['a/', 'n1/doubt', 'b/']);
  });

  it('改了 ID 的條目寫回後，標記還在', async () => {
    fsFiles.clear();
    const a = await boot([['a', '', 'SA', 'ta', ''], ['b', '', 'SB', 'tb', '']]);
    a.useStore.setState({ sheetBy: { 0: 0 }, selBy: { '0:0': 1 } });
    a.patch(a.ents()[0].uid, (x) => ({ ...x, mark: 'doubt' }));
    await a.sync.flush(SID, true);
    a.patch(a.ents()[0].uid, (x) => ({ ...x, id: 'a2' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(a.ents().map((e) => e.id + '/' + e.mark)).toEqual(['a2/doubt', 'b/']);
  });

  it('有隱藏列時，沒寫回的譯文重開後仍在原本那一條', async () => {
    fsFiles.clear();
    const rm = { rows: { '1': ['X\u00000'] } };
    let a = await boot([['X', '', 'S1', 't1', ''], ['X', '', 'S2', 't2', ''], ['X', '', 'S3', 't3', '']], rm);
    a.useStore.setState({ selBy: { '0:0': 0 } });
    (globalThis as any).__fail = true; a.patch(a.ents()[1].uid, (x) => ({ ...x, tgt: 'MINE-S3' }));
    await new Promise((r) => setTimeout(r, 2300)); await a.sync.saveCachesNow(); (globalThis as any).__fail = false;
    a = await boot(null, rm);
    expect(a.ents().map((e) => e.src + ':' + e.tgt)).toEqual(['S2:t2', 'S3:MINE-S3']);
  });

  it('更新原文新增的句子，寫回暫停時重讀不會被洗掉', async () => {
    fsFiles.clear();
    const a = await boot([['a', '', 'SA', 'ta', ''], ['b', '', 'SB', 'tb', '']]);
    a.useCloud.setState({ conflicts: [{ sid: SID, gid: 1, uid: 'zz', id: 'a', src: '', field: 'tgt', mine: 'm', theirs: 't' }] });
    const { blankEntry } = await import('../../model/cells');
    const out = [...a.ents(), { ...blankEntry(), id: 'N', src: 'NS', src0: 'NS', speaker: '無', pending: false }];
    await a.sync.applyCloudUpdate(SID, 0, out);
    await a.sync.refreshAll(true, SID);
    expect(a.ents().map((e) => e.id)).toEqual(['a', 'b', 'N']);
  });

  it('ID 只差前後空格的兩條：各自寫回自己的列，譯文不會變空白、也不會寫到另一條', async () => {
    for (const first of ['', 'old']) {
      fsFiles.clear();
      const a = await boot([['BGM ', '', 'S1', first, ''], ['BGM', '', '歌名《夜》', '', ''], [' BGM', '', 'S3', '', '']]);
      a.useStore.setState({ selBy: { '0:0': 0 } });
      a.patch(a.ents()[1].uid, (x) => ({ ...x, tgt: 'Song "夜"', mark: 'doubt' }));
      await a.sync.flush(SID, true);
      await a.sync.refreshAll(true, SID);
      expect(a.useCloud.getState().conflicts).toEqual([]);
      expect(a.G().slice(1).map((r) => r[3] ?? '')).toEqual([first, 'Song "夜"', '']);
      expect(a.ents().map((e) => e.tgt)).toEqual([first, 'Song "夜"', '']);
    }
  });

  it('譯文裡有中文：寫回後重讀還在', async () => {
    fsFiles.clear();
    const a = await boot([['a', '', '歌名《夜》', '', ''], ['b', '', 'SB', '', '']]);
    a.useStore.setState({ selBy: { '0:0': 1 } });
    a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: '夜 (Night)\n【夜】' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(a.ents()[0].tgt).toBe('夜 (Night)\n【夜】');
  });

  // 同 ID 的條目：在 Verso 讀取後，別人在 Google 上動了列
  const two = [['X', '', 'S1', '', ''], ['X', '', 'S2', '', '']];
  const tgts = (a: any) => a.G().slice(1).map((r: string[]) => (r[2] ?? '') + ':' + (r[3] ?? ''));
  it.each([['X'], ['']])('同 ID（%j）的列被插入、刪除、搬動：譯文寫到原文相同的那一列', async (id) => {
    const rows = two.map((r) => [id, ...r.slice(1)]);
    const cases: [(g: string[][]) => void, string[]][] = [
      [(g) => g.splice(1, 0, [id, '', 'S0', '', '']), ['S0:', 'S1:', 'S2:T2']],
      [(g) => g.splice(1, 1), ['S2:T2']],
      [(g) => g.push(g.splice(1, 1)[0]), ['S2:T2', 'S1:']],
    ];
    for (const [move, want] of cases) {
      fsFiles.clear();
      const a = await boot(rows);
      a.useStore.setState({ selBy: { '0:0': 0 } });
      a.patch(a.ents()[1].uid, (x) => ({ ...x, tgt: 'T2' }));
      move(a.G());
      await a.sync.flush(SID, true);
      expect(tgts(a)).toEqual(want);
      await a.sync.refreshAll(true, SID);
      expect(a.ents().map((e) => e.src + ':' + e.tgt)).toEqual(want);
    }
  });

  it('正在編輯的條目還沒寫回就重讀：譯文跟著原文走，不會跑到同 ID 的另一條', async () => {
    fsFiles.clear();
    const a = await boot(two);
    a.useStore.setState({ sheetBy: { 0: 0 }, selBy: { '0:0': 0 } });
    a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: 'T1' }));
    a.G().splice(1, 0, ['X', '', 'S0', '', '']);
    await a.sync.refreshAll(true, SID);
    expect(a.ents().map((e) => e.src + ':' + e.tgt)).toEqual(['S0:', 'S1:T1', 'S2:']);
    expect(new Set(a.ents().map((e) => e.uid)).size).toBe(3);
    await a.sync.flush(SID, true);
    expect(tgts(a)).toEqual(['S0:', 'S1:T1', 'S2:']);
  });

  it('同 ID 的那一列被刪掉：不寫到別條，並提醒', async () => {
    fsFiles.clear();
    const a = await boot(two);
    a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: 'T1' }));
    a.G().splice(1, 1);
    await a.sync.flush(SID, true);
    expect(tgts(a)).toEqual(['S2:']);
    expect(JSON.stringify(a.useStore.getState().toast)).toContain('X');
  });

  it('同 ID 的那一列只是原文被改：先不寫，重讀後照樣寫回；ID 不重複的直接寫', async () => {
    fsFiles.clear();
    const a = await boot([...two, ['Y', '', 'SY', '', '']]);
    a.useStore.setState({ selBy: { '0:0': 1 } });
    a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: 'T1' }));
    a.patch(a.ents()[2].uid, (x) => ({ ...x, tgt: 'TY' }));
    a.G()[1][2] = 'S1b'; a.G()[3][2] = 'SYb';
    await a.sync.flush(SID, true);
    expect(tgts(a)).toEqual(['S1b:', 'S2:', 'SYb:TY']);
    await a.sync.refreshAll(true, SID);
    await a.sync.flush(SID, true);
    expect(tgts(a)).toEqual(['S1b:T1', 'S2:', 'SYb:TY']);
  });

  it('沒寫回就關掉、期間同 ID 的列動過：重開後譯文還在原本那一條', async () => {
    fsFiles.clear();
    let a = await boot(two);
    a.useStore.setState({ selBy: { '0:0': 1 } });
    (globalThis as any).__fail = true; a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: 'T1' }));
    await a.sync.flush(SID, true); await a.sync.saveCachesNow(); (globalThis as any).__fail = false;
    a.G().splice(1, 0, ['X', '', 'S0', '', '']);
    a = await boot(null);
    expect(a.ents().map((e) => e.src + ':' + e.tgt)).toEqual(['S0:', 'S1:T1', 'S2:']);
  });
});
