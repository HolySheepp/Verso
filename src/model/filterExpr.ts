// 條目欄的篩選條件清單：一串條件（每個可以是「是」或「非」），兩兩之間是「且」或「或」；
// 可以把連續幾個條件組成一組（只有一層，組本身沒有是／非）。「且」比「或」先算，組先算。
// 例：(A 且 B) 或 (非 C 且 B)

export type Join = 'and' | 'or';
/** 一個條件：key 是篩選的名字（標記 id、issues、note、talk、u:自訂條件 id…）；neg：「非」 */
export interface FCond { id: string; key: string; neg?: boolean }
/** 條件組：裡面的條件和它們之間的且／或 */
export interface FGroup { id: string; items: FCond[]; joins: Join[] }
export type FNode = FCond | FGroup;
/** 整個篩選：最上層的條件或組，joins[i] 是 nodes[i] 和 nodes[i+1] 之間 */
export interface Filter { nodes: FNode[]; joins: Join[] }
/** 一個存起來的篩選器；pub：存進團隊資料表跟同事共享（雲端檔案才有） */
export interface FilterSet { id: string; name: string; expr: Filter; pub?: boolean }

export const EMPTY_FILTER: Filter = { nodes: [], joins: [] };
export const isGroup = (n: FNode): n is FGroup => 'items' in n;
export const newNodeId = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const filterOn = (f: Filter) => f.nodes.length > 0;

/** 照「且」先算、「或」後算 */
function run<T>(items: T[], joins: Join[], test: (x: T) => boolean): boolean {
  if (!items.length) return true;
  let acc = test(items[0]);
  let any = false;
  for (let i = 1; i < items.length; i++) {
    if ((joins[i - 1] ?? 'or') === 'and') acc = acc && test(items[i]);
    else { any = any || acc; acc = test(items[i]); }
  }
  return any || acc;
}

/** 條目通不通過：has(key) 是這個條目符不符合那個條件 */
export function passes(f: Filter, has: (key: string) => boolean): boolean {
  const cond = (c: FCond) => (c.neg ? !has(c.key) : has(c.key));
  return run(f.nodes, f.joins, (n) => (isGroup(n) ? run(n.items, n.joins, cond) : cond(n)));
}

/** 篩選裡用到的全部條件 key */
export function usedKeys(f: Filter): Set<string> {
  const out = new Set<string>();
  for (const n of f.nodes) for (const c of isGroup(n) ? n.items : [n]) out.add(c.key);
  return out;
}

/** 拿掉用到某些 key 的條件（例如刪掉了自訂條件、標記）；組只剩一個條件時拆開 */
export const dropKeys = (f: Filter, gone: (key: string) => boolean): Filter => dropWhere(f, (c) => gone(c.key));

export const sameFilter = (a: Filter, b: Filter) => JSON.stringify(a) === JSON.stringify(b);

/** 清單裡的一列：條件（g 是所在的組）或兩個之間的且／或（at：在哪裡的第幾個） */
export type FRow =
  | { t: 'cond'; c: FCond; g?: FGroup; first?: boolean; last?: boolean }
  | { t: 'join'; join: Join; g?: FGroup; i: number };

/** 畫清單用：一列一列攤開 */
export function rowsOf(f: Filter): FRow[] {
  const out: FRow[] = [];
  f.nodes.forEach((n, i) => {
    if (i > 0) out.push({ t: 'join', join: f.joins[i - 1] ?? 'or', i: i - 1 });
    if (isGroup(n)) n.items.forEach((c, k) => {
      if (k > 0) out.push({ t: 'join', join: n.joins[k - 1] ?? 'or', g: n, i: k - 1 });
      out.push({ t: 'cond', c, g: n, first: k === 0, last: k === n.items.length - 1 });
    });
    else out.push({ t: 'cond', c: n });
  });
  return out;
}

/** 全部條件，照清單的順序 */
export const condsOf = (f: Filter): FCond[] => f.nodes.flatMap((n) => (isGroup(n) ? n.items : [n]));

/** 加一個條件：after 是清單裡選到的條件（在組裡就加進那個組，接在它後面）；沒選就加在最後。新的和前一個之間是「或」 */
export function addCond(f: Filter, key: string, after?: string): { f: Filter; id: string } {
  const c: FCond = { id: newNodeId(), key };
  if (after) {
    for (let i = 0; i < f.nodes.length; i++) {
      const n = f.nodes[i];
      if (isGroup(n)) {
        const k = n.items.findIndex((x) => x.id === after);
        if (k < 0) continue;
        const g: FGroup = { ...n, items: [...n.items.slice(0, k + 1), c, ...n.items.slice(k + 1)], joins: [...n.joins.slice(0, k), 'or', ...n.joins.slice(k)] };
        return { f: { nodes: f.nodes.map((x) => (x === n ? g : x)), joins: f.joins }, id: c.id };
      }
      if (n.id === after) return { f: { nodes: [...f.nodes.slice(0, i + 1), c, ...f.nodes.slice(i + 1)], joins: [...f.joins.slice(0, i), 'or', ...f.joins.slice(i)] }, id: c.id };
    }
  }
  return { f: { nodes: [...f.nodes, c], joins: f.nodes.length ? [...f.joins, 'or'] : [] }, id: c.id };
}

/** 拿掉一個條件 */
export const removeCond = (f: Filter, id: string): Filter => dropWhere(f, (c) => c.id === id);

/** 拿掉符合的條件；組只剩一個條件時拆開。拿掉的條件和前一個之間的且／或一起拿掉（第一個就拿掉後面那個） */
function dropWhere(f: Filter, gone: (c: FCond) => boolean): Filter {
  const pick = <T>(items: T[], joins: Join[], keep: (x: T) => boolean) => {
    const kept: T[] = [], js: Join[] = [];
    items.forEach((x, i) => {
      if (!keep(x)) return;
      if (kept.length) js.push(joins[i - 1] ?? 'or');
      kept.push(x);
    });
    return { kept, js };
  };
  const nodes = f.nodes.map((n): FNode | null => {
    if (!isGroup(n)) return gone(n) ? null : n;
    const { kept, js } = pick(n.items, n.joins, (c) => !gone(c));
    if (kept.length === n.items.length) return n;
    return !kept.length ? null : kept.length === 1 ? kept[0] : { ...n, items: kept, joins: js };
  });
  if (nodes.every((n, i) => n === f.nodes[i])) return f;
  const { kept, js } = pick(nodes, f.joins, (n) => !!n);
  return { nodes: kept as FNode[], joins: js };
}

/** 條件的「是／非」切換 */
export function toggleNeg(f: Filter, id: string): Filter {
  const flip = (c: FCond): FCond => (c.id === id ? { ...c, neg: !c.neg || undefined } : c);
  return { nodes: f.nodes.map((n) => (isGroup(n) ? { ...n, items: n.items.map(flip) } : flip(n))), joins: f.joins };
}

/** 且／或切換：g 是組 id（組裡的），i 是第幾個 */
export function toggleJoin(f: Filter, i: number, g?: string): Filter {
  const sw = (js: Join[]) => js.map((j, k): Join => (k === i ? (j === 'and' ? 'or' : 'and') : j));
  if (!g) return { nodes: f.nodes, joins: sw(f.joins) };
  return { nodes: f.nodes.map((n) => (isGroup(n) && n.id === g ? { ...n, joins: sw(n.joins) } : n)), joins: f.joins };
}

/** 選到的條件能不能組成一組：最上層、相鄰、至少兩個，回傳在 nodes 裡的範圍 */
export function groupable(f: Filter, ids: string[]): [number, number] | null {
  if (ids.length < 2) return null;
  const at = ids.map((id) => f.nodes.findIndex((n) => !isGroup(n) && n.id === id)).sort((a, b) => a - b);
  if (at[0] < 0 || at.some((x, k) => k > 0 && x !== at[k - 1] + 1)) return null;
  return [at[0], at[at.length - 1]];
}

/** 把選到的條件組成一組（中間的且／或留在組裡） */
export function makeGroup(f: Filter, ids: string[]): Filter {
  const r = groupable(f, ids);
  if (!r) return f;
  const [a, b] = r;
  const g: FGroup = { id: newNodeId(), items: f.nodes.slice(a, b + 1) as FCond[], joins: f.joins.slice(a, b) };
  return { nodes: [...f.nodes.slice(0, a), g, ...f.nodes.slice(b + 1)], joins: [...f.joins.slice(0, a), ...f.joins.slice(b)] };
}

/** 拆組：條件放回原處，組裡的且／或也留著 */
export function ungroup(f: Filter, gid: string): Filter {
  const at = f.nodes.findIndex((n) => isGroup(n) && n.id === gid);
  if (at < 0) return f;
  const g = f.nodes[at] as FGroup;
  return { nodes: [...f.nodes.slice(0, at), ...g.items, ...f.nodes.slice(at + 1)], joins: [...f.joins.slice(0, at), ...g.joins, ...f.joins.slice(at)] };
}
