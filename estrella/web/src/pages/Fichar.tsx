import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2 } from '../components/icons';
import { post } from '../lib/api';
import { Notice, Spinner } from '../components/ui';

type R = { id: string; title: string; status: string; minutes_late?: number | null; duplicate?: boolean };

/** Lo que se abre al escanear el QR de la entrada: ficha en el ensayo de ahora. */
export default function Fichar() {
  const [sp] = useSearchParams();
  const [r, setR] = useState<R[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    post<{ events: R[] }>('/events/fichar', { code: sp.get('c') ?? '' }).then((x) => setR(x.events)).catch((e) => setErr(e.message));
  }, []); // eslint-disable-line
  return (
    <div className="page" style={{ maxWidth: 520 }}>
      {!r && !err && <Spinner label="Fichando…" />}
      {err && <div className="stack"><Notice kind="warn" title="No se ha podido fichar">{err}</Notice><Link className="btn" to="/">Ir al inicio</Link></div>}
      {r && (
        <div className="card stack" style={{ alignItems: 'center', textAlign: 'center' }}>
          <CheckCircle2 size={64} color="var(--ok)" />
          {r.map((e) => (
            <div key={e.id}>
              <h2 style={{ margin: 0 }}>{e.duplicate ? 'Ya estabas fichado' : e.status === 'retraso' ? `Fichado con ${e.minutes_late} min de retraso` : '¡Fichado! Estás presente'}</h2>
              <div className="muted">{e.title}</div>
            </div>
          ))}
          <Link className="btn primary" to="/">Ir al inicio</Link>
        </div>
      )}
    </div>
  );
}
