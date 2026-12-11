-- Dayron (dirección) aparece en la app como «Redes»: se le añade el permiso del equipo de redes.
-- Sigue siendo dirección, con acceso a todo.
update users set permissions = array_append(permissions, 'redes.inscripciones')
where role = 'director' and name = 'Dayron Martín' and not ('redes.inscripciones' = any(permissions));
