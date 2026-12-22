-- Salidas: actuaciones contratadas o en negociación (procesiones, conciertos…). Solo las ve la dirección.
create table if not exists salidas (
  id uuid primary key default gen_random_uuid(),
  cofradia text not null,
  acto text,
  fecha date,
  hora text,
  duracion text,
  lugar text,
  recorrido text,
  titulares text,
  repertorio text,
  importe numeric(10,2),
  cobrado numeric(10,2) not null default 0,
  estado text not null default 'propuesta' check (estado in ('propuesta', 'negociando', 'confirmada', 'realizada', 'cancelada')),
  desplazamiento text,
  contacto_nombre text,
  contacto_tel text,
  contacto_email text,
  notas text,
  solicitud_id uuid references solicitudes(id) on delete set null,
  event_id uuid references events(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists salidas_fecha on salidas (fecha);
alter table salidas enable row level security;
