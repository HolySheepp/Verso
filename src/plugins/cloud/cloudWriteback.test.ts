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

  // 標記、建議翻譯等：同 ID 的列被別人動過，仍跟著原文那一條
  const three = [['X', '', '第一句原文', 't1', ''], ['X', '', '完全不同的另一段話', 't2', ''], ['X', '', 'third line here', 't3', '']];
  const marks = (a: any) => a.ents().map((e: any) => e.src.slice(0, 3) + ':' + e.mark + '/' + e.sugg);
  const dataTab = () => books.get(DID)!.tabs.find((t) => t.title === SID)!;
  const settle = (a: any) => a.sync.flush(SID, true);
  it.each([['X'], ['']])('同 ID（%j）的列被插入、刪除、搬動：標記、建議翻譯跟著原文走，重開也一樣', async (id) => {
    const rows = three.map((r) => [id, ...r.slice(1)]);
    const cases: [(g: string[][]) => void, string[]][] = [
      [(g) => g.splice(1, 0, [id, '', 'NEW', '', '']), ['NEW:/', '第一句:/', '完全不:doubt/', 'thi:verified/S']],
      [(g) => g.splice(1, 1), ['完全不:doubt/', 'thi:verified/S']],
      [(g) => g.splice(2, 1), ['第一句:/', 'thi:verified/S']],
      [(g) => g.splice(1, 0, g.splice(3, 1)[0]), ['thi:verified/S', '第一句:/', '完全不:doubt/']],
    ];
    for (const reopen of [false, true]) for (const [move, want] of cases) {
      fsFiles.clear();
      let a = await boot(rows);
      a.useStore.setState({ selBy: { '0:0': 0 } });
      a.patch(a.ents()[1].uid, (x) => ({ ...x, mark: 'doubt' }));
      a.patch(a.ents()[2].uid, (x) => ({ ...x, mark: 'verified', sugg: 'S' }));
      await a.sync.flush(SID, true);
      const cells = a.G().slice(1).map((r) => r[3]);
      move(a.G());
      if (reopen) { fsFiles.clear(); a = await boot(null); } else await a.sync.refreshAll(true, SID);
      expect(marks(a)).toEqual(want);
      await settle(a);
      // 譯文欄的建議翻譯標示照樣還原；再讀一次也不變
      expect(a.ents().find((e) => e.sugg)!.tgt).toBe('t3');
      expect(cells[2]).toContain('Suggestion');
      await a.sync.refreshAll(true, SID);
      expect(marks(a)).toEqual(want);
    }
  });

  it('列動過之後直接改標記（還沒重讀）：寫到自己那一條，別條的標記不動', async () => {
    fsFiles.clear();
    const a = await boot(three);
    a.useStore.setState({ selBy: { '0:0': 0 } });
    a.patch(a.ents()[1].uid, (x) => ({ ...x, mark: 'doubt' }));
    await a.sync.flush(SID, true);
    a.G().splice(1, 0, ['X', '', 'NEW', '', '']);
    a.patch(a.ents()[2].uid, (x) => ({ ...x, mark: 'verified' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(marks(a)).toEqual(['NEW:/', '第一句:/', '完全不:doubt/', 'thi:verified/']);
  });

  it('列刪掉後貼回來：標記回到那一條；原文小改的標記還在', async () => {
    fsFiles.clear();
    const a = await boot(three);
    a.useStore.setState({ selBy: { '0:0': 0 } });
    a.patch(a.ents()[1].uid, (x) => ({ ...x, mark: 'doubt' }));
    await a.sync.flush(SID, true);
    const [cut] = a.G().splice(2, 1);
    await a.sync.refreshAll(true, SID); await settle(a);
    expect(marks(a)).toEqual(['第一句:/', 'thi:/']);
    a.G().push(cut);
    await a.sync.refreshAll(true, SID); await settle(a);
    expect(marks(a)).toEqual(['第一句:/', 'thi:/', '完全不:doubt/']);
    a.G()[3][2] = '完全不同的另一段話。';
    await a.sync.refreshAll(true, SID); await settle(a);
    a.G().splice(1, 0, ['X', '', 'NEW', '', '']);
    await a.sync.refreshAll(true, SID);
    expect(marks(a)).toEqual(['NEW:/', '第一句:/', 'thi:/', '完全不:doubt/']);
  });

  it('在 Verso 裡把同 ID 的一條原文整句換掉：標記還在', async () => {
    fsFiles.clear();
    const a = await boot(three);
    a.useStore.setState({ selBy: { '0:0': 0 } });
    a.patch(a.ents()[1].uid, (x) => ({ ...x, mark: 'doubt' }));
    await a.sync.flush(SID, true);
    a.patch(a.ents()[1].uid, (x) => ({ ...x, src: 'ZZZZ' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(marks(a)).toEqual(['第一句:/', 'ZZZ:doubt/', 'thi:/']);
  });

  it('舊版的資料表沒有原文欄：讀取後補上，其他內容不動；ID 不重複的不補', async () => {
    fsFiles.clear();
    await boot([...three, ['Y', '', 'SY', '', '']]);
    const old = ['分頁ID', '條目ID', '第幾個', '標記', '建議翻譯', '修改', '譯文', '寫入的譯文格', '備註藍色起點', '更新者', '更新時間', '原文更新', '留言'];
    const row = (id: string, n: string) => ['1', id, n, 'doubt', '', '', '', '', '', 'other@x', 'T', '', ''];
    books.get(DID)!.tabs.push({ gid: 50, title: SID, cols: 13, rows: [[...old], row('X', '1'), row('Y', '0')] });
    fsFiles.clear();
    const a = await boot(null);
    await settle(a);
    expect(dataTab().rows).toEqual([[...old, '原文'], [...row('X', '1'), '完全不同的另一段話'], row('Y', '0')]);
    a.G().splice(1, 0, ['X', '', 'NEW', '', '']);
    await a.sync.refreshAll(true, SID);
    expect(marks(a)).toEqual(['NEW:/', '第一句:/', '完全不:doubt/', 'thi:/', 'SY:doubt/']);
  });

  it('略過檢查（只存在這台電腦）：關掉期間同 ID 的列動過，重開後還在原本那一條', async () => {
    fsFiles.clear();
    let a = await boot(three);
    a.patch(a.ents()[1].uid, (x) => ({ ...x, skipCheck: true }));
    await a.sync.saveCachesNow();
    a.G().splice(1, 0, ['X', '', 'NEW', '', '']);
    a = await boot(null);
    expect(a.ents().map((e) => e.skipCheck)).toEqual([false, false, true, false]);
  });

  it('沒選發話者：照常讀寫，發話者留空，也不寫到別的欄', async () => {
    fsFiles.clear();
    const a = await boot([['a', '', 'SA', 'ta', ''], ['b', '', 'SB', 'tb', '']]);
    const conf = a.useCloud.getState().cfg.sheets[0];
    const tabs = conf.tabs.map((t) => ({ ...t, fields: { ...t.fields, speaker: null } }));
    a.useCloud.setState({ cfg: { ...a.useCloud.getState().cfg, sheets: [{ ...conf, tabs }] } });
    a.G()[1][1] = '不要動';
    await a.sync.refreshAll(true, SID);
    a.patch(a.ents()[0].uid, (x) => ({ ...x, tgt: '新譯文', mark: 'doubt' }));
    await a.sync.flush(SID, true);
    await a.sync.refreshAll(true, SID);
    expect(a.ents().map((e) => [e.id, e.speaker, e.tgt, e.mark])).toEqual([['a', '無', '新譯文', 'doubt'], ['b', '無', 'tb', '']]);
    expect(a.G()[1].slice(0, 4)).toEqual(['a', '不要動', 'SA', '新譯文']);
  });
});
