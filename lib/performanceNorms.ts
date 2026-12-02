import type { SupabaseClient } from "@supabase/supabase-js";
import { computePerformanceSummary, METRIC_REGISTRY } from "@/lib/performanceSummary";
import { fetchMetricsForSessions } from "@/lib/fetchAllRows";
import type { ReportMetricRow, ReportSessionRow } from "@/lib/reportCore";

/**
 * Group norms: for every sport + sex + age group (e.g. Soccer · Male · U13),
 * the mean and SD of each athlete's latest result on every performance-summary
 * metric. Values come from computePerformanceSummary, so the norm is built from
 * exactly the numbers the summary cards show.
 *
 * Each group gets a target profile with method = 'norm'; its athletes are put
 * on it (unless they have a fixed-target profile picked by hand). Scoring
 * against a norm is in scoreValue (lib/performanceSummary).
 *
 * Groups come from squads: age group from the team name ("U13", "U15's"), sex
 * from the team name (Male / Boys, Female / Girls) or else the athlete, sport
 * from the team. Server-only (service-role client).
 */

/** Fewer results than this and a metric isn't normed (falls back to the fixed default). */
export const NORM_MIN_N = 5;

const PAGE = 1000;
const ATHLETE_CHUNK = 100;

export function ageGroupFromName(name: string): string | null {
  // "U13", "U15's", "U-16", "Under 13's"
  const m = name.match(/\b(?:U|under)\s?-?(\d{1,2})(?!\d)/i);
  return m ? `U${Number(m[1])}` : null;
}

export function sexFromName(name: string): "male" | "female" | null {
  if (/\b(female|girls|women)\b/i.test(name)) return "female";
  if (/\b(male|boys|men)\b/i.test(name)) return "male";
  return null;
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

type Group = {
  key: string;
  sport: string;
  sex: "male" | "female";
  ageGroup: string;
  athleteIds: string[];
};

export type NormGroupResult = {
  profile: string;
  athletes: number;
  metricsNormed: number;
};

function meanSd(values: number[]): { mean: number; sd: number } {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1);
  return { mean, sd: Math.sqrt(variance) };
}

export async function recomputeGroupNorms(supabase: SupabaseClient): Promise<NormGroupResult[]> {
  const [teamsRes, membersRes, athletesRes, profilesRes] = await Promise.all([
    supabase.from("teams").select("id, name, sport"),
    supabase.from("athlete_teams").select("athlete_id, team_id, joined_at").order("joined_at", { ascending: true }),
    supabase.from("athletes").select("id, sex, status, target_profile_id"),
    supabase.from("performance_target_profiles").select("id, sport, gender, age_group, method"),
  ]);
  for (const r of [teamsRes, membersRes, athletesRes, profilesRes]) {
    if (r.error) throw new Error(r.error.message);
  }

  type Team = { id: string; name: string; sport: string | null };
  type Athlete = { id: string; sex: string | null; status: string | null; target_profile_id: string | null };
  type Profile = { id: string; sport: string | null; gender: string | null; age_group: string | null; method: string };
  const teams = new Map((teamsRes.data as Team[]).map((t) => [t.id, t]));
  const athletes = new Map((athletesRes.data as Athlete[]).map((a) => [a.id, a]));
  const profiles = profilesRes.data as Profile[];
  const normProfileIds = new Set(profiles.filter((p) => p.method === "norm").map((p) => p.id));

  // Athlete -> group: their first squad (by join date) with a sport and an age group.
  const groups = new Map<string, Group>();
  const placed = new Set<string>();
  for (const m of membersRes.data as { athlete_id: string; team_id: string }[]) {
    if (placed.has(m.athlete_id)) continue;
    const team = teams.get(m.team_id);
    const athlete = athletes.get(m.athlete_id);
    if (!team || !athlete || athlete.status === "archived") continue;
    const sport = team.sport?.trim();
    const ageGroup = ageGroupFromName(team.name);
    const sex = sexFromName(team.name) ?? (athlete.sex === "male" || athlete.sex === "female" ? athlete.sex : null);
    if (!sport || !ageGroup || !sex) continue;
    const key = `${sport.toLowerCase()}|${sex}|${ageGroup}`;
    const g = groups.get(key) ?? { key, sport: titleCase(sport.toLowerCase()), sex, ageGroup, athleteIds: [] };
    g.athleteIds.push(m.athlete_id);
    groups.set(key, g);
    placed.add(m.athlete_id);
  }
  if (groups.size === 0) return [];

  // Sessions and metrics for every grouped athlete.
  const allIds = [...placed];
  const sessions: (ReportSessionRow & { athlete_id: string })[] = [];
  for (let i = 0; i < allIds.length; i += ATHLETE_CHUNK) {
    const chunk = allIds.slice(i, i + ATHLETE_CHUNK);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("sessions")
        .select("id, athlete_id, session_date, test_type, test_sub_type, exercise_names, source, lr_starting_leg, lr_side_swap")
        .in("athlete_id", chunk)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      sessions.push(...((data ?? []) as (ReportSessionRow & { athlete_id: string })[]));
      if (!data || data.length < PAGE) break;
    }
  }
  const { data: mrows, error: mErr } = await fetchMetricsForSessions<ReportMetricRow & { session_id: string }>(
    supabase,
    sessions.map((s) => s.id),
    "session_id, key, value, rep_index, side"
  );
  if (mErr) throw new Error(mErr.message);
  const metricsBySession = new Map<string, ReportMetricRow[]>();
  for (const r of mrows) {
    const list = metricsBySession.get(r.session_id) ?? [];
    list.push(r);
    metricsBySession.set(r.session_id, list);
  }
  const sessionsByAthlete = new Map<string, ReportSessionRow[]>();
  for (const s of sessions) {
    const list = sessionsByAthlete.get(s.athlete_id) ?? [];
    list.push(s);
    sessionsByAthlete.set(s.athlete_id, list);
  }

  const results: NormGroupResult[] = [];
  for (const g of groups.values()) {
    // Each athlete's latest value per metric, as the summary cards show it.
    const values = new Map<string, number[]>();
    for (const athleteId of g.athleteIds) {
      const own = sessionsByAthlete.get(athleteId) ?? [];
      if (own.length === 0) continue;
      const ownMetrics = new Map(own.map((s) => [s.id, metricsBySession.get(s.id) ?? []] as const));
      // Some metrics show on two cards (e.g. COD max accel on Accel and COD): count each once.
      const seen = new Set<string>();
      for (const cat of computePerformanceSummary(own, ownMetrics)) {
        for (const m of cat.metrics) {
          if (m.value == null || !Number.isFinite(m.value) || seen.has(m.id)) continue;
          seen.add(m.id);
          const list = values.get(m.id) ?? [];
          list.push(m.value);
          values.set(m.id, list);
        }
      }
    }

    // Profile for the group (created on first run).
    let profile = profiles.find(
      (p) =>
        p.method === "norm" &&
        (p.sport ?? "").toLowerCase() === g.sport.toLowerCase() &&
        p.gender === g.sex &&
        p.age_group === g.ageGroup
    );
    const name = `${g.sport} · ${g.sex === "male" ? "Male" : "Female"} · ${g.ageGroup}`;
    if (!profile) {
      const { data, error } = await supabase
        .from("performance_target_profiles")
        .insert({ name, sport: g.sport, gender: g.sex, age_group: g.ageGroup, method: "norm", is_default: false })
        .select("id, sport, gender, age_group, method")
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not create norm profile");
      profile = data as Profile;
      profiles.push(profile);
      normProfileIds.add(profile.id);
    }

    const rows = METRIC_REGISTRY.flatMap((def) => {
      const v = values.get(def.id) ?? [];
      if (v.length < NORM_MIN_N) return [];
      const { mean, sd } = meanSd(v);
      if (!Number.isFinite(sd) || sd <= 0) return [];
      return [
        {
          profile_id: profile!.id,
          metric_id: def.id,
          target: Number(mean.toFixed(def.decimals + 1)),
          direction: def.direction,
          unit: def.unit,
          mean,
          sd,
          n: v.length,
          updated_at: new Date().toISOString(),
        },
      ];
    });

    // Replace the group's norms with the fresh set.
    const { error: dErr } = await supabase.from("performance_targets").delete().eq("profile_id", profile.id);
    if (dErr) throw new Error(dErr.message);
    if (rows.length > 0) {
      const { error: iErr } = await supabase.from("performance_targets").insert(rows);
      if (iErr) throw new Error(iErr.message);
    }

    // Put the group's athletes on it, unless a fixed-target profile was picked by hand.
    const assign = g.athleteIds.filter((id) => {
      const current = athletes.get(id)?.target_profile_id ?? null;
      return current == null || (normProfileIds.has(current) && current !== profile!.id);
    });
    if (assign.length > 0) {
      const { error: aErr } = await supabase.from("athletes").update({ target_profile_id: profile.id }).in("id", assign);
      if (aErr) throw new Error(aErr.message);
    }

    results.push({ profile: name, athletes: g.athleteIds.length, metricsNormed: rows.length });
  }
  return results;
}
