-- El «solo de Cachorro» (subido como «IMG 4318», privado y como 3ª voz) pasa a ser de toda la banda
-- y de la Corneta 1ª voz, que es para quien es. Solo toca esa marcha concreta.
do $$
declare
  m uuid := '9a5af8c7-553e-492f-8aea-95d950d15c99';
  v int;
begin
  if not exists (select 1 from marchas where id = m) then return; end if;
  select id into v from voices where instrument_id = 1 and name = '1ª voz';
  update marchas set title = 'Cachorro (solo)', owner_id = null, updated_at = now() where id = m and title = 'IMG 4318';
  if v is not null then
    update parts set voice_id = v, label = 'Corneta 1ª voz' where marcha_id = m and instrument_id = 1;
    update scores set voice_id = v, label = 'Corneta 1ª voz' where marcha_id = m and instrument_id = 1;
  end if;
end $$;
