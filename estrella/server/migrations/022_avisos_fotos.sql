-- Los avisos pueden llevar fotos (carteles, horarios, recorridos…).
alter table announcements add column if not exists image_ids uuid[] not null default '{}';
