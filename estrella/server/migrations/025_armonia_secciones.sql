-- Los ensayos de armonía son solo para cornetas, trompetas, trombones y bombardinos (no percusión).
update events set section_ids = array(select id from sections where name in ('Cornetas','Trompetas','Trombones','Bombardinos') order by id)
where title ilike 'armon%' and status = 'programado' and starts_at > now() and cardinality(section_ids) = 0;
