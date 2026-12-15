-- Convocar por voz: si un evento lista voces de un instrumento, de ese instrumento solo van esas voces.
alter table events add column if not exists voice_ids int[] not null default '{}';

create or replace function assignment_convoked(e_sections int[], e_voices int[], sec int, inst int, voice int)
returns boolean language sql stable as $$
  select (cardinality(e_sections) = 0 or sec = any(e_sections))
     and (cardinality(e_voices) = 0
          or not exists (select 1 from voices vv where vv.id = any(e_voices) and vv.instrument_id = inst)
          or voice = any(e_voices))
$$;

-- La armonía: cornetas solo de 3ª voz (más trompetas, trombones y bombardinos).
update events set voice_ids = array(select v.id from voices v join instruments i on i.id = v.instrument_id where i.name = 'Corneta' and v.name like '3%')
where title ilike 'armon%' and status = 'programado' and starts_at > now() and cardinality(voice_ids) = 0;
