-- Recordatorio para confirmar asistencia (una vez por evento, el día antes).
alter table events add column if not exists rsvp_reminded_at timestamptz;
-- los eventos ya pasados no se recuerdan
update events set rsvp_reminded_at = now() where starts_at < now() and rsvp_reminded_at is null;
