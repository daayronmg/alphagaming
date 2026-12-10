import { fmtTime } from '../lib/format';

/** Dirección: a qué hora ha llegado cada uno (los que fichan con el QR) y quién ha llegado tarde, en orden de llegada. */
export function Arrivals({ roster, compact }: { roster: any[]; compact?: boolean }) {
  const came = roster.filter((r) => ['presente', 'retraso'].includes(r.attendance?.status) && ['qr', 'gps'].includes(r.attendance?.method))
    .sort((a, b) => new Date(a.attendance.recorded_at).getTime() - new Date(b.attendance.recorded_at).getTime());
  if (!came.length) return null;
  const late = came.filter((r) => r.attendance.status === 'retraso');
  const totalLate = late.reduce((s, r) => s + (r.attendance.minutes_late ?? 0), 0);
  const list = compact ? late : came;
  return (
    <div className="arrivals stack sm">
      <div className="row" style={{ gap: 8 }}>
        <span className="badge ok">{came.length} han fichado al llegar</span>
        <span className={`badge ${late.length ? 'danger' : ''}`}>{late.length ? `${late.length} con retraso · ${totalLate} min en total` : 'Nadie ha llegado tarde'}</span>
      </div>
      {list.length > 0 && (
        <div className="arr-list">
          {list.map((r) => (
            <div key={r.id} className={`arr-row ${r.attendance.status === 'retraso' ? 'late' : ''}`}>
              <span className="arr-time">{fmtTime(r.attendance.recorded_at)}</span>
              <span className="grow ellipsis"><b>{r.name}</b></span>
              <span className="arr-late">{r.attendance.status === 'retraso' ? `${r.attendance.minutes_late ?? '?'} min tarde` : 'puntual'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
