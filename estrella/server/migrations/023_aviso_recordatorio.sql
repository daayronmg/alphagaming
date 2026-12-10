-- Recordatorio a las 3 h a quien no ha leído un aviso (una sola vez por aviso). Los avisos que ya había no se recuerdan.
alter table announcements add column if not exists reminded_at timestamptz;
update announcements set reminded_at = now() where reminded_at is null;
