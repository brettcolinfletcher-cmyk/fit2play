-- True when staff moved a session to a different athlete because the wrong player
-- was picked on the device. The 1080 sync then keeps our athlete, not 1080's.
alter table public.sessions add column if not exists athlete_locked boolean not null default false;
