-- The app logs "Compare test days" exports as date_comparison, which this check
-- never allowed, so none of them were recorded. Adds the run between wickets report too.
alter table public.pdf_reports drop constraint if exists pdf_reports_mode_check;
alter table public.pdf_reports add constraint pdf_reports_mode_check
  check (mode = any (array['trends', 'best', 'specific_dates', 'date_comparison', 'run_of_two']));
