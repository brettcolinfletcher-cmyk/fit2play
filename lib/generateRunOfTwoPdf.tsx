import { pdf } from "@react-pdf/renderer";
import RunOfTwoPdfDocument from "@/components/athletes/RunOfTwoPdfDocument";
import RunOfTwoSquadPdf from "@/components/teams/RunOfTwoSquadPdf";
import { perthToday } from "@/lib/retestDue";
import type { RunOfTwoDay } from "@/lib/runOfTwo";
import {
  loadRunOfTwoSeries,
  loadTeamRunOfTwo,
  playersOn,
  squadAverages,
  withBodyMass,
  type SquadAverages,
} from "@/lib/runOfTwoReportData";
import type { RunOfTwoPlayer } from "@/lib/runOfTwoSquad";
import { supabase } from "@/lib/supabaseClient";

const safe = (s: string) => s.replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "") || "report";

/** e.g. "Amy_Edgar_run_between_wickets_2026-12-28.pdf" */
export function runOfTwoFileName(name: string, date: string): string {
  return `${safe(name)}_run_between_wickets_${date}.pdf`;
}

/** One player's day with its graph data and body weight. */
export async function loadRunOfTwoPlayer(athleteId: string, name: string, day: RunOfTwoDay): Promise<RunOfTwoPlayer> {
  const series = await loadRunOfTwoSeries([...new Set(day.reps.map((r) => r.sessionId))]);
  return { athleteId, name, series, day: withBodyMass(day, series) };
}

/** Team name and that day's squad averages. Optional: a failure leaves them off the report. */
async function squadFor(athleteId: string, date: string): Promise<{ teamName: string | null; squad: SquadAverages | null }> {
  try {
    const { data } = await supabase.from("athlete_teams").select("team_id").eq("athlete_id", athleteId).limit(1).maybeSingle();
    if (!data?.team_id) return { teamName: null, squad: null };
    const team = await loadTeamRunOfTwo(String(data.team_id));
    return { teamName: team.team.name, squad: squadAverages(playersOn(team, date)) };
  } catch (e) {
    console.warn("Squad averages skipped:", e);
    return { teamName: null, squad: null };
  }
}

export async function generateRunOfTwoPdfBlob(input: {
  player: RunOfTwoPlayer;
  comment: string;
  clinicalNote: string | null;
  /** Pass when already known (squad page); otherwise looked up. */
  team?: { teamName: string | null; squad: SquadAverages | null };
}): Promise<Blob> {
  const team = input.team ?? (await squadFor(input.player.athleteId, input.player.day.date));
  return pdf(
    <RunOfTwoPdfDocument
      player={input.player}
      teamName={team.teamName}
      squad={team.squad}
      comment={input.comment.trim() || null}
      clinicalNote={input.clinicalNote?.trim() || null}
      generated={perthToday()}
    />
  ).toBlob();
}

export async function generateSquadRunOfTwoPdfBlob(input: {
  teamName: string;
  dateLabel: string;
  players: RunOfTwoPlayer[];
  total: boolean;
  comment: string;
}): Promise<Blob> {
  return pdf(
    <RunOfTwoSquadPdf {...input} comment={input.comment.trim() || null} generated={perthToday()} />
  ).toBlob();
}
