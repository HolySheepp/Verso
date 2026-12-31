import { create } from 'zustand';
import { tx } from '../i18n';
import { deleteRows, moveRows, useTm } from '../state/tm';
import { useStore } from '../state/store';
import { ConfirmDialog } from './ConfirmDialog';

interface Ask { files: { fid: string; from: string }[]; name: string; to: string; run(): void }
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** 這個檔案在某個專案記憶裡的記憶（記憶有記是哪個檔案產生的） */
const idsOf = (fid: string, project: string) => [...useTm.getState().rows.values()].filter((r) => r.fid === fid && r.project === project).map((r) => r.id);

/**
 * 把檔案搬到別的專案之前：這個檔案在目前專案有翻譯記憶時，先問要怎麼處理（移過去、留著、刪除，或取消不搬）；
 * 沒有記憶就直接搬
 */
export function askFileMove(fid: string | undefined, from: string, to: string, run: () => void) {
  askFilesMove([{ fid, project: from, name: useStore.getState().project?.files.find((f) => f.fid === fid)?.name ?? '' }], to, run);
}
/** 一次搬好幾個檔案：合起來只問一次 */
export function askFilesMove(list: { fid?: string; project: string; name: string }[], to: string, run: () => void) {
  const has = list.filter((f) => f.fid && f.project !== to && idsOf(f.fid, f.project).length);
  if (!has.length) { run(); return; }
  useAsk.setState({ ask: { files: has.map((f) => ({ fid: f.fid!, from: f.project })), name: has.length === 1 ? has[0].name : tx('filing.nFiles', { n: has.length }), to, run } });
}

export function TmMoveAsk() {
  const ask = useAsk((s) => s.ask);
  if (!ask) return null;
  const done = (tm: 'move' | 'keep' | 'delete' | null) => {
    useAsk.setState({ ask: null });
    if (!tm) return;
    const ids = ask.files.flatMap((f) => idsOf(f.fid, f.from));
    if (tm === 'move') moveRows(ids, ask.to);
    if (tm === 'delete') deleteRows(ids);
    ask.run();
  };
  return (
    <ConfirmDialog zIndex={70} width={500} title={tx('tmmove.title', { name: ask.name })}
      choices={[
        { label: tx('tmmove.move', { to: ask.to }), primary: true, onClick: () => done('move') },
        { label: tx('tmmove.keep', { from: [...new Set(ask.files.map((f) => f.from))].join(tx('common.sep')) }), onClick: () => done('keep') },
        { label: tx('tmmove.delete'), danger: true, onClick: () => done('delete') },
        { label: tx('tmmove.cancel'), onClick: () => done(null) },
      ]} />
  );
}
