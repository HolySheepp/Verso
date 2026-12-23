import { tx, txSplit } from '../i18n';
import { QsKeyInput, QuickSearchSection } from './QuickSearch';
import { addLangPacks } from '../data/langpacks';
import { isFixedListCombo } from './Shortcuts';
import { BUILTIN_LANGS, PACK } from '../i18n/lang';
import { useEffect, useState, useRef } from 'react';
import { showToast, useStore } from '../state/store';
import { BUILTIN_MARKS, MARK_COLORS, markColorCss, SYMBOLS, checkMarkText, markVisual, type MarkVisual } from '../model/marks';
import type { CustomMark, SymbolId } from '../model/types';
import { MarkIcon } from './MarkIcon';
import { plugins } from '../plugins/registry';
import { IconPlus, IconTrash, IconWinClose } from './icons';
import { CHECKS } from '../model/checks';
import { ConfirmDialog } from './ConfirmDialog';
import { pickSaveRoot, refreshLangPacks } from '../state/saver';
import { ColorPicker } from './ColorPicker';
import { FontSelect } from './FontSelect';
import { Select } from './Select';
import { DEFAULT_FONTS, FONT_SLOTS, MAX_PT, MIN_PT, OVERFLOWS, isDefaultFont, overflowOf, pushRecent, type FontSetting, type FontSlot, type Overflow } from '../model/fonts';
import { useEffectiveTheme } from './useTheme';
import { ACCENTS, MAX_CUSTOM_ACCENTS } from '../model/color';
import { ACTION_LABELS, CONTEXTS, CONTEXT_ACTIONS, comboOf, createTabHold, defaultBindings, type ActionId, type ShortcutContext } from '../model/shortcuts';
import { fz } from '../model/fonts';
import { Check } from './AdvSearch';
import type { DictSettings, SkipRule } from '../model/skipTerm';

// 設定目前只有「標記」「檢查」分類有內容，其他分類只有外觀
const SECTIONS = ['general', 'dict', 'modes', 'marks', 'checks', 'shortcuts', 'quick', 'appearance'];
const READY = ['general', 'dict', 'marks', 'checks', 'shortcuts', 'quick', 'appearance'];
/** 設定分類的名稱 */
const sectionLabel = (sec: string) => ({ dev: tx('settings.devSection'), general: tx('settings.001'), dict: tx('side.001'), modes: tx('settings.002'), marks: tx('settings.003'), checks: tx('settings.004'), shortcuts: tx('settings.005'), quick: tx('qs.enable'), appearance: tx('settings.006') } as Record<string, string>)[sec] ?? sec;

const h3: React.CSSProperties = { margin: 0, fontSize: fz(12), fontWeight: 600, letterSpacing: 1, color: 'var(--text2)' };

export function SettingsDialog() {
  const open = useStore((s) => s.settingsOpen);
  const customs = useStore((s) => s.project!.customMarks);
  const askDeleteMark = useStore((s) => s.askDeleteMark);
  const { set, addCustomMark, deleteCustomMark } = useStore.getState();

  const [name, setName] = useState('');
  const [type, setType] = useState<'sym' | 'text'>('sym');
  const [sym, setSym] = useState<SymbolId>('star');
  const [text, setText] = useState('');
  const [color, setColor] = useState('#4fb3a9');
  const [section, setSection] = useState('general');
  const overDict = useStore((s) => !!s.termDraft || s.dictPasteOpen || s.manageDictsOpen);
  // 外掛的設定分類（例如「雲端」）
  const pluginSections = plugins.flatMap((p) => (p.SettingsSection ? [p.SettingsSection] : []));
  const pluginSection = pluginSections.find((p) => p.id === section);
  const devMode = useStore((s) => s.devMode);
  const devClicks = useRef<{ n: number; t: number }>({ n: 0, t: 0 });
  const [devShake, setDevShake] = useState({ k: 0, n: 0 });
  const onDevClick = () => {
    const now = Date.now();
    const c = devClicks.current;
    c.n = now - c.t < 1500 ? c.n + 1 : 1;
    c.t = now;
    if (c.n >= 5) {
      c.n = 0;
      const on = !useStore.getState().devMode;
      // 關掉開發者模式時「顯示字句 ID」也一起關
      useStore.getState().set(on ? { devMode: true } : { devMode: false, showIds: false, aiEnabled: false });
      if (!on && section === 'dev') setSection('general');
      showToast(on ? tx('settings.devOn') : tx('settings.devOff'));
    }
    setDevShake({ k: devShake.k + 1, n: Math.min(c.n || 5, 5) });
  };
  // 開色盤時設定視窗先收起來，讓使用者直接在主畫面上看顏色
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!open) return;
    const want = useStore.getState().settingsSection;
    setSection(want ?? 'general');
    setPicking(false);
    if (want) useStore.getState().set({ settingsSection: null });
  }, [open]);

  if (!open) return null;
  if (picking) return <AccentPicker onDone={() => setPicking(false)} />;

  const tc = checkMarkText(text);
  const preview: MarkVisual | null = type === 'sym' ? { kind: 'sym', sym, color } : tc.ok ? { kind: 'text', text, color } : null;
  const nameT = name.trim();
  const addOff = !preview || !nameT || customs.some((c) => c.name === nameT);

  const add = () => {
    if (addOff) return;
    const id = 'u' + Date.now();
    const c: CustomMark = type === 'sym' ? { id, name: nameT, kind: 'sym', sym, color } : { id, name: nameT, kind: 'text', text, color };
    addCustomMark(c);
    setName('');
    setText('');
  };

  const seg = (on: boolean): React.CSSProperties => ({
    height: 28, padding: '0 12px', border: 0, borderRadius: 6, fontSize: fz(12.5),
    background: on ? 'var(--segon)' : 'transparent', color: on ? 'var(--text)' : 'var(--text2)',
  });

  return (
    // 從字典視窗的齒輪打開：疊在字典視窗上面
    <div className="scrim" style={{ zIndex: overDict ? 50 : 40 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-settings-title" className="dialog"
        style={{ width: 820, height: 640, boxShadow: '0 24px 64px rgba(0,0,0,0.55)' }}>
        <div style={{ height: 56, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px 0 22px', borderBottom: '1px solid var(--line)' }}>
          {/* 連點標題 5 次（每次間隔 1.5 秒內）開關開發者模式；每點一下抖一下，越點越明顯 */}
          <h2 id="verso-settings-title" key={devShake.k} className={devShake.k ? 'shake' : undefined} onClick={onDevClick}
            style={{ margin: 0, fontSize: fz(16), fontWeight: 600, userSelect: 'none', ['--amp' as string]: (1 + devShake.n * 0.6) + 'px' }}>{tx('settings.007')}</h2>
          <button type="button" className="ib" aria-label={tx('settings.008')} onClick={() => set({ settingsOpen: false })}
            style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 8, color: 'var(--text2)' }}>
            <IconWinClose size={14} sw={1.4} />
          </button>
        </div>
        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex' }}>
          <nav aria-label={tx('settings.009')} style={{ width: 180, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: 12, borderRight: '1px solid var(--line)', background: 'var(--bar)' }}>
            {[...SECTIONS, ...pluginSections.map((p) => p.id), ...(devMode ? ['dev'] : [])].map((sec) => {
              const on = sec === section;
              return (
                <button key={sec} type="button" className="dd" aria-current={on ? 'page' : undefined}
                  onClick={() => { if (READY.includes(sec) || sec === 'dev' || pluginSections.some((p) => p.id === sec)) setSection(sec); }}
                  style={{ height: 34, padding: '0 12px', border: 0, borderRadius: 7, textAlign: 'left', background: on ? 'var(--sel)' : 'transparent', color: on ? 'var(--text)' : 'var(--text2)', fontWeight: on ? 500 : 400 }}>
                  {pluginSections.find((p) => p.id === sec)?.label() ?? sectionLabel(sec)}
                </button>
              );
            })}
          </nav>
          <div style={{ flexGrow: 1, minWidth: 0, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 22 }}>
            {pluginSection ? <pluginSection.Component /> : section === 'dev' && devMode ? <DevSection /> : section === 'appearance' ? <AppearanceSection onPick={() => setPicking(true)} /> : section === 'general' ? <GeneralSection /> : section === 'dict' ? <DictSection /> : section === 'checks' ? <ChecksSection /> : section === 'shortcuts' ? <ShortcutsSection /> : section === 'quick' ? <QuickSearchSection /> : <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={h3}>{tx('settings.010')}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                {BUILTIN_MARKS.map((b) => (
                  <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8 }}>
                    <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><MarkIcon mark={{ kind: b.id }} size={18} menu /></span>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: fz(13), fontWeight: 500 }}>{b.label}</span>
                      <span style={{ fontSize: fz(11.5), color: 'var(--mute)' }}>{b.desc}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={h3}>{tx('settings.011')}</h3>
              {customs.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 12, height: 44, padding: '0 8px 0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8 }}>
                  <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><MarkIcon mark={markVisual(customs, `c:${c.id}`)} size={18} /></span>
                  <span style={{ flexGrow: 1, fontSize: fz(13) }}>{c.name}</span>
                  <span style={{ fontSize: fz(11.5), color: 'var(--mute)', padding: '2px 8px', borderRadius: 9, background: 'var(--chip)' }}>{c.kind === 'sym' ? tx('settings.012') : tx('settings.013')}</span>
                  <button type="button" className="ib" aria-label={tx('settings.014', { name: c.name })} title={tx('settings.015')} onClick={() => {
                      // 有條目用到這個標記時，先問要不要一起清掉
                      const used = useStore.getState().project!.files.some((f) => f.sheets.some((sh) => sh.entries.some((e) => e.mark === 'c:' + c.id)));
                      if (used) set({ askDeleteMark: c.id }); else deleteCustomMark(c.id, true);
                    }}
                    style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 0, borderRadius: 6, color: 'var(--mute)' }}>
                    <IconTrash size={14} />
                  </button>
                </div>
              ))}
              {customs.length === 0 && <div className="empty" style={{ padding: 16 }}>{tx('settings.016')}</div>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 16, background: 'var(--bar)', border: '1px solid var(--line2)', borderRadius: 10 }}>
              <h3 style={h3}>{tx('settings.017')}</h3>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
                <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="verso-mark-name" style={{ fontSize: fz(12), color: 'var(--text2)' }}>{tx('settings.018')}</label>
                  <input id="verso-mark-name" type="text" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('settings.019')} />
                </div>
                <div role="group" aria-label={tx('settings.020')} className="seg-group">
                  <button type="button" className="seg" aria-pressed={type === 'sym'} onClick={() => setType('sym')} style={seg(type === 'sym')}>{tx('settings.021')}</button>
                  <button type="button" className="seg" aria-pressed={type === 'text'} onClick={() => setType('text')} style={seg(type === 'text')}>{tx('settings.022')}</button>
                </div>
              </div>

              {type === 'sym' && (
                <div role="radiogroup" aria-label={tx('settings.021')} style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 6 }}>
                  {SYMBOLS.map((g) => {
                    const on = sym === g.id;
                    return (
                      <button key={g.id} type="button" role="radio" aria-checked={on} aria-label={g.label} title={g.label} className="dd" onClick={() => setSym(g.id)}
                        style={{ height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--sel)' : 'var(--card)', border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`, borderRadius: 8 }}>
                        <MarkIcon mark={{ kind: 'sym', sym: g.id, color }} size={18} />
                      </button>
                    );
                  })}
                </div>
              )}

              {type === 'text' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="verso-mark-text" style={{ fontSize: fz(12), color: 'var(--text2)' }}>{tx('settings.023')}</label>
                  <input id="verso-mark-text" type="text" className="field" value={text} onChange={(e) => setText(e.target.value.trim())} placeholder={tx('settings.024')}
                    style={{ width: 200, fontSize: fz(14), borderColor: text && !tc.ok ? '#d9725e' : undefined }} />
                  {text && !tc.ok && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)' }}>{tc.msg}</span>}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: fz(12), color: 'var(--text2)' }}>{tx('settings.025')}</span>
                <div role="radiogroup" aria-label={tx('settings.026')} style={{ display: 'flex', gap: 8 }}>
                  {MARK_COLORS.map((w) => {
                    const on = color === w.hex;
                    return (
                      <button key={w.hex} type="button" role="radio" aria-checked={on} aria-label={w.label} onClick={() => setColor(w.hex)}
                        title={w.label} style={{ width: 26, height: 26, padding: 0, borderRadius: '50%', background: markColorCss(w.hex), border: `2px solid ${on ? 'var(--text)' : 'transparent'}`, boxShadow: '0 0 0 2px var(--bar) inset' }} />
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: fz(12), color: 'var(--mute)' }}>{tx('settings.027')}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10, height: 34, padding: '0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8 }}>
                    {preview
                      ? <MarkIcon mark={preview} size={16} />
                      : <span style={{ width: 16, height: 16, boxSizing: 'border-box', border: '1px dashed var(--line6)', borderRadius: 4 }} />}
                    <span style={{ fontSize: fz(13) }}>{name || tx('settings.028')}</span>
                  </span>
                </div>
                <button type="button" className="btn btn-primary" disabled={addOff} onClick={add}
                  style={{ height: 36, display: 'flex', alignItems: 'center', gap: 6, padding: '0 16px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 }}>
                  <IconPlus size={13} sw={2.6} />{tx('settings.029')}
                </button>
              </div>
            </div>
            </>}
          </div>
        </div>
      </div>
      {askDeleteMark && (
        <ConfirmDialog zIndex={55} title={tx('settings.030')}
          body={tx('settings.031')}
          choices={[
            { label: tx('settings.032'), onClick: () => set({ askDeleteMark: null }) },
            { label: tx('settings.033'), onClick: () => deleteCustomMark(askDeleteMark, false) },
            { label: tx('settings.034'), primary: true, onClick: () => deleteCustomMark(askDeleteMark, true) },
          ]} />
      )}
    </div>
  );
}

function ChecksSection() {
  const settings = useStore((s) => s.checkSettings);
  const setCheck = useStore((s) => s.setCheck);
  const finishLine = useStore((s) => s.finishLine);
  const checksOn = useStore((s) => s.checksOn);
  const set = useStore((s) => s.set);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* 總開關：關掉就不做任何檢查，不用一個一個關 */}
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 52, padding: '8px 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8, cursor: 'pointer' }}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: fz(13.5), fontWeight: 600 }}>{tx('settings.checksOn')}</span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={checksOn} onChange={(e) => set({ checksOn: e.target.checked, checkSettings: { ...settings } })} />
      </label>
      {checksOn && <>
      <h3 style={{ ...h3, marginTop: 8 }}>{tx('settings.035')}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {CHECKS.filter((c) => c.id !== 'overflow').map((c) => {
          const on = settings[c.id];
          return (
            <label key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, height: 44, padding: '0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8, cursor: 'pointer' }}>
              <span style={{ fontSize: fz(13) }}>{c.label}</span>
              <input type="checkbox" role="switch" className="switch" checked={on} onChange={(e) => setCheck(c.id, e.target.checked)} />
            </label>
          );
        })}
      </div>
      <h3 style={{ ...h3, marginTop: 8 }}>{tx('settings.036')}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, height: 44, padding: '0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8, cursor: 'pointer' }}>
          <span style={{ fontSize: fz(13) }}>{tx('settings.037')}</span>
          <input type="checkbox" role="switch" className="switch" checked={settings.overflow} onChange={(e) => setCheck('overflow', e.target.checked)} />
        </label>
      </div>
      </>}
      {!checksOn && <h3 style={{ ...h3, marginTop: 8 }}>{tx('settings.036')}</h3>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, height: 44, padding: '0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8, cursor: 'pointer' }}>
          <span style={{ fontSize: fz(13) }}>{tx('settings.038')}</span>
          <input type="checkbox" role="switch" className="switch" checked={finishLine} onChange={(e) => set({ finishLine: e.target.checked })} />
        </label>
      </div>
    </div>
  );
}

function ShortcutsSection() {
  const bindings = useStore((s) => s.shortcuts);
  const devMode = useStore((s) => s.devMode);
  const setBinding = useStore((s) => s.setBinding);
  const [ctx, setCtx] = useState<ShortcutContext>('input');
  const [recording, setRecording] = useState<ActionId | null>(null);
  // 衝突提示顯示在那一項下面
  const [error, setError] = useState<{ action: ActionId; msg: string } | null>(null);
  // 還原預設：只還原目前選的情境，按之前先確認
  const [askReset, setAskReset] = useState(false);
  const defaults = defaultBindings()[ctx];
  const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);
  const allDefault = CONTEXT_ACTIONS[ctx].every((a) => same(bindings[ctx][a], defaults[a]));
  const resetCtx = () => { CONTEXT_ACTIONS[ctx].forEach((a) => setBinding(ctx, a, defaults[a] ?? [])); setRecording(null); setError(null); setAskReset(false); };

  // 錄製中：下一個組合鍵就是新的快捷鍵；Backspace 清空；點別處取消
  useEffect(() => {
    if (!recording) return;
    const tab = createTabHold();
    const finish = (combo: string) => {
      // 條目欄固定的組合（復原、重做、方向鍵）不能改給別的功能用
      if (ctx === 'list' && isFixedListCombo(combo)) {
        setError({ action: recording, msg: tx('settings.comboReserved', { combo }) });
        return;
      }
      const taken = CONTEXT_ACTIONS[ctx].find((a) => a !== recording && bindings[ctx][a]?.includes(combo));
      if (taken) {
        setError({ action: recording, msg: tx('settings.039', { combo, v1: ACTION_LABELS[taken] }) });
        return;
      }
      setBinding(ctx, recording, [combo]);
      setRecording(null);
      setError(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Backspace' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey && !tab.held()) {
        setBinding(ctx, recording, []);
        setRecording(null);
        setError(null);
        return;
      }
      if (tab.down(ev)) return;
      const combo = comboOf(ev, tab.held());
      if (!combo) return;
      if (tab.held()) tab.markUsed();
      finish(combo);
    };
    const onUp = (ev: KeyboardEvent) => {
      const combo = tab.up(ev);
      if (combo) finish(combo);
    };
    const onDown = (ev: MouseEvent) => {
      if (!(ev.target as HTMLElement).closest('[data-recording]')) { setRecording(null); setError(null); }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [recording, ctx, bindings, setBinding]);

  const chip: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', height: 24, padding: '0 8px', borderRadius: 6,
    background: 'var(--chip)', border: '1px solid var(--line4)', fontSize: fz(12), color: 'var(--text)',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <label htmlFor="verso-sc-ctx" style={{ fontSize: fz(12), color: 'var(--text2)' }}>{tx('settings.040')}</label>
        <Select id="verso-sc-ctx" value={ctx} style={{ width: 200 }} options={CONTEXTS.map((c) => ({ value: c.id, label: c.label }))}
          onChange={(v) => { setCtx(v as ShortcutContext); setRecording(null); setError(null); }} />
        <button type="button" className="btn btn-ghost" disabled={allDefault} onClick={() => setAskReset(true)}
          style={{ marginLeft: 'auto', height: 34, padding: '0 12px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12.5), opacity: allDefault ? 0.5 : 1 }}>{tx('settings.041')}</button>
      </div>
      {askReset && (
        <ConfirmDialog zIndex={55} title={tx('settings.042', { v1: CONTEXTS.find((c) => c.id === ctx)?.label ?? '' })}
          choices={[{ label: tx('settings.032'), onClick: () => setAskReset(false) }, { label: tx('settings.043'), primary: true, onClick: resetCtx }]} />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {/* 「顯示字句 ID」只在開發者模式裡出現 */}
        {CONTEXT_ACTIONS[ctx].filter((a) => a !== 'toggleIds' || devMode).map((a) => {
          const rec = recording === a;
          const combos = bindings[ctx][a] ?? [];
          return (
            <div key={a} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button type="button" className="dd" data-recording={rec ? '1' : undefined}
              onClick={() => { setRecording(rec ? null : a); setError(null); }}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, height: 44, padding: '0 12px',
                background: rec ? 'var(--sel)' : 'var(--card)', border: `1px solid ${rec ? 'var(--accent)' : 'var(--line2)'}`, borderRadius: 8, textAlign: 'left',
              }}>
              <span style={{ fontSize: fz(13) }}>{ACTION_LABELS[a]}</span>
              <span style={{ display: 'flex', gap: 6 }}>
                {rec ? <span style={{ ...chip, background: 'transparent', borderStyle: 'dashed', color: 'var(--mute)' }}>{tx('settings.044')}</span>
                  : combos.length ? combos.map((c) => <span key={c} className="mono" style={chip}>{c}</span>)
                  : <span style={{ fontSize: fz(12), color: 'var(--mute3)' }}>—</span>}
              </span>
            </button>
            {error?.action === a && <span role="alert" style={{ fontSize: fz(12), color: 'var(--errtx)', padding: '0 12px' }}>{error.msg}</span>}
            </div>
          );
        })}
        {/* 快速搜尋的快捷鍵（跟設定 > 快速搜尋是同一個，改哪邊都一樣） */}
        <label htmlFor="verso-sc-qs" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, height: 44, padding: '0 12px', background: 'var(--card)', border: '1px solid var(--line2)', borderRadius: 8 }}>
          <span style={{ fontSize: fz(13) }}>{tx('qs.enable')}</span>
          <QsKeyInput id="verso-sc-qs" />
        </label>
      </div>
    </div>
  );
}

/** 開發者選項：以後其他開發者工具也放這裡 */
function DevSection() {
  const showIds = useStore((s) => s.showIds);
  const set = useStore((s) => s.set);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: fz(13) }}>
        <input type="checkbox" checked={showIds} onChange={(e) => set({ showIds: e.target.checked })} />
        {tx('settings.showIds')}
      </label>
      <div style={{ fontSize: fz(12), color: 'var(--mute)' }}>{tx('settings.showIdsHint')}</div>
      {/* 外掛的開關（例如 AI） */}
      {plugins.map((p) => p.DevOptions && <p.DevOptions key={p.id} />)}

    </div>
  );
}

/** 設定 > 一般：翻譯記憶 */
function TmSettings() {
  const tmMin = useStore((s) => s.tmMin);
  const tmAuto = useStore((s) => s.tmAuto);
  const set = useStore((s) => s.set);
  const [v, setV] = useState(String(tmMin));
  useEffect(() => { setV(String(tmMin)); }, [tmMin]);
  const commit = () => {
    const n = Math.round(Number(v));
    const x = Number.isFinite(n) ? Math.min(100, Math.max(1, n)) : tmMin;
    setV(String(x));
    set({ tmMin: x });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 style={h3}>{tx('tm.title')}</h3>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: fz(13) }}>
        {tx('tm.minLabel')}
        <input className="field" type="number" min={1} max={100} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
          style={{ width: 70, height: 32 }} />
        %
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: fz(13), cursor: 'pointer' }}>
        <input type="checkbox" role="switch" className="switch" checked={tmAuto} onChange={() => set({ tmAuto: !tmAuto })} />
        {tx('tm.autoLabel')}
      </label>
    </div>
  );
}

/** 字典：功能開關、命中高亮、略過文字方框的默認勾選（只存在自己的電腦） */
function DictSection() {
  const d = useStore((s) => s.dictSettings);
  const put = (p: Partial<DictSettings>) => useStore.getState().set({ dictSettings: { ...useStore.getState().dictSettings, ...p } });
  const flip = (k: 'skipSrc' | 'skipTgt', r: SkipRule) => put({ [k]: d[k].includes(r) ? d[k].filter((x) => x !== r) : [...d[k], r] });
  const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, fontSize: fz(13), cursor: 'pointer' };
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={h3}>{tx('side.001')}</h3>
        <label style={row}>
          <input type="checkbox" role="switch" className="switch" checked={d.on} onChange={() => put({ on: !d.on })} />
          {tx('dict.setOn')}
        </label>
        {d.on && (
          <label style={row}>
            <input type="checkbox" role="switch" className="switch" checked={d.highlight} onChange={() => put({ highlight: !d.highlight })} />
            {tx('dict.setHighlight')}
          </label>
        )}
      </div>
      {d.on && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={h3}>{tx('dict.setSkip')}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', alignItems: 'center', columnGap: 14, rowGap: 6, fontSize: fz(13) }}>
            <span style={{ color: 'var(--text2)' }}>{tx('dict.setSrcBox')}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <Check on={d.skipSrc.includes('L')} label={tx('dict.skipLine')} onChange={() => flip('skipSrc', 'L')} />
              <Check on={d.skipSrc.includes('S')} label={tx('dict.skipSent')} onChange={() => flip('skipSrc', 'S')} />
            </span>
            <span style={{ color: 'var(--text2)' }}>{tx('dict.setTgtBox')}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <Check on={d.skipTgt.includes('X')} label={tx('dict.skipSel')} onChange={() => flip('skipTgt', 'X')} />
              <Check on={d.skipTgt.includes('T')} label={tx('dict.skipNames')} onChange={() => flip('skipTgt', 'T')} />
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function GeneralSection() {
  const saveRoot = useStore((s) => s.saveRoot);
  const uiLang = useStore((s) => s.uiLang);
  const langPacks = useStore((s) => s.langPacks);
  const autosaveMin = useStore((s) => s.autosaveMin);
  const set = useStore((s) => s.set);
  const [min, setMin] = useState(String(autosaveMin));
  const commitMin = () => {
    const n = Math.round(Number(min));
    const v = Number.isFinite(n) ? Math.min(60, Math.max(1, n)) : autosaveMin;
    setMin(String(v));
    set({ autosaveMin: v });
  };
  // 添加語言包：選檔案或拖進來，複製到主程式資料夾的 lang；同名的先問要不要取代
  const fileInput = useRef<HTMLInputElement>(null);
  const [askReplace, setAskReplace] = useState<{ name: string; done(yes: boolean): void } | null>(null);
  const addPacks = async (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const data = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
    try {
      const r = await addLangPacks(data, (name) => new Promise<boolean>((done) => setAskReplace({ name, done: (yes) => { setAskReplace(null); done(yes); } })));
      await refreshLangPacks();
      if (r.added.length) showToast(tx('settings.packsAdded', { names: r.added.join(tx('common.sep')) }));
      if (r.bad.length) showToast(tx('settings.packsBad', { names: r.bad.join(tx('common.sep')) }));
    } catch {
      showToast(tx('settings.packsFailed'));
    }
  };
  // 「每 [ ] 分鐘」：輸入框夾在句子中間，照語言把句子切成前後兩段
  const minParts = txSplit('settings.048', { n: Number(min) || autosaveMin });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}
      // 語言包檔案拖進設定視窗：直接加入
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); void addPacks(e.dataTransfer.files); }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={h3}>{tx('settings.language')}</h3>
        {/* 語言名稱用各自的語言寫，不翻 */}
        {/* 外部語言包用檔名顯示；打開選單時重新掃描「語言」資料夾 */}
        <Select id="verso-lang" value={uiLang} style={{ width: 240 }} onOpen={() => void refreshLangPacks().catch(() => undefined)}
          options={[
            ...BUILTIN_LANGS.map((l) => ({ value: l.id, label: l.label })),
            // 語言包跟內建語言同名（例如 English）：後面標「語言包」，選單裡才分得出來
            ...langPacks.map((n) => ({ value: PACK + n, label: BUILTIN_LANGS.some((l) => l.label.toLowerCase() === n.trim().toLowerCase()) ? tx('settings.packLabel', { name: n }) : n })),
            // 用中的語言包已經不在資料夾裡：仍列出名稱（內容用英文補）
            ...(uiLang.startsWith(PACK) && !langPacks.includes(uiLang.slice(PACK.length)) ? [{ value: uiLang, label: uiLang.slice(PACK.length) }] : []),
          ]}
          onChange={(v) => set({ uiLang: v })} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => { void refreshLangPacks().catch(() => undefined); fileInput.current?.click(); }}
            style={{ height: 34, padding: '0 14px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12.5) }}>{tx('settings.addPack')}</button>
          <span style={{ fontSize: fz(12), color: 'var(--mute)' }}>{tx('settings.addPackHint')}</span>
          <input ref={fileInput} type="file" accept=".xlsx" multiple hidden onChange={(e) => { void addPacks(e.target.files); e.target.value = ''; }} />
        </div>
        {askReplace && (
          <ConfirmDialog zIndex={60} title={tx('settings.packReplace', { name: askReplace.name })}
            choices={[{ label: tx('settings.packReplaceNo'), onClick: () => askReplace.done(false) }, { label: tx('settings.packReplaceYes'), primary: true, onClick: () => askReplace.done(true) }]} />
        )}
      </div>
      <TmSettings />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={h3}>{tx('settings.045')}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="mono" title={saveRoot} style={{
            flexGrow: 1, minWidth: 0, height: 36, display: 'flex', alignItems: 'center', padding: '0 12px', boxSizing: 'border-box',
            background: 'var(--bg0)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12), color: 'var(--textsoft)',
            overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
          }}>{saveRoot}</span>
          <button type="button" className="btn btn-ghost" onClick={() => void pickSaveRoot()}
            style={{ height: 36, padding: '0 16px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(13), flexShrink: 0 }}>{tx('settings.046')}</button>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={h3}>{tx('settings.047')}</h3>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: fz(13) }}>
          {minParts[0]}
          <input type="number" min={1} max={60} className="field" value={min} aria-label={tx('settings.049')}
            onChange={(e) => setMin(e.target.value)} onBlur={commitMin} onKeyDown={(e) => { if (e.key === 'Enter') commitMin(); }}
            style={{ width: 72, textAlign: 'center' }} />
          {minParts[1]}
        </label>
      </div>
    </div>
  );
}

/** 目前實際使用的主題色（色票顯示、色盤起始色用） */
function currentAccentHex(accent: string, theme: 'dark' | 'light') {
  if (accent.startsWith('#')) return accent;
  const a = ACCENTS.find((x) => x.id === accent) ?? ACCENTS[0];
  return theme === 'light' ? a.light : a.dark;
}

function AccentPicker({ onDone }: { onDone(): void }) {
  const accent = useStore((s) => s.accent);
  const customs = useStore((s) => s.customAccents);
  const set = useStore((s) => s.set);
  const theme = useEffectiveTheme();
  return (
    <ColorPicker initial={currentAccentHex(accent, theme)} unsaved={!accent.startsWith('#') && !ACCENTS.some((x) => x.id === accent)}
      onPreview={(hex) => set({ accentPreview: hex })}
      onCancel={() => { set({ accentPreview: null }); onDone(); }}
      onSave={(hex) => {
        // 自訂色最多 5 個；滿了就只換顏色，不再加進清單
        const next = customs.includes(hex) || customs.length >= MAX_CUSTOM_ACCENTS ? customs : [...customs, hex];
        set({ accent: hex, customAccents: next, accentPreview: null });
        onDone();
      }} />
  );
}

function AppearanceSection({ onPick }: { onPick(): void }) {
  const themeMode = useStore((s) => s.theme);
  const accent = useStore((s) => s.accent);
  const customs = useStore((s) => s.customAccents);
  const rainbow = useStore((s) => s.rainbowUnlocked);
  const set = useStore((s) => s.set);
  const theme = useEffectiveTheme();
  // 彩蛋：連續點「主題色」5 次（每次間隔 1.5 秒內）解鎖「迷幻」
  const clicks = useRef<{ n: number; t: number }>({ n: 0, t: 0 });
  const [shake, setShake] = useState({ k: 0, n: 0 });
  const onTitleClick = () => {
    const now = Date.now();
    const c = clicks.current;
    c.n = now - c.t < 1500 ? c.n + 1 : 1;
    c.t = now;
    if (c.n >= 5 && !rainbow) set({ rainbowUnlocked: true });
    // 每點一下抖一下，越點抖得越明顯，暗示這裡有東西
    setShake({ k: shake.k + 1, n: Math.min(c.n, 5) });
  };
  const seg = (on: boolean): React.CSSProperties => ({
    height: 28, padding: '0 14px', border: 0, borderRadius: 6, fontSize: fz(12.5),
    background: on ? 'var(--segon)' : 'transparent', color: on ? 'var(--text)' : 'var(--text2)',
  });
  const swatch = (on: boolean, color: string): React.CSSProperties => ({
    width: 28, height: 28, padding: 0, borderRadius: '50%', background: color, cursor: 'pointer',
    border: `2px solid ${on ? 'var(--text)' : 'transparent'}`, boxShadow: '0 0 0 2px var(--panel) inset',
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={h3}>{tx('settings.051')}</h3>
        <div role="group" aria-label={tx('settings.051')} className="seg-group" style={{ alignSelf: 'flex-start' }}>
          {([['dark', tx('settings.052')], ['light', tx('settings.053')], ['system', tx('settings.054')]] as const).map(([id, label]) => (
            <button key={id} type="button" className="seg" aria-pressed={themeMode === id} onClick={() => set({ theme: id })} style={seg(themeMode === id)}>{label}</button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 key={shake.k} className={shake.k ? 'shake' : undefined} onClick={onTitleClick}
          style={{ ...h3, userSelect: 'none', alignSelf: 'flex-start', ['--amp' as string]: (1 + shake.n * 0.6) + 'px' }}>{tx('settings.055')}</h3>
        <div role="radiogroup" aria-label={tx('settings.055')} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {ACCENTS.map((a) => (
            <button key={a.id} type="button" role="radio" aria-checked={accent === a.id} aria-label={a.label} title={a.label}
              onClick={() => set({ accent: a.id })} style={swatch(accent === a.id, theme === 'light' ? a.light : a.dark)} />
          ))}
          {rainbow && (
            <button type="button" role="radio" aria-checked={accent === 'rainbow'} aria-label={tx('settings.056')} title={tx('settings.056')}
              className="rainbow-swatch" onClick={() => set({ accent: 'rainbow' })}
              style={{ ...swatch(accent === 'rainbow', 'transparent'), position: 'relative', overflow: 'hidden' }} />
          )}
          {customs.length > 0 && <span style={{ width: 1, height: 22, background: 'var(--line3)' }} />}
          {customs.map((hex) => (
            <button key={hex} type="button" role="radio" aria-checked={accent === hex} aria-label={hex} title={hex}
              onClick={() => set({ accent: hex })}
              onContextMenu={(e) => {
                // 右鍵刪除自訂色；刪的是正在用的顏色就退回預設藍
                e.preventDefault();
                set({ customAccents: customs.filter((c) => c !== hex), ...(accent === hex ? { accent: 'blue' } : {}) });
              }}
              style={swatch(accent === hex, hex)} />
          ))}
          <button type="button" className="ib" aria-label={tx('settings.057')} title={tx('settings.057')} onClick={onPick}
            style={{ width: 28, height: 28, padding: 0, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: '1px dashed var(--line6)', color: 'var(--text2)' }}>
            <IconPlus size={13} sw={2.4} />
          </button>
        </div>
        {accent === 'rainbow' && (
          <span style={{ fontSize: fz(12), color: 'var(--mute)', lineHeight: 1.5 }}>
            {tx('settings.058')}
          </span>
        )}
      </div>
      <FontsSection />
    </div>
  );
}

function FontsSection() {
  const fonts = useStore((s) => s.fonts);
  const recent = useStore((s) => s.recentFonts);
  const set = useStore((s) => s.set);
  const update = (slot: FontSlot, patch: Partial<FontSetting>) => {
    const next = { ...fonts, [slot]: { ...fonts[slot], ...patch } };
    set({ fonts: next, ...(patch.family !== undefined ? { recentFonts: pushRecent(recent, patch.family) } : {}) });
  };
  const sizes = Array.from({ length: MAX_PT - MIN_PT + 1 }, (_, i) => MIN_PT + i);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 style={h3}>{tx('settings.059')}</h3>
      {FONT_SLOTS.map(({ id, label, sub }) => {
        const f = fonts[id];
        const isDefault = isDefaultFont(f, id);
        // 跟隨系統字時顯示系統字的設定，不能改
        const shown = f.inherit ? fonts.ui : f;
        const hasOverflow = id !== 'ui';
        return (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: sub ? 20 : 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 52, flexShrink: 0, fontSize: fz(13) }}>{label}</span>
              <FontSelect value={shown.family} recent={recent} label={label} disabled={f.inherit} onChange={(family) => update(id, { family })} />
              {/* id 欄自動縮放：字級照欄寬自動調整，不能選 */}
              {id === 'id' && overflowOf(fonts, id) === 'shrink'
                ? <Select ariaLabel={tx('settings.060', { label })} value="auto" onChange={() => {}} disabled
                  options={[{ value: 'auto', label: tx('fonts.autoSize') }]} style={{ minWidth: 84, height: 34, flexShrink: 0 }} />
                : <Select ariaLabel={tx('settings.060', { label })} value={String(shown.size)} onChange={(v) => update(id, { size: Number(v) })} disabled={f.inherit}
                  options={sizes.map((n) => ({ value: String(n), label: n + ' pt' }))} style={{ width: 84, height: 34, flexShrink: 0 }} />}
              <button type="button" className="btn btn-ghost" disabled={isDefault} onClick={() => set({ fonts: { ...fonts, [id]: DEFAULT_FONTS[id] } })}
                style={{ height: 34, padding: '0 12px', flexShrink: 0, background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(12.5), opacity: isDefault ? 0.5 : 1 }}>{tx('settings.041')}</button>
            </div>
            {hasOverflow && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, paddingLeft: 60, fontSize: fz(12.5), color: 'var(--text2)' }}>
                {sub && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input type="checkbox" role="switch" className="switch" checked={!!f.inherit}
                      onChange={(e) => update(id, e.target.checked ? { inherit: true } : { inherit: false, family: fonts.ui.family, size: fonts.ui.size })} />
                    {tx('settings.061')}
                  </label>
                )}
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {tx('settings.062')}
                  <Select ariaLabel={tx('settings.063', { label })} value={overflowOf(fonts, id)} onChange={(v) => update(id, { overflow: v as Overflow })}
                    options={OVERFLOWS.map((o) => ({ value: o.id, label: o.label }))} style={{ width: 110, height: 30, flexShrink: 0 }} />
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
