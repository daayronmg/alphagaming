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
        <p>Es obligatoria para usar la app: así, al llegar al ensayo, se te marca como <b>presente</b> solo. Solo se mira en la hora del ensayo.</p>
        {state === 'denied' && (
          <div className="geo-gate-help">
            <b>La tienes bloqueada. Para activarla:</b>
            {isIOS ? (
              <ol>
                <li>Abre <b>Ajustes</b> del iPhone → <b>Privacidad y seguridad</b> → <b>Localización</b> (que esté activada).</li>
                <li>Baja hasta <b>Sitios web de Safari</b> → elige <b>Al usar la app</b>.</li>
                <li>Vuelve aquí y pulsa el botón. Si te pregunta, dale a <b>Permitir</b>.</li>
              </ol>
            ) : (
              <ol>
                <li>Activa la <b>Ubicación</b> del móvil (desliza desde arriba).</li>
                <li>En Chrome: toca el <b>candado</b> (o ⋮ → <b>Información del sitio</b>) → <b>Permisos</b> → <b>Ubicación: Permitir</b>.</li>
                <li>Vuelve aquí y pulsa el botón.</li>
              </ol>
            )}
          </div>
        )}
        <button className="btn primary" style={{ width: '100%', minHeight: 50, fontSize: 17 }} disabled={busy} onClick={() => void ask()}>
          {busy ? 'Comprobando…' : state === 'denied' ? 'Ya la he activado' : 'Activar ubicación'}
        </button>
      </div>
    </div>
  );
}
