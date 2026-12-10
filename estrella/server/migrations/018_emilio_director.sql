-- Emilio entra ya con su cuenta de correo («Emilio García Caparrós»): esa cuenta pasa a ser de dirección.
-- (La cuenta de dirección antigua «Emilio García» quedó dada de baja; se deja tal cual.)
update users set role = 'director' where id = '75c0a075-fe91-4b4e-9675-0c958f824dbd' and status = 'active';
