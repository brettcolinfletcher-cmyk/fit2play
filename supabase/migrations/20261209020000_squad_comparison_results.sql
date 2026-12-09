-- Squad comparison report: every active athlete's result per test per day.
-- Same metric definitions as team_test_results() / athlete_cohort_ranks():
-- change all three together. Returned as one jsonb array so the API's
-- 1000-row cap can't cut it short. Staff only. Demo athletes left out.
create or replace function public.squad_comparison_results()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or exists (select 1 from profiles where id = auth.uid() and role = 'staff')) then
    return '[]'::jsonb;
  end if;

  return (
    with sess as materialized (
      select s.id, s.athlete_id, (s.session_date at time zone 'Australia/Perth')::date d,
        s.source, s.test_type, coalesce(s.test_sub_type, '') sub
      from sessions s join athletes a on a.id = s.athlete_id
      where coalesce(a.status, 'active') <> 'archived'
        and not (coalesce(a.tags, '{}'::text[]) && array['demo'])
        and (s.source = '1080' or s.test_type in ('force_plate_cmj', 'force_plate_isometric'))
    ),
    m as materialized (
      select s.id sid, s.athlete_id, s.d, s.source, s.test_type, s.sub, m.rep_index, m.side, m.key, m.value::numeric v
      from sess s join metrics m on m.session_id = s.id
      where m.value is not null
        and m.key in ('total_distance', 'decel_max', 'total_time', 'top_speed', 'accel_max',
                      'cod_0_5m_time', 'fp_jump_height', 'peak_force')
    ),
    rep_ev as (
      select sid, rep_index, sub,
        max(v) filter (where key = 'total_distance') dist,
        max(v) filter (where key = 'decel_max') decel,
        max(v) filter (where key = 'total_time') t
      from m where source = '1080' group by 1, 2, 3
    ),
    rep_kind as (
      select sid, rep_index,
        case
          when coalesce(dist, 0) >= 25 then 'sprint'
          when sub ~* '5-1?0-5' then 'cod'
          when sub ~* '(linear|running)' and sub !~* 'resist'
               and dist between 3 and 15 and coalesce(decel, 0) >= 4 and t between 1.2 and 4 then 'cod'
          when sub ~* '(linear|running|40)' and sub !~* 'resist' then 'sprint'
        end kind
      from rep_ev
    ),
    tagged as (
      select m.athlete_id, m.d, m.side, m.v,
        case
          when m.source = '1080' and m.key = 'top_speed' and rk.kind = 'sprint' then 'max_speed'
          when m.source = '1080' and m.key = 'accel_max' and rk.kind = 'sprint' then 'acceleration'
          when m.source = '1080' and m.key = 'decel_max' and rk.kind = 'cod' then 'deceleration'
          when m.source = '1080' and m.key = 'cod_0_5m_time' and rk.kind = 'cod' then 'cod'
          when m.test_type = 'force_plate_cmj' and m.key = 'fp_jump_height' and m.sub !~* '(left|right|single|plyo)' then 'jump_height'
          when m.test_type = 'force_plate_isometric' and m.key = 'peak_force' and m.sub ~* '(adduct|squeeze)' then 'adductor'
        end metric
      from m left join rep_kind rk on rk.sid = m.sid and rk.rep_index is not distinct from m.rep_index
    ),
    per_side as (
      select athlete_id, metric, d, side,
        case when metric = 'cod' then min(v) else max(v) end sv,
        bool_or(side is not null) over (partition by athlete_id, metric, d) has_sides
      from tagged where metric is not null
      group by 1, 2, 3, 4
    ),
    per_day as (
      select athlete_id, metric, d,
        case metric when 'max_speed' then max(sv) * 3.6 when 'jump_height' then max(sv) * 100 else max(sv) end v
      from per_side
      -- COD: leg-tagged times win over untagged ones on the same day.
      where not (metric = 'cod' and side is null and has_sides)
      group by 1, 2, 3
    )
    select coalesce(jsonb_agg(jsonb_build_object('a', athlete_id, 'm', metric, 'd', d, 'v', round(v, 4)) order by athlete_id, metric, d), '[]'::jsonb)
    from per_day
  );
end;
$function$;

revoke execute on function public.squad_comparison_results() from public, anon;
grant execute on function public.squad_comparison_results() to authenticated, service_role;
