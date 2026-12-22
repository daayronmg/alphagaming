import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Inbox, Phone, Mail, MessageCircle, CalendarDays, MapPin, Music, Flag } from '../components/icons';
import { get, patch, post } from '../lib/api';
import { useLoad, Spinner, Empty, ErrorBox, Tabs, useToast } from '../components/ui';
import { useRealtime } from '../lib/realtime';
import { fmtRelative } from '../lib/format';

const STATUS: Record<string, string> = { nueva: 'Nueva', en_curso: 'En curso', cerrada: 'Cerrada' };
const LABELS: Record<string, string> = {
  fecha: 'Fecha', lugar: 'Lugar', evento: 'Tipo de acto', hora: 'Hora', instrumento: 'Instrumento', edad: 'Edad', experiencia: 'Experiencia',
};
const wa = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '').replace(/^(?=[6789]\d{8}$)/, '34')}`;

/** Bandeja de la dirección. Con only="ingreso" es la sección «Inscripciones» del equipo de redes. */
export default function Requests({ only }: { only?: 'ingreso' }) {
  const toast = useToast();
  const nav = useNavigate();
  const [kindSel, setKind] = useState<'actuacion' | 'ingreso'>('actuacion');
  const kind = only ?? kindSel;
  const [show, setShow] = useState<'abiertas' | 'cerradas'>('abiertas');
  const list = useLoad(() => get<any[]>('/solicitudes'), []);
  useRealtime((m) => { if (m.t === 'solicitud') list.reload(); }, []);
  const rows = list.data ?? [];
  const news = rows.filter((r) => r.status === 'nueva');
  const sync = (all: any[]) => window.dispatchEvent(new CustomEvent('estrella:solicitudes', { detail: all.filter((r) => r.status === 'nueva').length }));

  const setStatus = async (r: any, status: string) => {
    try {
      const s = await patch(`/solicitudes/${r.id}`, { status });
      const all = rows.map((x) => (x.id === r.id ? { ...x, ...s } : x));
      list.setData(all); sync(all);
    } catch (e) { toast({ kind: 'error', title: 'No se pudo guardar', text: (e as Error).message }); }
  };
  const saveNote = async (r: any, note: string) => {
    if ((r.note ?? '') === note) return;
    try { const s = await patch(`/solicitudes/${r.id}`, { note: note || null }); list.setData(rows.map((x) => (x.id === r.id ? { ...x, ...s } : x))); }
    catch (e) { toast({ kind: 'error', title: 'No se pudo guardar la nota', text: (e as Error).message }); }
  };

  const toSalida = async (r: any) => {
    try { await post(`/salidas/desde-solicitud/${r.id}`); sync(rows.map((x) => (x.id === r.id && x.status === 'nueva' ? { ...x, status: 'en_curso' } : x))); nav('/salidas'); }
    catch (e) { toast({ kind: 'error', title: 'No se pudo pasar a salidas', text: (e as Error).message }); }
  };

  const visible = rows.filter((r) => r.kind === kind && (show === 'cerradas' ? r.status === 'cerrada' : r.status !== 'cerrada'));
  const n = (k: string) => news.filter((r) => r.kind === k).length;

  return (
    <div className="page">
      <div className="page-head">
        <div><div className="eyebrow">{only ? 'Equipo de redes' : 'Desde la web pública'}</div><h1>{only ? 'Inscripciones' : 'Solicitudes'}</h1></div>
        {!only && <Tabs value={kind} onChange={setKind} items={[
          { value: 'actuacion', label: <>Actuaciones{n('actuacion') ? <span className="badge warn" style={{ marginLeft: 6 }}>{n('actuacion')}</span> : null}</> },
          { value: 'ingreso', label: <>Quieren entrar{n('ingreso') ? <span className="badge warn" style={{ marginLeft: 6 }}>{n('ingreso')}</span> : null}</> },
        ]} />}
      </div>
      {only ? (
        <p className="muted small">La gente que se apunta para entrar en la banda desde la web. Te llega un correo con cada inscripción nueva.
          Enlace para redes: <strong>{location.origin}/unete</strong></p>
      ) : (
        <p className="muted small">Lo que la gente envía desde la página pública de la banda. Solo lo ve la dirección (y el equipo de redes, las inscripciones).
          Enlace para compartir: <strong>{location.origin}/{kind === 'actuacion' ? 'contratar' : 'unete'}</strong></p>
      )}
      <div className="chips" style={{ margin: '10px 0 14px' }}>
        {(['abiertas', 'cerradas'] as const).map((v) => <button key={v} className={`chip ${show === v ? 'on' : ''}`} onClick={() => setShow(v)}>{v === 'abiertas' ? 'Por atender' : 'Cerradas'}</button>)}
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={list.reload} /> : visible.length === 0 ? (
        <Empty icon={<Inbox size={28} />} title={show === 'cerradas' ? 'No hay solicitudes cerradas' : 'No hay solicitudes por atender'}>
          {kind === 'actuacion' ? 'Cuando alguien pida una actuación desde la web aparecerá aquí.' : 'Cuando alguien pida entrar en la banda aparecerá aquí.'}
        </Empty>
      ) : (
        <div className="stack">
          {visible.map((r) => (
            <div key={r.id} className="card stack sm">
              <div className="row between" style={{ alignItems: 'flex-start' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{r.name}</h3>
                  <div className="muted small">{fmtRelative(r.created_at)}{r.handled_by_name && r.status !== 'nueva' ? ` · lo lleva ${r.handled_by_name}` : ''}</div>
                </div>
                <span className={`badge ${r.status === 'nueva' ? 'warn' : r.status === 'en_curso' ? 'accent' : ''}`}>{STATUS[r.status]}</span>
              </div>
              {Object.keys(r.data ?? {}).length > 0 && (
                <div className="sol-data">
                  {Object.entries(r.data).map(([k, v]) => (
                    <div key={k}>{k === 'fecha' || k === 'hora' ? <CalendarDays size={14} /> : k === 'lugar' ? <MapPin size={14} /> : <Music size={14} />} <span className="muted">{LABELS[k] ?? k}:</span> {String(v)}</div>
                  ))}
                </div>
              )}
              {r.message && <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{r.message}</p>}
              <div className="row wrap">
                {r.phone && <a className="btn sm" href={`tel:${r.phone}`}><Phone size={15} /> {r.phone}</a>}
                {r.phone && <a className="btn sm" href={wa(r.phone)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>}
                {r.email && <a className="btn sm" href={`mailto:${r.email}`}><Mail size={15} /> {r.email}</a>}
              </div>
              <textarea className="input" rows={2} placeholder={kind === 'ingreso' ? 'Nota interna (le he escrito, viene el jueves a probar…)' : 'Nota interna (precio hablado, fecha de prueba…)'} defaultValue={r.note ?? ''} onBlur={(e) => saveNote(r, e.target.value.trim())} />
              <div className="row wrap">
                {r.kind === 'actuacion' && !only && <button className="btn sm" onClick={() => toSalida(r)}><Flag size={15} /> Pasar a salidas</button>}
                {r.status !== 'en_curso' && r.status !== 'cerrada' && <button className="btn sm primary" onClick={() => setStatus(r, 'en_curso')}>Lo llevo yo</button>}
                {r.status !== 'cerrada' ? <button className="btn sm" onClick={() => setStatus(r, 'cerrada')}>Cerrar</button>
                  : <button className="btn sm" onClick={() => setStatus(r, 'en_curso')}>Volver a abrir</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
