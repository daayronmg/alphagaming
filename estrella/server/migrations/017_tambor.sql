-- En la banda se le llama «tambor»: el instrumento «Caja» pasa a llamarse «Tambor» (mismo instrumento, mismos datos).
update instruments set name = 'Tambor' where name = 'Caja' and not exists (select 1 from instruments where name = 'Tambor');
update parts set label = regexp_replace(label, '^Caja', 'Tambor') where label like 'Caja%';
update scores set label = regexp_replace(label, '^Caja', 'Tambor') where label like 'Caja%';
