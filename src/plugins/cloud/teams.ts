// 團隊：一個團隊就是一份 Verso 資料表。
// - 加入過哪些團隊、自己取的暱稱存在這台電腦（config.teams）
// - 團隊名稱存在資料表「Verso設定」分頁裡「團隊名稱」那一列，團隊成員都看得到
import { addTab, appendRows, readTabs, sidOf, tabGrids, writeRows } from './api';
import { setConfig, useCloud, type CloudTeam } from './config';

const SET_TAB = 'Verso設定';
const SET_HEAD = ['設定', '內容', '更新者', '更新時間'];
export const TEAM_NAME_KEY = '團隊名稱';

export const teamUrl = (sid: string) => `https://docs.google.com/spreadsheets/d/${sid}/edit`;
/** 團隊在選單上顯示的名字：自己的暱稱，沒有就用團隊名稱，還沒讀到名稱就用資料表 ID */
export const teamLabel = (t: CloudTeam) => t.nick?.trim() || t.name?.trim() || t.sid;
export const teamsOf = () => useCloud.getState().cfg.teams ?? [];
/** 目前用的團隊（設定裡選的） */
export const currentTeam = () => sidOf(useCloud.getState().cfg.dataUrl ?? '') ?? '';

/** 改一個團隊的本地資料（暱稱、記下來的團隊名稱） */
export function patchTeam(sid: string, patch: Partial<CloudTeam>) {
  const list = teamsOf();
  const t = list.find((x) => x.sid === sid);
  if (!t) return;
  if (Object.entries(patch).every(([k, v]) => t[k as keyof CloudTeam] === v)) return;
  setConfig({ teams: list.map((x) => (x.sid === sid ? { ...x, ...patch } : x)) });
}

/** 換到某個團隊（雲端模式會照新的團隊重新讀取）；空字串：不用任何團隊 */
export const switchTeam = (sid: string) => setConfig({ dataUrl: sid ? teamUrl(sid) : '' });

/** 從加入的團隊裡移除（Google 上的資料表不動）；移除的是目前的團隊就變成沒有團隊 */
export function leaveTeam(sid: string) {
  setConfig({ teams: teamsOf().filter((x) => x.sid !== sid) });
  if (currentTeam() === sid) switchTeam('');
}

/** 之前用的資料表還不在團隊清單裡（這個版本以前加的）：補進去 */
export function migrateTeams() {
  const sid = currentTeam();
  if (sid && !teamsOf().some((x) => x.sid === sid)) setConfig({ teams: [...teamsOf(), { sid }] });
}

const isNoAccess = (e: unknown) => /^(403|404)\b/.test(String((e as { message?: string })?.message ?? e)) || /PERMISSION_DENIED|NOT_FOUND/.test(String(e));
export class NoAccess extends Error {}

/** 讀團隊名稱（還沒有「Verso設定」分頁或沒有那一列：空字串）；沒有權限丟 NoAccess */
export async function readTeamName(sid: string): Promise<string> {
  try {
    const tabs = await tabGrids(sid);
    if (!tabs.some((t) => t.title === SET_TAB)) return '';
    const [rows] = await readTabs(sid, [SET_TAB]);
    return (rows.find((r, i) => i > 0 && r[0] === TEAM_NAME_KEY)?.[1] ?? '').trim();
  } catch (e) { if (isNoAccess(e)) throw new NoAccess(); throw e; }
}

/** 寫團隊名稱；沒有權限丟 NoAccess */
export async function writeTeamName(sid: string, name: string) {
  try {
    const tabs = await tabGrids(sid);
    if (!tabs.some((t) => t.title === SET_TAB)) { await addTab(sid, SET_TAB, SET_HEAD.length); await writeRows(sid, SET_TAB, [{ row: 0, values: SET_HEAD }]); }
    const [rows] = await readTabs(sid, [SET_TAB]);
    const values = [TEAM_NAME_KEY, name, useCloud.getState().email ?? '', new Date().toISOString()];
    const row = rows.findIndex((r, i) => i > 0 && r[0] === TEAM_NAME_KEY);
    if (row > 0) await writeRows(sid, SET_TAB, [{ row, values }]);
    else await appendRows(sid, SET_TAB, [values]);
  } catch (e) { if (isNoAccess(e)) throw new NoAccess(); throw e; }
  patchTeam(sid, { name });
}

/** 確認有寫入權限（把團隊名稱原樣寫回去，內容不變）；沒有權限丟 NoAccess */
export async function checkWrite(sid: string, name: string) {
  if (name) await writeTeamName(sid, name);
}
