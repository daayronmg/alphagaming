-- La banda no tiene platos: el instrumento deja de aparecer (alta por enlace, plantilla, filtros).
-- Solo se quita si nadie lo tiene asignado ni hay partituras suyas; si algo lo usa, se deja como está.
do $$
begin
  delete from instruments i where i.name = 'Platos'
    and not exists (select 1 from user_assignments a where a.instrument_id = i.id)
    and not exists (select 1 from parts p where p.instrument_id = i.id);
exception when foreign_key_violation then
  null;
end $$;
