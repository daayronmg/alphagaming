-- Avisos en el móvil (notificaciones push de la app instalada): una suscripción por dispositivo.
create table if not exists push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on push_subscriptions(user_id);
