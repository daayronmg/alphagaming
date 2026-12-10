-- Rebeca Portillo quedó marcada «presente» a mano la noche anterior al ensayo general (por error): se deja pendiente.
update attendance a set status = 'pendiente', minutes_late = null
from users u, events e
where u.id = a.user_id and e.id = a.event_id
  and u.name = 'Rebeca Portillo' and e.title = 'Ensayo general'
  and a.method = 'manual' and a.status = 'presente'
  and a.recorded_at < e.starts_at - interval '12 hours';
