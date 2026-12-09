/**
 * Web pública: cualquiera (sin cuenta) puede pedir una actuación o pedir entrar en la banda.
 * Las solicitudes solo las ve y gestiona la dirección desde la aplicación.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q, one } from '../db.ts';
import { h, parse, HttpError } from '../lib/http.ts';
import { can, loginRateLimited, type AuthUser } from '../lib/auth.ts';
import { hub } from '../realtime.ts';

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
  res.json({ ok: true });
}));

const canSee = (u?: AuthUser) => !!u && (u.role === 'director' || can(u, 'members.manage'));
solicitudesRouter.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Debes iniciar sesión.' });
  if (!canSee(req.user)) return res.status(403).json({ error: 'Solo la dirección ve las solicitudes.' });
  next();
});

solicitudesRouter.get('/', h(async (_req, res) => {
  res.json(await q(`select s.*, u.name as handled_by_name from solicitudes s left join users u on u.id = s.handled_by
    order by (s.status = 'cerrada'), s.created_at desc limit 300`));
}));

solicitudesRouter.get('/pendientes', h(async (_req, res) => {
  res.json({ count: (await one<any>(`select count(*)::int as n from solicitudes where status = 'nueva'`))!.n });
}));

solicitudesRouter.patch('/:id', h(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['nueva', 'en_curso', 'cerrada']).optional(), note: z.string().max(2000).nullable().optional() }), req.body);
  const s = await one<any>(`update solicitudes set status = coalesce($2, status), note = case when $4 then $3 else note end,
      handled_by = $5, updated_at = now() where id = $1 returning *`,
    [req.params.id, b.status ?? null, b.note ?? null, b.note !== undefined, req.user!.id]);
  if (!s) throw new HttpError(404, 'Solicitud no encontrada.');
  res.json(s);
}));
