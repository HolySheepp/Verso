// 使用者是不是暫時沒在用 Verso（視窗不在前景，或幾分鐘沒操作）：同步放慢，省 Google 的每分鐘額度
const IDLE = 3 * 60_000;
let lastInput = Date.now();
const wakers: (() => void)[] = [];

export const isIdle = () => (typeof document !== 'undefined' && !document.hasFocus()) || Date.now() - lastInput > IDLE;

/** 閒置之後第一次操作時呼叫（視窗一直在前景、只是沒操作的情況；切回視窗另外用 focus） */
export const onWake = (fn: () => void) => { wakers.push(fn); };

if (typeof window !== 'undefined') {
  const mark = () => {
    const was = Date.now() - lastInput > IDLE;
    lastInput = Date.now();
    if (was) wakers.forEach((f) => f());
  };
  for (const ev of ['keydown', 'mousedown', 'mousemove', 'wheel']) window.addEventListener(ev, mark, { passive: true, capture: true });
}
