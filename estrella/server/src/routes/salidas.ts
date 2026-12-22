/**
 * Salidas: las actuaciones que la banda tiene contratadas o en negociación (cofradía, fecha, recorrido,
 * importe y cobros). Solo la dirección (y quien gestiona componentes). Se pueden crear a mano o desde una
 * solicitud de actuación que llega por la web.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q, one } from '../db.ts';
import { h, parse, HttpError } from '../lib/http.ts';
import { can } from '../lib/auth.ts';

export const salidasRouter = Router();

salidasRouter.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Debes iniciar sesión.' });
  if (!(req.user.role === 'director' || can(req.user, 'members.manage'))) return res.status(403).json({ error: 'Solo la dirección ve las salidas.' });
  next();
});

const s = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const money = z.union([z.number(), z.string()]).nullable().optional().transform((v, ctx) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) { ctx.addIssue({ code: 'custom', message: 'Importe no válido.' }); return z.NEVER; }
  return Math.round(n * 100) / 100;
});
const body = z.object({
  cofradia: z.string().trim().min(2, 'Escribe la cofradía o quien contrata.').max(300),
  acto: s(200), fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().or(z.literal('').transform(() => null)),
  hora: s(40), duracion: s(80), lugar: s(300), recorrido: s(4000), titulares: s(500), repertorio: s(1000),
  importe: money, cobrado: money,
  estado: z.enum(['propuesta', 'negociando', 'confirmada', 'realizada', 'cancelada']).optional(),
  desplazamiento: s(1000), contacto_nombre: s(200), contacto_tel: s(60), contacto_email: s(200), notas: s(4000),
  event_id: z.string().uuid().nullable().optional(),
});
const FIELDS = ['cofradia', 'acto', 'fecha', 'hora', 'duracion', 'lugar', 'recorrido', 'titulares', 'repertorio', 'importe', 'cobrado', 'estado',
  'desplazamiento', 'contacto_nombre', 'contacto_tel', 'contacto_email', 'notas', 'event_id'] as const;

salidasRouter.get('/', h(async (_req, res) => {
  res.json(await q(`select s.*, u.name as created_by_name from salidas s left join users u on u.id = s.created_by
    order by (s.estado = 'cancelada'), s.fecha nulls last, s.created_at desc limit 500`));
}));

salidasRouter.post('/', h(async (req, res) => {
  const b = parse(body, req.body);
  const fields = FIELDS.filter((f) => b[f] !== undefined);
  const row = await one<any>(`insert into salidas(${[...fields, 'created_by'].join(', ')}) values (${[...fields, 'x'].map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
    [...fields.map((f) => (f === 'cobrado' ? b[f] ?? 0 : b[f])), req.user!.id]);
  res.json(row);
}));

salidasRouter.patch('/:id', h(async (req, res) => {
  const b = parse(body.partial(), req.body);
  const fields = FIELDS.filter((f) => b[f] !== undefined);
  if (!fields.length) throw new HttpError(400, 'Nada que guardar.');
  const row = await one<any>(`update salidas set ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1 returning *`,
    [req.params.id, ...fields.map((f) => (f === 'cobrado' ? b[f] ?? 0 : b[f]))]);
  if (!row) throw new HttpError(404, 'Salida no encontrada.');
  res.json(row);
}));

/** «dd/mm/aaaa» (lo que escribe la gente en el formulario) → «aaaa-mm-dd» */
export function parseFecha(v?: string | null): string | null {
  if (!v) return null;
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  const d = new Date(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Pasa una solicitud de actuación a salida (una sola vez por solicitud) y la marca «en curso». */
salidasRouter.post('/desde-solicitud/:id', h(async (req, res) => {
  const sol = await one<any>(`select * from solicitudes where id = $1 and kind = 'actuacion'`, [req.params.id]);
  if (!sol) throw new HttpError(404, 'Solicitud no encontrada.');
  const ya = await one<any>('select * from salidas where solicitud_id = $1', [sol.id]);
  if (ya) return res.json(ya);
  const d = sol.data ?? {};
  const row = await one<any>(`insert into salidas(cofradia, acto, fecha, hora, lugar, contacto_nombre, contacto_tel, contacto_email, notas, estado, solicitud_id, created_by)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'propuesta',$10,$11) returning *`,
    [sol.name, d.evento ?? null, parseFecha(d.fecha), d.hora ?? null, d.lugar ?? null, null, sol.phone, sol.email, sol.message, sol.id, req.user!.id]);
  await q(`update solicitudes set status = 'en_curso', handled_by = $2, updated_at = now() where id = $1 and status = 'nueva'`, [sol.id, req.user!.id]);
  res.json(row);
}));
