-- Run of 2 (cricket): position and cable pull through each run, for the graphs.
-- Kept out of sprint_time_series on purpose: refresh_sprint_splits() and the
-- sprint charts read every row in there as a sprint.
create table if not exists public.run_of_two_series (
  session_id uuid not null references public.sessions(id) on delete cascade,
  rep_index integer not null,
  -- [{ toward: bool, t: [s], d: [m], f: [N] }], one entry per length, 50 samples a second
  legs jsonb not null,
  mass_kg numeric,
  primary key (session_id, rep_index)
);

alter table public.run_of_two_series enable row level security;
revoke all on public.run_of_two_series from anon, authenticated;
grant select on public.run_of_two_series to authenticated;
grant all on public.run_of_two_series to service_role;

create policy "staff read run_of_two_series" on public.run_of_two_series
  for select to authenticated using (
    exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'staff')
  );
