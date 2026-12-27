// Pruebas de la API contra una base de datos de pruebas (estrella_test).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://estrella:estrella_dev@localhost:5432/estrella_test';
process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'estrella-test-'));

const { pool } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { seedDemo, DEMO_PASSWORD } = await import('../src/seed.ts');
const { createApp } = await import('../src/app.ts');

let base = '';
let server: any;
before(async () => {
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(false);
  await seedDemo();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await pool.end(); });

async function login(email: string) {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  return async (p: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${p}`, { method, headers: { cookie, 'x-estrella': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  };
}

test('sin sesión no hay acceso; sin cabecera anti-CSRF no hay mutaciones', async () => {
  assert.equal((await fetch(`${base}/library/marchas`)).status, 401);
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('se puede entrar con el teléfono de la ficha, escrito de cualquier forma', async () => {
  await pool.query(`update users set phone = '+34 600 11 22 33' where email = 'componente.b@estrella.demo'`);
  const try_ = (u: string) => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email: u, password: DEMO_PASSWORD }) }).then((r) => r.status);
  for (const u of ['600112233', '+34600112233', '0034 600-11-22-33', '600 11 22 33']) assert.equal(await try_(u), 200, u);
  assert.equal(await try_('600112234'), 401);
  assert.equal(await try_('12345'), 401);
  await pool.query(`update users set phone = null where email = 'componente.b@estrella.demo'`);
});

test('convocatoria por correo: los botones Voy / No voy confirman sin sesión y no se pueden falsificar', async () => {
  const { rsvpToken } = await import('../src/lib/rsvpMail.ts');
  const emilio = await login('emilio@estrella.demo');
  const ev = await emilio('/events', 'POST', { type: 'ensayo', title: 'Ensayo de prueba (correo)', starts_at: new Date(Date.now() + 3 * 864e5).toISOString(), section_ids: [], notify: false });
  assert.equal(ev.status, 200);
  const uid = (await pool.query(`select id from users where email = 'componente.a@estrella.demo'`)).rows[0].id;
  const yes = await rsvpToken(ev.data.id, uid, 'asistire');
  const page = await fetch(`${base}/rsvp/${yes}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Sí, voy/);
  // abrir el enlace no confirma (los antivirus de correo lo visitan solos)
  assert.equal((await pool.query('select count(*)::int as n from event_rsvp where event_id = $1', [ev.data.id])).rows[0].n, 0);
  const ok = await fetch(`${base}/rsvp/${yes}`, { method: 'POST' });
  assert.equal(ok.status, 200);
  assert.equal((await pool.query('select response from event_rsvp where event_id = $1 and user_id = $2', [ev.data.id, uid])).rows[0].response, 'asistire');
  const no = await rsvpToken(ev.data.id, uid, 'no_asistire');
  const form = (b: Record<string, string>) => fetch(`${base}/rsvp/${no}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b) });
  assert.equal((await form({})).status, 400);
  assert.equal((await form({ reason: 'otro', other: 'Boda de mi prima' })).status, 200);
  const r = (await pool.query('select response, reason from event_rsvp where event_id = $1 and user_id = $2', [ev.data.id, uid])).rows[0];
  assert.deepEqual([r.response, r.reason], ['no_asistire', 'Boda de mi prima']);
  // enlace manipulado: otro componente con la firma del primero
  const other = (await pool.query(`select id from users where email = 'componente.b@estrella.demo'`)).rows[0].id;
  const forged = Buffer.from(`${ev.data.id}.${other}.s`).toString('base64url') + '.' + yes.split('.')[1];
  assert.equal((await fetch(`${base}/rsvp/${forged}`, { method: 'POST' })).status, 404);
});

test('la sesión se alarga sola con el uso: el dispositivo no vuelve a pedir la contraseña', async () => {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email: 'componente.d@estrella.demo', password: DEMO_PASSWORD }) });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const uid = (await pool.query(`select id from users where email = 'componente.d@estrella.demo'`)).rows[0].id;
  // recién iniciada no se renueva en cada petición
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie } })).headers.get('set-cookie'), null);
  // como si llevara meses abierta: le quedan 10 días
  await pool.query(`update sessions set expires_at = now() + interval '10 days' where user_id = $1`, [uid]);
  const { forgetUser } = await import('../src/lib/auth.ts'); forgetUser(uid);
  const again = await fetch(`${base}/auth/me`, { headers: { cookie } });
  assert.equal(again.status, 200);
  assert.match(again.headers.get('set-cookie') ?? '', /Expires=/);
  await new Promise((ok) => setTimeout(ok, 200));
  const days = (await pool.query(`select extract(epoch from expires_at - now()) / 86400 as d from sessions where user_id = $1`, [uid])).rows[0].d;
  assert.ok(Number(days) > 360, `quedan ${days} días`);
});

test('«Cómo se toca»: la dirección guarda el enlace y los músicos lo reciben; un componente no puede cambiarlo', async () => {
  const emilio = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  const id = (await emilio('/library/marchas')).data[0].id;
  assert.equal((await emilio(`/library/marchas/${id}`, 'PUT', { how_url: 'http://sin-cifrar.example/v' })).status, 400);
  assert.equal((await a(`/library/marchas/${id}`, 'PUT', { how_url: 'https://youtu.be/dQw4w9WgXcQ' })).status, 403);
  assert.equal((await emilio(`/library/marchas/${id}`, 'PUT', { how_url: 'https://youtu.be/dQw4w9WgXcQ' })).status, 200);
  assert.equal((await a(`/library/marchas/${id}/play`)).data.how_url, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal((await emilio(`/library/marchas/${id}`, 'PUT', { how_url: null })).status, 200);
  assert.equal((await a(`/library/marchas/${id}/play`)).data.how_url, null);
});

test('marchas privadas: solo las ve su dueño; ni la dirección ni otros componentes llegan a ellas', async () => {
  const { emptyScore } = await import('../../shared/music.ts');
  const a = await login('componente.a@estrella.demo');
  const b = await login('componente.b@estrella.demo');
  const emilio = await login('emilio@estrella.demo');
  const cookieOf = async (email: string) => (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) })).headers.get('set-cookie')!.split(';')[0];
  const upload = async (email: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(new URL('../libretos/Corneta 3.pdf', import.meta.url))], { type: 'application/pdf' }), 'mia.pdf');
    fd.append('label', 'Mi parte'); fd.append('page_count', '50'); fd.append('instrument_id', '2');
    fd.append('entries', JSON.stringify([{ title: 'Marcha secreta de A', composer: 'Yo', from: 1, to: 1 }]));
    return fetch(`${base}/library/private/import-book`, { method: 'POST', headers: { cookie: await cookieOf(email), 'x-estrella': '1' }, body: fd });
  };
  // cualquier componente puede subir sus propias marchas (sin pedir permiso)
  const up = await upload('componente.a@estrella.demo');
  assert.equal(up.status, 200);
  const id = (await up.json()).results[0].marcha_id;
  // se guarda con el instrumento y la voz de A (corneta 3ª), no con lo que diga el formulario
  const part = (await pool.query('select id, file_id, instrument_id, voice_id from parts where marcha_id = $1', [id])).rows[0];
  assert.deepEqual([part.instrument_id, part.voice_id], [1, 3]);
  // listas
  const titles = async (x: typeof a) => (await x('/library/marchas')).data.map((m: any) => m.title);
  assert.ok((await titles(a)).includes('Marcha secreta de A'));
  assert.equal((await a('/library/marchas')).data.find((m: any) => m.id === id).private, true);
  assert.ok(!(await titles(b)).includes('Marcha secreta de A'));
  assert.ok(!(await titles(emilio)).includes('Marcha secreta de A'));
  assert.ok(!(await emilio('/scores/pdf/pending?all=1')).data.some((r: any) => r.marcha_id === id));
  assert.ok((await a('/scores/pdf/pending')).data.some((r: any) => r.marcha_id === id));
  // el dueño la abre y saca sus notas
  assert.equal((await a(`/library/marchas/${id}/play`)).data.private, true);
  assert.equal((await a(`/files/${part.file_id}`)).status, 200);
  const pub = await a(`/scores/pdf/${part.id}`, 'POST', { content: emptyScore('x', {}, 4), review: [] });
  assert.equal(pub.status, 200);
  assert.equal((await a(`/scores/${pub.data.score_id}?light=1`)).status, 200);
  // nadie más, por ningún camino
  for (const who of [emilio, b]) {
    for (const path of [`/library/marchas/${id}`, `/library/marchas/${id}/play`, `/library/marchas/${id}/my-part`, `/library/parts/${part.id}`, `/files/${part.file_id}`,
      `/scores/${pub.data.score_id}`, `/scores/${pub.data.score_id}?light=1`, `/annotations?marcha=${id}&part=${part.id}`]) {
      assert.equal((await who(path)).status, 404, path);
    }
    assert.equal((await who(`/scores/pdf/${part.id}`, 'POST', { content: emptyScore('x', {}, 4), review: [] })).status, 404);
    assert.equal((await who(`/library/private/marchas/${id}`, 'DELETE')).status, 404);
  }
  assert.equal((await emilio(`/library/marchas/${id}`, 'PUT', { title: 'Robada' })).status, 404);
  assert.equal((await emilio(`/library/marchas/${id}`, 'DELETE')).status, 404);
  // la dirección no puede ponerla en un ensayo en directo, ni aparece en sus estadísticas
  assert.ok(!JSON.stringify((await emilio('/stats')).data).includes('Marcha secreta'));
  // subir con el mismo título una de la banda no toca la privada, y al revés
  assert.equal((await pool.query(`select count(*)::int as n from marchas where title = 'Marcha secreta de A' and owner_id is null`)).rows[0].n, 0);
  // también vale una foto de la partitura (una sola marcha), y sigue siendo privada
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5ee0000000049454e44ae426082', 'hex');
  const fd = new FormData();
  fd.append('file', new Blob([png], { type: 'image/png' }), 'bulerias.png');
  fd.append('label', 'x'); fd.append('page_count', '1'); fd.append('instrument_id', '1');
  fd.append('entries', JSON.stringify([{ title: 'Foto secreta de A', composer: '', from: 1, to: 1 }]));
  const ph = await fetch(`${base}/library/private/import-book`, { method: 'POST', headers: { cookie: await cookieOf('componente.a@estrella.demo'), 'x-estrella': '1' }, body: fd });
  assert.equal(ph.status, 200);
  const phId = (await ph.json()).results[0].marcha_id;
  const phPart = (await pool.query('select p.page_from, f.kind from parts p join files f on f.id = p.file_id where p.marcha_id = $1', [phId])).rows[0];
  assert.deepEqual([phPart.kind, phPart.page_from], ['image', null]);
  assert.equal((await a(`/library/marchas/${phId}/play`)).data.mine.part.file_kind, 'image');
  assert.equal((await emilio(`/library/marchas/${phId}/play`)).status, 404);
  // la importación de la banda sigue sin admitir fotos
  const fd2 = new FormData();
  fd2.append('file', new Blob([png], { type: 'image/png' }), 'x.png'); fd2.append('label', 'x'); fd2.append('page_count', '1'); fd2.append('instrument_id', '1');
  fd2.append('entries', JSON.stringify([{ title: 'Foto banda', composer: '', from: 1, to: 1 }]));
  assert.equal((await fetch(`${base}/library/import-book`, { method: 'POST', headers: { cookie: await cookieOf('emilio@estrella.demo'), 'x-estrella': '1' }, body: fd2 })).status, 415);
  // el dueño la borra
  assert.equal((await a(`/library/private/marchas/${id}`, 'DELETE')).status, 200);
  assert.ok(!(await titles(a)).includes('Marcha secreta de A'));
});

test('asignación automática: cada componente recibe su parte y nunca otra voz', async () => {
  const a = await login('componente.a@estrella.demo');
  const b = await login('componente.b@estrella.demo');
  const f = await login('componente.f@estrella.demo'); // corneta 2ª: no hay parte
  const m = (await a('/library/marchas?q=demostraci')).data.find((x: any) => x.title.includes('(ESTRELLA)'));
  const ra = (await a(`/library/marchas/${m.id}/my-part`)).data;
  const rb = (await b(`/library/marchas/${m.id}/my-part`)).data;
  const rf = (await f(`/library/marchas/${m.id}/my-part`)).data;
  assert.equal(ra.part.label, 'Corneta 3ª voz');
  assert.equal(rb.part.label, 'Trompeta');
  assert.equal(rf.status, 'falta_parte');
  assert.equal(rf.part, null);
  assert.match(rf.message, /2ª voz/);
});

test('cambio de asignación registrado y aplicado; un componente no puede hacerlo', async () => {
  const e = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  const members = (await e('/members')).data;
  const f = members.find((x: any) => x.name.startsWith('Componente F'));
  const struct = (await e('/org/structure')).data;
  const corneta = struct.find((s: any) => s.name === 'Cornetas').instruments[0];
  const v3 = corneta.voices.find((v: any) => v.name === '3ª voz');
  assert.equal((await a(`/members/${f.id}/assignments`, 'POST', { assignments: [{ instrument_id: corneta.id, voice_id: v3.id }] })).status, 403);
  const pend = await e(`/members/${f.id}/assignments`, 'POST', { assignments: [{ instrument_id: corneta.id, voice_id: v3.id }], apply: 'confirmar', reason: 'prueba' });
  assert.equal(pend.status, 200);
  let detail = (await e(`/members/${f.id}`)).data;
  assert.equal(detail.assignments[0].voice, '2ª voz'); // aún no aplicado
  await e(`/members/assignment-changes/${pend.data.change_id}/apply`, 'POST', {});
  detail = (await e(`/members/${f.id}`)).data;
  assert.equal(detail.assignments[0].voice, '3ª voz');
  assert.ok(detail.assignment_changes.some((c: any) => c.status === 'aplicado' && c.reason === 'prueba'));
});

test('importación CSV: previsualización, rechazo de rol de dirección e invitaciones', async () => {
  const e = await login('emilio@estrella.demo');
  const csv = 'nombre;correo;seccion;instrumento;voz;rol\nNueva Persona;nueva@example.com;Cornetas;Corneta;1ª voz;componente\nIntruso;intruso@example.com;Cornetas;Corneta;1ª voz;director\n';
  const send = async (modo: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'c.csv'); fd.append('modo', modo);
    const login2 = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email: 'emilio@estrella.demo', password: DEMO_PASSWORD }) });
    const cookie = login2.headers.get('set-cookie')!.split(';')[0];
    const r = await fetch(`${base}/members/import`, { method: 'POST', headers: { cookie, 'x-estrella': '1' }, body: fd });
    return { status: r.status, data: await r.json() };
  };
  const prev = await send('previsualizar');
  assert.equal(prev.status, 200);
  assert.equal(prev.data.summary.errores, 1);
  assert.match(prev.data.rows[1].errors.join(), /dirección/);
  assert.equal((await send('importar')).status, 400); // no se importa con errores
  void e;
});

test('anotaciones: capa oficial protegida, privacidad y control de versiones', async () => {
  const e = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  const b = await login('componente.b@estrella.demo');
  const m = (await e('/library/marchas?q=demostraci')).data.find((x: any) => x.title.includes('(ESTRELLA)'));
  const part = (await e(`/library/marchas/${m.id}`)).data.parts.find((p: any) => p.label === 'Corneta 3ª voz');
  const ann = (layer: string) => ({ id: crypto.randomUUID(), marcha_id: m.id, part_id: part.id, page: 1, layer, kind: 'rect', data: { x: .1, y: .1, w: .2, h: .1 }, color: '#dc2626' });
  assert.equal((await a('/annotations', 'POST', ann('official'))).status, 403);
  const off = await e('/annotations', 'POST', ann('official'));
  assert.equal(off.status, 200);
  const priv = await a('/annotations', 'POST', ann('personal'));
  const listB = (await b(`/annotations?marcha=${m.id}&part=${part.id}`)).data.annotations;
  assert.ok(listB.some((x: any) => x.id === off.data.id));
  assert.ok(!listB.some((x: any) => x.id === priv.data.id));
  // conflicto: dos ediciones con la misma versión
  const u1 = await e(`/annotations/${off.data.id}`, 'PUT', { version: 1, color: '#2563eb' });
  assert.equal(u1.status, 200);
  const u2 = await e(`/annotations/${off.data.id}`, 'PUT', { version: 1, color: '#16a34a' });
  assert.equal(u2.status, 409);
  assert.equal(u2.data.current.color, '#2563eb');
});

test('partituras editables: solo la dirección publica y cada versión queda registrada', async () => {
  const e = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  const m = (await e('/library/marchas?q=demostraci')).data.find((x: any) => x.title.includes('(ESTRELLA)'));
  const sc = (await e(`/library/marchas/${m.id}`)).data.scores[0];
  const full = (await e(`/scores/${sc.id}`)).data;
  const doc = structuredClone(full.draft);
  doc.measures[0].notes[0].step = doc.measures[0].notes[0].step === 'A' ? 'B' : 'A';
  assert.equal((await a(`/scores/${sc.id}/draft`, 'PUT', { content: doc, rev: full.draft_rev })).status, 403);
  const d1 = await e(`/scores/${sc.id}/draft`, 'PUT', { content: doc, rev: full.draft_rev });
  assert.equal(d1.status, 200);
  assert.equal((await e(`/scores/${sc.id}/draft`, 'PUT', { content: doc, rev: full.draft_rev })).status, 409); // no se sobrescribe en silencio
  const pub = await e(`/scores/${sc.id}/publish`, 'POST', { description: 'Corrección de prueba' });
  assert.equal(pub.status, 200);
  assert.equal(pub.data.number, 2);
  assert.equal(pub.data.changes[0].measure, 1);
  const seen = (await a(`/scores/${sc.id}`)).data;
  assert.equal(seen.version_number, 2);
  assert.equal(seen.draft, undefined); // los músicos no ven borradores
  const rest = await e(`/scores/${sc.id}/restore`, 'POST', { version_id: seen.versions[1].id });
  assert.equal(rest.data.number, 3);
});

test('asistencia: el registro oficial solo lo modifica la dirección o responsables de su sección', async () => {
  const e = await login('emilio@estrella.demo');
  const c = await login('componente.c@estrella.demo'); // responsable de cornetas
  const ev = (await e('/events')).data.find((x: any) => x.title === 'Ensayo (demo)');
  const roster = (await e(`/events/${ev.id}`)).data.roster;
  const a = roster.find((r: any) => r.name.startsWith('Componente A'));
  const b = roster.find((r: any) => r.name.startsWith('Componente B'));
  assert.equal((await c(`/events/${ev.id}/attendance`, 'PUT', [{ user_id: a.id, status: 'presente' }])).status, 200);
  assert.equal((await c(`/events/${ev.id}/attendance`, 'PUT', [{ user_id: b.id, status: 'presente' }])).status, 403); // trompeta: otra sección
  const log = (await e(`/events/${ev.id}/attendance/log`)).data;
  assert.ok(log.some((l: any) => l.user_id === a.id && l.new_status === 'presente'));
});

test('sesión en directo: versión, orden de compás y recuperación del estado', async () => {
  const e = await login('emilio@estrella.demo');
  const b = await login('componente.b@estrella.demo');
  const m = (await e('/library/marchas?q=demostraci')).data.find((x: any) => x.title.includes('(ESTRELLA)'));
  const s = (await e('/live', 'POST', {})).data;
  await e(`/live/${s.id}/cmd`, 'POST', { type: 'select_marcha', marchaId: m.id });
  const r = (await e(`/live/${s.id}/cmd`, 'POST', { type: 'measure', measure: 12 })).data;
  assert.equal(r.version, 3);
  const st = (await b(`/live/${s.id}`)).data; // un dispositivo que se reconecta recupera todo
  assert.equal(st.state.measure, 12);
  assert.equal(st.state.marchaTitle, m.title);
  const mine = (await b(`/live/${s.id}/my-part`)).data;
  assert.equal(mine.part.label, 'Trompeta');
  assert.equal((await b(`/live/${s.id}/cmd`, 'POST', { type: 'stop' })).status, 403);
  await e(`/live/${s.id}/end`, 'POST', {});
});

test('archivos privados: validación por contenido y acceso restringido', async () => {
  const { sniff } = await import('../src/lib/files.ts');
  assert.equal(sniff(Buffer.from('%PDF-1.4 ...'))?.kind, 'pdf');
  assert.equal(sniff(Buffer.from('<html>hola</html>')), null);
  assert.equal(sniff(Buffer.from('MZ\x90\x00')), null); // ejecutable: rechazado
});

test('libreto: cada marcha se separa en su PDF y llega a la voz correcta', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < 4; i++) doc.addPage([842, 595]);
  const pdf = Buffer.from(await doc.save());
  const e = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo'); // corneta 3ª
  const b = await login('componente.b@estrella.demo'); // trompeta
  const corneta = (await e('/org/structure')).data.flatMap((s: any) => s.instruments).find((i: any) => i.name === 'Corneta');
  const c3 = corneta.voices.find((v: any) => v.name.startsWith('3'));
  const cookie = async (email: string) => (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) })).headers.get('set-cookie')!.split(';')[0];
  const send = async (email: string, entries: unknown) => {
    const fd = new FormData();
    fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'libreto.pdf');
    fd.append('label', 'Corneta 3ª');
    fd.append('instrument_id', String(corneta.id));
    fd.append('voice_id', String(c3.id));
    fd.append('page_count', '4');
    fd.append('entries', JSON.stringify(entries));
    const r = await fetch(`${base}/library/import-book`, { method: 'POST', headers: { cookie: await cookie(email), 'x-estrella': '1' }, body: fd });
    return { status: r.status, data: await r.json() };
  };
  const entries = [{ title: 'Marcha Libreto Uno', composer: 'Autor Uno', from: 1, to: 1 }, { title: 'Marcha Libreto Dos', composer: '', from: 2, to: 3 }];
  assert.equal((await send('componente.a@estrella.demo', entries)).status, 403);
  assert.equal((await send('emilio@estrella.demo', [{ title: 'X', from: 1, to: 2 }, { title: 'Y', from: 2, to: 2 }])).status, 400); // solapadas
  assert.equal((await send('emilio@estrella.demo', [{ title: 'X', from: 4, to: 5 }])).status, 400); // fuera del PDF
  const r1 = await send('emilio@estrella.demo', entries);
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.data.results.map((r: any) => r.status), ['creada', 'creada']);
  const dos = r1.data.results[1].marcha_id;
  const ra = (await a(`/library/marchas/${dos}/my-part`)).data;
  assert.equal(ra.status, 'ok');
  assert.equal(ra.part.page_count, 2);
  assert.deepEqual([ra.part.page_from, ra.part.page_to], [2, 3]);
  assert.equal((await b(`/library/marchas/${dos}/my-part`)).data.status, 'falta_parte');
  // el libreto se guarda una vez, sin modificar, y todas sus marchas lo comparten
  const uno = (await a(`/library/marchas/${r1.data.results[0].marcha_id}/my-part`)).data.part;
  assert.equal(uno.file_id, ra.part.file_id);
  const file = await fetch(`${base}/files/${ra.part.file_id}`, { headers: { cookie: await cookie('componente.a@estrella.demo') } });
  assert.equal((await PDFDocument.load(Buffer.from(await file.arrayBuffer()))).getPageCount(), 4);
  // reimportar con otro formato de título: misma marcha, nueva versión de la parte
  const r2 = await send('emilio@estrella.demo', [{ title: 'marcha libreto dós', from: 4, to: 4 }]);
  assert.equal(r2.data.results[0].marcha_id, dos);
  assert.equal(r2.data.results[0].status, 'nueva_version');
  const again = (await a(`/library/marchas/${dos}/my-part`)).data.part;
  assert.equal(again.version, 2);
  assert.equal(again.page_count, 1);
  assert.equal((await e(`/library/marchas/${r1.data.results[0].marcha_id}`)).data.composer, 'Autor Uno');
});

test('notas leídas del PDF: se publican para la voz, se marcan los compases dudosos y no pisan una partitura hecha a mano', async () => {
  const e = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo'); // corneta 3ª
  const m = (await e('/library/marchas?q=libreto dos')).data[0];
  const pending = (await e('/scores/pdf/pending')).data;
  const row = pending.find((r: any) => r.marcha_id === m.id);
  assert.ok(row, 'la parte del libreto está pendiente de notas');
  assert.equal(row.transposition, -1); // corneta de llaves Do/Reb: suena un semitono por debajo de lo escrito
  const content = { schema: 1, title: 'x', clef: 'treble', key: 3, time: [4, 4], tempo: 76, transposition: -1, measures: [
    { id: 'm1', n: 1, notes: [{ id: 'n1', step: 'C', octave: 5, alter: 1, dur: 'h', dots: 1 }, { id: 'n2', rest: true, dur: 'q' }] },
    { id: 'm2', n: 2, notes: [{ id: 'n3', step: 'D', octave: 5, dur: '8', triplet: true }, { id: 'n4', step: 'D', octave: 5, dur: '8', triplet: true }, { id: 'n5', step: 'D', octave: 5, dur: '8', triplet: true }] },
  ] };
  assert.equal((await a(`/scores/pdf/${row.part_id}`, 'POST', { content, review: [2] })).status, 403);
  const r = await e(`/scores/pdf/${row.part_id}`, 'POST', { content, review: [2] });
  assert.equal(r.status, 200);
  const mine = (await a(`/library/marchas/${m.id}/my-part`)).data;
  assert.equal(mine.score.id, r.data.score_id);
  const sc = (await a(`/scores/${r.data.score_id}`)).data;
  assert.equal(sc.source, 'pdf');
  assert.deepEqual(sc.review_measures, [2]);
  assert.equal(sc.published.title, m.title);
  assert.ok(!(await e('/scores/pdf/pending')).data.some((x: any) => x.part_id === row.part_id));
  // una partitura editable hecha por la dirección nunca se sustituye
  const t = (await e('/library/marchas?q=libreto uno')).data[0];
  const prow = (await e('/scores/pdf/pending')).data.find((x: any) => x.marcha_id === t.id);
  const manual = await e('/scores', 'POST', { marcha_id: t.id, label: 'Corneta 3ª', instrument_id: prow.instrument_id, voice_id: prow.voice_id, source: 'manual', content });
  assert.equal(manual.status, 200);
  assert.equal((await e(`/scores/pdf/${prow.part_id}`, 'POST', { content, review: [] })).status, 409);
});

test('enlace de alta abierto: varias personas se apuntan con instrumento y voz, siempre como componentes', async () => {
  const emilio = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  assert.equal((await a('/members/invitations/open', 'POST', { hours: 24 })).status, 403);
  const inv = await emilio('/members/invitations/open', 'POST', { hours: 48 });
  assert.equal(inv.status, 200);
  assert.match(inv.data.link, /\/unirse\//);
  const info = await (await fetch(`${base}/auth/invitation/${inv.data.code}`)).json();
  assert.equal(info.open, true);
  const corneta = info.instruments.find((i: any) => i.name === 'Corneta');
  assert.ok(corneta && corneta.voices.length >= 3);
  const join = (body: any) => fetch(`${base}/auth/join`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ code: inv.data.code, password: '1234', ...body }) });
  // la voz es obligatoria si el instrumento tiene voces
  assert.equal((await join({ name: 'Ana Prueba', email: 'ana@prueba.es', phone: '611 22 33 44', instrument_id: corneta.id })).status, 400);
  // el correo es obligatorio (ahí llegan los avisos)
  assert.equal((await join({ name: 'Ana Prueba', phone: '611 22 33 44', instrument_id: corneta.id, voice_id: corneta.voices[2].id })).status, 400);
  const r1 = await join({ name: 'Ana Prueba', email: 'ana@prueba.es', phone: '611 22 33 44', instrument_id: corneta.id, voice_id: corneta.voices[2].id, role: 'director' });
  assert.equal(r1.status, 200);
  const r2 = await join({ name: 'Luis Prueba', email: 'luis@prueba.es', instrument_id: corneta.id, voice_id: corneta.voices[0].id });
  assert.equal(r2.status, 200);
  // mismo teléfono: no se duplica
  assert.equal((await join({ name: 'Otra', email: 'otra@prueba.es', phone: '611223344', instrument_id: corneta.id, voice_id: corneta.voices[0].id })).status, 409);
  const ana = (await pool.query(`select u.role, a.voice_id from users u join user_assignments a on a.user_id = u.id where u.phone = '611 22 33 44'`)).rows[0];
  assert.equal(ana.role, 'member');
  assert.equal(ana.voice_id, corneta.voices[2].id);
  // entra con su teléfono
  const li = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email: '611223344', password: '1234' }) });
  assert.equal(li.status, 200);
  // el enlace abierto no sirve para el registro clásico y, anulado, deja de valer
  assert.equal((await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ code: inv.data.code, name: 'Xavier', email: 'x@x.es', password: 'cornetas2026' }) })).status, 404);
  // mismo correo: no se duplica
  assert.equal((await join({ name: 'Luis Otra Vez', email: 'LUIS@prueba.es', instrument_id: corneta.id, voice_id: corneta.voices[0].id })).status, 409);
  // Face ID: sin credencial registrada no entra nadie
  const opt = await (await fetch(`${base}/auth/passkey/login/options`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1', origin: 'http://localhost:5173' }, body: '{}' })).json();
  assert.ok(opt.options.challenge && opt.challengeId);
  const bad = await fetch(`${base}/auth/passkey/login/verify`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1', origin: 'http://localhost:5173' }, body: JSON.stringify({ challengeId: opt.challengeId, response: { id: 'nope', rawId: 'nope', type: 'public-key', response: {} } }) });
  assert.equal(bad.status, 401);
  const list = await emilio('/members/invitations/list');
  assert.equal(list.data.find((i: any) => i.code === inv.data.code).uses, 2);
  await emilio(`/members/invitations/${inv.data.code}`, 'DELETE');
  assert.equal((await join({ name: 'Tarde', email: 'tarde@prueba.es', instrument_id: corneta.id, voice_id: corneta.voices[0].id })).status, 404);
});

test('marcha nueva desde un PDF con todas las secciones: cada voz apunta a sus páginas', async () => {
  const emilio = await login('emilio@estrella.demo');
  const m = await emilio('/library/marchas', 'POST', { title: 'Marcha de secciones', tags: [] });
  assert.equal(m.status, 200);
  const struct = (await emilio('/org/structure')).data;
  const corneta = struct.flatMap((s: any) => s.instruments).find((i: any) => i.name === 'Corneta');
  const trompeta = struct.flatMap((s: any) => s.instruments).find((i: any) => i.name === 'Trompeta');
  const pdf = fs.readFileSync(path.resolve(import.meta.dirname, '../libretos/Corneta 3.pdf'));
  const send = async (email: string, sections: any[], pages = 4) => {
    const fd = new FormData();
    fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'todas.pdf');
    fd.append('page_count', String(pages)); fd.append('sections', JSON.stringify(sections));
    return fetch(`${base}/library/marchas/${m.data.id}/sections`, { method: 'POST', headers: { 'x-estrella': '1', cookie: await cookieOf(email) }, body: fd });
  };
  const ok = await send('emilio@estrella.demo', [
    { instrument_id: corneta.id, voice_id: corneta.voices[0].id, label: 'Corneta 1ª voz', from: 1, to: 2 },
    { instrument_id: trompeta.id, voice_id: null, label: 'Trompeta', from: 3, to: 4 },
  ]);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).parts.length, 2);
  // repetidas o páginas fuera del PDF: no
  assert.equal((await send('emilio@estrella.demo', [{ instrument_id: trompeta.id, label: 'T', from: 1, to: 1 }, { instrument_id: trompeta.id, label: 'T2', from: 2, to: 2 }])).status, 400);
  assert.equal((await send('emilio@estrella.demo', [{ instrument_id: trompeta.id, label: 'T', from: 3, to: 9 }])).status, 400);
  // un componente no puede
  assert.equal((await send('componente.a@estrella.demo', [{ instrument_id: trompeta.id, label: 'T', from: 1, to: 1 }])).status, 403);
  // de nuevo la trompeta: queda como versión 2
  await send('emilio@estrella.demo', [{ instrument_id: trompeta.id, voice_id: null, label: 'Trompeta', from: 3, to: 3 }]);
  const parts = (await pool.query(`select label, page_from, page_to, version, active from parts where marcha_id = $1 order by label, version`, [m.data.id])).rows;
  assert.deepEqual(parts.filter((p: any) => p.active).map((p: any) => [p.label, p.page_from, p.page_to, p.version]), [['Corneta 1ª voz', 1, 2, 1], ['Trompeta', 3, 3, 2]]);
});

async function cookieOf(email: string) {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify({ email, password: DEMO_PASSWORD }) });
  return r.headers.get('set-cookie')!.split(';')[0];
}

test('modo músico: la dirección cambia de modo (un componente no) y, en modo músico, no tiene poderes de dirección', async () => {
  const a = await login('componente.a@estrella.demo');
  assert.equal((await a('/auth/mode', 'POST', { member: true })).status, 403);
  const emilio = await login('emilio@estrella.demo');
  const e2 = await login('emilio@estrella.demo');
  assert.equal((await e2('/members/invitations/open', 'POST', { hours: 1 })).status, 200);
  assert.equal((await e2('/auth/mode', 'POST', { member: true })).status, 200);
  const me = (await e2('/auth/me')).data.user;
  assert.equal(me.role, 'member'); assert.equal(me.actingMember, true); assert.equal(me.canSwitchMode, true);
  assert.equal((await e2('/members/invitations/open', 'POST', { hours: 1 })).status, 403);
  // otro dispositivo de la misma persona sigue en modo dirección
  assert.equal((await emilio('/auth/me')).data.user.role, 'director');
  assert.equal((await e2('/auth/mode', 'POST', { member: false })).status, 200);
  assert.equal((await e2('/auth/me')).data.user.role, 'director');
});

test('logros: se ganan con la asistencia oficial y la dirección los ve; un componente no ve los de otro', async () => {
  const a = await login('componente.a@estrella.demo');
  const me = (await a('/logros')).data;
  assert.ok(me.items.length >= 10);
  const uid = me.user.id;
  // cinco procesiones pasadas con asistencia oficial: bronce en asistencia no (10), pero sí «Detrás del paso» plata (5)
  for (let i = 1; i <= 5; i++) {
    const ev = (await pool.query(`insert into events(type, title, starts_at) values ('procesion', 'Procesión prueba ${i}', now() - interval '${i} days') returning id`)).rows[0].id;
    await pool.query(`insert into attendance(event_id, user_id, status) values ($1, $2, 'presente')`, [ev, uid]);
  }
  const after = (await a('/logros')).data;
  const pro = after.items.find((x: any) => x.id === 'procesion');
  assert.equal(pro.value, 5); assert.equal(pro.tier, 'Plata'); assert.equal(pro.tierNext, 'Oro');
  const racha = after.items.find((x: any) => x.id === 'racha');
  assert.ok(racha.value >= 5); assert.ok(['Bronce', 'Plata'].includes(racha.tier));
  assert.ok(after.medals > me.medals);
  const emilio = await login('emilio@estrella.demo');
  assert.equal((await emilio(`/logros/${uid}`)).status, 200);
  const b = await login('componente.b@estrella.demo');
  assert.equal((await b(`/logros/${uid}`)).status, 403);
});

test('ranking de asistencia: solo suma si fichas tú (QR o ubicación), no si te marca la dirección', async () => {
  const a = await login('componente.a@estrella.demo');
  const b = await login('componente.b@estrella.demo');
  const ua = (await a('/logros')).data.user.id;
  const ub = (await b('/logros')).data.user.id;
  const before = (await a('/logros/ranking')).data;
  const base = (id: string) => before.rows.find((r: any) => r.id === id)?.fichajes ?? 0;
  const ev = async (t: string) => (await pool.query(`insert into events(type, title, starts_at, status) values ('ensayo', $1, now() - interval '3 hours', 'finalizado') returning id`, [t])).rows[0].id;
  // A ficha por QR en dos ensayos y por ubicación en otro; B solo aparece marcado a mano
  for (const m of ['qr', 'qr', 'gps']) await pool.query(`insert into attendance(event_id, user_id, status, method) values ($1,$2,'presente',$3)`, [await ev(`Ranking ${m}`), ua, m]);
  await pool.query(`insert into attendance(event_id, user_id, status, method) values ($1,$2,'presente','manual')`, [await ev('Ranking manual'), ub]);
  // A fichó, la dirección le cambió a retraso a mano: sigue sumando (queda en el historial)
  const e5 = await ev('Ranking retraso');
  await pool.query(`insert into attendance_log(event_id, user_id, old_status, new_status, method) values ($1,$2,null,'presente','qr')`, [e5, ua]);
  await pool.query(`insert into attendance(event_id, user_id, status, method) values ($1,$2,'retraso','manual')`, [e5, ua]);
  // fichó pero luego le pusieron ausente: no suma
  const e6 = await ev('Ranking ausente');
  await pool.query(`insert into attendance(event_id, user_id, status, method) values ($1,$2,'ausente','qr')`, [e6, ua]);
  const r = (await b('/logros/ranking')).data;
  assert.equal(r.rows.find((x: any) => x.id === ua).fichajes, base(ua) + 4);
  assert.equal(r.rows.find((x: any) => x.id === ub)?.fichajes ?? 0, base(ub));
  assert.equal(r.me.id, ub);
  for (let i = 1; i < r.rows.length; i++) assert.ok(r.rows[i - 1].fichajes >= r.rows[i].fichajes);
});

test('web pública: cualquiera envía una solicitud sin cuenta; solo la dirección la ve', async () => {
  const send = (body: unknown) => fetch(`${base}/publico/solicitudes`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify(body) });
  assert.equal((await send({ kind: 'actuacion', name: 'Hermandad de prueba' })).status, 400); // sin teléfono ni correo
  assert.equal((await send({ kind: 'actuacion', name: 'Hermandad de prueba', phone: '600 00 00 00', data: { fecha: '2027-03-21', lugar: 'Málaga' }, message: 'Procesión' })).status, 200);
  assert.equal((await send({ kind: 'ingreso', name: 'Robot', email: 'x@y.es', web: 'spam' })).status, 200); // campo trampa: no se guarda
  assert.equal((await fetch(`${base}/solicitudes`)).status, 401);
  const member = await login('componente.a@estrella.demo');
  assert.equal((await member('/solicitudes')).status, 403);
  const emilio = await login('emilio@estrella.demo');
  const list = await emilio('/solicitudes');
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].data.lugar, 'Málaga');
  assert.equal((await emilio('/solicitudes/pendientes')).data.count, 1);
  const upd = await emilio(`/solicitudes/${list.data[0].id}`, 'PATCH', { status: 'en_curso', note: 'Llamar el lunes' });
  assert.equal(upd.data.status, 'en_curso');
  assert.equal((await emilio('/solicitudes/pendientes')).data.count, 0);
});

test('salidas: solo la dirección; se crean a mano o desde una solicitud de actuación', async () => {
  const member = await login('componente.a@estrella.demo');
  assert.equal((await member('/salidas')).status, 403);
  const emilio = await login('emilio@estrella.demo');
  const sol = (await emilio('/solicitudes')).data.find((s: any) => s.kind === 'actuacion');
  const a = await emilio(`/salidas/desde-solicitud/${sol.id}`, 'POST', {});
  assert.equal(a.status, 200);
  assert.equal(a.data.cofradia, 'Hermandad de prueba');
  assert.equal(a.data.fecha, '2027-03-21');
  assert.equal(a.data.estado, 'propuesta');
  assert.equal((await emilio(`/salidas/desde-solicitud/${sol.id}`, 'POST', {})).data.id, a.data.id); // no se duplica
  const upd = await emilio(`/salidas/${a.data.id}`, 'PATCH', { estado: 'confirmada', importe: '8.000', cobrado: '2400,50' });
  assert.equal(upd.status, 200);
  assert.equal(Number(upd.data.importe), 8000);
  assert.equal(Number(upd.data.cobrado), 2400.5);
  const b = await emilio('/salidas', 'POST', { cofradia: 'Cofradía manual', fecha: '22/03/2027' });
  assert.equal(b.status, 400); // la fecha va como aaaa-mm-dd
  const c = await emilio('/salidas', 'POST', { cofradia: 'Cofradía manual', fecha: '2027-03-22', hora: '21:00' });
  assert.equal(c.status, 200);
  assert.equal((await emilio('/salidas')).data.length, 2);
});

test('inscripciones: el equipo de redes ve solo las de quien quiere entrar; sin el permiso, nada', async () => {
  const send = (body: unknown) => fetch(`${base}/publico/solicitudes`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-estrella': '1' }, body: JSON.stringify(body) });
  assert.equal((await (await login('componente.d@estrella.demo'))('/solicitudes')).status, 403);
  await pool.query(`update users set permissions = array['redes.inscripciones'] where email = 'componente.d@estrella.demo'`);
  const d = await login('componente.d@estrella.demo');
  try {
    assert.equal((await send({ kind: 'ingreso', name: 'Lucía Nueva', phone: '611 22 33 44', data: { instrumento: 'Corneta', edad: '16' } })).status, 200);
    assert.equal((await send({ kind: 'actuacion', name: 'Cofradía X', phone: '600 11 22 33' })).status, 200);
    const list = await d('/solicitudes');
    assert.equal(list.status, 200);
    assert.ok(list.data.length >= 1);
    assert.ok(list.data.every((r: any) => r.kind === 'ingreso'));
    assert.equal((await d('/solicitudes/pendientes')).data.count, list.data.filter((r: any) => r.status === 'nueva').length);
    const emilio = await login('emilio@estrella.demo');
    const act = (await emilio('/solicitudes')).data.find((r: any) => r.name === 'Cofradía X');
    assert.equal((await d(`/solicitudes/${act.id}`, 'PATCH', { status: 'cerrada' })).status, 404); // las actuaciones no son suyas
    const ins = list.data.find((r: any) => r.name === 'Lucía Nueva');
    assert.equal((await d(`/solicitudes/${ins.id}`, 'PATCH', { status: 'en_curso' })).data.status, 'en_curso');
  } finally {
    await pool.query(`update users set permissions = '{}' where email = 'componente.d@estrella.demo'`);
  }
});

test('asistencia: faltas, quién va y quién dice «voy» y no ficha', async () => {
  const emilio = await login('emilio@estrella.demo');
  const ev = await emilio('/events', 'POST', { type: 'ensayo', title: 'Ensayo pasado (stats)', starts_at: new Date(Date.now() - 5 * 3600_000).toISOString(), section_ids: [], notify: false });
  assert.equal(ev.status, 200);
  await pool.query(`update users set is_demo = false where email in ('componente.a@estrella.demo','componente.b@estrella.demo')`);
  try {
    const id = (e: string) => pool.query('select id from users where email = $1', [e]).then((r) => r.rows[0].id);
    const [ua, ub] = [await id('componente.a@estrella.demo'), await id('componente.b@estrella.demo')];
    await pool.query(`insert into event_rsvp(event_id, user_id, response) values ($1,$2,'asistire') on conflict (event_id, user_id) do update set response = 'asistire'`, [ev.data.id, ua]);
    await pool.query(`insert into attendance(event_id, user_id, status, method) values ($1,$2,'presente','qr') on conflict (event_id, user_id) do update set status = 'presente'`, [ev.data.id, ub]);
    const rows = (await emilio('/stats')).data.blocks.summary.rows;
    const a = rows.find((r: any) => r.id === ua); const b = rows.find((r: any) => r.id === ub);
    assert.ok(a.dijo_voy_no_fue >= 1 && a.faltas >= 1);
    assert.ok(b.fue >= 1);
    const member = await login('componente.e@estrella.demo');
    assert.equal((await member('/stats')).status, 403);
  } finally {
    await pool.query(`update users set is_demo = true where email in ('componente.a@estrella.demo','componente.b@estrella.demo')`);
    await pool.query(`update events set status = 'cancelado' where id = $1`, [ev.data.id]);
  }
});

test('QR fijo de la entrada: ficha en el ensayo de ahora; un componente no ve el código; un código viejo no vale', async () => {
  const emilio = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  assert.equal((await a('/events/qr-entrada')).status, 403);
  const { code } = (await emilio('/events/qr-entrada')).data;
  assert.ok(code.length >= 10);
  assert.equal((await emilio('/events/qr-entrada')).data.code, code); // no cambia solo
  // sin ensayo en curso
  const none = await a('/events/fichar', 'POST', { code });
  assert.equal(none.status, 400);
  const ev = await emilio('/events', 'POST', { type: 'ensayo', title: 'Ensayo QR entrada', starts_at: new Date(Date.now() - 20 * 60_000).toISOString(), call_at: new Date(Date.now() - 20 * 60_000).toISOString(), section_ids: [], notify: false });
  assert.equal(ev.status, 200);
  assert.equal((await a('/events/fichar', 'POST', { code: code + 'x' })).status, 400);
  const r = await a('/events/fichar', 'POST', { code });
  assert.equal(r.status, 200);
  const mine = r.data.events.find((e: any) => e.id === ev.data.id);
  assert.equal(mine.status, 'retraso');
  assert.equal((await a('/events/fichar', 'POST', { code })).data.events.find((e: any) => e.id === ev.data.id).duplicate, true);
  // 10 minutos tarde todavía cuenta como puntual (el retraso empieza a los 15)
  const ev2 = await emilio('/events', 'POST', { type: 'ensayo', title: 'Ensayo QR puntual', starts_at: new Date(Date.now() - 10 * 60_000).toISOString(), call_at: new Date(Date.now() - 10 * 60_000).toISOString(), section_ids: [], notify: false });
  const b = await login('componente.b@estrella.demo');
  assert.equal((await b('/events/fichar', 'POST', { code })).data.events.find((e: any) => e.id === ev2.data.id).status, 'presente');
  const row = (await pool.query(`select a.status, a.method from attendance a join users u on u.id = a.user_id where a.event_id = $1 and u.email = 'componente.a@estrella.demo'`, [ev.data.id])).rows[0];
  assert.deepEqual([row.status, row.method], ['retraso', 'qr']);
  const nuevo = (await emilio('/events/qr-entrada/nuevo', 'POST', {})).data.code;
  assert.notEqual(nuevo, code);
  assert.equal((await a('/events/fichar', 'POST', { code })).status, 400);
  await pool.query(`update events set status = 'cancelado' where id = any($1)`, [[ev.data.id, ev2.data.id]]);
});

test('avisos con fotos: la dirección sube la foto y la adjunta; la banda la ve; un componente no sube', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5ee0000000049454e44ae426082', 'hex');
  const up = async (email: string) => {
    const fd = new FormData(); fd.append('image', new Blob([png], { type: 'image/png' }), 'cartel.png');
    return fetch(`${base}/comms/announcements/image`, { method: 'POST', headers: { cookie: await cookieOf(email), 'x-estrella': '1' }, body: fd });
  };
  assert.equal((await up('componente.a@estrella.demo')).status, 403);
  const r = await up('emilio@estrella.demo');
  assert.equal(r.status, 200);
  const { id } = await r.json();
  const emilio = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  // antes de publicarla, un componente no la ve
  assert.equal((await a(`/files/${id}`)).status, 404);
  const ann = await emilio('/comms/announcements', 'POST', { title: 'Cartel del concierto', body: 'Mirad el cartel', image_ids: [id] });
  assert.equal(ann.status, 200);
  assert.deepEqual(ann.data.image_ids, [id]);
  assert.equal((await a(`/files/${id}`)).status, 200);
  const list = (await a('/comms/announcements')).data;
  assert.deepEqual(list.find((x: any) => x.id === ann.data.id).image_ids, [id]);
  // no se puede adjuntar una foto que no es tuya
  const c = await login('componente.c@estrella.demo');
  const bad = await c('/comms/announcements', 'POST', { title: 'Copia', body: 'x', image_ids: [id], section_ids: [1] });
  assert.ok([400, 403].includes(bad.status));
  await emilio(`/comms/announcements/${ann.data.id}`, 'DELETE');
});

test('aviso sin leer: a las 3 horas se recuerda una sola vez a quien no lo ha abierto', async () => {
  const emilio = await login('emilio@estrella.demo');
  const a = await login('componente.a@estrella.demo');
  const ann = (await emilio('/comms/announcements', 'POST', { title: 'Aviso para recordar', body: 'Leedlo' })).data;
  await a(`/comms/announcements/${ann.id}/read`, 'POST');
  const { remindUnreadAnnouncements } = await import('../src/lib/rsvpMail.ts');
  await remindUnreadAnnouncements();
  assert.equal((await pool.query('select reminded_at from announcements where id = $1', [ann.id])).rows[0].reminded_at, null); // aún no han pasado 3 h
  await pool.query(`update announcements set created_at = now() - interval '4 hours' where id = $1`, [ann.id]);
  await remindUnreadAnnouncements();
  const first = (await pool.query('select reminded_at from announcements where id = $1', [ann.id])).rows[0].reminded_at;
  assert.ok(first);
  await remindUnreadAnnouncements();
  assert.equal(String((await pool.query('select reminded_at from announcements where id = $1', [ann.id])).rows[0].reminded_at), String(first)); // solo una vez
  await emilio(`/comms/announcements/${ann.id}`, 'DELETE');
});

test('convocar por voz: armonía solo con cornetas de 3ª voz (más trompetas y trombones); la 1ª y la percusión no', async () => {
  const emilio = await login('emilio@estrella.demo');
  const secs = (await pool.query(`select id from sections where name in ('Cornetas','Trompetas','Trombones','Bombardinos')`)).rows.map((r) => r.id);
  const v3 = (await pool.query(`select v.id from voices v join instruments i on i.id = v.instrument_id where i.name = 'Corneta' and v.name like '3%'`)).rows.map((r) => r.id);
  const voiceOf = async (w: string) => (await pool.query(`select ua.id, ua.voice_id from user_assignments ua join users u on u.id = ua.user_id join instruments i on i.id = ua.instrument_id where u.email = $1 and i.name = 'Corneta'`, [`componente.${w}@estrella.demo`])).rows[0];
  const [fa, ff] = [await voiceOf('a'), await voiceOf('f')];
  const v1 = (await pool.query(`select v.id from voices v join instruments i on i.id = v.instrument_id where i.name = 'Corneta' and v.name like '1%'`)).rows[0].id;
  await pool.query('update user_assignments set voice_id = $2 where id = $1', [fa.id, v3[0]]);
  await pool.query('update user_assignments set voice_id = $2 where id = $1', [ff.id, v1]);
  const ev = await emilio('/events', 'POST', { type: 'ensayo', title: 'Armonía (prueba)', starts_at: new Date(Date.now() + 2 * 864e5).toISOString(), section_ids: secs, voice_ids: v3, notify: false });
  assert.equal(ev.status, 200);
  try {
    for (const [who, sees] of [['a', true], ['b', true], ['d', true], ['f', false], ['e', false]] as const) {
      const m = await login(`componente.${who}@estrella.demo`);
      assert.equal((await m(`/events/${ev.data.id}`)).status, sees ? 200 : 404, `componente.${who}`);
      assert.equal(((await m('/events')).data as any[]).some((e) => e.id === ev.data.id), sees, `agenda de componente.${who}`);
    }
    const roster = (await emilio(`/events/${ev.data.id}`)).data.roster.map((r: any) => r.name);
    const names = (await pool.query(`select email, name from users where email like 'componente.%'`)).rows;
    const nm = (w: string) => names.find((r) => r.email === `componente.${w}@estrella.demo`).name;
    assert.ok(roster.includes(nm('a')) && roster.includes(nm('b')) && !roster.includes(nm('f')) && !roster.includes(nm('e')));
  } finally {
    await pool.query(`update events set status = 'cancelado' where id = $1`, [ev.data.id]);
    await pool.query('update user_assignments set voice_id = $2 where id = $1', [fa.id, fa.voice_id]);
    await pool.query('update user_assignments set voice_id = $2 where id = $1', [ff.id, ff.voice_id]);
  }
});

test('recordatorio para confirmar: el día antes, una sola vez, y no a quien ya ha dicho si va', async () => {
  const emilio = await login('emilio@estrella.demo');
  const ev = await emilio('/events', 'POST', { type: 'ensayo', title: 'Ensayo (recordatorio)', starts_at: new Date(Date.now() + 20 * 3600_000).toISOString(), section_ids: [], notify: false });
  assert.equal(ev.status, 200);
  const { remindPendingRsvps } = await import('../src/lib/rsvpMail.ts');
  const reminded = async () => (await pool.query('select rsvp_reminded_at from events where id = $1', [ev.data.id])).rows[0].rsvp_reminded_at;
  try {
    await remindPendingRsvps();
    assert.equal(await reminded(), null); // recién creado: aún no
    await pool.query(`update events set created_at = now() - interval '2 hours' where id = $1`, [ev.data.id]);
    await remindPendingRsvps();
    const first = await reminded();
    assert.ok(first);
    await remindPendingRsvps();
    assert.equal((await reminded()).getTime(), first.getTime()); // una sola vez
    assert.equal((await emilio(`/events/${ev.data.id}/recordatorio`, 'POST', { to: 'me' })).status, 200);
    assert.equal((await emilio(`/events/${ev.data.id}/recordatorio`, 'POST', { to: 'pending' })).status, 200);
    const member = await login('componente.e@estrella.demo');
    assert.equal((await member(`/events/${ev.data.id}/recordatorio`, 'POST', { to: 'me' })).status, 403);
  } finally {
    await pool.query(`update events set status = 'cancelado' where id = $1`, [ev.data.id]);
  }
});

test('varios ensayos de una vez: mismas indicaciones, distintas fechas; un componente no puede', async () => {
  const emilio = await login('emilio@estrella.demo');
  const day = (n: number, h = 19.5) => new Date(Date.UTC(2031, 0, 6 + n, Math.floor(h), (h % 1) * 60)).toISOString(); // lunes 6/1/2031
  const occurrences = [2, 0, 1].map((n) => ({ starts_at: day(n), ends_at: day(n, 21) }));
  const r = await emilio('/events/series', 'POST', { type: 'ensayo', title: 'Ensayo general (serie)', notes: 'Puntualidad', section_ids: [], occurrences, notify: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ids.length, 3);
  const rows = (await pool.query(`select starts_at, ends_at, notes from events where id = any($1) order by starts_at`, [r.data.ids])).rows;
  assert.deepEqual(rows.map((x) => x.starts_at.toISOString()), [day(0), day(1), day(2)]);
  assert.ok(rows.every((x) => x.notes === 'Puntualidad' && x.ends_at.getTime() - x.starts_at.getTime() === 90 * 60_000));
  const a = await login('componente.a@estrella.demo');
  assert.equal((await a('/events/series', 'POST', { type: 'ensayo', title: 'No', section_ids: [], occurrences })).status, 403);
  assert.equal((await emilio('/events/series', 'POST', { type: 'ensayo', title: 'Vacía', section_ids: [], occurrences: [] })).status, 400);
});
