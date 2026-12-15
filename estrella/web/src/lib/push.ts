import { get, post } from './api';

/** Avisos en el móvil (notificaciones push). En iPhone solo funcionan con la app añadida a la pantalla de inicio. */
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

async function registration() {
  const r = await navigator.serviceWorker.getRegistration();
  return r ?? (await navigator.serviceWorker.ready);
}

/** ¿Este móvil ya tiene los avisos activados? (y re-registra la suscripción en el servidor por si acaso) */
export async function pushActive(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) post('/push/subscribe', sub.toJSON()).catch(() => {});
  return !!sub;
}

export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error(isIos() && !isStandalone() ? 'En iPhone primero añade la app a la pantalla de inicio y ábrela desde el icono.' : 'Este navegador no admite avisos.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Has bloqueado los avisos. Actívalos en los ajustes del móvil para esta app.');
  const reg = await registration();
  const { key } = await get<{ key: string }>('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  await post('/push/subscribe', sub.toJSON());
}

export async function disablePush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export const testPush = () => post<{ sent: number }>('/push/test');
// «Ahora no» solo vale para esta visita: la próxima vez que entre se le vuelve a proponer
export const declinePush = () => { try { sessionStorage.setItem('estrella.push.no', '1'); } catch { /* nada */ } };
export const pushDeclined = () => { try { return sessionStorage.getItem('estrella.push.no') === '1'; } catch { return false; } };
