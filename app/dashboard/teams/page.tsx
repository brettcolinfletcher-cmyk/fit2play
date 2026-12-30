"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardNav from "@/components/DashboardNav";
import { useRequireDashboardStaff } from "@/lib/useRequireDashboardStaff";
import { supabase } from "@/lib/supabaseClient";
import { LEVELS, levelLabel } from "@/lib/athleteLevels";
import { fetchAllRows } from "@/lib/fetchAllRows";
import TeamReportModal from "@/components/teams/TeamReportModal";

type Team = {
  id: string;
  name: string;
  sport: string | null;
  created_at: string;
  protocol_id: string | null;
  level: string | null;
  retest_interval_weeks: number | null;
};

const RETEST_WEEK_OPTIONS = [4, 6, 8, 10, 12, 13, 16, 26];

type ProtocolLite = { id: string; name: string };

type ExternalLink = { team_id: string; source: "hawkins" | "1080"; external_name: string | null };
const SOURCE_LABEL: Record<ExternalLink["source"], string> = { hawkins: "Hawkins", "1080": "1080" };

type AthleteLite = {
  id: string;
  first_name: string | null;
  last_name: string | null;
};

type AthleteTeamRow = {
  team_id: string;
  athlete_id: string;
  athletes: AthleteLite | AthleteLite[] | null;
};

function athleteName(a: AthleteLite): string {
  const n = `${a.first_name ?? ""} ${a.last_name ?? ""}`.trim();
  return n || "Athlete";
}

function normalizeAthleteJoin(
  athletes: AthleteTeamRow["athletes"]
): AthleteLite | null {
  if (!athletes) return null;
  return Array.isArray(athletes) ? athletes[0] ?? null : athletes;
}

export default function TeamsPage() {
  const staffOk = useRequireDashboardStaff();
  const [teams, setTeams] = useState<Team[]>([]);
  const [athleteTeams, setAthleteTeams] = useState<AthleteTeamRow[]>([]);
  const [allAthletes, setAllAthletes] = useState<AthleteLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [teamName, setTeamName] = useState("");
  const [teamSport, setTeamSport] = useState("");
  const [teamProtocolId, setTeamProtocolId] = useState<string>("");
  const [teamLevel, setTeamLevel] = useState<string>("");
  const [teamRetestWeeks, setTeamRetestWeeks] = useState<string>("");
  const [protocols, setProtocols] = useState<ProtocolLite[]>([]);
  const [selectedAthleteIds, setSelectedAthleteIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reportTeam, setReportTeam] = useState<Team | null>(null);
  const [links, setLinks] = useState<ExternalLink[]>([]);
  /** Athletes with a run of 2 test: their teams get the run between wickets report. */
  const [runOfTwoAthletes, setRunOfTwoAthletes] = useState<Set<string>>(() => new Set());
  const [mergeFromId, setMergeFromId] = useState<string | null>(null);
  const [mergeIntoId, setMergeIntoId] = useState("");
  const [merging, setMerging] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [tRes, atRes, aRes, pRes, lRes] = await Promise.all([
      supabase.from("teams").select("id, name, sport, created_at, protocol_id, level, retest_interval_weeks").order("name"),
      supabase
        .from("athlete_teams")
        .select("team_id, athlete_id, athletes(id, first_name, last_name)"),
      supabase.from("athletes").select("id, first_name, last_name").neq("status", "archived").order("last_name"),
      supabase.from("test_protocols").select("id, name").order("sort_order"),
      supabase.from("team_external_ids").select("team_id, source, external_name"),
    ]);
    if (tRes.error) {
      setError(tRes.error.message);
      setLoading(false);
      return;
    }
    if (atRes.error) {
      setError(atRes.error.message);
      setLoading(false);
      return;
    }
    if (aRes.error) {
      setError(aRes.error.message);
      setLoading(false);
      return;
    }
    setTeams((tRes.data ?? []) as Team[]);
    setAthleteTeams((atRes.data ?? []) as AthleteTeamRow[]);
    setAllAthletes((aRes.data ?? []) as AthleteLite[]);
    setProtocols((pRes.data ?? []) as ProtocolLite[]);
    setLinks((lRes.data ?? []) as ExternalLink[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!staffOk) return;
    void load();
  }, [staffOk, load]);

  useEffect(() => {
    if (!staffOk) return;
    let cancelled = false;
    void fetchAllRows<{ sessions: { athlete_id: string } | { athlete_id: string }[] | null }>((from, to) =>
      supabase.from("run_of_two_series").select("sessions(athlete_id)").order("session_id").order("rep_index").range(from, to)
    ).then(({ data }) => {
      if (cancelled) return;
      setRunOfTwoAthletes(new Set(data.flatMap((d) => d.sessions ?? []).map((x) => x.athlete_id)));
    });
    return () => {
      cancelled = true;
    };
  }, [staffOk]);

  const membersByTeamId = useMemo(() => {
    const m = new Map<string, AthleteLite[]>();
    for (const row of athleteTeams) {
      const a = normalizeAthleteJoin(row.athletes);
      if (!a) continue;
      const list = m.get(row.team_id) ?? [];
      list.push(a);
      m.set(row.team_id, list);
    }
    return m;
  }, [athleteTeams]);

  const athleteTeamAssignment = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of athleteTeams) {
      map.set(row.athlete_id, row.team_id);
    }
    return map;
  }, [athleteTeams]);

  function openNew() {
    setEditingTeam(null);
    setTeamName("");
    setTeamSport("");
    setTeamProtocolId("");
    setTeamLevel("");
    setTeamRetestWeeks("");
    setSelectedAthleteIds([]);
    setSearch("");
    setSaveError(null);
    setModalOpen(true);
  }

  function openEdit(team: Team) {
    setEditingTeam(team);
    setTeamName(team.name);
    setTeamSport(team.sport ?? "");
    setTeamProtocolId(team.protocol_id ?? "");
    setTeamLevel(team.level ?? "");
    setTeamRetestWeeks(team.retest_interval_weeks ? String(team.retest_interval_weeks) : "");
    const members = membersByTeamId.get(team.id) ?? [];
    setSelectedAthleteIds(members.map((x) => x.id));
    setSearch("");
    setSaveError(null);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditingTeam(null);
    setSaveError(null);
  }

  const pickableAthletes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const currentTeamId = editingTeam?.id ?? null;
    return allAthletes.filter((a) => {
      if (selectedAthleteIds.includes(a.id)) return false;
      const onTeam = athleteTeamAssignment.get(a.id);
      if (onTeam && onTeam !== currentTeamId) return false;
      if (!q) return true;
      return athleteName(a).toLowerCase().includes(q);
    });
  }, [allAthletes, athleteTeamAssignment, editingTeam?.id, search, selectedAthleteIds]);

  async function saveTeam() {
    const name = teamName.trim();
    if (!name) {
      setSaveError("Team name is required.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      let teamId = editingTeam?.id;
      if (teamId) {
        const { error: uErr } = await supabase
          .from("teams")
          .update({
            name,
            sport: teamSport.trim() || null,
            protocol_id: teamProtocolId || null,
            level: teamLevel || null,
            retest_interval_weeks: teamRetestWeeks ? Number(teamRetestWeeks) : null,
          })
          .eq("id", teamId);
        if (uErr) throw new Error(uErr.message);
      } else {
        const { data: inserted, error: iErr } = await supabase
          .from("teams")
          .insert({
            name,
            sport: teamSport.trim() || null,
            protocol_id: teamProtocolId || null,
            level: teamLevel || null,
            retest_interval_weeks: teamRetestWeeks ? Number(teamRetestWeeks) : null,
          })
          .select("id")
          .single();
        if (iErr || !inserted) throw new Error(iErr?.message ?? "Insert failed");
        teamId = (inserted as { id: string }).id;
      }

      const { error: dErr } = await supabase.from("athlete_teams").delete().eq("team_id", teamId);
      if (dErr) throw new Error(dErr.message);

      if (selectedAthleteIds.length > 0) {
        const { error: insErr } = await supabase.from("athlete_teams").insert(
          selectedAthleteIds.map((athlete_id) => ({ team_id: teamId, athlete_id }))
        );
        if (insErr) throw new Error(insErr.message);
      }

      closeModal();
      await load();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function mergeTeams() {
    if (!mergeFromId || !mergeIntoId) return;
    setMerging(true);
    const { error } = await supabase.rpc("merge_teams", { p_keep: mergeIntoId, p_drop: mergeFromId });
    setMerging(false);
    if (error) {
      setError(error.message);
      return;
    }
    setMergeFromId(null);
    setMergeIntoId("");
    await load();
  }

  async function deleteTeam(id: string) {
    const { error } = await supabase.from("teams").delete().eq("id", id);
    if (error) {
      setError(error.message);
      return;
    }
    setDeleteConfirmId(null);
    await load();
  }

  if (!staffOk) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f8fafc] text-slate-900 athlete-frosted" data-theme="light">
        <p className="text-xs text-slate-400">Checking access…</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f8fafc] text-slate-900 athlete-frosted" data-theme="light">
      <DashboardNav lightTheme />
      <section className="mx-auto max-w-4xl px-4 pt-8 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">TEAMS</h1>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/dashboard/teams/comparison"
              className="rounded-full border border-lime-400/50 px-4 py-2 text-xs font-medium text-lime-300 hover:bg-lime-400/10"
            >
              Squad comparison report
            </a>
            <button
              type="button"
              onClick={openNew}
              className="rounded-full bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-110"
            >
              + New team
            </button>
          </div>
        </div>

        {error ? (
          <p className="mt-4 text-sm text-rose-400">{error}</p>
        ) : null}

        <div className="mt-8 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : teams.length === 0 ? (
            <p className="text-sm text-slate-500">No teams yet. Create one to assign athletes.</p>
          ) : (
            teams.map((team) => {
              const members = membersByTeamId.get(team.id) ?? [];
              const preview = members.slice(0, 2).map(athleteName).join(" · ");
              const more = members.length > 2 ? ` · +${members.length - 2} more` : "";
              const teamLinks = links.filter((l) => l.team_id === team.id);
              return (
                <div
                  key={team.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 transition hover:border-lime-400/40 hover:bg-slate-900/70 hover:shadow-lg hover:shadow-lime-400/10"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openEdit(team)}
                        className="text-left text-lg font-semibold text-slate-100 hover:text-lime-300"
                      >
                        {team.name}
                      </button>
                      <p className="mt-2 text-xs text-slate-400">
                        <span className="font-medium text-slate-300">Athletes:</span>{" "}
                        {members.length === 0 ? (
                          "None assigned"
                        ) : (
                          <>
                            {preview}
                            {more}
                          </>
                        )}
                      </p>
                      {teamLinks.length ? (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Synced from{" "}
                          {teamLinks
                            .map((l) => `${SOURCE_LABEL[l.source]}${l.external_name && l.external_name !== team.name ? ` (${l.external_name})` : ""}`)
                            .join(", ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {team.protocol_id ? (
                        <span className="rounded-full border border-lime-400/40 bg-lime-400/10 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-lime-300">
                          {protocols.find((p) => p.id === team.protocol_id)?.name ?? "Protocol"}
                        </span>
                      ) : null}
                      <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
                        Retest {team.retest_interval_weeks ?? 12} wk
                      </span>
                      {team.level ? (
                        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
                          {levelLabel(team.level)}
                        </span>
                      ) : null}
                      <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
                        {team.sport?.trim() || "Sport —"}
                      </span>
                      {members.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setReportTeam(team)}
                          className="rounded-lg border border-lime-400/50 px-2.5 py-1 text-xs font-medium text-lime-300 hover:bg-lime-400/10"
                        >
                          Team report
                        </button>
                      ) : null}
                      {members.length > 0 ? (
                        <a
                          href={`/dashboard/teams/${team.id}/gps`}
                          className="rounded-lg border border-lime-400/50 px-2.5 py-1 text-xs font-medium text-lime-300 hover:bg-lime-400/10"
                        >
                          GPS report
                        </a>
                      ) : null}
                      {members.some((m) => runOfTwoAthletes.has(m.id)) ? (
                        <a
                          href={`/dashboard/teams/${team.id}/run-of-two`}
                          className="rounded-lg border border-lime-400/50 px-2.5 py-1 text-xs font-medium text-lime-300 hover:bg-lime-400/10"
                        >
                          Run between wickets
                        </a>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openEdit(team)}
                        className="text-xs text-lime-300 hover:underline"
                      >
                        Edit
                      </button>
                      {deleteConfirmId === team.id ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-rose-300">
                            {teamLinks.length ? "Delete? It comes back on the next sync. Merge it instead." : "Delete?"}
                          </span>
                          <button
                            type="button"
                            onClick={() => void deleteTeam(team.id)}
                            className="rounded border border-rose-500/50 px-2 py-1 text-xs text-rose-200"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(null)}
                            className="text-xs text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <>
                          {teams.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => { setMergeFromId(team.id); setMergeIntoId(""); }}
                              className="text-xs text-slate-400 hover:text-lime-300"
                            >
                              Merge
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(team.id)}
                            className="text-xs text-slate-500 hover:text-rose-400"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {mergeFromId === team.id ? (
                    <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                        <span>Merge {team.name} into</span>
                        <select
                          value={mergeIntoId}
                          onChange={(e) => setMergeIntoId(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                        >
                          <option value="">Pick a team…</option>
                          {teams.filter((t) => t.id !== team.id).map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!mergeIntoId || merging}
                          onClick={() => void mergeTeams()}
                          className="rounded-lg border border-lime-400/50 px-2.5 py-1 font-medium text-lime-300 hover:bg-lime-400/10 disabled:opacity-40"
                        >
                          {merging ? "Merging…" : "Merge"}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setMergeFromId(null); setMergeIntoId(""); }}
                          className="text-slate-400 hover:text-slate-200"
                        >
                          Cancel
                        </button>
                      </div>
                      <p className="mt-2 text-[11px] text-slate-500">
                        Moves its athletes, bookings, invoices, GPS hires and sync links into the chosen team, then removes {team.name}.
                        The chosen team keeps its own name and settings. This can&apos;t be undone.
                      </p>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
          >
            <h2 className="text-base font-semibold text-slate-100">
              {editingTeam ? "Edit team" : "New team"}
            </h2>
            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400">Team name</label>
                <input
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">Sport</label>
                <input
                  value={teamSport}
                  onChange={(e) => setTeamSport(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">Level</label>
                <select
                  value={teamLevel}
                  onChange={(e) => setTeamLevel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                >
                  <option value="">Not set</option>
                  {LEVELS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Athletes without their own level use this for comparisons.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">Testing protocol</label>
                <select
                  value={teamProtocolId}
                  onChange={(e) => setTeamProtocolId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                >
                  <option value="">None (show all tests)</option>
                  {protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Every athlete in this team inherits it. Individual tests can be changed on the athlete&apos;s edit page.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">Retest every</label>
                <select
                  value={teamRetestWeeks}
                  onChange={(e) => setTeamRetestWeeks(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                >
                  <option value="">12 weeks (default)</option>
                  {RETEST_WEEK_OPTIONS.filter((w) => w !== 12).map((w) => (
                    <option key={w} value={w}>
                      {w} weeks{w === 13 ? " (school term)" : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Used for Needs Attention on the dashboard and the Monday retest email.
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Athletes</p>
                <input
                  placeholder="Search athletes…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
                />
                <div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/80 p-2">
                  {pickableAthletes.length === 0 ? (
                    <p className="text-xs text-slate-500">No matching athletes to add.</p>
                  ) : (
                    pickableAthletes.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setSelectedAthleteIds((prev) => [...prev, a.id])}
                        className="mb-1 flex w-full rounded px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                      >
                        {athleteName(a)}
                      </button>
                    ))
                  )}
                </div>
                <p className="mt-3 text-xs text-slate-500">Currently assigned:</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {selectedAthleteIds.length === 0 ? (
                    <span className="text-xs text-slate-600">None</span>
                  ) : (
                    selectedAthleteIds.map((id) => {
                      const a = allAthletes.find((x) => x.id === id);
                      if (!a) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 rounded-full border border-lime-500/40 bg-lime-500/10 px-2 py-1 text-xs text-lime-200"
                        >
                          {athleteName(a)}
                          <button
                            type="button"
                            aria-label={`Remove ${athleteName(a)}`}
                            onClick={() =>
                              setSelectedAthleteIds((prev) => prev.filter((x) => x !== id))
                            }
                            className="text-lime-400 hover:text-rose-300"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>
              </div>
              {saveError ? <p className="text-xs text-rose-400">{saveError}</p> : null}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveTeam()}
                disabled={saving}
                className="rounded-lg border border-lime-500/50 bg-lime-500/15 px-4 py-2 text-xs font-medium text-lime-200 hover:bg-lime-500/25 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {reportTeam ? (
        <TeamReportModal
          teamId={reportTeam.id}
          teamName={reportTeam.name}
          onClose={() => setReportTeam(null)}
        />
      ) : null}
    </main>
  );
}
