// 搜尋命中的字：個別高亮加底線；可以取代時點一下就只換這一處
import { tx } from '../i18n';

type Span = { start: number; end: number };

export function HitText({ text, spans, onPick }: { text: string; spans: Span[]; onPick?: (start: number) => void }) {
  if (!spans.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  spans.forEach((sp) => {
    if (sp.start < at) return;
    if (sp.start > at) parts.push(text.slice(at, sp.start));
    parts.push(
      <mark key={sp.start} className={'sh-hit' + (onPick ? ' sh-pick' : '')} title={onPick ? tx('search.replaceOne') : undefined}
        onMouseDown={onPick ? (ev) => { ev.stopPropagation(); ev.preventDefault(); } : undefined}
        onClick={onPick ? (ev) => { ev.stopPropagation(); ev.preventDefault(); onPick(sp.start); } : undefined}>{text.slice(sp.start, sp.end)}</mark>,
    );
    at = sp.end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
