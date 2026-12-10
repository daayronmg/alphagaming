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
  const [tries, setTries] = useState(0);

  const ask = () => new Promise<void>((done) => {
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      () => { remember(); setState('ok'); setBusy(false); done(); },
      (e) => { setState(e.code === 1 ? 'denied' : remembered() ? 'ok' : 'ask'); setTries((t) => t + 1); setBusy(false); done(); },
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
                <li>Activa la <b>Ubicación</b> del móvil (desliza desde arriba y toca el icono de ubicación).</li>
                <li>Abre <b>Ajustes</b> del móvil → <b>Aplicaciones</b> → <b>Chrome</b> → <b>Permisos</b> → <b>Ubicación</b> → <b>Permitir solo mientras se usa la app</b>.</li>
                <li>En Chrome: <b>⋮</b> → <b>Configuración</b> → <b>Configuración de sitios</b> → <b>Ubicación</b>: que esté activada y que <b>bandaestrella.es</b> no salga en <b>Bloqueados</b> (si sale, tócalo → <b>Permitir</b>).</li>
                <li>Vuelve aquí y pulsa <b>Recargar</b>.</li>
              </ol>
            )}
          </div>
        )}
        {state === 'denied' && tries > 0 && !busy && (
          <p className="geo-gate-still">Sigue bloqueada en este móvil. Revisa los pasos de arriba (sobre todo el 2 y el 3) y pulsa <b>Recargar</b>.</p>
        )}
        <button className="btn primary" style={{ width: '100%', minHeight: 50, fontSize: 17 }} disabled={busy} onClick={() => void ask()}>
          {busy ? 'Comprobando…' : state === 'denied' ? 'Ya la he activado' : 'Activar ubicación'}
        </button>
        {state === 'denied' && (
          <button className="btn" style={{ width: '100%', minHeight: 46, marginTop: 10 }} onClick={() => location.reload()}>Recargar</button>
        )}
      </div>
    </div>
  );
}
