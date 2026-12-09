/**
 * Avisos en el móvil: notificaciones push (Web Push, gratis) a quien tenga la app instalada y los haya activado.
 * Las claves VAPID se generan una vez y se guardan en settings (o se toman de VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).
 */
import { Router } from 'express';
import { z } from 'zod';
import webpush from 'web-push';
import { q, one } from '../db.ts';
import { h, parse } from './http.ts';
import { requireAuth } from './auth.ts';

let keys: { publicKey: string; privateKey: string } | null = null;
async function vapid() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  else {
    await q(`insert into settings(key, value) values ('vapid_keys', $1) on conflict (key) do nothing`, [JSON.stringify(webpush.generateVAPIDKeys())]);
    const row = await one<any>(`select value from settings where key = 'vapid_keys'`);
    keys = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:avisos@bandaestrella.es', keys!.publicKey, keys!.privateKey);
  return keys!;
}

export type PushMsg = { title: string; body: string; url?: string; tag?: string };

/** Manda el aviso a todos los dispositivos de esos componentes. Devuelve a cuántos dispositivos llegó. */
export async function pushUsers(userIds: string[], msg: PushMsg): Promise<number> {
  if (!userIds.length) return 0;
  const subs = await q<any>(`select s.endpoint, s.p256dh, s.auth from push_subscriptions s join users u on u.id = s.user_id
    where s.user_id = any($1) and u.status = 'active'`, [userIds]);
  if (!subs.length) return 0;
  await vapid();
  const payload = JSON.stringify(msg);
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24 * 3, urgency: 'high' });
      ok++;
    } catch (e: any) {
      // el móvil ya no acepta avisos (app borrada o permiso quitado): fuera
      if (e?.statusCode === 404 || e?.statusCode === 410) await q('delete from push_subscriptions where endpoint = $1', [s.endpoint]);
      else console.error('[aviso] no se pudo enviar:', e?.statusCode ?? '', e?.body ?? e?.message ?? e);
    }
  }));
  if (ok) console.log(`[aviso] ${msg.title}: ${ok} móviles`);
  return ok;
}

export const pushRouter = Router();
pushRouter.use(requireAuth);
pushRouter.get('/key', h(async (_req, res) => { res.json({ key: (await vapid()).publicKey }); }));
pushRouter.post('/subscribe', h(async (req, res) => {
  const b = parse(z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }), req.body);
  await q(`insert into push_subscriptions(endpoint, user_id, p256dh, auth) values ($1,$2,$3,$4)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    [b.endpoint, req.user!.id, b.keys.p256dh, b.keys.auth]);
  res.json({ ok: true });
}));
pushRouter.post('/unsubscribe', h(async (req, res) => {
  const b = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
  await q('delete from push_subscriptions where endpoint = $1 and user_id = $2', [b.endpoint, req.user!.id]);
  res.json({ ok: true });
}));
pushRouter.post('/test', h(async (req, res) => {
  const n = await pushUsers([req.user!.id], { title: 'Avisos activados', body: 'Así te llegarán los ensayos y actuaciones.', url: '/calendario', tag: 'prueba' });
  res.json({ sent: n });
}));
