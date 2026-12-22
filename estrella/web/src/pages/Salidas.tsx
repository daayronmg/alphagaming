import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag, Plus, Pencil, Printer, CalendarPlus, CalendarDays, MapPin, Clock, Phone, Mail, Music, Route as RouteIcon, Bus } from '../components/icons';
import { get, post, patch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLoad, Spinner, Empty, ErrorBox, Modal, Field, useToast } from '../components/ui';

export const ESTADOS: Record<string, string> = { propuesta: 'Propuesta', negociando: 'Negociando', confirmada: 'Confirmada', realizada: 'Realizada', cancelada: 'Cancelada' };
const BADGE: Record<string, string> = { propuesta: 'warn', negociando: 'accent', confirmada: 'ok', realizada: '', cancelada: 'danger' };
const eur = (n?: number | string | null) => (n === null || n === undefined || n === '' ? '—' : `${Number(n).toLocaleString('es-ES', { maximumFractionDigits: 2 })} €`);
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const dia = (f: string) => new Date(`${f}T12:00:00Z`);
const fechaLarga = (f?: string | null) => {
  if (!f) return 'Fecha por concretar';
  const s = dia(f).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return s[0].toUpperCase() + s.slice(1);
};

type Vista = 'proximas' | 'pasadas' | 'canceladas' | 'todas';

/** Salidas de la banda: lo contratado o en negociación, con importes y cobros. Solo dirección. */
export default function Salidas() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useLoad(() => get<any[]>('/salidas'), []);
  const [vista, setVista] = useState<Vista>('proximas');
  const [edit, setEdit] = useState<any | null>(null);
  const [ficha, setFicha] = useState<any | null>(null);
  const rows = list.data ?? [];
  const hoy = today();

  useEffect(() => {
    if (!ficha) return;
    document.body.classList.add('printing-ficha');
    const t = setTimeout(() => window.print(), 50);
    const done = () => { document.body.classList.remove('printing-ficha'); setFicha(null); };
    window.addEventListener('afterprint', done);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); document.body.classList.remove('printing-ficha'); };
  }, [ficha]);

  const visible = rows.filter((r) => {
    if (vista === 'todas') return true;
    if (vista === 'canceladas') return r.estado === 'cancelada';
    if (r.estado === 'cancelada') return false;
    const pasada = r.estado === 'realizada' || (r.fecha && r.fecha < hoy);
    return vista === 'pasadas' ? pasada : !pasada;
  });
  if (vista === 'pasadas') visible.reverse();

  const activas = rows.filter((r) => r.estado === 'confirmada' || r.estado === 'realizada');
  const total = activas.reduce((a, r) => a + Number(r.importe ?? 0), 0);
  const cobrado = activas.reduce((a, r) => a + Number(r.cobrado ?? 0), 0);
  const abiertas = rows.filter((r) => r.estado === 'propuesta' || r.estado === 'negociando').length;

  const save = async () => {
    try {
      const { id, created_at, updated_at, created_by, created_by_name, solicitud_id, ...b } = edit;
      const saved = id ? await patch(`/salidas/${id}`, b) : await post('/salidas', b);
      list.setData(id ? rows.map((r) => (r.id === id ? saved : r)) : [...rows, saved]);
      setEdit(null);
      list.reload();
    } catch (e) { toast({ kind: 'error', title: 'No se pudo guardar', text: (e as Error).message }); }
  };

  const toAgenda = async (r: any) => {
    try {
      const hora = /^\d{1,2}:\d{2}/.test(r.hora ?? '') ? r.hora.slice(0, 5).padStart(5, '0') : '12:00';
      const ev = await post('/events', {
        type: 'procesion', title: `${r.acto || 'Salida'} · ${r.cofradia}`.slice(0, 160),
        starts_at: new Date(`${r.fecha}T${hora}:00`).toISOString(), location: r.lugar || null,
        notes: [r.recorrido && `Recorrido: ${r.recorrido}`, r.repertorio && `Repertorio: ${r.repertorio}`].filter(Boolean).join('\n\n').slice(0, 3000) || null,
        notify: false,
      });
      const s = await patch(`/salidas/${r.id}`, { event_id: ev.id });
      list.setData(rows.map((x) => (x.id === r.id ? s : x)));
      toast({ kind: 'ok', title: 'Añadida a la agenda', text: 'Sin convocatoria por correo: mándala desde el evento cuando quieras.' });
    } catch (e) { toast({ kind: 'error', title: 'No se pudo añadir a la agenda', text: (e as Error).message }); }
  };

  const set = (k: string) => (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value });

  return (
    <div className="page">
      <div className="page-head no-print">
        <div><div className="eyebrow">Dirección</div><h1>Salidas</h1></div>
        <button className="btn primary" onClick={() => setEdit({ cofradia: '', estado: 'propuesta' })}><Plus size={16} /> Nueva salida</button>
      </div>
      <p className="muted small no-print">Las actuaciones contratadas o en negociación: cofradía, fecha, recorrido, importe y lo cobrado. Solo lo ve la dirección.
        Las peticiones que llegan por la web se pasan aquí desde <Link to="/solicitudes">Solicitudes</Link>.</p>

      <div className="salidas-resumen no-print">
        <div className="card"><div className="xs faint">Confirmadas</div><strong>{activas.length}</strong></div>
        <div className="card"><div className="xs faint">En negociación</div><strong>{abiertas}</strong></div>
        <div className="card"><div className="xs faint">Importe confirmado</div><strong>{eur(total)}</strong></div>
        <div className="card"><div className="xs faint">Pendiente de cobro</div><strong>{eur(Math.max(0, total - cobrado))}</strong></div>
      </div>

      <div className="chips no-print" style={{ margin: '12px 0 14px' }}>
        {([['proximas', 'Próximas'], ['pasadas', 'Pasadas'], ['canceladas', 'Canceladas'], ['todas', 'Todas']] as [Vista, string][]).map(([v, l]) =>
          <button key={v} className={`chip ${vista === v ? 'on' : ''}`} onClick={() => setVista(v)}>{l}</button>)}
      </div>

      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={list.reload} /> : visible.length === 0 ? (
        <Empty icon={<Flag size={28} />} title={vista === 'proximas' ? 'No hay salidas próximas' : 'No hay salidas aquí'}>
          Añade una con «Nueva salida» o pasa una petición de actuación desde Solicitudes.
        </Empty>
      ) : (
        <div className="stack no-print">
          {visible.map((r) => {
            const d = r.fecha ? dia(r.fecha) : null;
            const imp = Number(r.importe ?? 0); const cob = Number(r.cobrado ?? 0);
            return (
              <div key={r.id} className="card salida">
                <div className="salida-fecha">
                  {d ? <>
                    <span className="xs">{d.toLocaleDateString('es-ES', { weekday: 'short', timeZone: 'UTC' })}</span>
                    <strong>{d.getUTCDate()}</strong>
                    <span className="xs">{d.toLocaleDateString('es-ES', { month: 'short', year: '2-digit', timeZone: 'UTC' })}</span>
                  </> : <span className="xs">Sin fecha</span>}
                </div>
                <div className="grow stack sm" style={{ minWidth: 0 }}>
                  <div className="row between" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0 }}>{r.cofradia}</h3>
                      {r.acto && <div className="muted small">{r.acto}</div>}
                    </div>
                    <span className={`badge ${BADGE[r.estado]}`}>{ESTADOS[r.estado]}</span>
                  </div>
                  <div className="sol-data">
                    {r.hora && <div><Clock size={14} /> {r.hora}{r.duracion ? ` · ${r.duracion}` : ''}</div>}
                    {r.lugar && <div><MapPin size={14} /> {r.lugar}</div>}
                    {r.repertorio && <div><Music size={14} /> {r.repertorio}</div>}
                    {r.desplazamiento && <div><Bus size={14} /> {r.desplazamiento}</div>}
                  </div>
                  {imp > 0 && (
                    <div className="salida-cobro">
                      <div className="row between small"><span>Importe <strong>{eur(imp)}</strong></span><span className="muted">Cobrado {eur(cob)}</span></div>
                      <div className="bar"><i style={{ width: `${Math.min(100, (cob / imp) * 100)}%` }} /></div>
                    </div>
                  )}
                  <div className="row wrap">
                    <button className="btn sm" onClick={() => setEdit({ ...r })}><Pencil size={14} /> Editar</button>
                    <button className="btn sm" onClick={() => setFicha(r)}><Printer size={14} /> Ficha / PDF</button>
                    {r.event_id ? <Link className="btn sm" to={`/eventos/${r.event_id}`}><CalendarDays size={14} /> Ver en la agenda</Link>
                      : r.fecha && can('events.manage') && r.estado !== 'cancelada' && <button className="btn sm" onClick={() => toAgenda(r)}><CalendarPlus size={14} /> Añadir a la agenda</button>}
                    {r.contacto_tel && <a className="btn sm" href={`tel:${r.contacto_tel}`}><Phone size={14} /> Llamar</a>}
                    {r.contacto_email && <a className="btn sm" href={`mailto:${r.contacto_email}`}><Mail size={14} /> Correo</a>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ficha && <Ficha r={ficha} />}

      {edit && (
        <Modal wide title={edit.id ? 'Editar salida' : 'Nueva salida'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" disabled={!edit.cofradia?.trim()} onClick={save}>Guardar</button></>}>
          <div className="form-grid">
            <Field label="Cofradía / quien contrata"><input className="input" value={edit.cofradia ?? ''} onChange={set('cofradia')} /></Field>
            <Field label="Acto"><input className="input" placeholder="Salida procesional Lunes Santo" value={edit.acto ?? ''} onChange={set('acto')} /></Field>
            <Field label="Estado"><select className="input" value={edit.estado} onChange={set('estado')}>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Fecha"><input className="input" type="date" value={edit.fecha ?? ''} onChange={set('fecha')} /></Field>
            <Field label="Hora de salida"><input className="input" placeholder="21:00" value={edit.hora ?? ''} onChange={set('hora')} /></Field>
            <Field label="Duración"><input className="input" placeholder="3 h 30 min" value={edit.duracion ?? ''} onChange={set('duracion')} /></Field>
            <Field label="Lugar"><input className="input" value={edit.lugar ?? ''} onChange={set('lugar')} /></Field>
            <Field label="Titulares"><input className="input" value={edit.titulares ?? ''} onChange={set('titulares')} /></Field>
            <Field label="Repertorio"><input className="input" placeholder="Marchas clásicas" value={edit.repertorio ?? ''} onChange={set('repertorio')} /></Field>
            <Field label="Importe (€)"><input className="input" inputMode="decimal" value={edit.importe ?? ''} onChange={set('importe')} /></Field>
            <Field label="Cobrado (€)" hint="Señal y pagos recibidos"><input className="input" inputMode="decimal" value={edit.cobrado ?? ''} onChange={set('cobrado')} /></Field>
            <Field label="Desplazamiento"><input className="input" placeholder="Autobús a cargo de la cofradía" value={edit.desplazamiento ?? ''} onChange={set('desplazamiento')} /></Field>
            <Field label="Persona de contacto"><input className="input" value={edit.contacto_nombre ?? ''} onChange={set('contacto_nombre')} /></Field>
            <Field label="Teléfono"><input className="input" type="tel" value={edit.contacto_tel ?? ''} onChange={set('contacto_tel')} /></Field>
            <Field label="Correo"><input className="input" type="email" value={edit.contacto_email ?? ''} onChange={set('contacto_email')} /></Field>
          </div>
          <div className="stack sm" style={{ marginTop: 12 }}>
            <Field label="Recorrido"><textarea className="input" rows={3} value={edit.recorrido ?? ''} onChange={set('recorrido')} /></Field>
            <Field label="Notas internas"><textarea className="input" rows={3} value={edit.notas ?? ''} onChange={set('notas')} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Ficha imprimible (o «Guardar como PDF») para pasársela a quien haga falta. */
function Ficha({ r }: { r: any }) {
  const filas: [string, string | null][] = [
    ['Cofradía', r.cofradia], ['Acto', r.acto], ['Fecha', fechaLarga(r.fecha)], ['Hora de salida', r.hora], ['Duración', r.duracion],
    ['Lugar', r.lugar], ['Titulares', r.titulares], ['Repertorio', r.repertorio], ['Importe', r.importe ? eur(r.importe) : null],
    ['Desplazamiento', r.desplazamiento], ['Contacto', [r.contacto_nombre, r.contacto_tel, r.contacto_email].filter(Boolean).join(' · ') || null],
    ['Estado', ESTADOS[r.estado]],
  ];
  return (
    <div className="salida-ficha">
      <img src="/logo-256.webp" alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
      <div className="sf-band">BCT Estrella de Málaga</div>
      <h1>Ficha de salida</h1>
      <table><tbody>{filas.filter(([, v]) => v).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      {r.recorrido && <><h2><RouteIcon size={14} /> Recorrido</h2><p>{r.recorrido}</p></>}
      {r.notas && <><h2>Observaciones</h2><p style={{ whiteSpace: 'pre-wrap' }}>{r.notas}</p></>}
    </div>
  );
}
