import { get, post } from './api';

/** Fichaje automático: si hay un ensayo ahora y el móvil está en el local, se marca presente. */
export type CheckinResult =
  | { kind: 'ok'; title: string; status: string; minutes_late?: number | null }
  | { kind: 'nada' } | { kind: 'lejos'; distance: number } | { kind: 'imprecisa' } | { kind: 'sin-permiso' } | { kind: 'error'; text: string };

const position = () => new Promise<GeolocationPosition>((ok, ko) =>
  navigator.geolocation.getCurrentPosition(ok, ko, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }));

export async function geoCheckin(): Promise<CheckinResult[]> {
  if (!('geolocation' in navigator)) return [{ kind: 'error', text: 'Este móvil no permite saber la ubicación.' }];
  const pending = await get<{ id: string; title: string }[]>('/events/fichaje/pendiente').catch(() => []);
  if (!pending.length) return [{ kind: 'nada' }];
  let pos: GeolocationPosition;
  try { pos = await position(); }
  catch (e) { return [(e as GeolocationPositionError)?.code === 1 ? { kind: 'sin-permiso' } : { kind: 'error', text: 'No se pudo saber dónde estás. Prueba otra vez.' }]; }
  const out: CheckinResult[] = [];
  for (const ev of pending) {
    try {
      const r = await post<any>(`/events/${ev.id}/fichaje`, { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
      out.push(r.ok ? { kind: 'ok', title: r.title ?? ev.title, status: r.status, minutes_late: r.minutes_late } : r.reason === 'lejos' ? { kind: 'lejos', distance: r.distance } : { kind: 'imprecisa' });
    } catch (e) { out.push({ kind: 'error', text: (e as Error).message }); }
  }
  return out;
}

export const geoAllowed = async () => {
  try { return (await navigator.permissions?.query({ name: 'geolocation' as PermissionName }))?.state; } catch { return undefined; }
};
