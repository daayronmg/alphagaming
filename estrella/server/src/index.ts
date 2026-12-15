import http from 'node:http';
import fs from 'node:fs';
import { config } from './config.ts';
import { createApp } from './app.ts';
import { attachRealtime } from './realtime.ts';
import { migrate } from './migrate.ts';
import { applyDueAssignmentChanges } from './routes/members.ts';
import { pool } from './db.ts';

await migrate();
// Primera puesta en marcha en un alojamiento gratuito: carga los datos de demostración si la base está vacía
if (config.seedDemo && !(await pool.query('select 1 from users limit 1')).rowCount) {
  const { seedDemo } = await import('./seed.ts');
  await seedDemo();
  console.log('Base de datos vacía: cargados los datos de demostración.');
}
fs.mkdirSync(config.storageDir, { recursive: true });
// paso a uso real: limpieza única de los datos de demostración (si se ha pedido)
await import('./lib/purgeDemo.ts').then((m) => m.purgeDemoOnce()).catch((e) => console.error('[demo]', e));
// repertorio incluido con la aplicación: se carga en segundo plano la primera vez
import('./lib/bundledBooks.ts').then((m) => m.importBundledBooks()).catch((e) => console.error('[libretos]', e));
const app = createApp();
const server = http.createServer(app);
attachRealtime(server);

// tareas periódicas: cambios de asignación con fecha y limpieza de sesiones caducadas
const housekeeping = async () => {
  try {
    await applyDueAssignmentChanges();
    await pool.query('delete from sessions where expires_at < now()');
  } catch (e) { console.error('[mantenimiento]', e); }
};
housekeeping();
setInterval(housekeeping, 60 * 60_000);
// avisos sin leer a las 3 horas: se recuerdan una vez
// y el día antes de cada ensayo, a quien no ha dicho si va
const { remindUnreadAnnouncements, remindPendingRsvps } = await import('./lib/rsvpMail.ts');
const reminders = () => Promise.all([remindUnreadAnnouncements(), remindPendingRsvps()]).catch((e) => console.error('[recordatorios]', e));
setTimeout(reminders, 60_000);
setInterval(reminders, 10 * 60_000);

server.listen(config.port, () => console.log(`${config.appName} escuchando en http://localhost:${config.port}`));
const stop = () => { server.close(); pool.end().finally(() => process.exit(0)); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
