// 設定／雲端的「團隊」：下拉選單列出加入過的團隊（暱稱、團隊設定、移除），最下面新增團隊
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { tx } from '../../i18n';
import { fz } from '../../model/fonts';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { RenameInput } from '../../components/RenameInput';
import { focusOnMount } from '../../components/windowDrag';
import { IconArrowR, IconChevD, IconGear, IconPenEdit, IconPlus, IconTrash, IconWinClose } from '../../components/icons';
import { errText, sidOf } from './api';
import { useCloud, type CloudTeam } from './config';
import { leaveTeam, NoAccess, patchTeam, readTeamName, checkWrite, switchTeam, teamLabel, teamUrl, writeTeamName } from './teams';
import { setConfig } from './config';

const actBtn: React.CSSProperties = {
  width: 26, height: 26, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, background: 'transparent', border: 0, borderRadius: 6, color: 'var(--mute)',
};
const armedBtn: React.CSSProperties = { ...actBtn, background: 'rgba(217,114,94,0.2)', color: 'var(--errtx)' };
const menuItem: React.CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: 0, borderRadius: 6,
  background: 'transparent', color: 'var(--text2)', textAlign: 'left',
};
const ghost: React.CSSProperties = { height: 34, padding: '0 16px', background: 'var(--btn)', border: '1px solid var(--line4)', borderRadius: 8, fontSize: fz(13) };
const primary: React.CSSProperties = { height: 34, padding: '0 18px', background: 'var(--primary)', border: 0, borderRadius: 8, color: '#ffffff', fontSize: fz(13), fontWeight: 600 };
const noAccessText = (e: unknown) => (e instanceof NoAccess ? tx('team.noAccess') : errText(e));
const portalHost = () => document.querySelector('.vd') ?? document.body;

/** 按一次變紅，滑鼠旁邊出現「再次點擊移除」，再按一次才執行（跟刪除備註一樣）；滑鼠離開就取消 */
function useArm() {
  const [armed, setArmed] = useState<string | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const reset = () => { setArmed(null); setPos(null); };
  return {
    armed,
    reset,
    click: (key: string, run: () => void, ev: React.MouseEvent) => {
      if (armed === key) { reset(); run(); return; }
      setArmed(key);
      // 位置換算成 App 裡的座標（介面有縮放）
      const host = portalHost() as HTMLElement;
      const r = host.getBoundingClientRect();
      const sc = r.width / (host.offsetWidth || r.width) || 1;
      setPos({ x: Math.round((ev.clientX - r.left) / sc + 12), y: Math.round(Math.max(4, (ev.clientY - r.top) / sc - 34)) });
    },
    tip: armed && pos ? createPortal(
      <div role="status" style={{ position: 'fixed', left: pos.x, top: pos.y, zIndex: 80, pointerEvents: 'none', padding: '4px 8px', whiteSpace: 'nowrap', background: 'var(--pop)', border: '1px solid var(--line4)', borderRadius: 6, boxShadow: '0 6px 16px rgba(0,0,0,0.3)', fontSize: fz(11.5), fontWeight: 500, color: 'var(--errtx)' }}>
        {tx('team.removeAgain')}
      </div>, portalHost()) : null,
  };
}

export function TeamPicker() {
  const cfg = useCloud((s) => s.cfg);
  const teams = cfg.teams ?? [];
  const cur = sidOf(cfg.dataUrl ?? '') ?? '';
  const curTeam = teams.find((t) => t.sid === cur);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [config, setConfigOf] = useState<string | null>(null);
  const arm = useArm();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (ev: PointerEvent) => { if (!box.current?.contains(ev.target as Node)) { setOpen(false); setRenaming(null); arm.reset(); } };
    window.addEventListener('pointerdown', off, true);
    return () => window.removeEventListener('pointerdown', off, true);
  }, [open]);

  return (
    <div ref={box} style={{ position: 'relative', width: '50%', minWidth: 240 }}>
      <button type="button" className="fs" aria-haspopup="listbox" aria-expanded={open} aria-label={tx('cloud.dataUrl')} onClick={() => { setOpen(!open); arm.reset(); }}
        style={{ width: '100%', height: 34, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 0 12px', background: 'var(--panel)', border: '1px solid var(--line3)', borderRadius: 8, textAlign: 'left', fontSize: fz(13) }}>
        <span style={{ flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{curTeam ? teamLabel(curTeam) : cur}</span>
        <IconChevD size={13} stroke="var(--mute)" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 160ms' }} />
      </button>
      {open && (
        <div role="listbox" aria-label={tx('cloud.dataUrl')} className="pop" style={{ position: 'absolute', top: 38, left: 0, minWidth: '100%', width: 'max-content', maxWidth: 420, zIndex: 30 }}>
          <div style={{ maxHeight: 'min(50vh, 360px)', overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column' }}>
            {teams.map((t) => (
              <div key={t.sid} role="option" aria-selected={t.sid === cur} className="dd" onMouseLeave={() => arm.armed === t.sid && arm.reset()}
                style={{ ...menuItem, width: 'auto', boxSizing: 'border-box', padding: '2px 4px 2px 10px', gap: 2, background: t.sid === cur ? 'var(--sel)' : 'transparent' }}>
                {renaming === t.sid
                  ? <RenameInput initial={t.nick?.trim() || t.name?.trim() || ''} label={tx('team.rename')} validate={() => ''} style={{ flexGrow: 1, height: 28 }}
                      onDone={(v) => { setRenaming(null); if (v !== null) patchTeam(t.sid, { nick: v || undefined }); }} />
                  : <button type="button" onClick={() => { setOpen(false); if (t.sid !== cur) switchTeam(t.sid); }}
                      style={{ flexGrow: 1, minWidth: 0, height: 30, padding: 0, border: 0, background: 'transparent', color: t.sid === cur ? 'var(--text)' : 'var(--text2)', textAlign: 'left', fontSize: fz(12.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {teamLabel(t)}
                    </button>}
                <button type="button" className="ib" title={tx('team.rename')} aria-label={tx('team.rename')} style={actBtn} onClick={() => { arm.reset(); setRenaming(t.sid); }}><IconPenEdit size={13} sw={2.2} /></button>
                <button type="button" className="ib" title={tx('team.config')} aria-label={tx('team.config')} style={actBtn} onClick={() => { arm.reset(); setOpen(false); setConfigOf(t.sid); }}><IconGear size={14} /></button>
                <button type="button" className="ib" title={arm.armed === t.sid ? tx('team.removeAgain') : tx('team.remove')} aria-label={arm.armed === t.sid ? tx('team.removeAgain') : tx('team.remove')}
                  style={arm.armed === t.sid ? armedBtn : actBtn} onClick={(ev) => arm.click(t.sid, () => leaveTeam(t.sid), ev)}><IconTrash size={13} /></button>
              </div>
            ))}
          </div>
          {teams.length > 0 && <div className="pop-sep" style={{ margin: '6px 4px' }} />}
          <button type="button" className="dd" style={menuItem} onClick={() => { setOpen(false); setAdding(true); }}>
            <IconPlus size={14} />{tx('team.add')}
          </button>
        </div>
      )}
      {arm.tip}
      {/* 對話框放到最外層（設定視窗裡會被縮在選單的寬度裡） */}
      {adding && createPortal(<AddTeam onClose={() => setAdding(false)} />, portalHost())}
      {config && teams.some((t) => t.sid === config) && createPortal(<TeamConfig team={teams.find((t) => t.sid === config)!} onClose={() => setConfigOf(null)} />, portalHost())}
    </div>
  );
}

function Frame({ title, onClose, children, footer }: { title: string; onClose(): void; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="scrim" style={{ zIndex: 60 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="verso-team-title" className="dialog" style={{ width: 480, maxWidth: 'calc(100% - 48px)', boxShadow: '0 24px 64px rgba(0,0,0,0.45)' }}>
        <div style={{ height: 52, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 10px 0 20px', borderBottom: '1px solid var(--line)' }}>
          <h2 id="verso-team-title" style={{ margin: 0, fontSize: fz(15), fontWeight: 600 }}>{title}</h2>
          <button type="button" className="ib" aria-label={tx('cloud.cancel')} onClick={onClose} style={{ ...actBtn, width: 32, height: 32 }}><IconWinClose size={13} sw={1.4} /></button>
        </div>
        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '4px 20px 16px' }}>{footer}</div>
      </div>
    </div>
  );
}

/** 新增團隊：貼團隊連結 → 讀團隊名稱（還沒有就請使用者取一個）→ 加入並換到這個團隊 */
function AddTeam({ onClose }: { onClose(): void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [step, setStep] = useState<'link' | 'name'>('link');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const sid = sidOf(url) ?? '';
  const join = (n: string) => {
    const list = useCloud.getState().cfg.teams ?? [];
    setConfig({ teams: list.some((x) => x.sid === sid) ? list.map((x) => (x.sid === sid ? { ...x, name: n } : x)) : [...list, { sid, name: n }] });
    switchTeam(sid);
    onClose();
  };
  const ok = async () => {
    if (busy) return;
    setErr('');
    if (step === 'link') {
      if (!sid) { setErr(tx('team.badLink')); return; }
      setBusy(true);
      try {
        const n = await readTeamName(sid);
        if (n) { await checkWrite(sid, n); join(n); }
        else setStep('name');
      } catch (e) { setErr(noAccessText(e)); }
      setBusy(false);
      return;
    }
    if (!name.trim()) return;
    setBusy(true);
    try { await writeTeamName(sid, name.trim()); join(name.trim()); } catch (e) { setErr(noAccessText(e)); }
    setBusy(false);
  };
  return (
    <Frame title={tx('team.add')} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-ghost" style={ghost} onClick={onClose}>{tx('cloud.cancel')}</button>
        <button type="button" className="btn btn-primary" style={primary} disabled={busy || (step === 'link' ? !url.trim() : !name.trim())} onClick={() => void ok()}>{tx('team.ok')}</button>
      </>}>
      {step === 'link'
        ? <input ref={focusOnMount} className="field" aria-label={tx('team.link')} value={url} placeholder="https://docs.google.com/spreadsheets/d/…"
            onChange={(e) => { setUrl(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') void ok(); }} />
        : <>
          <div style={{ fontSize: fz(13.5), lineHeight: 1.6, whiteSpace: 'pre-line' }}>{tx('team.noName')}</div>
          <input ref={focusOnMount} className="field" aria-label={tx('team.name')} value={name} maxLength={60}
            onChange={(e) => { setName(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') void ok(); }} />
        </>}
      {err && <div role="alert" style={{ fontSize: fz(12.5), color: 'var(--errtx)' }}>{err}</div>}
    </Frame>
  );
}

/** 團隊設定：團隊名稱（大家共用）、暱稱（只有自己）、連結、移除；改了要按儲存 */
function TeamConfig({ team, onClose }: { team: CloudTeam; onClose(): void }) {
  const [name0, setName0] = useState(team.name ?? '');
  const [name, setName] = useState(team.name ?? '');
  const [nick, setNick] = useState(team.nick ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(false);
  const arm = useArm();
  // 打開時讀最新的團隊名稱（別人可能改過）
  useEffect(() => {
    let alive = true;
    readTeamName(team.sid).then((n) => {
      if (!alive) return;
      patchTeam(team.sid, { name: n });
      setName((cur) => (cur === name0 ? n : cur));
      setName0(n);
    }).catch((e) => { if (alive) setErr(noAccessText(e)); });
    return () => { alive = false; };
  }, [team.sid]);
  const dirty = name.trim() !== name0.trim() || nick.trim() !== (team.nick ?? '').trim();
  const save = async (): Promise<boolean> => {
    setErr('');
    setBusy(true);
    try {
      if (name.trim() !== name0.trim()) {
        if (!name.trim()) { setBusy(false); return false; }
        await writeTeamName(team.sid, name.trim());
        setName0(name.trim());
      }
      patchTeam(team.sid, { nick: nick.trim() || undefined });
      setBusy(false);
      return true;
    } catch (e) { setErr(noAccessText(e)); setBusy(false); return false; }
  };
  const back = () => { if (dirty) setAsk(true); else onClose(); };
  const label: React.CSSProperties = { fontSize: fz(12.5), color: 'var(--text2)' };
  return (
    <>
      <Frame title={tx('team.config')} onClose={back}
        footer={<>
          <button type="button" className="btn btn-ghost" style={ghost} onClick={back}>{tx('team.back')}</button>
          <button type="button" className="btn btn-primary" style={dirty ? primary : { ...primary, background: 'var(--btn)', color: 'var(--mute)', border: '1px solid var(--line4)' }}
            disabled={!dirty || busy || (!name.trim() && !!name0.trim())} onClick={() => void save()}>{dirty ? tx('team.save') : tx('team.saved')}</button>
        </>}>
        <div style={{ display: 'grid', gridTemplateColumns: '84px minmax(0, 1fr)', alignItems: 'center', gap: '10px 12px' }}>
          <label htmlFor="verso-team-name" style={label}>{tx('team.name')}</label>
          <input id="verso-team-name" className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <label htmlFor="verso-team-nick" style={label}>{tx('team.nick')}</label>
          <input id="verso-team-nick" className="field" value={nick} maxLength={60} onChange={(e) => setNick(e.target.value)} />
          <span style={label}>{tx('team.link')}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span style={{ flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: fz(12.5), color: 'var(--text2)', userSelect: 'text' }} title={teamUrl(team.sid)}>{teamUrl(team.sid)}</span>
            <button type="button" className="ib" title={tx('team.open')} aria-label={tx('team.open')} style={actBtn}
              onClick={() => void invoke('open_url', { url: teamUrl(team.sid) }).catch(() => { /* 打不開就算了 */ })}><IconArrowR size={14} /></button>
          </span>
        </div>
        <div style={{ display: 'flex' }} onMouseLeave={arm.reset}>
          <button type="button" className="btn btn-ghost" style={arm.armed ? { ...ghost, background: 'rgba(217,114,94,0.2)', color: 'var(--errtx)', border: '1px solid transparent' } : { ...ghost, color: 'var(--errtx)' }}
            onClick={(ev) => arm.click('x', () => { leaveTeam(team.sid); onClose(); }, ev)}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><IconTrash size={13} />{arm.armed ? tx('team.removeAgain') : tx('team.remove')}</span>
          </button>
        </div>
        {err && <div role="alert" style={{ fontSize: fz(12.5), color: 'var(--errtx)' }}>{err}</div>}
      </Frame>
      {arm.tip}
      {ask && (
        <ConfirmDialog zIndex={70} width={460} title={tx('team.unsaved')} choices={[
          { label: tx('team.back'), onClick: () => setAsk(false) },
          { label: tx('team.discard'), danger: true, onClick: () => { setAsk(false); onClose(); } },
          { label: tx('team.saveExit'), primary: true, onClick: () => { setAsk(false); void save().then((ok) => { if (ok) onClose(); }); } },
        ]} />
      )}
    </>
  );
}
