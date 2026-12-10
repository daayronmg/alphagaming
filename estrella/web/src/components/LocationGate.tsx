import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';

const KEY = 'geo-ok';
const remember = () => { try { localStorage.setItem(KEY, '1'); } catch { /* sin almacenamiento */ } };
const remembered = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

/** La ubicación es obligatoria (para fichar al llegar al ensayo): hasta que no se activa, la app no deja seguir. */
export function LocationGate() {
  const [state, setState] = useState<'ok' | 'ask' | 'denied'>('ok');
  const [busy, setBusy] = useState(false);

  const ask = () => new Promise<void>((done) => {
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      () => { remember(); setState('ok'); setBusy(false); done(); },
      (e) => { setState(e.code === 1 ? 'denied' : remembered() ? 'ok' : 'ask'); setBusy(false); done(); },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
    );
  });

  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    let status: PermissionStatus | undefined;
    const apply = (s?: PermissionState) => {
      if (s === 'granted') { remember(); setState('ok'); }
      else if (s === 'denied') setState('denied');
      else if (!remembered()) setState('ask');
      else void ask(); // ya lo había dado: se comprueba sin molestar
    };
    navigator.permissions?.query({ name: 'geolocation' as PermissionName })
      .then((s) => { status = s; apply(s.state); s.onchange = () => apply(s.state); })
      .catch(() => apply(undefined)) ?? apply(undefined);
    return () => { if (status) status.onchange = null; };
  }, []); // eslint-disable-line

  if (state === 'ok') return null;
  return (
    <div className="geo-gate" role="dialog" aria-modal="true">
      <div className="geo-gate-card">
        <div className="geo-gate-icon"><MapPin size={34} /></div>
        <h2>Activa la ubicación</h2>
        <p>Es obligatoria para fichar al llegar al ensayo.</p>
        {state === 'denied' && (
          <div className="geo-gate-help">
            {isIOS ? (
              <ol>
                <li><b>Ajustes</b> → <b>Privacidad</b> → <b>Localización</b> → <b>Sitios web de Safari</b> → <b>Al usar la app</b>.</li>
                <li>Vuelve y pulsa <b>Recargar</b>.</li>
              </ol>
            ) : (
              <ol>
                <li>Toca el icono a la izquierda de <b>bandaestrella.es</b> (arriba) → <b>Permisos</b> → <b>Ubicación</b> → <b>Permitir</b>.</li>
                <li>Pulsa <b>Recargar</b>.</li>
              </ol>
            )}
            <small>¿No va? Ajustes del móvil → Aplicaciones → {isIOS ? 'Safari' : 'Chrome'} → Ubicación → Permitir.</small>
          </div>
        )}
        {state === 'denied' ? (
          <button className="btn primary" style={{ width: '100%', minHeight: 50, fontSize: 17 }} onClick={() => location.reload()}>Recargar</button>
        ) : (
          <button className="btn primary" style={{ width: '100%', minHeight: 50, fontSize: 17 }} disabled={busy} onClick={() => void ask()}>
            {busy ? 'Comprobando…' : 'Activar ubicación'}
          </button>
        )}
      </div>
    </div>
  );
}
