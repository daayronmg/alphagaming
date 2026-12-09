-- Solicitudes que llegan desde la web pública (sin cuenta): contratar una actuación o entrar en la banda.
-- Solo las ve la dirección desde la aplicación.
create table if not exists solicitudes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('actuacion', 'ingreso')),
  name text not null,
  phone text,
  email text,
  data jsonb not null default '{}'::jsonb,
  message text,
  status text not null default 'nueva' check (status in ('nueva', 'en_curso', 'cerrada')),
  note text,
  handled_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists solicitudes_created on solicitudes (created_at desc);
alter table solicitudes enable row level security;
