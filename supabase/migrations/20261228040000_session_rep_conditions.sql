-- Run of 2 (cricket): staff choice of kit per rep, { "<rep_index>": "no_pads" | "pads" | "exclude" }.
-- Null = use the automatic rule in lib/runOfTwo.ts (first two without pads, last two with).
-- Only written from the athlete page; the 1080 sync never touches it.
alter table public.sessions add column if not exists rep_conditions jsonb;
