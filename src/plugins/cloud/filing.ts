// 雲端檔案的分類、已完成、設定：記在 Verso 資料表的「Verso分類」分頁，一列一筆（種類、ID、JSON），全團隊共享。
// 每次寫之前先讀最新的，只改自己動到的欄位；寫不上去的留著，下次同步再寫
import { tx } from '../../i18n';
import { applyFiling, emptyFiling, mergeMeta, type Filing, type FilingOp } from '../../model/filing';
import { showToast, useStore } from '../../state/store';
import { appendRows, errText, readTabs, writeRows } from './api';
import { dataSid, useCloud } from './config';
import { ensureTab } from './projects';

export const FILING_TAB = 'Verso分類';
const HEAD = ['種類', 'ID', '內容', '更新者', '更新時間'];
const KINDS = ['file', 'cat', 'proj'] as const;

/** 還沒寫進資料表的修改 */
let queue: FilingOp[] = [];
/** 正在寫的那一批 */
let writing: FilingOp[] = [];
let chain: Promise<void> = Promise.resolve();

function parse(rows: string[][]): { filing: Filing; at: Map<string, { row: number; v: object }> } {
  const ops: FilingOp[] = [];
  const at = new Map<string, { row: number; v: object }>();
  rows.forEach((r, i) => {
    const kind = KINDS.find((k) => k === r[0]);
    if (i === 0 || !kind || !r[1]) return;
    try {
      const v = JSON.parse(r[2] || '{}');
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      if (kind === 'cat' && (typeof v.project !== 'string' || typeof v.name !== 'string')) return;
      at.set(kind + '\u0000' + r[1], { row: i, v });
      ops.push({ kind, id: r[1], patch: v } as FilingOp);
    } catch { /* 壞掉的列不理 */ }
  });
  return { filing: applyFiling(emptyFiling(), ops), at };
}

/** 讀到的內容放進軟體；自己還沒寫上去的修改蓋在上面 */
export function takeFiling(rows: string[][]) {
  const next = applyFiling(parse(rows).filing, [...writing, ...queue]);
  const s = useStore.getState();
  if (JSON.stringify(next) !== JSON.stringify(s.filingCloud)) useStore.setState({ filingCloud: next });
}

export function writeFiling(ops: FilingOp[]) {
  queue.push(...ops);
  void flushFiling();
}

/** 把還沒寫的修改寫進資料表 */
export function flushFiling(): Promise<void> {
  chain = chain.then(async () => {
    const did = dataSid();
    if (!did || !queue.length) return;
    writing = queue; queue = [];
    try {
      await ensureTab(FILING_TAB, HEAD);
      const [rows] = await readTabs(did, [FILING_TAB]);
      const { at } = parse(rows);
      const done = new Map<string, { kind: string; id: string; v: Record<string, unknown> | undefined }>();
      for (const op of writing) {
        const k = op.kind + '\u0000' + op.id;
        const old = done.has(k) ? done.get(k)!.v : at.get(k)?.v;
        done.set(k, { kind: op.kind, id: op.id, v: mergeMeta(old, op.patch) });
      }
      const stamp = [useCloud.getState().email ?? '', new Date().toISOString()];
      const updates: { row: number; values: string[] }[] = [], adds: string[][] = [];
      for (const [k, x] of done) {
        const hit = at.get(k);
        // 刪掉的留一列空白（不刪列，別人正在寫的列才不會跑掉）
        const values = x.v ? [x.kind, x.id, JSON.stringify(x.v), ...stamp] : ['', '', '', '', ''];
        if (hit) { if (JSON.stringify(hit.v) !== JSON.stringify(x.v)) updates.push({ row: hit.row, values }); } else if (x.v) adds.push(values);
      }
      await writeRows(did, FILING_TAB, updates);
      if (adds.length) await appendRows(did, FILING_TAB, adds);
      writing = [];
    } catch (e) {
      // 換了資料表就不要了；其他情況下次同步再寫
      queue = did === dataSid() ? [...writing, ...queue] : queue;
      writing = [];
      showToast(tx('cloud.writeFailed', { name: tx('cloud.dataUrl'), reason: errText(e) }), { warn: true });
    }
  });
  return chain;
}

/** 換資料表、關掉雲端模式 */
export function clearFiling() {
  queue = []; writing = [];
  useStore.setState({ filingCloud: emptyFiling() });
}
