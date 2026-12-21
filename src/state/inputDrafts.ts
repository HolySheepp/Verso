// 打到一半的輸入（留言、自訂篩選條件）：離開再回來還在。記在本機，正常關閉軟體時清掉；意外關閉的話下次開啟還在
const KEY = 'verso-input-drafts';
let mem: Record<string, unknown> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function load(): Record<string, unknown> {
  if (mem) return mem;
  try { mem = JSON.parse(localStorage.getItem(KEY) || '{}') ?? {}; } catch { mem = {}; }
  return mem!;
}
function flush() {
  timer = null;
  try {
    if (mem && Object.keys(mem).length) localStorage.setItem(KEY, JSON.stringify(mem));
    else localStorage.removeItem(KEY);
  } catch { /* 存不下就算了 */ }
}

export function getInputDraft<T = string>(key: string): T | undefined {
  return load()[key] as T | undefined;
}

/** 存打到一半的輸入；empty 為 true（例如只有空格、換行）就刪掉 */
export function putInputDraft(key: string, value: unknown, empty = typeof value === 'string' ? !value.trim() : value == null) {
  const m = load();
  if (empty) { if (!(key in m)) return; delete m[key]; }
  else if (JSON.stringify(m[key]) === JSON.stringify(value)) return;
  else m[key] = value;
  if (!timer) timer = setTimeout(flush, 400);
}

/** 正常關閉軟體：全部清掉 */
export function clearInputDrafts() {
  mem = {};
  if (timer) { clearTimeout(timer); timer = null; }
  try { localStorage.removeItem(KEY); } catch { /* 忽略 */ }
}
