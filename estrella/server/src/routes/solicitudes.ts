/**
 * Web pública: cualquiera (sin cuenta) puede pedir una actuación o pedir entrar en la banda.
 * Las solicitudes las ve y gestiona la dirección desde la aplicación. Las inscripciones (quien quiere entrar)
 * también las ve el equipo de redes (permiso «redes.inscripciones»), que recibe un correo con cada una.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q, one } from '../db.ts';
import { h, parse, HttpError } from '../lib/http.ts';
import { can, loginRateLimited, type AuthUser } from '../lib/auth.ts';
import { hub } from '../realtime.ts';
import { sendNewInscripcionMail } from '../lib/rsvpMail.ts';
import { pushUsers } from '../lib/push.ts';

export const publicRouter = Router();
export const solicitudesRouter = Router();

const txt = (max: number) => z.string().trim().max(max);
const opt = (max: number) => txt(max).optional().transform((v) => v || null);

publicRouter.post('/solicitudes', h(async (req, res) => {
  // campo trampa: las personas no lo ven; los robots lo rellenan → se responde bien y no se guarda
  if (typeof req.body?.web === 'string' && req.body.web.trim()) return res.json({ ok: true });
  if (loginRateLimited(`solicitud|${req.ip}`)) throw new HttpError(429, 'Has enviado demasiadas solicitudes. Prueba más tarde.');
  const b = parse(z.object({
    kind: z.enum(['actuacion', 'ingreso']),
    name: txt(120).min(2, 'Escribe tu nombre.'),
    phone: opt(40),
    email: z.union([z.literal(''), z.string().trim().email('El correo no es válido.').max(160)]).optional().transform((v) => v || null),
    message: opt(3000),
    data: z.record(z.string().max(60), z.string().max(300)).default({}),
  }).refine((b) => b.phone || b.email, { message: 'Déjanos un teléfono o un correo para poder contestarte.' }), req.body);
  const data = Object.fromEntries(Object.entries(b.data).filter(([, v]) => v.trim()).slice(0, 12));
  const s = await one<any>(`insert into solicitudes(kind, name, phone, email, data, message) values ($1,$2,$3,$4,$5,$6) returning id, kind, name, created_at`,
    [b.kind, b.name, b.phone, b.email, JSON.stringify(data), b.message]);
  hub.toStaff({ t: 'solicitud', solicitud: s });
  if (b.kind === 'ingreso') {
    // equipo de redes (y dirección): aviso en la app, en el móvil y por correo
    const team = await q<any>(`select id, role from users where status = 'active' and (role = 'director' or 'redes.inscripciones' = any(permissions))`);
    for (const u of team) if (u.role !== 'director') hub.toUser(u.id, { t: 'solicitud', solicitud: s });
    const ids = team.map((u) => u.id);
    pushUsers(ids, { title: 'Nueva inscripción', body: `${b.name} quiere entrar en la banda`, url: '/inscripciones', tag: `sol-${s.id}` }).catch(() => {});
    sendNewInscripcionMail({ name: b.name, phone: b.phone, email: b.email, data, message: b.message }, ids)
      .catch((e) => console.error('[correo] inscripción', e));
  }
  res.json({ ok: true });
}));

const canSee = (u?: AuthUser) => !!u && (u.role === 'director' || can(u, 'members.manage'));
/** Tipos de solicitud que ve cada uno: la dirección todos; el equipo de redes solo las inscripciones. */
const kindsFor = (u: AuthUser): string[] => (canSee(u) ? ['actuacion', 'ingreso'] : can(u, 'redes.inscripciones') ? ['ingreso'] : []);
solicitudesRouter.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Debes iniciar sesión.' });
  if (!kindsFor(req.user).length) return res.status(403).json({ error: 'Solo la dirección y el equipo de redes ven las solicitudes.' });
  next();
});

solicitudesRouter.get('/', h(async (req, res) => {
  res.json(await q(`select s.*, u.name as handled_by_name from solicitudes s left join users u on u.id = s.handled_by
    where s.kind = any($1) order by (s.status = 'cerrada'), s.created_at desc limit 300`, [kindsFor(req.user!)]));
}));

solicitudesRouter.get('/pendientes', h(async (req, res) => {
  res.json({ count: (await one<any>(`select count(*)::int as n from solicitudes where status = 'nueva' and kind = any($1)`, [kindsFor(req.user!)]))!.n });
}));

solicitudesRouter.patch('/:id', h(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['nueva', 'en_curso', 'cerrada']).optional(), note: z.string().max(2000).nullable().optional() }), req.body);
  const s = await one<any>(`update solicitudes set status = coalesce($2, status), note = case when $4 then $3 else note end,
      handled_by = $5, updated_at = now() where id = $1 and kind = any($6) returning *`,
    [req.params.id, b.status ?? null, b.note ?? null, b.note !== undefined, req.user!.id, kindsFor(req.user!)]);
  if (!s) throw new HttpError(404, 'Solicitud no encontrada.');
  res.json(s);
}));
