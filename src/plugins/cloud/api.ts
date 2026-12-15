// 跟 Google 打交道：登入在桌面外殼（src-tauri/src/plugins/cloud），這裡只組請求、整理結果
import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { tx } from '../../i18n';
import { colName } from '../../model/importSel';
import { showToast } from '../../state/store';

/** 被 Google 限流時：wait 是等待中的提示（同步按鈕顯示驚嘆號，滑鼠停留顯示這段），trying 是正在重試（同步按鈕轉圈） */
export const useRate = create<{ wait: string; trying: boolean }>(() => ({ wait: '', trying: false }));
/** 這一波限流已經提示過了：之後的重試不再跳提示，等到有一次成功才算結束 */
let rateToasted = false;

/**
 * 呼叫 Google Sheets API（path 接在 spreadsheets/ 後面）。
 * 每分鐘的請求次數用完了（很大的檔案、很多人同時用）：第一次提示一下，之後在背景一直等一陣子再重試，直到成功（Google 的上限是照每分鐘算的）
 */
const RATE_WAIT = [5, 10, 20, 30];
const call = async <T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => {
  for (let k = 0; ; k++) {
    if (useRate.getState().wait && !useRate.getState().trying) useRate.setState({ trying: true });
    try {
      const out = await invoke<T>('cloud_api', { method, path, body: body ?? null });
      if (useRate.getState().wait) useRate.setState({ wait: '', trying: false });
      rateToasted = false;
      return out;
    } catch (e) {
      if (String(e) !== 'rate-limited') {
        if (useRate.getState().wait) useRate.setState({ wait: '', trying: false });
        throw e;
      }
      const s = RATE_WAIT[Math.min(k, RATE_WAIT.length - 1)];
      const msg = tx('cloud.rateWait', { s });
      if (!rateToasted) { rateToasted = true; showToast(msg, { warn: true }); }
      useRate.setState({ wait: msg, trying: false });
      await new Promise((r) => setTimeout(r, s * 1000));
    }
  }
};

export const login = (clientId: string, clientSecret: string) => invoke<string>('cloud_login', { clientId, clientSecret });
export const loginStatus = () => invoke<string | null>('cloud_status');
export const logout = () => invoke('cloud_logout');
/** 這個版本有沒有內建 Google 用戶端（發布時從專案外面的檔案編進去） */
export const builtinClient = () => invoke<boolean>('cloud_builtin');

/** 從網址取出試算表 ID（直接貼 ID 也可以） */
export function sidOf(url: string): string | null {
  const t = url.trim();
  const m = t.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(t) ? t : null;
}

/** 分頁名稱放進範圍時要加引號 */
const q = (title: string) => `'${title.replace(/'/g, "''")}'`;

export interface Meta { title: string; tabs: { gid: number; title: string }[] }

/** 試算表名稱與各分頁 */
export async function meta(sid: string): Promise<Meta> {
  const r = await call<{ properties: { title: string }; sheets: { properties: { sheetId: number; title: string; index: number } }[] }>(
    'GET', `${sid}?fields=properties.title,sheets.properties(sheetId,title,index)`);
  return {
    title: r.properties.title,
    tabs: [...r.sheets].sort((a, b) => a.properties.index - b.properties.index).map((s) => ({ gid: s.properties.sheetId, title: s.properties.title })),
  };
}

const cell = (v: unknown) => (v === undefined || v === null ? '' : String(v));

/** 格子的樣子（設定 Google 表時的預覽用）：底色、字的顏色、粗體、斜體、刪除線 */
export interface CellLook { bg?: string; fg?: string; b?: boolean; i?: boolean; s?: boolean }
type GCol = { red?: number; green?: number; blue?: number; alpha?: number };
const css = (c?: GCol) => (c ? `rgb(${Math.round((c.red ?? 0) * 255)}, ${Math.round((c.green ?? 0) * 255)}, ${Math.round((c.blue ?? 0) * 255)})` : undefined);
/** 一開始讀的格式列數（之後的列在背景一段一段補讀，見 moreLooks） */
export const LOOK_ROWS = 1500;
/** 一次讀好幾個分頁前面幾列的格式（一個請求；太多列只讀前 maxRows 列，免得太大） */
export async function readLooksMany(sid: string, titles: string[], maxRows = LOOK_ROWS): Promise<(CellLook | undefined)[][][]> {
  if (!titles.length) return [];
  const ranges = titles.map((t) => 'ranges=' + encodeURIComponent(`${q(t)}!A1:AZ${maxRows}`)).join('&');
  const r = await call<{ sheets?: { data?: { rowData?: { values?: { effectiveFormat?: { backgroundColor?: GCol; textFormat?: { foregroundColor?: GCol; bold?: boolean; italic?: boolean; strikethrough?: boolean } } }[] }[] }[] }[] }>(
    'GET', `${sid}?${ranges}&fields=sheets.data.rowData.values.effectiveFormat(backgroundColor,textFormat(foregroundColor,bold,italic,strikethrough))`);
  return (r.sheets ?? []).map((sh) => (sh.data?.[0]?.rowData ?? []).map((row) => (row.values ?? []).map((v) => {
    const f = v.effectiveFormat;
    if (!f) return undefined;
    const t = f.textFormat;
    return { bg: css(f.backgroundColor), fg: css(t?.foregroundColor), ...(t?.bold ? { b: true } : {}), ...(t?.italic ? { i: true } : {}), ...(t?.strikethrough ? { s: true } : {}) };
  })));
}

/** 讀一個分頁第 from～to 列（從 0 算，不含 to）的格式；沒給時讀前面 LOOK_ROWS 列 */
export async function readLooks(sid: string, title: string, cols: number, from = 0, to = LOOK_ROWS): Promise<(CellLook | undefined)[][]> {
  const range = encodeURIComponent(`${q(title)}!A${from + 1}:${colName(Math.max(0, cols - 1))}${to}`);
  const r = await call<{ sheets?: { data?: { rowData?: { values?: { effectiveFormat?: { backgroundColor?: GCol; textFormat?: { foregroundColor?: GCol; bold?: boolean; italic?: boolean; strikethrough?: boolean } } }[] }[] }[] }[] }>(
    'GET', `${sid}?ranges=${range}&fields=sheets.data.rowData.values.effectiveFormat(backgroundColor,textFormat(foregroundColor,bold,italic,strikethrough))`);
  const rows = r.sheets?.[0]?.data?.[0]?.rowData ?? [];
  return rows.map((row) => (row.values ?? []).map((v) => {
    const f = v.effectiveFormat;
    if (!f) return undefined;
    const t = f.textFormat;
    return { bg: css(f.backgroundColor), fg: css(t?.foregroundColor), ...(t?.bold ? { b: true } : {}), ...(t?.italic ? { i: true } : {}), ...(t?.strikethrough ? { s: true } : {}) };
  }));
}

/**
 * 列數很多的分頁：前面 n 列的格式讀過了，再讀接下來的一段（預覽才看得到後面的顏色，照顏色篩選也才準）。
 * 回傳補上後的格式和讀到第幾列
 */
export async function moreLooks(sid: string, title: string, cols: number, looks: (CellLook | undefined)[][], n: number, total: number, chunk = 2000): Promise<{ looks: (CellLook | undefined)[][]; n: number }> {
  const to = Math.min(total, n + chunk);
  const part = await readLooks(sid, title, cols, n, to);
  // 前面最後幾列沒有格式時 Google 不回傳：先補空的，讓這一段對到正確的列
  const pad = Array.from({ length: Math.max(0, n - looks.length) }, () => [] as (CellLook | undefined)[]);
  return { looks: [...looks.slice(0, n), ...pad, ...part], n: to };
}

/** 讀好幾個分頁的全部內容（顯示的文字） */
export async function readTabs(sid: string, titles: string[]): Promise<string[][][]> {
  if (!titles.length) return [];
  const ranges = titles.map((t) => 'ranges=' + encodeURIComponent(q(t))).join('&');
  const r = await call<{ valueRanges?: { values?: unknown[][] }[] }>('GET', `${sid}/values:batchGet?${ranges}&majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`);
  return titles.map((_, i) => (r.valueRanges?.[i]?.values ?? []).map((row) => row.map(cell)));
}

/** 讀一個分頁的幾欄（每欄從第 1 列起的內容） */
export async function readCols(sid: string, title: string, cols: number[]): Promise<string[][]> {
  const ranges = cols.map((c) => 'ranges=' + encodeURIComponent(`${q(title)}!${colName(c)}:${colName(c)}`)).join('&');
  const r = await call<{ valueRanges?: { values?: unknown[][] }[] }>('GET', `${sid}/values:batchGet?${ranges}&majorDimension=COLUMNS&valueRenderOption=FORMATTED_VALUE`);
  return cols.map((_, i) => (r.valueRanges?.[i]?.values?.[0] ?? []).map(cell));
}

/** 寫好幾格（照原樣寫入文字，不會被當成公式） */
export async function writeCells(sid: string, cells: { title: string; row: number; col: number; value: string }[]) {
  if (!cells.length) return;
  await call('POST', `${sid}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: cells.map((c) => ({ range: `${q(c.title)}!${colName(c.col)}${c.row + 1}`, values: [[c.value]] })),
  });
}

/** 在分頁的第 at 欄（從 0 起算）插入一個空白欄 */
export async function insertCol(sid: string, gid: number, at: number) {
  await call('POST', `${sid}:batchUpdate`, {
    requests: [{ insertDimension: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: at, endIndex: at + 1 }, inheritFromBefore: true } }],
  });
}

/** 錯誤翻成看得懂的話 */
export function errText(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e);
  if (m === 'not-signed-in') return tx('cloud.errLogin');
  if (m === 'no-client') return tx('cloud.errClient');
  if (m === 'timeout') return tx('cloud.errTimeout');
  if (m === 'rate-limited') return tx('cloud.errRateLimit');
  if (/^403\b/.test(m)) return tx('cloud.errDenied');
  if (/^404\b/.test(m)) return tx('cloud.errNotFound');
  if (/error sending request|dns|connect/i.test(m)) return tx('cloud.errNetwork');
  return tx('cloud.errOther', { msg: m.length > 120 ? m.slice(0, 120) + '…' : m });
}

/** 有格式的文字：runs 是從第幾個字開始換樣式（刪除線、藍色） */
export interface Rich { text: string; runs: { start: number; strike?: boolean; blue?: boolean }[] }

// Google 試算表色盤裡的「藍色」（#0000ff）
const BLUE = { red: 0, green: 0, blue: 1 };

/** 寫好幾格有格式的文字（gid 是分頁 ID）；沒有 runs 的格子會清掉原本的文字格式 */
export async function writeRich(sid: string, cells: { gid: number; row: number; col: number; rich: Rich }[]) {
  if (!cells.length) return;
  await call('POST', `${sid}:batchUpdate`, {
    requests: cells.map((c) => ({
      updateCells: {
        start: { sheetId: c.gid, rowIndex: c.row, columnIndex: c.col },
        rows: [{ values: [{
          userEnteredValue: { stringValue: c.rich.text },
          textFormatRuns: c.rich.runs.filter((r) => r.start < c.rich.text.length).map((r) => ({
            startIndex: r.start,
            format: { ...(r.strike ? { strikethrough: true } : {}), ...(r.blue || r.strike ? { foregroundColorStyle: { rgbColor: BLUE } } : {}) },
          })),
        }] }],
        fields: 'userEnteredValue,textFormatRuns',
      },
    })),
  });
}

/** 寫好幾列（從第 row 列起，A 欄開始） */
export async function writeRows(sid: string, title: string, rows: { row: number; values: string[] }[]) {
  if (!rows.length) return;
  await call('POST', `${sid}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: rows.map((r) => ({ range: `${q(title)}!A${r.row + 1}`, values: [r.values] })),
  });
}

/** 寫一格（row、col 從 0 起算） */
export async function writeCell(sid: string, title: string, row: number, col: number, value: string) {
  await call('POST', `${sid}/values:batchUpdate`, { valueInputOption: 'RAW', data: [{ range: `${q(title)}!${colName(col)}${row + 1}`, values: [[value]] }] });
}

/** 接在表的最後面加幾列；回傳第一列的位置（從 0 起算） */
export async function appendRows(sid: string, title: string, rows: string[][]): Promise<number> {
  const r = await call<{ updates?: { updatedRange?: string } }>('POST',
    `${sid}/values/${encodeURIComponent(q(title) + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: rows });
  const m = r.updates?.updatedRange?.match(/![A-Z]+(\d+)/);
  return m ? Number(m[1]) - 1 : -1;
}

/** 新增一個分頁：只有一列、cols 欄（Google 預設 1000 列 26 欄，會佔掉試算表的格子上限）；之後加在最後的列會自動長出來 */
export async function addTab(sid: string, title: string, cols: number): Promise<number> {
  const r = await call<{ replies?: { addSheet?: { properties?: { sheetId?: number } } }[] }>('POST', `${sid}:batchUpdate`, { requests: [{ addSheet: { properties: { title, gridProperties: { rowCount: 1, columnCount: cols } } } }] });
  return r.replies?.[0]?.addSheet?.properties?.sheetId ?? -1;
}

/** 分頁改名 */
export async function renameTab(sid: string, gid: number, title: string) {
  await call('POST', `${sid}:batchUpdate`, { requests: [{ updateSheetProperties: { properties: { sheetId: gid, title }, fields: 'title' } }] });
}

/** 刪掉分頁 */
export async function deleteTab(sid: string, gid: number) {
  await call('POST', `${sid}:batchUpdate`, { requests: [{ deleteSheet: { sheetId: gid } }] });
}

/** 刪掉幾列（從 0 起算）；從下面往上刪，位置才不會跑掉 */
export async function deleteRows(sid: string, gid: number, rows: number[]) {
  if (!rows.length) return;
  await call('POST', `${sid}:batchUpdate`, {
    requests: [...new Set(rows)].sort((a, b) => b - a).map((r) => ({ deleteDimension: { range: { sheetId: gid, dimension: 'ROWS', startIndex: r, endIndex: r + 1 } } })),
  });
}

/** 各分頁的 ID 和格子大小（資料表加欄位時看夠不夠） */
export async function tabGrids(sid: string): Promise<{ gid: number; title: string; rows: number; cols: number }[]> {
  const r = await call<{ sheets: { properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[] }>(
    'GET', `${sid}?fields=sheets.properties(sheetId,title,gridProperties)`);
  return r.sheets.map((s) => ({ gid: s.properties.sheetId, title: s.properties.title, rows: s.properties.gridProperties?.rowCount ?? 0, cols: s.properties.gridProperties?.columnCount ?? 0 }));
}

/** 分頁的欄數不到 n 欄：在右邊補到 n 欄（資料表新增欄位用，舊資料不動） */
export async function ensureCols(sid: string, title: string, n: number) {
  const t = (await tabGrids(sid)).find((x) => x.title === title);
  if (!t || t.cols >= n) return;
  await call('POST', `${sid}:batchUpdate`, { requests: [{ appendDimension: { sheetId: t.gid, dimension: 'COLUMNS', length: n - t.cols } }] });
}

type GColor = { red?: number; green?: number; blue?: number };
/** Verso 寫的藍字（現在的 #0000ff 或之前的深寶藍色） */
const isBlue = (c?: GColor) => !!c && (c.blue ?? 0) > 0.5 && (c.red ?? 0) < 0.3 && (c.green ?? 0) < 0.45;

/** 讀一欄每一格的文字和格式（刪除線、藍字）；回傳以列為索引（從 0 起算） */
export async function readRich(sid: string, title: string, col: number): Promise<Rich[]> {
  const L = colName(col);
  const fields = 'sheets(data(startRow,rowData(values(formattedValue,textFormatRuns))))';
  const r = await call<{ sheets?: { data?: { startRow?: number; rowData?: { values?: { formattedValue?: string; textFormatRuns?: { startIndex?: number; format?: { strikethrough?: boolean; foregroundColor?: GColor; foregroundColorStyle?: { rgbColor?: GColor } } }[] }[] }[] }[] }[] }>(
    'GET', `${sid}?ranges=${encodeURIComponent(`${q(title)}!${L}:${L}`)}&fields=${encodeURIComponent(fields)}`);
  const d = r.sheets?.[0]?.data?.[0];
  const out: Rich[] = [];
  (d?.rowData ?? []).forEach((row, i) => {
    const v = row.values?.[0];
    out[(d?.startRow ?? 0) + i] = {
      text: v?.formattedValue ?? '',
      runs: (v?.textFormatRuns ?? []).map((x) => ({
        start: x.startIndex ?? 0,
        ...(x.format?.strikethrough ? { strike: true } : {}),
        ...(isBlue(x.format?.foregroundColorStyle?.rgbColor ?? x.format?.foregroundColor) ? { blue: true } : {}),
      })),
    };
  });
  return out;
}

/** 在第 at 列（從 0 起算）插入 count 列空白列 */
export async function insertRowsAt(sid: string, gid: number, at: number, count: number) {
  await call('POST', `${sid}:batchUpdate`, {
    requests: [{ insertDimension: { range: { sheetId: gid, dimension: 'ROWS', startIndex: at, endIndex: at + count }, inheritFromBefore: at > 0 } }],
  });
}

/** 依序搬動好幾列：每一步把 from 那一列搬到 to 的位置之前（Google 的 destinationIndex） */
export async function moveRowsSeq(sid: string, gid: number, moves: { from: number; to: number }[]) {
  if (!moves.length) return;
  await call('POST', `${sid}:batchUpdate`, {
    requests: moves.map((m) => ({ moveDimension: { source: { sheetId: gid, dimension: 'ROWS', startIndex: m.from, endIndex: m.from + 1 }, destinationIndex: m.to } })),
  });
}

/** 刪掉分頁的幾欄（從 0 起算）；從右往左刪，位置才不會跑掉 */
export async function deleteCols(sid: string, gid: number, cols: number[]) {
  if (!cols.length) return;
  await call('POST', `${sid}:batchUpdate`, {
    requests: [...new Set(cols)].sort((a, b) => b - a).map((c) => ({ deleteDimension: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: c, endIndex: c + 1 } } })),
  });
}

/** 讀一個分頁從第 from 列（從 0 起算）到最後的內容，A 到 cols 欄 */
export async function readFrom(sid: string, title: string, from: number, cols: number): Promise<string[][]> {
  const r = await call<{ values?: unknown[][] }>('GET', `${sid}/values/${encodeURIComponent(`${q(title)}!A${from + 1}:${colName(cols - 1)}`)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`);
  return (r.values ?? []).map((row) => row.map(cell));
}

/** 清掉一個分頁的全部內容（格子還在） */
export async function clearTab(sid: string, title: string) {
  await call('POST', `${sid}/values/${encodeURIComponent(q(title))}:clear`, {});
}

/** 一次讀好幾個分頁，各自從第 from 列（從 0 起算）讀到最後，A 到 cols 欄 */
export async function readFromMany(sid: string, list: { title: string; from: number }[], cols: number): Promise<string[][][]> {
  if (!list.length) return [];
  const ranges = list.map((x) => 'ranges=' + encodeURIComponent(`${q(x.title)}!A${x.from + 1}:${colName(cols - 1)}`)).join('&');
  const r = await call<{ valueRanges?: { values?: unknown[][] }[] }>('GET', `${sid}/values:batchGet?${ranges}&majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`);
  return list.map((_, i) => (r.valueRanges?.[i]?.values ?? []).map((row) => row.map(cell)));
}

/** 修剪分頁：只留前 rows 列、前 cols 欄（多的格子刪掉，不佔試算表的格數上限） */
export async function trimGrid(sid: string, gid: number, have: { rows: number; cols: number }, keep: { rows: number; cols: number }) {
  const requests = [
    ...(have.rows > keep.rows && keep.rows >= 1 ? [{ deleteDimension: { range: { sheetId: gid, dimension: 'ROWS', startIndex: keep.rows, endIndex: have.rows } } }] : []),
    ...(have.cols > keep.cols && keep.cols >= 1 ? [{ deleteDimension: { range: { sheetId: gid, dimension: 'COLUMNS', startIndex: keep.cols, endIndex: have.cols } } }] : []),
  ];
  if (requests.length) await call('POST', `${sid}:batchUpdate`, { requests });
}
