import { Link } from 'react-router-dom';
import { Trophy } from '../components/icons';
import { Spinner, ErrorBox, Empty, useLoad } from '../components/ui';
import { get, fileUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { initials } from '../lib/format';

type Row = { pos: number; id: string; name: string; photo_file_id: string | null; section: string | null; asistencias: number; retrasos: number; pct: number };

const MEDAL = ['', '🥇', '🥈', '🥉'];

/** Ranking de asistencia de la temporada: quién va a más ensayos y actuaciones. */
export default function RankingPage() {
  const { me } = useAuth();
  const d = useLoad(() => get<{ from: string; rows: Row[]; me: Row | null }>('/logros/ranking'), []);
  if (d.error) return <div className="page"><ErrorBox error={d.error} retry={d.reload} /></div>;
  if (!d.data) return <Spinner />;
  const { rows, me: mine } = d.data;
  const year = new Date(d.data.from).getFullYear();
  return (
    <div className="page stack lg">
      <div className="page-head"><div><div className="eyebrow">Temporada {year}-{String(year + 1).slice(2)}</div><h1>Ranking de asistencia</h1></div></div>
      {mine && (
        <div className="card ach-summary">
          <div className="ach-trophy"><Trophy size={34} /></div>
          <div className="grow">
            <div className="ach-count"><strong>{MEDAL[mine.pos] || `${mine.pos}º`}</strong> <span className="muted">tu puesto</span></div>
            <div className="xs faint" style={{ marginTop: 6 }}>{mine.asistencias} {mine.asistencias === 1 ? "asistencia" : "asistencias"} · {mine.pct}% de lo convocado{mine.retrasos ? ` · ${mine.retrasos} con retraso` : ''}</div>
          </div>
        </div>
      )}
      {!rows.length ? (
        <Empty icon={<Trophy size={30} />} title="Todavía no hay asistencias">En cuanto se fiche el primer ensayo, sale aquí el ranking.</Empty>
      ) : (
        <div className="rank-list">
          {rows.map((r) => (
            <div key={r.id} className={`rank-row ${r.id === me?.id ? 'me' : ''} ${r.pos <= 3 ? 'top' : ''}`}>
              <div className="rank-pos">{MEDAL[r.pos] || r.pos}</div>
              <div className="avatar">{r.photo_file_id ? <img src={fileUrl(r.photo_file_id)} alt="" /> : initials(r.name)}</div>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="ellipsis"><b>{r.name}</b></div>
                <div className="xs faint ellipsis">{r.section ?? ''}{r.retrasos ? `${r.section ? ' · ' : ''}${r.retrasos} con retraso` : ''}</div>
              </div>
              <div className="rank-num"><strong>{r.asistencias}</strong><small>{r.pct}%</small></div>
            </div>
          ))}
        </div>
      )}
      <div className="xs faint">Cuenta los ensayos y actuaciones desde el 1 de septiembre en los que se te marcó presente (o con retraso). Las faltas justificadas no te bajan el porcentaje. <Link to="/logros">Ver mis logros</Link></div>
    </div>
  );
}
