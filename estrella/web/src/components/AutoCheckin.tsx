import { useEffect, useRef } from 'react';
import { useToast } from './ui';
import { geoCheckin } from '../lib/geoCheckin';

/** Mientras la app está abierta, en la hora del ensayo, intenta fichar solo (cada 3 minutos y al volver a la app). */
export function AutoCheckin() {
  const toast = useToast();
  const done = useRef(new Set<string>());
  const busy = useRef(false);
  useEffect(() => {
    const run = async () => {
      if (busy.current || document.visibilityState !== 'visible') return;
      busy.current = true;
      try {
        for (const r of await geoCheckin()) {
          if (r.kind === 'ok' && !done.current.has(r.title)) {
            done.current.add(r.title);
            toast({ kind: 'ok', title: r.status === 'retraso' ? 'Fichado con retraso' : '¡Fichado!', text: `${r.title}: ${r.status === 'retraso' ? `has llegado ${r.minutes_late} min tarde` : 'estás presente'}.` });
          }
        }
      } finally { busy.current = false; }
    };
    const t0 = setTimeout(run, 4000);
    const iv = setInterval(run, 3 * 60_000);
    const vis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearTimeout(t0); clearInterval(iv); document.removeEventListener('visibilitychange', vis); };
  }, []); // eslint-disable-line
  return null;
}
