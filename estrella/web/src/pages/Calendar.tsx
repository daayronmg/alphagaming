import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Plus, MapPin } from '../components/icons';
import { get, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLoad, Modal, Field, useToast } from '../components/ui';
import { useRealtime } from '../lib/realtime';
import { agendaUrl } from '../lib/offline';
import { Sheet, SheetOption } from '../components/Sheet';
import { IcoEnsayo, IcoActuacion, IcoOtro } from '../components/SheetIcons';
import { EVENT_TYPES, ATT_LABEL, fmtTime, toLocalInput, fromLocalInput } from '../lib/format';

const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const FILTERS = [
  { v: 'todos', l: 'Todos' }, { v: 'actuaciones', l: 'Actuaciones' }, { v: 'ensayos', l: 'Ensayos' }, { v: 'otros', l: 'Otros' },
] as const;
type Filter = typeof FILTERS[number]['v'];
const ofFilter = (t: string, f: Filter) => f === 'todos' || (f === 'ensayos' ? t === 'ensayo' : f === 'otros' ? t === 'otro' : ['actuacion', 'concierto', 'procesion'].includes(t));
const mondayOf = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const monthLabel = (d: Date) => { const m = d.toLocaleDateString('es-ES', { month: 'long' }); return `${m[0].toUpperCase()}${m.slice(1)} ${d.getFullYear()}`; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** Agenda: semana arriba (se despliega al mes), anteriores / próximos y filtros por tipo. */
export default function Calendar() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [when, setWhen] = useState<'proximos' | 'anteriores'>('proximos');
  const [filter, setFilter] = useState<Filter>('todos');
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<Date | null>(null);
  const [creating, setCreating] = useState(sp.get('nuevo') === '1');
  const [choose, setChoose] = useState(false);
  const [preset, setPreset] = useState<{ type: string; title: string } | undefined>();
  const now = new Date();
  // Un año hacia atrás y uno hacia delante: todo lo que la agenda puede enseñar
  const ev = useLoad(() => get<any[]>(agendaUrl()), []);
  useRealtime((m) => { if (m.t === 'events:changed') ev.reload(); }, []);
  useEffect(() => { if (!creating && sp.get('nuevo')) setSp({}); }, [creating]); // eslint-disable-line

  const all = (ev.data ?? []).filter((e) => ofFilter(e.type, filter));
  const hasEv = (d: Date) => all.some((e) => same(new Date(e.starts_at), d));
  const list = day
    ? all.filter((e) => same(new Date(e.starts_at), day))
    : when === 'proximos'
      ? all.filter((e) => new Date(e.starts_at) >= new Date(now.toDateString()))
      : all.filter((e) => new Date(e.starts_at) < new Date(now.toDateString())).reverse();
  const month = new Date(week.getFullYear(), week.getMonth() + (week.getDate() > 24 ? 1 : 0), 1);
  const grid = Array.from({ length: 42 }, (_, i) => addDays(mondayOf(month), i));
  const pick = (d: Date) => { setDay(day && same(day, d) ? null : d); setWeek(mondayOf(d)); };
  const dayCell = (d: Date, other = false) => (
    <button key={d.toISOString()} type="button" className={`ag-day ${same(d, now) ? 'today' : ''} ${day && same(d, day) ? 'sel' : ''} ${other ? 'other' : ''}`} onClick={() => pick(d)} aria-label={d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}>
      <span>{d.getDate()}</span>{hasEv(d) && <i />}
    </button>
  );
  const groups: { key: string; date: Date; items: any[] }[] = [];
  for (const e of list) { const d = new Date(e.starts_at); const k = d.toDateString(); const g = groups.find((x) => x.key === k); if (g) g.items.push(e); else groups.push({ key: k, date: d, items: [e] }); }

  return (
    <div className="page agenda">
      <div className="ag-head">
        <h1>Agenda</h1>
        <div className="ag-seg" role="tablist">
          {(['anteriores', 'proximos'] as const).map((w) => <button key={w} role="tab" aria-selected={!day && when === w} className={!day && when === w ? 'on' : ''} onClick={() => { setWhen(w); setDay(null); }}>{w === 'proximos' ? 'Próximos' : 'Anteriores'}</button>)}
        </div>
        {can('events.manage') && <button className="ag-add" onClick={() => setChoose(true)} aria-label="Nuevo evento" title="Nuevo evento"><Plus size={24} /></button>}
      </div>
      <div className="ag-week">
        {open && (
            <div className="ag-month-nav">
              <button className="btn icon ghost sm" onClick={() => setWeek(mondayOf(new Date(month.getFullYear(), month.getMonth() - 1, 1)))} aria-label="Mes anterior"><ChevronLeft size={18} /></button>
              <b>{monthLabel(month)}</b>
              <button className="btn icon ghost sm" onClick={() => setWeek(mondayOf(new Date(month.getFullYear(), month.getMonth() + 1, 1)))} aria-label="Mes siguiente"><ChevronRight size={18} /></button>
            </div>
        )}
        <div className="ag-dow">{DOW.map((d) => <span key={d}>{d}</span>)}</div>
        {open ? (
          <>
            <div className="ag-days">{grid.map((d) => dayCell(d, d.getMonth() !== month.getMonth()))}</div>
          </>
        ) : (
          <div className="ag-days row1">
            <button className="ag-arrow" onClick={() => setWeek(addDays(week, -7))} aria-label="Semana anterior"><ChevronLeft size={16} /></button>
            {Array.from({ length: 7 }, (_, i) => dayCell(addDays(week, i)))}
            <button className="ag-arrow r" onClick={() => setWeek(addDays(week, 7))} aria-label="Semana siguiente"><ChevronRight size={16} /></button>
          </div>
        )}
        <div className="ag-foot">
          <span>{open ? '' : monthLabel(week)}</span>
          <button className="ag-toggle" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Ver solo la semana' : 'Ver el mes entero'}>{open ? <ChevronUp size={22} /> : <ChevronDown size={22} />}</button>
        </div>
      </div>
      <div className="ag-chips">
        {FILTERS.map((f) => <button key={f.v} className={filter === f.v ? 'on' : ''} onClick={() => setFilter(f.v)}>{f.l}</button>)}
        {day && <button className="on" onClick={() => setDay(null)}>{day.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })} ✕</button>}
      </div>
      {ev.loading && !ev.data ? <p className="muted center">Cargando…</p> : !groups.length ? (
        <div className="ag-empty">
          <div className="ag-empty-ico" aria-hidden>📅</div>
          <h3>{day ? 'Nada este día' : when === 'proximos' ? 'No tienes eventos previstos' : 'No hay eventos anteriores'}</h3>
          <p className="muted">{day ? 'No hay actos ni ensayos ese día.' : when === 'proximos' ? 'Todavía no tienes actos o ensayos programados.' : 'Aquí verás los ensayos y actos que ya han pasado.'}</p>
        </div>
      ) : (
        <div className="ag-list">
          {groups.map((g) => (
            <section key={g.key}>
              <h4 className="ag-date">{same(g.date, now) ? 'Hoy' : same(g.date, addDays(now, 1)) ? 'Mañana' : g.date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</h4>
              {g.items.map((e) => <AgendaItem key={e.id} e={e} past={new Date(e.starts_at) < now} />)}
            </section>
          ))}
        </div>
      )}
      {choose && (
        <Sheet center title="Selecciona el tipo de evento" onClose={() => setChoose(false)}>
          <SheetOption icon={<IcoEnsayo />} title="Ensayo" text="Sesiones de práctica y preparación" onClick={() => { setPreset({ type: 'ensayo', title: 'Ensayo' }); setChoose(false); setCreating(true); }} />
          <SheetOption icon={<IcoActuacion />} title="Actuación" text="Procesiones, conciertos, actos y eventos en vivo" onClick={() => { setPreset({ type: 'actuacion', title: 'Actuación' }); setChoose(false); setCreating(true); }} />
          <SheetOption icon={<IcoOtro />} title="Otro" text="Reuniones, viajes u otros eventos del grupo" onClick={() => { setPreset({ type: 'otro', title: '' }); setChoose(false); setCreating(true); }} />
        </Sheet>
      )}
      {creating && <EventForm preset={preset} onClose={() => { setCreating(false); setPreset(undefined); }} onSaved={() => { setCreating(false); setPreset(undefined); ev.reload(); }} />}
    </div>
  );
}

function AgendaItem({ e, past }: { e: any; past: boolean }) {
  const kind = e.type === 'ensayo' ? 'ensayo' : e.type === 'otro' ? 'otro' : 'actuacion';
  const status = e.status === 'cancelado' ? <span className="badge danger">Cancelado</span>
    : e.live ? <span className="badge accent">En directo</span>
    : past ? (e.my_attendance ? <span className={`badge ${e.my_attendance === 'presente' ? 'ok' : e.my_attendance === 'ausente' ? 'danger' : ''}`}>{ATT_LABEL[e.my_attendance] ?? e.my_attendance}</span> : null)
    : e.my_rsvp ? <span className={`badge ${e.my_rsvp === 'asistire' ? 'ok' : 'danger'}`}>{e.my_rsvp === 'asistire' ? 'Voy' : 'No voy'}</span>
    : e.convoked ? <span className="badge warn">Confirma</span> : null;
  return (
    <Link to={`/eventos/${e.id}`} className={`ag-item ${kind} ${e.status === 'cancelado' ? 'off' : ''}`}>
      <div className="ag-time"><b>{fmtTime(e.call_at ?? e.starts_at)}</b>{e.call_at && <small>citación</small>}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="ag-title">{e.title}</div>
        <div className="xs muted ellipsis">{EVENT_TYPES[e.type]}{e.location ? ` · ${e.location}` : ''}</div>
      </div>
      {status}
    </Link>
  );
}

const WEEK: [number, string][] = [[1, 'Lunes'], [2, 'Martes'], [3, 'Miércoles'], [4, 'Jueves'], [5, 'Viernes'], [6, 'Sábado'], [0, 'Domingo']];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Domingo de la semana del inicio: por defecto se programa esa semana. */
function defaultUntil(startLocal: string) {
  const d = new Date(startLocal); if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return ymd(d);
}
/** Fechas (con la hora del inicio) de los días marcados, desde el día de inicio hasta «Hasta el» incluido. */
function seriesDates(startLocal: string, days: number[], until: string): Date[] {
  const start = new Date(startLocal); if (Number.isNaN(start.getTime())) return [];
  const end = until || defaultUntil(startLocal);
  const out: Date[] = [];
  for (let d = new Date(start); ymd(d) <= end && out.length < 120; d.setDate(d.getDate() + 1)) if (days.includes(d.getDay())) out.push(new Date(d));
  return out;
}

export function EventForm({ initial, preset, onClose, onSaved }: { initial?: any; preset?: { type: string; title: string }; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const struct = useLoad(() => get<any[]>('/org/structure'), []);
  const members = useLoad(() => get<any[]>('/members'), []);
  const lib = useLoad(() => get<any[]>('/library/marchas'), []);
  const tomorrow = new Date(Date.now() + 86400000); tomorrow.setHours(20, 30, 0, 0);
  const [f, setF] = useState<any>(() => initial ? { ...initial, starts_at: toLocalInput(initial.starts_at), call_at: toLocalInput(initial.call_at), ends_at: toLocalInput(initial.ends_at), repertoire: initial.repertoire?.map((m: any) => m.id) ?? [] }
    : { type: preset?.type ?? 'ensayo', title: preset?.title ?? 'Ensayo', starts_at: toLocalInput(tomorrow), call_at: toLocalInput(new Date(tomorrow.getTime() - 15 * 60000)), ends_at: toLocalInput(new Date(tomorrow.getTime() + 2 * 3600000)), location: '', uniform: '', notes: '', responsible_id: '', section_ids: [], voice_ids: [], repertoire: [] });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  // repetir: días de la semana (1 = lunes … 0 = domingo) hasta una fecha
  const [days, setDays] = useState<number[]>([]);
  const [until, setUntil] = useState('');
  const dates = !initial && days.length ? seriesDates(f.starts_at, days, until) : [];
  const save = async () => {
    const body = { type: f.type, title: f.title, starts_at: fromLocalInput(f.starts_at), call_at: fromLocalInput(f.call_at), ends_at: fromLocalInput(f.ends_at), location: f.location || null, uniform: f.uniform || null, notes: f.notes || null, responsible_id: f.responsible_id || null, section_ids: f.section_ids, voice_ids: f.voice_ids ?? [], repertoire: f.repertoire, ...(initial ? { status: f.status, notify: f.notify !== false } : {}) };
    try {
      if (initial) { await (await import('../lib/api')).put(`/events/${initial.id}`, body); onSaved(initial.id); }
      else if (days.length) {
        if (!dates.length) throw new Error('Ningún día marcado cae entre la fecha de inicio y «Hasta el».');
        const start = new Date(f.starts_at).getTime();
        const shift = (v: string, d: Date) => { if (!v) return null; const x = new Date(d.getTime() + new Date(v).getTime() - start); return x.toISOString(); };
        const occurrences = dates.map((d) => ({ starts_at: d.toISOString(), call_at: shift(f.call_at, d), ends_at: shift(f.ends_at, d) }));
        const { starts_at: _s, call_at: _c, ends_at: _e, ...rest } = body;
        await post('/events/series', { ...rest, occurrences });
        toast({ kind: 'ok', text: `${occurrences.length} ${occurrences.length === 1 ? 'evento creado' : 'eventos creados'}` });
        onSaved(''); onClose();
      }
      else { const r = await post('/events', body); toast({ kind: 'ok', text: 'Evento creado' }); onSaved(r.id); nav(`/eventos/${r.id}`); }
    } catch (e) { toast({ kind: 'error', text: (e as Error).message }); }
  };
  return (
    <Modal title={initial ? 'Editar evento' : preset ? `Nuevo: ${EVENT_TYPES[preset.type] ?? 'evento'}` : 'Nuevo evento'} wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save} disabled={!f.title || !f.starts_at} data-testid="event-save">Guardar</button></>}>
      <div className="stack">
        <div className="form-grid">
          <Field label="Tipo"><select className="input" value={f.type} onChange={set('type')}>{Object.entries(EVENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Título"><input className="input" value={f.title} onChange={set('title')} /></Field>
          <Field label="Hora de convocatoria"><input className="input" type="datetime-local" value={f.call_at} onChange={set('call_at')} /></Field>
          <Field label="Hora de inicio"><input className="input" type="datetime-local" value={f.starts_at} onChange={set('starts_at')} /></Field>
          <Field label="Fin (aprox.)"><input className="input" type="datetime-local" value={f.ends_at} onChange={set('ends_at')} /></Field>
          <Field label="Lugar"><input className="input" value={f.location ?? ''} onChange={set('location')} /></Field>
          <Field label="Responsable"><select className="input" value={f.responsible_id ?? ''} onChange={set('responsible_id')}><option value="">—</option>{(members.data ?? []).filter((m) => m.role !== 'member').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
          {initial && <Field label="Estado"><select className="input" value={f.status} onChange={set('status')}><option value="programado">Programado</option><option value="cancelado">Cancelado</option><option value="finalizado">Finalizado</option></select></Field>}
        </div>
        {!initial && (
          <Field label="Repetir (opcional): marca los días y se crean todos de una vez, con la misma hora">
            <div className="stack">
              <div className="chips">{WEEK.map(([d, name]) => <button key={d} type="button" className={`chip ${days.includes(d) ? 'on' : ''}`} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{name}</button>)}</div>
              {days.length > 0 && <div className="row">
                <label className="row">Hasta el <input className="input" type="date" value={until || defaultUntil(f.starts_at)} onChange={(e) => setUntil(e.target.value)} /></label>
                <span className="muted">{dates.length ? `Se crearán ${dates.length}: ${dates.slice(0, 6).map((d) => d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })).join(', ')}${dates.length > 6 ? '…' : ''}` : 'Ningún día marcado cae en esas fechas.'}</span>
              </div>}
            </div>
          </Field>
        )}
        <Field label="Secciones convocadas (ninguna = toda la banda)">
          <div className="chips">{(struct.data ?? []).map((s) => <button key={s.id} type="button" className={`chip ${f.section_ids.includes(s.id) ? 'on' : ''}`} onClick={() => setF({ ...f, section_ids: f.section_ids.includes(s.id) ? f.section_ids.filter((x: number) => x !== s.id) : [...f.section_ids, s.id] })}>{s.name}</button>)}</div>
        </Field>
        <Field label="Solo algunas voces (opcional: si marcas una voz de un instrumento, de ese instrumento solo van las marcadas)">
          <div className="chips">{(struct.data ?? []).filter((s) => !f.section_ids.length || f.section_ids.includes(s.id)).flatMap((s) => s.instruments ?? []).flatMap((i: any) => (i.voices ?? []).map((v: any) => {
            const on = (f.voice_ids ?? []).includes(v.id);
            return <button key={v.id} type="button" className={`chip ${on ? 'on' : ''}`} onClick={() => setF({ ...f, voice_ids: on ? f.voice_ids.filter((x: number) => x !== v.id) : [...(f.voice_ids ?? []), v.id] })}>{i.name} · {v.name}</button>;
          }))}</div>
        </Field>
        <Field label="Repertorio">
          <div className="chips">{(lib.data ?? []).map((m) => <button key={m.id} type="button" className={`chip ${f.repertoire.includes(m.id) ? 'on' : ''}`} onClick={() => setF({ ...f, repertoire: f.repertoire.includes(m.id) ? f.repertoire.filter((x: string) => x !== m.id) : [...f.repertoire, m.id] })}>{m.title}</button>)}</div>
        </Field>
        <Field label="Uniformidad o material necesario"><input className="input" value={f.uniform ?? ''} onChange={set('uniform')} /></Field>
        <Field label="Indicaciones"><textarea className="input" value={f.notes ?? ''} onChange={set('notes')} /></Field>
        {initial && <label className="row nowrap small" style={{ gap: 8 }}><input type="checkbox" checked={f.notify !== false} onChange={(ev) => setF({ ...f, notify: ev.target.checked })} data-testid="event-notify" /> Avisar a la banda del cambio (aviso urgente de cambio de última hora y correo)</label>}
      </div>
    </Modal>
  );
}
