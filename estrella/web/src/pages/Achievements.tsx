import { useEffect, useState } from 'react';
import { Trophy, Crown, QrCode } from '../components/icons';
import { Spinner, ErrorBox, useLoad } from '../components/ui';
import { get } from '../lib/api';
import { AchievementGrid, useAchievements, markAchievementsSeen } from '../components/Achievements';

/** Mis logros: medallas por constancia y participación (asistencia, estudio, repertorio…). */
export default function AchievementsPage() {
  const d = useAchievements();
  useEffect(() => { if (d.data) markAchievementsSeen(d.data); }, [d.data]);
  if (d.error) return <div className="page"><ErrorBox error={d.error} retry={d.reload} /></div>;
  if (!d.data) return <Spinner />;
  const { medals, total, items } = d.data;
  const gold = items.filter((i) => i.tier === 'Oro').length;
  return (
    <div className="page stack lg">
      <div className="page-head"><div><div className="eyebrow">Personal</div><h1>Mis logros</h1></div></div>
      <div className="card ach-summary">
        <div className="ach-trophy"><Trophy size={34} /></div>
        <div className="grow">
          <div className="ach-count"><strong>{medals}</strong> <span className="muted">de {total} medallas</span></div>
          <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${Math.round((medals / total) * 100)}%` }} /></div>
          <div className="xs faint" style={{ marginTop: 6 }}>{gold ? `${gold} de oro · ` : ''}Se ganan yendo a los ensayos, estudiando y participando. Se actualizan solos.</div>
        </div>
      </div>
      <RankingFichajes />
      <AchievementGrid set={d.data} />
    </div>
  );
}

/** Ranking de la temporada: solo suma quien ficha él mismo (QR o ubicación). */
function RankingFichajes() {
  const r = useLoad(() => get<any>('/logros/ranking'), []);
  const [all, setAll] = useState(false);
  if (r.error || !r.data) return null;
  const { rows, me } = r.data;
  const shown = all ? rows : rows.slice(0, 10);
  const medal = (p: number) => (p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : null);
  return (
    <div className="card stack sm">
      <div className="card-title"><h3 style={{ margin: 0 }}><Crown size={18} style={{ verticalAlign: -3 }} /> Ranking de asistencia</h3><span className="badge">Temporada</span></div>
      <p className="xs muted"><QrCode size={12} style={{ verticalAlign: -2 }} /> Solo suma si <strong>fichas tú</strong> (con el QR o al llegar al local). Si te apunta la dirección a mano, no suma.</p>
      {me && <div className="small">Tu puesto: <strong>{me.fichajes ? `${me.pos}º` : 'sin puesto'}</strong> · {me.fichajes} {me.fichajes === 1 ? 'fichaje' : 'fichajes'}</div>}
      {rows.length === 0 ? <p className="small muted">Aún no ha fichado nadie esta temporada. ¡Sé el primero!</p> : (
        <div className="stack" style={{ gap: 6 }}>
          {shown.map((x: any) => (
            <div key={x.id} className="row small" style={{ gap: 10, fontWeight: x.id === me?.id ? 700 : undefined }}>
              <span className="mono faint" style={{ width: 26, textAlign: 'right' }}>{medal(x.pos) ?? `${x.pos}º`}</span>
              <span className="grow ellipsis">{x.name}</span>
              <span className="badge ok">{x.fichajes}</span>
            </div>
          ))}
          {rows.length > 10 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver los ${rows.length}`}</button>}
        </div>
      )}
    </div>
  );
}
