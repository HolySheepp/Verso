// 搜尋分頁的「基礎／進階」切換，和進階搜尋的條件設定（欄位、大小寫、包含／包含單詞、完全符合、位置）
import { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { tx } from '../i18n';
import { fz } from '../model/fonts';
import { COLS } from '../model/paste';
import { BASE_FIELDS, type AdvOpts, type SearchPos } from '../model/advSearch';
import { currentOf, searchScopeOf, useStore } from '../state/store';
import { Select } from './Select';
import { StateBox } from './FilterPanel';
import { IconChevD } from './icons';

/** 一排選一個的按鈕 */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange(v: T): void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: 'flex', flexShrink: 0, padding: 2, gap: 2, background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 7 }}>
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} className="dd" onClick={() => onChange(o.v)}
          style={{ height: 22, padding: '0 9px', border: 0, borderRadius: 5, fontSize: fz(11.5), whiteSpace: 'nowrap', background: value === o.v ? 'var(--accent)' : 'transparent', color: value === o.v ? '#ffffff' : 'var(--text2)' }}>{o.label}</button>
      ))}
    </div>
  );
}

/** 勾選框 */
export function Check({ on, label, onChange }: { on: boolean; label: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className="dd" onClick={() => onChange(!on)}
      style={{ height: 26, display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', border: 0, borderRadius: 6, background: 'transparent', color: 'var(--text)', fontSize: fz(12), whiteSpace: 'nowrap' }}>
      <StateBox v={on ? 1 : undefined} />{label}
    </button>
  );
}

/** 搜尋分頁上方：基礎／進階 */
export function SearchModeSwitch() {
  const adv = useStore((s) => s.searchAdv);
  return (
    <Seg value={adv ? 'adv' : 'basic'} label={tx('search.mode')} onChange={(v) => useStore.getState().set({ searchAdv: v === 'adv' })}
      options={[{ v: 'basic', label: tx('search.basic') }, { v: 'adv', label: tx('search.adv') }]} />
  );
}

const fieldLabel = (f: string) => (f === 'id' ? 'ID' : f.startsWith('x:') ? f.slice(2) : COLS.find((c) => c.key === f)?.label ?? f);

/** 要搜的欄：點開在下面展開勾選（沒勾的欄不搜；右側欄矮，不用浮出來的選單免得被切掉） */
function FieldPicker({ o, put }: { o: AdvOpts; put(p: Partial<AdvOpts>): void }) {
  const extras = useStore(useShallow((s) => [...new Set(currentOf(s).sheet.entries.flatMap((e) => e.extraNotes?.map((n) => 'x:' + n.name) ?? []))]));
  const all = [...BASE_FIELDS, ...extras, ...(o.fields ?? []).filter((f) => f.startsWith('x:') && !extras.includes(f))];
  const on = (f: string) => !o.fields || o.fields.includes(f);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = (f: string) => {
    const cur = o.fields ?? all;
    const next = cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f];
    put({ fields: all.every((x) => next.includes(x)) ? null : next });
  };
  const allState = !o.fields ? 1 : o.fields.length === 0 ? undefined : 'mixed';
  const summary = !o.fields ? tx('search.allFields') : o.fields.length ? o.fields.map(fieldLabel).join('、') : '—';
  const item: React.CSSProperties = { width: '100%', height: 28, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px', border: 0, borderRadius: 6, background: 'transparent', color: 'var(--text)', fontSize: fz(12.5), textAlign: 'left' };
  return (
    <div ref={box} style={{ minWidth: 0, flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <button type="button" className="fs" aria-haspopup="listbox" aria-expanded={open} aria-label={tx('search.fields')} onClick={() => setOpen(!open)}
        style={{ width: '100%', height: 28, display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px', background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 7, color: 'var(--text)', fontSize: fz(12) }}>
        <span style={{ flexGrow: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', textAlign: 'left' }}>{summary}</span>
        <IconChevD size={11} sw={2.4} style={{ transform: `rotate(${open ? 180 : 0}deg)`, transition: 'transform 160ms' }} />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable="true" aria-label={tx('search.fields')} style={{ padding: 4, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 1, background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8 }}>
          <button type="button" role="option" aria-selected={allState === 1} className="dd" style={{ ...item, fontWeight: 600, gridColumn: '1 / -1', borderBottom: '1px solid var(--line)', borderRadius: 0 }} onClick={() => put({ fields: o.fields ? null : [] })}>
            <StateBox v={allState} />{tx('search.allFields')}
          </button>
          {all.map((f) => (
            <button key={f} type="button" role="option" aria-selected={on(f)} className="dd" style={item} onClick={() => toggle(f)}>
              <StateBox v={on(f) ? 1 : undefined} />{fieldLabel(f)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 進階搜尋的條件設定（可以收起） */
const SCOPES = ['sheet', 'file', 'project', 'all'] as const;
/** 進階搜尋的範圍：下拉選單（有篩選時固定是篩選器） */
function ScopeSelect() {
  const scope = useStore((s) => s.searchScope);
  const locked = useStore((s) => searchScopeOf(s) === 'filter');
  const opts = locked ? [{ value: 'filter', label: tx('side.scope.filter') }] : SCOPES.map((v) => ({ value: v, label: tx(('side.scope.' + v) as 'side.scope.sheet') }));
  return <Select value={locked ? 'filter' : scope} options={opts} disabled={locked} ariaLabel={tx('search.scope')}
    onChange={(v) => useStore.getState().set({ searchScope: v as (typeof SCOPES)[number] })} style={{ width: 140, height: 28 }} />;
}

export function AdvOptions() {
  const o = useStore((s) => s.advOpts);
  const collapsed = useStore((s) => s.advCollapsed);
  const put = (p: Partial<AdvOpts>) => useStore.getState().set({ advOpts: { ...useStore.getState().advOpts, ...p } });
  const lab: React.CSSProperties = { flexShrink: 0, width: 40, fontSize: fz(11.5), color: 'var(--mute)' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <button type="button" className="ib" aria-expanded={!collapsed} onClick={() => useStore.getState().set({ advCollapsed: !collapsed })}
        style={{ alignSelf: 'flex-start', height: 22, display: 'flex', alignItems: 'center', gap: 5, padding: '0 6px 0 2px', background: 'transparent', border: 0, borderRadius: 6, color: 'var(--text2)', fontSize: fz(12) }}>
        <IconChevD size={12} sw={2.4} style={{ transform: `rotate(${collapsed ? -90 : 0}deg)`, transition: 'transform 160ms' }} />
        {tx('search.opts')}
      </button>
      {!collapsed && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 0 4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={lab}>{tx('search.scope')}</span>
            <ScopeSelect />
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <span style={{ ...lab, lineHeight: '28px' }}>{tx('search.fields')}</span>
            <FieldPicker o={o} put={put} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Check on={o.caseSens} label={tx('search.case')} onChange={(v) => put({ caseSens: v })} />
            <Seg value={o.word ? 'word' : 'contains'} label={tx('search.how')} onChange={(v) => put({ word: v === 'word' })}
              options={[{ v: 'contains', label: tx('search.contains') }, { v: 'word', label: tx('search.word') }]} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Check on={o.exact} label={tx('search.exact')} onChange={(v) => put({ exact: v })} />
            {!o.exact && (
              <Seg<SearchPos> value={o.pos} label={tx('search.pos')} onChange={(v) => put({ pos: v })}
                options={(['any', 'start', 'mid', 'end'] as const).map((v) => ({ v, label: tx(('search.pos.' + v) as 'search.pos.any') }))} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
