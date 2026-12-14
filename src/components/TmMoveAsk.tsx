import { create } from 'zustand';
import { tx } from '../i18n';
import { deleteRows, moveRows, useTm } from '../state/tm';
import { useStore } from '../state/store';
import { ConfirmDialog } from './ConfirmDialog';

interface Ask { fid: string; name: string; from: string; to: string; run(): void }
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** 這個檔案在某個專案記憶裡的記憶（記憶有記是哪個檔案產生的） */
const idsOf = (fid: string, project: string) => [...useTm.getState().rows.values()].filter((r) => r.fid === fid && r.project === project).map((r) => r.id);

/**
 * 把檔案搬到別的專案之前：這個檔案在目前專案有翻譯記憶時，先問要怎麼處理（移過去、留著、刪除，或取消不搬）；
 * 沒有記憶就直接搬
 */
export function askFileMove(fid: string | undefined, from: string, to: string, run: () => void) {
  if (!fid || from === to || !idsOf(fid, from).length) { run(); return; }
  const name = useStore.getState().project?.files.find((f) => f.fid === fid)?.name ?? '';
  useAsk.setState({ ask: { fid, name, from, to, run } });
}

export function TmMoveAsk() {
  const ask = useAsk((s) => s.ask);
  if (!ask) return null;
  const done = (tm: 'move' | 'keep' | 'delete' | null) => {
    useAsk.setState({ ask: null });
    if (!tm) return;
    const ids = idsOf(ask.fid, ask.from);
    if (tm === 'move') moveRows(ids, ask.to);
    if (tm === 'delete') deleteRows(ids);
    ask.run();
  };
  return (
    <ConfirmDialog zIndex={70} width={500} title={tx('tmmove.title', { name: ask.name })}
      choices={[
        { label: tx('tmmove.move', { to: ask.to }), primary: true, onClick: () => done('move') },
        { label: tx('tmmove.keep', { from: ask.from }), onClick: () => done('keep') },
        { label: tx('tmmove.delete'), danger: true, onClick: () => done('delete') },
        { label: tx('tmmove.cancel'), onClick: () => done(null) },
      ]} />
  );
}
