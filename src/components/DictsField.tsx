// 「啟用的字典 x / y」按鈕：點開是照專案分類的清單，一個專案一欄。檔案、分類、專案的設定共用
import { useEffect, useRef, useState } from 'react';
import { tx } from '../i18n';
import { dictIdOf } from '../model/filing';
import { fz } from '../model/fonts';
import type { DictInfo } from '../model/types';
import { IconChevD } from './icons';

export interface Follow { key: string; label: string; on: boolean; pick(): void }

export function DictsField({ dicts, isOn, onToggle, follows = [] }: {
  dicts: DictInfo[];
  /** null：選了好幾個檔案，有的開有的關 */
  isOn(d: DictInfo): boolean | null;
  onToggle(d: DictInfo, on: boolean): void;
  /** 「依照分類」「依照專案」；勾著時下面的字典變灰，但還是可以點 */
  follows?: Follow[];
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const following = follows.some((f) => f.on);
  const projects = [...new Set(dicts.map((d) => d.project))];
  const width = Math.min(window.innerWidth - 32, Math.max(260, projects.length * 190 + 20));
  const open = () => {
    const r = btn.current!.getBoundingClientRect();
    setPos({ left: Math.max(16, Math.min(r.left, window.innerWidth - width - 16)), top: r.bottom + 4 });
  };
  // 下面放不下：往上移
  useEffect(() => {
    if (!pos || !pop.current) return;
    const r = pop.current.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 12) setPos({ ...pos, top: Math.max(12, window.innerHeight - 12 - r.height) });
    pop.current.querySelector('input')?.focus();
  }, [!!pos]);
  const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, padding: '0 6px', borderRadius: 6, fontSize: fz(12.5), minWidth: 0 };
  return (
    <>
      <button ref={btn} type="button" className="fs" aria-haspopup="dialog" aria-expanded={!!pos} onClick={() => (pos ? setPos(null) : open())}
        style={{ height: 36, width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 8, color: 'var(--text)', fontSize: fz(13), textAlign: 'left' }}>
        <span>{tx('side.017')}</span>
        <span style={{ color: 'var(--accent2)' }}>{dicts.filter((d) => isOn(d)).length} / {dicts.length}</span>
        <span style={{ flexGrow: 1, textAlign: 'right', fontSize: fz(11.5), color: 'var(--mute)' }}>{follows.find((f) => f.on)?.label ?? ''}</span>
        <IconChevD size={13} stroke="var(--mute)" />
      </button>
      {pos && <>
        <div onMouseDown={(e) => { e.preventDefault(); setPos(null); }} style={{ position: 'fixed', inset: 0, zIndex: 60 }} />
        <div ref={pop} role="dialog" aria-label={tx('side.017')} className="pop"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPos(null); btn.current?.focus(); } }}
          style={{ position: 'fixed', left: pos.left, top: pos.top, width, maxHeight: 'min(60vh, 480px)', overflowY: 'auto', boxSizing: 'border-box', zIndex: 61 }}>
          {follows.length > 0 && (
            <div style={{ display: 'flex', gap: 12, padding: '2px 2px 6px', marginBottom: 6, borderBottom: '1px solid var(--line3)' }}>
              {follows.map((f) => (
                <label key={f.key} className="dd" style={{ ...row, cursor: 'pointer' }}><input type="checkbox" checked={f.on} onChange={() => { if (!f.on) f.pick(); }} />{f.label}</label>
              ))}
            </div>
          )}
          {!dicts.length && <div style={{ padding: 8, fontSize: fz(12.5), color: 'var(--mute)' }}>{tx('projset.noDicts')}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '8px 10px', opacity: following ? 0.5 : 1 }}>
            {projects.map((p) => (
              <div key={p} role="group" aria-label={p} style={{ minWidth: 0 }}>
                <div className="pop-title" style={{ padding: '4px 6px' }}>{p}</div>
                {dicts.filter((d) => d.project === p).map((d) => {
                  const on = isOn(d);
                  return (
                    <label key={dictIdOf(d)} className="dd" title={d.name} style={{ ...row, cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!on} ref={(el) => { if (el) el.indeterminate = on === null; }} onChange={() => onToggle(d, !on)} />
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </>}
    </>
  );
}
