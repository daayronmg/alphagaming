-- Local de ensayo: Casa Hermandad de Crucifixión (calle Los Negros, junto a la Parroquia del Buen Pastor, Málaga).
insert into settings(key, value)
values ('lugar_ensayo', '{"lat":36.72650,"lng":-4.41855,"radius":150,"name":"Casa Hermandad de Crucifixión"}'::jsonb)
on conflict (key) do update set value = excluded.value;
