import { fetchAllRows } from "@/lib/fetchAllRows";
import { runOfTwoDays, type RepConditions, type RunOfTwoDay } from "@/lib/runOfTwo";
import { squadColumn, ro2Metric, RO2_HEADLINES, KITS, type RunOfTwoPlayer, type RunOfTwoSeriesRow } from "@/lib/runOfTwoSquad";
import type { Kit } from "@/lib/runOfTwo";
import { supabase } from "@/lib/supabaseClient";

/** Loads what the run between wickets reports need. Throws on a failed query. */

export type RunOfTwoTeamAthlete = { id: string; name: string; days: RunOfTwoDay[]; series: RunOfTwoSeriesRow[] };
export type RunOfTwoTeamData = { team: { id: string; name: string }; athletes: RunOfTwoTeamAthlete[] };

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export async function loadRunOfTwoSeries(sessionIds: string[]): Promise<RunOfTwoSeriesRow[]> {
  const out: RunOfTwoSeriesRow[] = [];
  for (const ids of chunks(sessionIds, 20)) {
    const { data, error } = await supabase
      .from("run_of_two_series")
      .select("session_id, rep_index, legs, mass_kg")
      .in("session_id", ids);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as RunOfTwoSeriesRow[]));
  }
  return out;
}

/** Runs saved before body weight was stored with the results still have it on their graph. */
export function withBodyMass(day: RunOfTwoDay, series: RunOfTwoSeriesRow[]): RunOfTwoDay {
  if (day.massKg) return day;
  const ids = new Set(day.reps.map((r) => r.sessionId));
  const kg = Number(series.find((s) => ids.has(s.session_id) && Number(s.mass_kg) > 0)?.mass_kg);
  return kg > 0 ? { ...day, massKg: kg } : day;
}

export async function loadTeamRunOfTwo(teamId: string): Promise<RunOfTwoTeamData> {
  const { data: team, error: tErr } = await supabase.from("teams").select("id, name").eq("id", teamId).maybeSingle();
  if (tErr || !team) throw new Error(tErr?.message ?? "Team not found");

  const { data: links, error: lErr } = await supabase
    .from("athlete_teams")
    .select("athletes(id, first_name, last_name, status)")
    .eq("team_id", teamId);
  if (lErr) throw new Error(lErr.message);
  type A = { id: string; first_name: string | null; last_name: string | null; status: string | null };
  const people = ((links ?? []) as unknown as { athletes: A | A[] | null }[])
    .map((l) => (Array.isArray(l.athletes) ? l.athletes[0] : l.athletes))
    .filter((a): a is A => !!a && a.status !== "archived");

  type S = { id: string; athlete_id: string; session_date: string | null; rep_conditions: RepConditions | null };
  const sessions: S[] = [];
  for (const ids of chunks(people.map((a) => a.id), 100)) {
    const { data, error } = await fetchAllRows<S>((from, to) =>
      supabase
        .from("sessions")
        .select("id, athlete_id, session_date, rep_conditions")
        .in("athlete_id", ids)
        .eq("source", "1080")
        .order("id")
        .range(from, to)
    );
    if (error) throw new Error(error.message);
    sessions.push(...data);
  }

  type M = { session_id: string; key: string; value: number | null; rep_index: number | null; side: string | null };
  const metrics = new Map<string, M[]>();
  for (const ids of chunks(sessions.map((s) => s.id), 100)) {
    const { data, error } = await fetchAllRows<M>((from, to) =>
      supabase
        .from("metrics")
        .select("session_id, key, value, rep_index, side")
        .in("session_id", ids)
        .like("key", "ro2\\_%")
        .order("id")
        .range(from, to)
    );
    if (error) throw new Error(error.message);
    for (const r of data) metrics.set(r.session_id, [...(metrics.get(r.session_id) ?? []), r]);
  }

  const ro2 = sessions.filter((s) => metrics.has(s.id));
  const series = await loadRunOfTwoSeries(ro2.map((s) => s.id));
  const athletes = people
    .map((a) => {
      const own = ro2.filter((s) => s.athlete_id === a.id);
      const ids = new Set(own.map((s) => s.id));
      const mine = series.filter((s) => ids.has(s.session_id));
      return {
        id: a.id,
        name: `${a.first_name ?? ""} ${a.last_name ?? ""}`.trim() || "Athlete",
        days: runOfTwoDays(own, metrics).map((d) => withBodyMass(d, mine)),
        series: mine,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return { team: { id: String(team.id), name: String(team.name) }, athletes };
}

/** Players tested on `date`, or each player's latest day when null. */
export function playersOn(data: RunOfTwoTeamData, date: string | null): RunOfTwoPlayer[] {
  return data.athletes.flatMap((a) => {
    const day = date ? a.days.find((d) => d.date === date) : a.days[0];
    return day ? [{ athleteId: a.id, name: a.name, day, series: a.series }] : [];
  });
}

/** Squad averages for the headline numbers. Null with fewer than five players: too few to compare against. */
export type SquadAverages = Record<string, Record<Kit, number | null>>;

export function squadAverages(players: RunOfTwoPlayer[]): SquadAverages | null {
  if (players.length < 5) return null;
  return Object.fromEntries(
    RO2_HEADLINES.map((h) => [
      h.key,
      Object.fromEntries(KITS.map((k) => [k, squadColumn(players, ro2Metric(h.key), k).average])) as Record<Kit, number | null>,
    ])
  );
}
