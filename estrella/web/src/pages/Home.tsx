import { logoUrl } from '../components/Layout';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Radio, Music, ChevronRight, Baton, Check, X, Search, Play, MapPin, Clock, CalendarPlus, Upload, BarChart3, Lock, ScanLine, UserPlus } from '../components/icons';
import { useAuth } from '../lib/auth';
import { get, put, post } from '../lib/api';
import { useLoad, Notice, useToast, Modal, Field } from '../components/ui';
import { fmtTime, EVENT_TYPES, assignmentLabel, fmtRelative } from '../lib/format';
import { useRealtime } from '../lib/realtime';
import { OfflineDownload } from '../components/OfflineDownload';
import { AchievementsCard } from '../components/Achievements';
import { QrScanner } from '../components/QrScanner';
import { Arrivals } from '../components/Arrivals';
import { VoiceBreakdown } from '../components/VoiceBreakdown';

const REASONS = ['Trabajo', 'Estoy enfermo/a', 'Estudios', 'Viaje', 'Asunto familiar'];

/** Inicio: lo esencial a un toque — ¿hay ensayo?, ¿voy?, ¿qué marcha ha puesto el director?, elegir marcha y tocar. */
export default function Home() {
  const { me, can, branding } = useAuth();
  const toast = useToast();
  const [scan, setScan] = useState(false);
  // (siempre la misma dirección: así la copia guardada sirve sin conexión; los pasados se filtran aquí)
  const events = useLoad(() => get<any[]>('/events').then((l) => l.filter((e) => new Date(e.ends_at ?? e.starts_at).getTime() > Date.now() - 3 * 3600_000)), []);
  const live = useLoad(() => get<any[]>('/live/active'), []);
  const marchas = useLoad(() => get<any[]>('/library/marchas'), []);
  const [q, setQ] = useState('');
  const [absent, setAbsent] = useState<any | null>(null);
  const [other, setOther] = useState('');
  const [planning, setPlanning] = useState(false);
  useRealtime((m) => {
    if (m.t === 'events:changed' || m.t === 'attendance') events.reload();
    if (m.t.startsWith('live:')) live.reload();
    if (m.t === 'parts:changed' || m.t === 'score:published') marchas.reload();
  }, []);
  if (!me) return null;
  const director = can('live.direct');
  const upcoming = (events.data ?? []).filter((e) => e.status === 'programado' && e.convoked);
  const next = upcoming[0];
  const session = live.data?.[0];
  const list = (marchas.data ?? []).filter((m) => !m.is_demo || (marchas.data ?? []).every((x) => x.is_demo))
    .filter((m) => !q || norm(m.title).includes(norm(q)) || norm(m.composer ?? '').includes(norm(q)));

  const answer = async (e: any, response: 'asistire' | 'no_asistire', reason?: string) => {
    try {
      await put(`/events/${e.id}/rsvp`, { response, reason: reason ?? null });
      events.reload(); setAbsent(null); setOther('');
      toast({ kind: 'ok', text: response === 'asistire' ? '¡Apuntado! Te esperamos.' : 'Hecho. La dirección ya lo sabe.' });
    } catch (x) { toast({ kind: 'error', text: (x as Error).message }); }
  };

  return (
    <div className="page stack lg home-simple">
      {scan && <QrScanner onClose={() => { setScan(false); events.reload(); }} />}
      <section className="hero row nowrap" style={{ gap: 16 }}>
        <img src={logoUrl(branding)} alt={branding.bandName} className="home-logo" />
        <div className="grow">
          <div className="eyebrow">{greeting()}</div>
          <h1 style={{ marginTop: 4 }}>Hola, {me.name.split(' ')[0]}</h1>
          <div className="row" style={{ marginTop: 8 }}>
            {me.assignments.map((a) => <span key={a.id} className={`badge ${a.is_default ? 'accent' : ''}`}><Music size={12} /> {assignmentLabel(a)}</span>)}
            {!me.assignments.length && me.role !== 'director' && <span className="badge warn">Aún no tienes instrumento asignado</span>}
          </div>
        </div>
      </section>

      {/* 0. Fichar al llegar: se escanea el QR de la entrada desde aquí (sin tener que entrar en la cuenta) */}
      <button className="btn lg primary scan-cta" onClick={() => setScan(true)} data-testid="home-scan"><ScanLine size={24} /> Fichar: escanear el QR</button>

      {/* Equipo de redes: sus inscripciones, a la vista nada más entrar */}
      {me.permissions?.includes('redes.inscripciones') && <InscripcionesCard />}

      {/* 1. El director está dirigiendo: directo a la marcha */}
      {session && (
        <Link to={director ? '/dirigir' : '/en-directo'} className="card big-action live" data-testid="home-live">
          <span className="dot-status on" />
          <div className="grow">
            <div className="eyebrow">Ensayo en directo</div>
            <h2>{session.state?.marchaTitle ? session.state.marchaTitle : 'El director va a poner una marcha'}</h2>
            <div className="small muted">{session.state?.marchaTitle ? 'El director ha puesto esta marcha. Toca para ver tu partitura.' : 'Entra y te saldrá sola en cuanto la elija.'}</div>
          </div>
          <span className="btn primary lg"><Radio size={20} /> {director ? 'Dirigir' : 'Entrar'}</span>
        </Link>
      )}

      {/* 2. El próximo ensayo o actuación: voy / no voy (y, si no voy, el motivo) */}
      {next ? (
        <div className="card stack" data-testid="home-next">
          <div>
            <div className="eyebrow">{isToday(next.starts_at) ? 'Hoy' : 'Próximo'} · {EVENT_TYPES[next.type]}</div>
            <h2 style={{ marginTop: 4 }}>{next.title}</h2>
            <div className="row small muted" style={{ marginTop: 6, gap: 14 }}>
              <span className="row" style={{ gap: 4 }}><CalendarDays size={15} /> {bigDate(next.starts_at)}</span>
              <span className="row" style={{ gap: 4 }}><Clock size={15} /> {next.call_at ? `citación ${fmtTime(next.call_at)}` : fmtTime(next.starts_at)}</span>
              {next.location && <span className="row" style={{ gap: 4 }}><MapPin size={15} /> {next.location}</span>}
            </div>
            {next.last_minute && <div className="small" style={{ color: 'var(--danger)', fontWeight: 650, marginTop: 6 }}>⚠ {next.last_minute}</div>}
          </div>
          {next.my_rsvp && <div className={`rsvp-state ${next.my_rsvp}`}>{next.my_rsvp === 'asistire' ? '✅ Has dicho que vas' : '❌ Has dicho que no vas'}</div>}
          <div className="rsvp-buttons">
            <button className={`btn lg yes ${next.my_rsvp === 'asistire' ? 'on' : ''}`} onClick={() => answer(next, 'asistire')} data-testid="rsvp-yes"><Check size={22} /> Voy</button>
            <button className={`btn lg no ${next.my_rsvp === 'no_asistire' ? 'on' : ''}`} onClick={() => setAbsent(next)} data-testid="rsvp-no"><X size={22} /> No voy</button>
          </div>
          {isToday(next.starts_at) && ['presente', 'retraso'].includes(next.my_attendance) && <div className="rsvp-state asistire">✅ Fichado: {next.my_attendance === 'retraso' ? 'has llegado tarde' : 'estás presente'}</div>}
          {director && <RsvpSummary eventId={next.id} />}
        </div>
      ) : (
        <div className="card"><div className="row"><CalendarDays size={20} className="faint" /><span className="muted">No hay ensayos próximos.</span></div></div>
      )}

      {director && (
        <div className="director-actions">
          <button className="director-tile" onClick={() => setPlanning(true)} data-testid="plan-rehearsal">
            <CalendarPlus size={28} /><b>Programar ensayo</b><span>Día, hora y lugar. A todos les llega para que digan si van.</span>
          </button>
          <Link className="director-tile dark" to="/dirigir" data-testid="direct-rehearsal">
            <Baton size={28} /><b>{session ? 'Seguir dirigiendo' : 'Dirigir ensayo'}</b><span>Tocas una marcha y a todos les sale al momento.</span>
          </Link>
          {can('library.manage') && (
            <Link className="director-tile" to="/biblioteca/importar" data-testid="upload-marchas">
              <Upload size={28} /><b>Subir marchas</b><span>Sube el PDF de una voz: la app separa cada marcha y saca las notas.</span>
            </Link>
          )}
          <Link className="director-tile" to="/estadisticas" data-testid="attendance-stats">
            <BarChart3 size={28} /><b>Asistencia</b><span>Recuento de cada componente: asistencias, retrasos y faltas.</span>
          </Link>
        </div>
      )}

      <OfflineDownload card />

      <AchievementsCard />

      {/* 3. Elegir una marcha y tocar */}
      <div className="card stack">
        <div className="card-title"><h3><Music size={18} /> Mis marchas</h3><span className="xs faint">{list.length}</span></div>
        {me.privateLibrary && <Link className="btn sm" style={{ alignSelf: 'flex-start' }} to="/biblioteca/importar?privada=1" data-testid="add-private"><Lock size={15} /> Añadir marcha mía (solo para mí)</Link>}
        <div className="row nowrap"><Search size={18} className="faint" /><input className="input" placeholder="Busca una marcha…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar marcha" /></div>
        {marchas.data && !list.length && <p className="muted small">{q ? 'No hay ninguna marcha con ese nombre.' : 'Todavía no hay marchas para tu voz. Cuando la dirección suba tu papel, te saldrán aquí.'}</p>}
        <div className="march-list">
          {list.slice(0, q ? 60 : 200).map((m) => (
            <Link key={m.id} to={`/tocar/${m.id}`} className="march-row" data-testid="march-row">
              <span className="play-dot"><Play size={16} /></span>
              <span className="grow"><span className="march-title">{m.title}</span>{m.composer && <span className="xs faint"> · {m.composer}</span>}</span>
              {m.private && <span className="badge xs" title="Solo la ves tú"><Lock size={11} /> Mía</span>}
              {m.scores > 0 && <span className="badge ok xs" title="Se puede escuchar">♪</span>}
              <ChevronRight size={16} className="faint" />
            </Link>
          ))}
        </div>
      </div>

      {planning && <PlanRehearsal onClose={() => setPlanning(false)} onDone={() => { setPlanning(false); events.reload(); }} />}

      {absent && (
        <Modal title="¿Por qué no puedes ir?" onClose={() => setAbsent(null)}>
          <div className="stack">
            <div className="reason-grid">{REASONS.map((r) => <button key={r} className="btn lg" onClick={() => answer(absent, 'no_asistire', r)}>{r}</button>)}</div>
            <div className="row nowrap"><input className="input" placeholder="Otro motivo…" value={other} onChange={(e) => setOther(e.target.value)} /><button className="btn primary" disabled={!other.trim()} onClick={() => answer(absent, 'no_asistire', other.trim())}>Enviar</button></div>
            <p className="xs faint">Solo lo ve la dirección.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

const greeting = () => { const h = new Date().getHours(); return h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches'; };
/** Para la dirección: quién va, quién no (con su motivo) y quién no ha contestado al próximo ensayo. */
function RsvpSummary({ eventId }: { eventId: string }) {
  const ev = useLoad(() => get<any>(`/events/${eventId}`), [eventId]);
  useRealtime((m) => { if ((m.t === 'rsvp' || m.t === 'attendance:changed') && m.eventId === eventId) ev.reload(); }, [eventId]);
  const roster: any[] = ev.data?.roster ?? [];
  const today = ev.data && new Date(ev.data.starts_at).toDateString() === new Date().toDateString();
  if (!roster.length) return null;
  const yes = roster.filter((r) => r.rsvp?.response === 'asistire');
  const no = roster.filter((r) => r.rsvp?.response === 'no_asistire');
  const pending = roster.filter((r) => !r.rsvp);
  return (
    <div className="stack sm" data-testid="rsvp-summary">
      <div className="row" style={{ gap: 8 }}>
        <span className="badge ok">{yes.length} van</span>
        <span className="badge danger">{no.length} no van</span>
        <span className="badge warn">{pending.length} sin responder</span>
      </div>
      {no.length > 0 && (
        <div className="stack sm">
          {no.map((r) => <div key={r.id} className="small"><strong>{r.name}</strong> <span className="muted">· {r.rsvp.reason || 'sin motivo'}</span></div>)}
        </div>
      )}
      {pending.length > 0 && <div className="xs faint">Sin responder: {pending.map((r) => r.name.split(' ')[0]).join(', ')}</div>}
      <VoiceBreakdown roster={roster} />
      {today && <Arrivals roster={roster} compact />}
    </div>
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
function bigDate(iso: string) {
  const d = new Date(iso);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  if (isToday(iso)) return 'Hoy';
  if (d.toDateString() === tomorrow.toDateString()) return 'Mañana';
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Programar un ensayo en tres datos: día, hora y lugar (se convoca a toda la banda). */
function PlanRehearsal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const tomorrow = new Date(Date.now() + 86400000);
  const [f, setF] = useState({ date: tomorrow.toISOString().slice(0, 10), time: '20:30', location: localStorage.getItem('estrella.lastPlace') ?? 'Local de ensayo', title: 'Ensayo' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const starts = new Date(`${f.date}T${f.time}:00`);
      await post('/events', { type: 'ensayo', title: f.title.trim() || 'Ensayo', starts_at: starts.toISOString(), location: f.location.trim() || null, section_ids: [] });
      try { localStorage.setItem('estrella.lastPlace', f.location); } catch { /* */ }
      toast({ kind: 'ok', text: 'Ensayo programado. A todos les aparece para responder si van.' });
      onDone();
    } catch (e) { toast({ kind: 'error', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Programar ensayo" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.date || !f.time} onClick={save} data-testid="plan-save">{busy ? 'Guardando…' : 'Programar'}</button></>}>
      <div className="stack">
        <div className="form-grid">
          <Field label="Día"><input className="input" type="date" value={f.date} onChange={set('date')} /></Field>
          <Field label="Hora"><input className="input" type="time" value={f.time} onChange={set('time')} /></Field>
        </div>
        <Field label="Lugar"><input className="input" value={f.location} onChange={set('location')} /></Field>
        <Field label="Nombre (opcional)"><input className="input" value={f.title} onChange={set('title')} /></Field>
      </div>
    </Modal>
  );
}

/** Acceso directo del equipo de redes a las inscripciones, con las nuevas sin atender. */
function InscripcionesCard() {
  const c = useLoad(() => get<{ count: number }>('/solicitudes/pendientes'), []);
  useRealtime((m) => { if (m.t === 'solicitud') c.reload(); }, []);
  const n = c.data?.count ?? 0;
  return (
    <Link to="/inscripciones" className="card big-action" data-testid="home-inscripciones">
      <UserPlus size={26} />
      <div style={{ flex: 1 }}>
        <strong>Inscripciones</strong>
        <div className="muted small">{n ? `${n} ${n === 1 ? 'nueva' : 'nuevas'} sin atender` : 'Gente que quiere entrar en la banda'}</div>
      </div>
      {n > 0 && <span className="badge warn">{n}</span>}
      <ChevronRight size={20} />
    </Link>
  );
}
