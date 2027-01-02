import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { q, one, tx, audit } from '../db.ts';
import { h, parse, HttpError } from '../lib/http.ts';
import { requireAuth, requirePerm, can, sectionsWith, isStaff, randomToken, type AuthUser } from '../lib/auth.ts';
import { hub } from '../realtime.ts';
import { toCsv } from '../lib/csv.ts';
import { sendRsvpInvites, sendEventChange, remindEvent, sendReminderPreview } from '../lib/rsvpMail.ts';

export const eventsRouter = Router();
eventsRouter.use(requireAuth);
const manage = requirePerm('events.manage');

const EVENT_TYPES = ['ensayo', 'actuacion', 'concierto', 'procesion', 'otro'] as const;
/** Al fichar, se cuenta como retraso si se llega más de estos minutos tarde. */
const LATE_AFTER_MIN = 15;
const ATT_STATUS = ['presente', 'ausente', 'retraso', 'justificada', 'pendiente'] as const;

function convoked(user: AuthUser, e: { section_ids: number[]; voice_ids?: number[] }) {
  const voices = e.voice_ids ?? [];
  if (!voices.length) return e.section_ids.length === 0 || e.section_ids.some((s) => user.sectionIds.includes(s));
  const assign = user.assign ?? [];
  if (!assign.length) return e.section_ids.length === 0;
  return assign.some((a) => (e.section_ids.length === 0 || e.section_ids.includes(a.section_id))
    && (!a.instrument_voices.some((v) => voices.includes(v)) || (a.voice_id != null && voices.includes(a.voice_id))));
}

/** Componentes convocados a un evento (activos y con asignación en las secciones convocadas). */
export async function convokedMembers(eventId: string) {
  return q<any>(`
    select u.id, u.name, coalesce(min(i.section_id), 0) as section_id, min(s.name) as section,
      string_agg(distinct i.name || coalesce(' · ' || v.name, ''), ', ') as assignment
    from users u join events e on e.id = $1
    left join user_assignments a on a.user_id = u.id left join instruments i on i.id = a.instrument_id
    left join sections s on s.id = i.section_id left join voices v on v.id = a.voice_id
    where u.status = 'active' and assignment_convoked(e.section_ids, e.voice_ids, i.section_id, i.id, a.voice_id)
    group by u.id order by min(s.sort), u.name`, [eventId]);
}

eventsRouter.get('/', h(async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 31 * 864e5);
  const to = req.query.to ? new Date(String(req.query.to)) : new Date(Date.now() + 120 * 864e5);
  const rows = await q<any>(`select e.*, r.response as my_rsvp, att.status as my_attendance, u.name as responsible_name,
      (select count(*) from event_repertoire er where er.event_id = e.id)::int as repertoire_count,
      exists (select 1 from live_sessions l where l.event_id = e.id and l.active) as live
    from events e left join event_rsvp r on r.event_id = e.id and r.user_id = $3
    left join attendance att on att.event_id = e.id and att.user_id = $3
    left join users u on u.id = e.responsible_id
    where e.starts_at between $1 and $2 order by e.starts_at`, [from, to, req.user!.id]);
  const user = req.user!;
  res.json(rows.filter((e) => isStaff(user) || can(user, 'events.manage') || convoked(user, e)).map(({ checkin_secret, summary, ...e }) => ({ ...e, convoked: convoked(user, e), has_summary: !!summary })));
}));

// ===== Fichaje por ubicación =====
// El local de ensayo (lo guarda la dirección estando allí). Los ensayos se fichan solos si el móvil está dentro del radio.
type Place = { lat: number; lng: number; radius: number; name?: string | null };
async function rehearsalPlace(): Promise<Place | null> {
  const r = await one<any>(`select value from settings where key = 'lugar_ensayo'`);
  return r?.value ?? null;
}
function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const checkinWindow = (e: any) => ({
  start: new Date(e.call_at ?? e.starts_at).getTime() - 60 * 60_000,
  end: new Date(e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 4 * 3600_000)).getTime(),
});
eventsRouter.get('/lugar-ensayo', h(async (_req, res) => { res.json(await rehearsalPlace()); }));
eventsRouter.put('/lugar-ensayo', manage, h(async (req, res) => {
  const b = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), radius: z.number().int().min(50).max(1000).default(150), name: z.string().max(120).nullable().optional() }), req.body);
  await q(`insert into settings(key, value) values ('lugar_ensayo', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(b)]);
  res.json(b);
}));
/** Ensayos de ahora mismo en los que me tocaría fichar (para que el móvil solo pida la ubicación cuando hace falta). */
eventsRouter.get('/fichaje/pendiente', h(async (req, res) => {
  if (!(await rehearsalPlace())) return res.json([]);
  const rows = await q<any>(`select e.id, e.title, e.type, e.section_ids, e.voice_ids, e.starts_at, e.call_at, e.ends_at, att.status as my_attendance
    from events e left join attendance att on att.event_id = e.id and att.user_id = $1
    where e.type = 'ensayo' and e.status = 'programado' and e.starts_at between now() - interval '6 hours' and now() + interval '2 hours'`, [req.user!.id]);
  const now = Date.now();
  res.json(rows.filter((e) => convoked(req.user!, e) && !['presente', 'retraso'].includes(e.my_attendance) && (() => { const w = checkinWindow(e); return now >= w.start && now <= w.end; })())
    .map((e) => ({ id: e.id, title: e.title })));
}));
eventsRouter.post('/:id/fichaje', h(async (req, res) => {
  const b = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000).default(0) }), req.body);
  const e = await one<any>('select * from events where id = $1', [req.params.id]);
  if (!e || !convoked(req.user!, e)) throw new HttpError(404, 'Evento no encontrado.');
  if (e.type !== 'ensayo' || e.status !== 'programado') throw new HttpError(400, 'Este evento no se ficha por ubicación.');
  const place = await rehearsalPlace();
  if (!place) throw new HttpError(400, 'La dirección aún no ha guardado el local de ensayo.');
  const now = Date.now(), w = checkinWindow(e);
  if (now < w.start || now > w.end) throw new HttpError(400, 'Solo se puede fichar durante el ensayo.');
  if (b.accuracy > 300) return res.json({ ok: false, reason: 'imprecisa' });
  const d = distanceM(place, b);
  if (d > place.radius + Math.min(b.accuracy, 100)) return res.json({ ok: false, reason: 'lejos', distance: Math.round(d) });
  const existing = await one<any>('select status from attendance where event_id = $1 and user_id = $2', [e.id, req.user!.id]);
  if (existing && ['presente', 'retraso'].includes(existing.status)) return res.json({ ok: true, duplicate: true, status: existing.status });
  const late = Math.floor((now - new Date(e.call_at ?? e.starts_at).getTime()) / 60_000);
  const status = late > LATE_AFTER_MIN ? 'retraso' : 'presente';
  await recordAttendance(e.id, req.user!.id, status, status === 'retraso' ? late : null, null, req.user!.id, 'gps');
  hub.toStaff({ t: 'attendance:changed', eventId: e.id });
  hub.toUser(req.user!.id, { t: 'attendance', eventId: e.id, status });
  res.json({ ok: true, status, minutes_late: status === 'retraso' ? late : null, title: e.title });
}));

// ===== QR fijo de la entrada =====
// Un código que no cambia, para imprimirlo y pegarlo en el local: quien lo escanea ficha en el ensayo o evento que haya ahora.
async function entranceCode(): Promise<string> {
  const r = await one<any>(`select value from settings where key = 'qr_entrada'`);
  if (r?.value?.code) return r.value.code;
  const code = randomToken(12);
  await q(`insert into settings(key, value) values ('qr_entrada', $1) on conflict (key) do nothing`, [JSON.stringify({ code })]);
  return (await one<any>(`select value from settings where key = 'qr_entrada'`))!.value.code;
}
eventsRouter.get('/qr-entrada', manage, h(async (_req, res) => { res.json({ code: await entranceCode() }); }));
eventsRouter.post('/qr-entrada/nuevo', manage, h(async (req, res) => {
  const code = randomToken(12);
  await q(`insert into settings(key, value) values ('qr_entrada', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ code })]);
  await audit(req.user!.id, 'qr_entrada.renew', 'settings', 'qr_entrada', {});
  res.json({ code });
}));
eventsRouter.post('/fichar', h(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().min(6).max(64) }), req.body);
  const real = await entranceCode();
  if (code.length !== real.length || !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(real))) throw new HttpError(400, 'Este QR ya no vale. Pide a la dirección el nuevo.');
  const rows = await q<any>(`select * from events where status = 'programado' and starts_at between now() - interval '8 hours' and now() + interval '3 hours' order by starts_at`);
  const now = Date.now();
  const open = rows.filter((e) => convoked(req.user!, e) && (() => { const w = checkinWindow(e); return now >= w.start && now <= w.end; })());
  if (!open.length) throw new HttpError(400, 'Ahora mismo no hay ningún ensayo para fichar. Se puede fichar desde 1 hora antes de la citación hasta que acaba.');
  const out = [];
  for (const e of open) {
    const existing = await one<any>('select status from attendance where event_id = $1 and user_id = $2', [e.id, req.user!.id]);
    if (existing && ['presente', 'retraso'].includes(existing.status)) { out.push({ id: e.id, title: e.title, status: existing.status, duplicate: true }); continue; }
    const late = Math.floor((now - new Date(e.call_at ?? e.starts_at).getTime()) / 60_000);
    const status = late > LATE_AFTER_MIN ? 'retraso' : 'presente';
    await recordAttendance(e.id, req.user!.id, status, status === 'retraso' ? late : null, null, req.user!.id, 'qr');
    hub.toStaff({ t: 'attendance:changed', eventId: e.id });
    hub.toUser(req.user!.id, { t: 'attendance', eventId: e.id, status });
    out.push({ id: e.id, title: e.title, status, minutes_late: status === 'retraso' ? late : null });
  }
  res.json({ ok: true, events: out });
}));

/** Recordatorio para confirmar: «me» = me lo manda solo a mí para verlo; «pending» = ahora a los que no han confirmado. */
eventsRouter.post('/:id/recordatorio', manage, h(async (req, res) => {
  const b = parse(z.object({ to: z.enum(['me', 'pending']) }), req.body);
  const e = await one<any>('select id, title, status, starts_at from events where id = $1', [req.params.id]);
  if (!e) throw new HttpError(404, 'Evento no encontrado.');
  if (e.status !== 'programado' || new Date(e.starts_at) < new Date()) throw new HttpError(400, 'Este evento ya no admite confirmaciones.');
  if (b.to === 'me') { await sendReminderPreview(e.id, req.user!.id); return res.json({ sent: 1 }); }
  const sent = await remindEvent(e.id, e.title);
  await q('update events set rsvp_reminded_at = now() where id = $1', [e.id]);
  res.json({ sent });
}));

eventsRouter.get('/:id', h(async (req, res) => {
  const e = await one<any>(`select e.*, u.name as responsible_name from events e left join users u on u.id = e.responsible_id where e.id = $1`, [req.params.id]);
  if (!e) throw new HttpError(404, 'Evento no encontrado.');
  const user = req.user!;
  if (!isStaff(user) && !can(user, 'events.manage') && !convoked(user, e)) throw new HttpError(404, 'Evento no encontrado.');
  const { checkin_secret, ...pub } = e;
  const repertoire = await q(`select m.id, m.title, m.composer, m.difficulty, er.sort from event_repertoire er join marchas m on m.id = er.marcha_id where er.event_id = $1 order by er.sort`, [e.id]);
  const plan = await q(`select p.*, m.title as marcha_title from rehearsal_plan p left join marchas m on m.id = p.marcha_id where p.event_id = $1 order by p.sort`, [e.id]);
  const passages = await q(`select pw.*, m.title as marcha_title, u.name as by_name from passage_work pw join marchas m on m.id = pw.marcha_id left join users u on u.id = pw.created_by where pw.event_id = $1 order by pw.created_at`, [e.id]);
  const my = {
    rsvp: await one('select response, reason, updated_at from event_rsvp where event_id = $1 and user_id = $2', [e.id, user.id]),
    attendance: await one('select status, minutes_late, method, recorded_at from attendance where event_id = $1 and user_id = $2', [e.id, user.id]),
  };
  const live = await one(`select id, started_at from live_sessions where event_id = $1 and active`, [e.id]);
  const out: any = { ...pub, repertoire, plan, passages, my, live, convoked: convoked(user, e) };
  const attSecs = sectionsWith(user, 'attendance', 'events.manage');
  if (attSecs === 'all' || attSecs.length) {
    const roster = await convokedMembers(e.id);
    const rsvps = await q<any>('select * from event_rsvp where event_id = $1', [e.id]);
    const att = await q<any>('select a.*, u.name as recorded_by_name from attendance a left join users u on u.id = a.recorded_by where a.event_id = $1', [e.id]);
    out.roster = roster.filter((m) => attSecs === 'all' || attSecs.includes(m.section_id)).map((m) => ({
      ...m, rsvp: rsvps.find((r) => r.user_id === m.id) ?? null, attendance: att.find((a) => a.user_id === m.id) ?? null,
    }));
    out.can_record = true;
  }
  if (can(user, 'events.manage') || can(user, 'live.direct')) {
    out.overrides = await q('select o.user_id, o.assignment_id from event_assignment_overrides o where o.event_id = $1', [e.id]);
  }
  res.json(out);
}));

const eventBody = z.object({
  type: z.enum(EVENT_TYPES), title: z.string().min(2).max(160),
  starts_at: z.string().datetime({ offset: true }), call_at: z.string().datetime({ offset: true }).nullable().optional(), ends_at: z.string().datetime({ offset: true }).nullable().optional(),
  location: z.string().max(200).nullable().optional(), uniform: z.string().max(500).nullable().optional(), notes: z.string().max(3000).nullable().optional(),
  responsible_id: z.string().uuid().nullable().optional(), section_ids: z.array(z.number().int()).default([]), voice_ids: z.array(z.number().int()).default([]),
  repertoire: z.array(z.string().uuid()).max(60).optional(),
  status: z.enum(['programado', 'cancelado', 'finalizado']).optional(),
  notify: z.boolean().optional(), // false: no mandar la convocatoria por correo
});

eventsRouter.post('/', manage, h(async (req, res) => {
  const b = parse(eventBody, req.body);
  const e = await tx(async (c) => {
    const e = await one<any>(`insert into events(type, title, starts_at, call_at, ends_at, location, uniform, notes, responsible_id, section_ids, voice_ids, created_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [b.type, b.title, b.starts_at, b.call_at ?? null, b.ends_at ?? null, b.location ?? null, b.uniform ?? null, b.notes ?? null, b.responsible_id ?? null, b.section_ids, b.voice_ids, req.user!.id], c);
    for (const [i, m] of (b.repertoire ?? []).entries()) await q('insert into event_repertoire values ($1,$2,$3)', [e.id, m, i], c);
    return e;
  });
  hub.toAll({ t: 'events:changed', eventId: e.id });
  res.json(e);
  // convocatoria por correo a cada componente (en segundo plano: no hace esperar a la dirección)
  if (b.notify !== false) sendRsvpInvites(e.id).catch((x) => console.error('[convocatoria]', x));
}));

/**
 * Varios ensayos de una vez (p. ej. lunes, martes y miércoles a las 20:30): mismos datos, distintas fechas.
 * El navegador calcula las fechas en hora de España. La convocatoria por correo sale solo para el primero:
 * los demás tienen su recordatorio automático unas 30 horas antes.
 */
eventsRouter.post('/series', manage, h(async (req, res) => {
  const occ = z.object({ starts_at: z.string().datetime({ offset: true }), call_at: z.string().datetime({ offset: true }).nullable().optional(), ends_at: z.string().datetime({ offset: true }).nullable().optional() });
  const b = parse(eventBody.omit({ starts_at: true, call_at: true, ends_at: true }).extend({ occurrences: z.array(occ).min(1).max(120) }), req.body);
  const list = [...b.occurrences].sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at));
  const ids = await tx(async (c) => {
    const out: string[] = [];
    for (const o of list) {
      const e = await one<any>(`insert into events(type, title, starts_at, call_at, ends_at, location, uniform, notes, responsible_id, section_ids, voice_ids, created_by)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [b.type, b.title, o.starts_at, o.call_at ?? null, o.ends_at ?? null, b.location ?? null, b.uniform ?? null, b.notes ?? null, b.responsible_id ?? null, b.section_ids, b.voice_ids, req.user!.id], c);
      for (const [i, m] of (b.repertoire ?? []).entries()) await q('insert into event_repertoire values ($1,$2,$3)', [e.id, m, i], c);
      out.push(e.id);
    }
    return out;
  });
  for (const id of ids) hub.toAll({ t: 'events:changed', eventId: id });
  res.json({ ids });
  if (b.notify !== false) sendRsvpInvites(ids[0]).catch((x) => console.error('[convocatoria]', x));
}));

eventsRouter.put('/:id', manage, h(async (req, res) => {
  const b = parse(eventBody.partial(), req.body);
  const old = await one<any>('select * from events where id = $1', [req.params.id]);
  if (!old) throw new HttpError(404, 'Evento no encontrado.');
  await tx(async (c) => {
    const fields = ['type', 'title', 'starts_at', 'call_at', 'ends_at', 'location', 'uniform', 'notes', 'responsible_id', 'section_ids', 'voice_ids', 'status'].filter((f) => f in b);
    if (fields.length) await q(`update events set ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} where id = $1`, [req.params.id, ...fields.map((f) => (b as any)[f] ?? null)], c);
    if (b.repertoire) {
      await q('delete from event_repertoire where event_id = $1', [req.params.id], c);
      for (const [i, m] of b.repertoire.entries()) await q('insert into event_repertoire values ($1,$2,$3)', [req.params.id, m, i], c);
    }
  });
  // Cambio de última hora: si cambia hora, lugar o se cancela un evento próximo, se avisa como urgente
  const soon = new Date(old.starts_at).getTime() - Date.now() < 72 * 3600_000;
  const changed = (b.starts_at && new Date(b.starts_at).getTime() !== new Date(old.starts_at).getTime()) || (b.call_at && old.call_at && new Date(b.call_at).getTime() !== new Date(old.call_at).getTime()) || (b.location && b.location !== old.location) || (b.status === 'cancelado' && old.status !== 'cancelado');
  const notify = b.notify !== false; // false: guardar sin avisar del cambio
  if (notify && soon && changed) {
    const text = b.status === 'cancelado' ? `${old.title}: CANCELADO` : `${old.title}: cambio de ${b.location && b.location !== old.location ? 'lugar' : 'horario'}`;
    await q('update events set last_minute = $2, last_minute_at = now() where id = $1', [req.params.id, text]);
    const a = await one<any>(`insert into announcements(title, body, urgent, category, section_ids, author_id, event_id) values ($1,$2,true,'cambio',$3,$4,$5) returning *`,
      ['Cambio de última hora', text, old.section_ids, req.user!.id, req.params.id]);
    hub.toAll({ t: 'announcement', announcement: { ...a, author_name: req.user!.name } }, (c) => old.section_ids.length === 0 || old.section_ids.some((s: number) => c.user.sectionIds.includes(s)) || isStaff(c.user));
  }
  hub.toAll({ t: 'events:changed', eventId: req.params.id });
  res.json({ ok: true });
  // por correo: cualquier cambio de día, hora o lugar, o la cancelación
  if (notify && changed && old.status === 'programado') sendEventChange(req.params.id, b.status === 'cancelado').catch((x) => console.error('[correo]', x));
}));

// Quitar el aviso de "cambio de última hora" de un evento (y su anuncio)
eventsRouter.delete('/:id/last-minute', manage, h(async (req, res) => {
  await q('update events set last_minute = null, last_minute_at = null where id = $1', [req.params.id]);
  await q(`delete from announcements where event_id = $1 and category = 'cambio'`, [req.params.id]);
  hub.toAll({ t: 'events:changed', eventId: req.params.id });
  hub.toAll({ t: 'announcements:changed' });
  res.json({ ok: true });
}));

eventsRouter.delete('/:id', manage, h(async (req, res) => {
  await q('delete from events where id = $1', [req.params.id]);
  await audit(req.user!.id, 'delete', 'event', req.params.id);
  hub.toAll({ t: 'events:changed', eventId: req.params.id });
  res.json({ ok: true });
}));

// ===== Confirmación del componente (no es el registro oficial) =====
eventsRouter.put('/:id/rsvp', h(async (req, res) => {
  const b = parse(z.object({ response: z.enum(['asistire', 'no_asistire']), reason: z.string().max(500).nullable().optional() }), req.body);
  const e = await one<any>('select section_ids, voice_ids, starts_at, status from events where id = $1', [req.params.id]);
  if (!e || !convoked(req.user!, e)) throw new HttpError(404, 'Evento no encontrado.');
  if (e.status !== 'programado') throw new HttpError(400, 'El evento ya no admite confirmaciones.');
  if (b.response === 'no_asistire' && !b.reason?.trim()) throw new HttpError(400, 'Indica el motivo de la ausencia.');
  await q(`insert into event_rsvp(event_id, user_id, response, reason) values ($1,$2,$3,$4)
    on conflict (event_id, user_id) do update set response = excluded.response, reason = excluded.reason, updated_at = now()`, [req.params.id, req.user!.id, b.response, b.reason ?? null]);
  hub.toStaff({ t: 'rsvp', eventId: req.params.id, userId: req.user!.id, response: b.response });
  res.json({ ok: true });
}));

// ===== Registro oficial de asistencia: solo dirección o responsables con permiso =====
async function assertCanRecord(user: AuthUser, eventId: string, userIds: string[]) {
  const secs = sectionsWith(user, 'attendance', 'events.manage');
  if (secs === 'all') return;
  if (!secs.length) throw new HttpError(403, 'No puedes registrar asistencia.');
  const roster = await convokedMembers(eventId);
  for (const id of userIds) {
    const m = roster.find((r) => r.id === id);
    if (!m || !secs.includes(m.section_id)) throw new HttpError(403, 'Solo puedes registrar la asistencia de tu sección.');
  }
}

async function recordAttendance(eventId: string, userId: string, status: string, minutesLate: number | null, note: string | null, by: string, method: 'manual' | 'qr' | 'gps') {
  const old = await one<any>('select status from attendance where event_id = $1 and user_id = $2', [eventId, userId]);
  await q(`insert into attendance(event_id, user_id, status, minutes_late, note, method, recorded_by) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (event_id, user_id) do update set status = excluded.status, minutes_late = excluded.minutes_late, note = excluded.note, method = excluded.method, recorded_by = excluded.recorded_by, recorded_at = now()`,
    [eventId, userId, status, minutesLate, note, method, by]);
  if (old?.status !== status) await q('insert into attendance_log(event_id, user_id, old_status, new_status, changed_by, method) values ($1,$2,$3,$4,$5,$6)', [eventId, userId, old?.status ?? null, status, by, method]);
}

eventsRouter.put('/:id/attendance', h(async (req, res) => {
  const list = parse(z.array(z.object({ user_id: z.string().uuid(), status: z.enum(ATT_STATUS), minutes_late: z.number().int().min(0).max(600).nullable().optional(), note: z.string().max(300).nullable().optional() })).min(1).max(300), req.body);
  await assertCanRecord(req.user!, req.params.id, list.map((l) => l.user_id));
  for (const l of list) await recordAttendance(req.params.id, l.user_id, l.status, l.status === 'retraso' ? l.minutes_late ?? null : null, l.note ?? null, req.user!.id, 'manual');
  for (const l of list) hub.toUser(l.user_id, { t: 'attendance', eventId: req.params.id, status: l.status });
  hub.toStaff({ t: 'attendance:changed', eventId: req.params.id });
  res.json({ ok: true });
}));

eventsRouter.get('/:id/attendance/log', h(async (req, res) => {
  const secs = sectionsWith(req.user!, 'attendance', 'events.manage');
  if (secs !== 'all' && !secs.length) throw new HttpError(403, 'Sin permiso.');
  res.json(await q(`select l.*, u.name as user_name, c.name as changed_by_name from attendance_log l join users u on u.id = l.user_id left join users c on c.id = l.changed_by where l.event_id = $1 order by l.at desc`, [req.params.id]));
}));

// ===== Registro por QR =====
// El código cambia cada 20 s (HMAC del secreto del evento); vale para la ventana actual y la anterior.
const WINDOW_MS = 20_000;
function qrCode(secret: string, w: number) {
  return crypto.createHmac('sha256', secret).update(String(w)).digest('base64url').slice(0, 10);
}
eventsRouter.post('/:id/checkin/open', h(async (req, res) => {
  await assertCanRecord(req.user!, req.params.id, []);
  const { open } = parse(z.object({ open: z.boolean() }), req.body);
  await q(`update events set checkin_open = $2, checkin_secret = coalesce(checkin_secret, $3) where id = $1`, [req.params.id, open, randomToken(24)]);
  res.json({ ok: true });
}));
eventsRouter.get('/:id/checkin/code', h(async (req, res) => {
  await assertCanRecord(req.user!, req.params.id, []);
  const e = await one<any>('select checkin_secret, checkin_open from events where id = $1', [req.params.id]);
  if (!e?.checkin_open || !e.checkin_secret) throw new HttpError(400, 'El registro por QR no está abierto.');
  const w = Math.floor(Date.now() / WINDOW_MS);
  res.json({ code: qrCode(e.checkin_secret, w), expiresIn: WINDOW_MS - (Date.now() % WINDOW_MS) });
}));
eventsRouter.post('/:id/checkin', h(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().min(6).max(20) }), req.body);
  const e = await one<any>('select * from events where id = $1', [req.params.id]);
  if (!e || !convoked(req.user!, e)) throw new HttpError(404, 'Evento no encontrado.');
  if (!e.checkin_open) throw new HttpError(400, 'El registro por QR está cerrado.');
  const now = Date.now();
  const start = new Date(e.call_at ?? e.starts_at).getTime() - 90 * 60_000;
  const end = new Date(e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 4 * 3600_000)).getTime();
  if (now < start || now > end) throw new HttpError(400, 'El registro solo está disponible durante el evento.');
  const w = Math.floor(now / WINDOW_MS);
  if (code !== qrCode(e.checkin_secret, w) && code !== qrCode(e.checkin_secret, w - 1)) throw new HttpError(400, 'Código caducado o no válido. Escanea el QR que se muestra ahora mismo en el ensayo.');
  const existing = await one<any>('select status from attendance where event_id = $1 and user_id = $2', [e.id, req.user!.id]);
  if (existing && ['presente', 'retraso'].includes(existing.status)) return res.json({ ok: true, duplicate: true, status: existing.status });
  const ref = new Date(e.call_at ?? e.starts_at).getTime();
  const late = Math.floor((now - ref) / 60_000);
  const status = late > LATE_AFTER_MIN ? 'retraso' : 'presente';
  await recordAttendance(e.id, req.user!.id, status, status === 'retraso' ? late : null, null, req.user!.id, 'qr');
  hub.toStaff({ t: 'attendance:changed', eventId: e.id });
  res.json({ ok: true, status, minutes_late: status === 'retraso' ? late : null });
}));

// ===== Plan de trabajo del ensayo =====
eventsRouter.put('/:id/plan', manage, h(async (req, res) => {
  const items = parse(z.array(z.object({ id: z.string().uuid().optional(), title: z.string().min(1).max(160), marcha_id: z.string().uuid().nullable().optional(),
    measure_from: z.number().int().min(1).nullable().optional(), measure_to: z.number().int().min(1).nullable().optional(), notes: z.string().max(1000).nullable().optional(), done: z.boolean().optional() })).max(60), req.body);
  await tx(async (c) => {
    await q('delete from rehearsal_plan where event_id = $1', [req.params.id], c);
    for (const [i, it] of items.entries()) {
      await q('insert into rehearsal_plan(id, event_id, sort, title, marcha_id, measure_from, measure_to, notes, done) values (coalesce($1, gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9)',
        [it.id ?? null, req.params.id, i, it.title, it.marcha_id ?? null, it.measure_from ?? null, it.measure_to ?? null, it.notes ?? null, it.done ?? false], c);
    }
  });
  hub.publish(`event:${req.params.id}`, { t: 'plan:changed', eventId: req.params.id });
  res.json({ ok: true });
}));
eventsRouter.patch('/:id/plan/:itemId', h(async (req, res) => {
  if (!can(req.user, 'events.manage') && !can(req.user, 'live.direct')) throw new HttpError(403, 'Sin permiso.');
  const { done } = parse(z.object({ done: z.boolean() }), req.body);
  await q('update rehearsal_plan set done = $3 where id = $2 and event_id = $1', [req.params.id, req.params.itemId, done]);
  hub.publish(`event:${req.params.id}`, { t: 'plan:changed', eventId: req.params.id });
  res.json({ ok: true });
}));

eventsRouter.post('/:id/passages', h(async (req, res) => {
  if (!can(req.user, 'events.manage') && !can(req.user, 'live.direct')) throw new HttpError(403, 'Sin permiso.');
  const b = parse(z.object({ marcha_id: z.string().uuid(), measure_from: z.number().int().min(1).nullable().optional(), measure_to: z.number().int().min(1).nullable().optional(), note: z.string().max(500).nullable().optional() }), req.body);
  res.json(await one('insert into passage_work(event_id, marcha_id, measure_from, measure_to, note, created_by) values ($1,$2,$3,$4,$5,$6) returning *',
    [req.params.id, b.marcha_id, b.measure_from ?? null, b.measure_to ?? null, b.note ?? null, req.user!.id]));
}));
eventsRouter.delete('/:id/passages/:pid', manage, h(async (req, res) => {
  await q('delete from passage_work where id = $1 and event_id = $2', [req.params.pid, req.params.id]);
  res.json({ ok: true });
}));

/** Resumen final del ensayo: contenidos trabajados, incidencias y tareas para el próximo. */
eventsRouter.put('/:id/summary', h(async (req, res) => {
  if (!can(req.user, 'events.manage') && !can(req.user, 'live.direct')) throw new HttpError(403, 'Sin permiso.');
  const b = parse(z.object({ worked: z.string().max(5000), incidents: z.string().max(5000), tasks: z.string().max(5000), finish: z.boolean().default(false) }), req.body);
  await q(`update events set summary = $2, status = case when $3 then 'finalizado' else status end where id = $1`, [req.params.id, JSON.stringify({ ...b, saved_by: req.user!.name, saved_at: new Date().toISOString() }), b.finish]);
  hub.toAll({ t: 'events:changed', eventId: req.params.id });
  res.json({ ok: true });
}));

/** Parte que abrirá cada componente en este evento (si tiene varias asignaciones). */
eventsRouter.put('/:id/overrides', h(async (req, res) => {
  if (!can(req.user, 'assignments.manage') && !can(req.user, 'live.direct')) throw new HttpError(403, 'Sin permiso.');
  const b = parse(z.object({ user_id: z.string().uuid(), assignment_id: z.number().int().nullable() }), req.body);
  if (b.assignment_id == null) await q('delete from event_assignment_overrides where event_id = $1 and user_id = $2', [req.params.id, b.user_id]);
  else {
    const ok = await one('select 1 from user_assignments where id = $1 and user_id = $2', [b.assignment_id, b.user_id]);
    if (!ok) throw new HttpError(400, 'Esa asignación no pertenece al componente.');
    await q(`insert into event_assignment_overrides values ($1,$2,$3) on conflict (event_id, user_id) do update set assignment_id = excluded.assignment_id`, [req.params.id, b.user_id, b.assignment_id]);
  }
  hub.toUser(b.user_id, { t: 'live:part-changed' });
  res.json({ ok: true });
}));

/** Comparación entre ensayos: pasajes trabajados repetidamente. */
eventsRouter.get('/passages/repeated', h(async (req, res) => {
  res.json(await q(`select m.id as marcha_id, m.title, pw.measure_from, pw.measure_to, count(distinct pw.event_id)::int as times,
      json_agg(json_build_object('event', e.title, 'date', e.starts_at, 'note', pw.note) order by e.starts_at) as sessions
    from passage_work pw join marchas m on m.id = pw.marcha_id join events e on e.id = pw.event_id
    group by m.id, m.title, pw.measure_from, pw.measure_to having count(distinct pw.event_id) > 1 order by times desc, m.title limit 50`));
}));

eventsRouter.get('/:id/export.csv', h(async (req, res) => {
  const secs = sectionsWith(req.user!, 'attendance', 'events.manage');
  if (secs !== 'all') throw new HttpError(403, 'Sin permiso.');
  const e = await one<any>('select title, starts_at from events where id = $1', [req.params.id]);
  const roster = await convokedMembers(req.params.id);
  const att = await q<any>('select * from attendance where event_id = $1', [req.params.id]);
  const rsvp = await q<any>('select * from event_rsvp where event_id = $1', [req.params.id]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="asistencia-${new Date(e.starts_at).toISOString().slice(0, 10)}.csv"`);
  res.send(toCsv([['componente', 'sección', 'asignación', 'confirmación', 'motivo', 'asistencia', 'minutos tarde', 'método'],
    ...roster.map((m) => { const a = att.find((x) => x.user_id === m.id); const r = rsvp.find((x) => x.user_id === m.id);
      return [m.name, m.section, m.assignment, r?.response ?? 'sin confirmar', r?.reason, a?.status ?? 'pendiente', a?.minutes_late, a?.method]; })]));
}));
