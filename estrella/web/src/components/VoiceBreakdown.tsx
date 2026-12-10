/** Dirección: quién va al ensayo, por instrumento y voz (p. ej. «Corneta · 3ª voz: 4 van»). */
export function VoiceBreakdown({ roster }: { roster: any[] }) {
  const groups = new Map<string, { yes: any[]; no: any[]; pending: any[]; sec: number }>();
  const secOrder: string[] = [];
  for (const r of roster) {
    const k = r.assignment || 'Sin instrumento';
    if (!secOrder.includes(r.section ?? '')) secOrder.push(r.section ?? '');
    if (!groups.has(k)) groups.set(k, { yes: [], no: [], pending: [], sec: secOrder.indexOf(r.section ?? '') });
    const g = groups.get(k)!;
    (r.rsvp?.response === 'asistire' ? g.yes : r.rsvp?.response === 'no_asistire' ? g.no : g.pending).push(r);
  }
  if (!groups.size) return null;
  const first = (r: any) => r.name.split(' ')[0];
  return (
    <div className="voice-list">
      {[...groups.entries()].sort((a, b) => a[1].sec - b[1].sec || a[0].localeCompare(b[0], 'es')).map(([k, g]) => (
        <div key={k} className={`voice-row ${g.yes.length ? '' : 'none'}`}>
          <div className="row between nowrap" style={{ gap: 8 }}>
            <b className="ellipsis">{k}</b>
            <span className="voice-count">{g.yes.length} {g.yes.length === 1 ? 'va' : 'van'}</span>
          </div>
          {g.yes.length > 0 && <div className="xs">{g.yes.map(first).join(', ')}</div>}
          {(g.no.length > 0 || g.pending.length > 0) && (
            <div className="xs faint">{[g.no.length ? `${g.no.length} no ${g.no.length === 1 ? 'va' : 'van'}` : '', g.pending.length ? `${g.pending.length} sin responder` : ''].filter(Boolean).join(' · ')}</div>
          )}
        </div>
      ))}
    </div>
  );
}
