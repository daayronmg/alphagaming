-- Fichaje automático por ubicación: si el móvil está en el local de ensayo durante el ensayo, se marca presente.
alter table attendance drop constraint if exists attendance_method_check;
alter table attendance add constraint attendance_method_check check (method in ('manual','qr','gps'));
