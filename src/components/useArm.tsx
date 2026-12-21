// 要按兩次的按鈕（移除、清除）：按一次後滑鼠旁邊出現提示，再按一次才執行（跟刪除備註一樣）；滑鼠離開就取消
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { fz } from '../model/fonts';

/** 浮出來的東西放在 App 的根元素裡（顏色變數在那裡） */
export const portalHost = () => document.querySelector('.vd') ?? document.body;

export function useArm(tipText: string) {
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
        {tipText}
      </div>, portalHost()) : null,
  };
}
