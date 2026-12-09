"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import DashboardNav from "@/components/DashboardNav";
import SquadComparisonPreview from "@/components/teams/SquadComparisonPreview";
import type { SquadHeader } from "@/components/teams/squadComparisonTheme";
import { Seg } from "@/components/teamGps/ui";
import { LEVELS } from "@/lib/athleteLevels";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { perthToday } from "@/lib/retestDue";
import {
  ageOrder,
  buildProfiles,
  buildSquadReport,
  dateRangeLabel,
  GROUP_BY_OPTIONS,
  NO_FILTERS,
  type GroupBy,
  type RawAthlete,
  type RawTeam,
  type SquadAthlete,
  type SquadFilters,
  type SquadResult,
  type SquadTeam,
} from "@/lib/squadComparison";
import { supabase } from "@/lib/supabaseClient";
import { TEAM_METRICS, type TeamMetricKey } from "@/lib/teamReport";
import { useRequireDashboardStaff } from "@/lib/useRequireDashboardStaff";

type Data = { teams: SquadTeam[]; athletes: SquadAthlete[]; results: SquadResult[] };

async function loadData(): Promise<Data> {
  const [teams, athletes, members, results] = await Promise.all([
    supabase.from("teams").select("id, name, sport, level").order("name"),
    fetchAllRows<RawAthlete>((from, to) =>
      supabase
        .from("athletes")
        .select("id, sex, primary_sport, level, date_of_birth")
        .neq("status", "archived")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<{ athlete_id: string; team_id: string }>((from, to) =>
      supabase
        .from("athlete_teams")
        .select("athlete_id, team_id")
        .order("joined_at", { ascending: true })
        .order("athlete_id")
        .order("team_id")
        .range(from, to)
    ),
    supabase.rpc("squad_comparison_results"),
  ]);
  for (const r of [teams, athletes, members, results]) if (r.error) throw new Error(r.error.message);
  return {
    ...buildProfiles((teams.data ?? []) as RawTeam[], athletes.data, members.data, perthToday()),
    results: (results.data ?? []) as SquadResult[],
  };
}

const uniq = (list: (string | null)[]) => [...new Set(list.filter((x): x is string => !!x))];

/** "Speed, change of direction, jump and strength testing" from the tests shown. */
function testsLabel(keys: string[]): string {
  const has = (...k: string[]) => k.some((x) => keys.includes(x));
  const parts = [
    has("max_speed", "acceleration") && "speed",
    has("cod", "deceleration") && "change of direction",
    has("jump_height") && "jump",
    has("adductor") && "strength",
  ].filter((x): x is string => !!x);
  if (!parts.length) return "Performance testing";
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]!;
  return `${text[0]!.toUpperCase()}${text.slice(1)} testing`;
}

function Chips({
  label,
  options,
  value,
  onChange,
  emptyHint = "All",
}: {
  label: string;
  options: { v: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  emptyHint?: string;
}) {
  if (!options.length) return null;
  const chip = (on: boolean) =>
    on
      ? "rounded-full border border-[#0f172a] bg-[#0f172a] px-2.5 py-1 text-xs font-medium text-white"
      : "rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 hover:text-slate-800";
  return (
    <Field label={label}>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={!value.length} onClick={() => onChange([])} className={chip(!value.length)}>
          {emptyHint}
        </button>
        {options.map((o) => {
          const on = value.includes(o.v);
          return (
            <button
              key={o.v}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o.v) : [...value, o.v])}
              className={chip(on)}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </Field>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      {children}
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-lime-500 focus:outline-none";

export default function SquadComparisonPage() {
  const staffOk = useRequireDashboardStaff();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [groupBy, setGroupBy] = useState<GroupBy>("team");
  const [filters, setFilters] = useState<SquadFilters>(NO_FILTERS);
  const [tests, setTests] = useState<string[]>([]);
  const [periodMode, setPeriodMode] = useState<"round" | "all" | "custom">("round");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pick, setPick] = useState<"latest" | "best">("latest");
  const [minN, setMinN] = useState(3);
  const [hl, setHl] = useState<{ from: string; to: string } | "none" | null>(null);
  const [club, setClub] = useState("");
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    if (!staffOk) return;
    let cancelled = false;
    loadData()
      .then((d) => !cancelled && setData(d))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not load results"));
    return () => {
      cancelled = true;
    };
  }, [staffOk]);

  // Only offer choices that have test results behind them.
  const options = useMemo(() => {
    if (!data) return null;
    const tested = new Set(data.results.map((r) => r.a));
    const athletes = data.athletes.filter((a) => tested.has(a.id));
    const teamIds = new Set(athletes.flatMap((a) => a.teamIds));
    const same = (list: string[]) => list.map((v) => ({ v, label: v }));
    const levels = uniq(athletes.map((a) => a.level));
    return {
      teams: data.teams
        .filter((t) => teamIds.has(t.id))
        .sort((a, b) => ageOrder(a.ageGroup) - ageOrder(b.ageGroup) || a.name.localeCompare(b.name))
        .map((t) => ({ v: t.id, label: t.name })),
      ages: same(uniq(athletes.map((a) => a.ageGroup)).sort((a, b) => ageOrder(a) - ageOrder(b))),
      sports: same(uniq(athletes.map((a) => a.sport)).sort()),
      levels: LEVELS.filter((l) => levels.includes(l.value)).map((l) => ({ v: l.value as string, label: l.label })),
    };
  }, [data]);

  const customOk = periodMode !== "custom" || (!!from && !!to && from <= to);
  const report = useMemo(() => {
    if (!data || !customOk) return null;
    return buildSquadReport({
      ...data,
      filters,
      groupBy,
      metrics: tests.length ? (tests as TeamMetricKey[]) : TEAM_METRICS.map((m) => m.metric),
      period: periodMode === "custom" ? { mode: "custom", from, to } : { mode: periodMode },
      pick,
      minN,
      highlight: hl,
    });
  }, [data, filters, groupBy, tests, periodMode, from, to, customOk, pick, minN, hl]);

  const autoSubtitle = report
    ? [testsLabel(report.cards.map((c) => c.metric.metric)), report.dates && dateRangeLabel(report.dates.from, report.dates.to)]
        .filter(Boolean)
        .join(" · ")
    : "";
  const autoTitle = groupBy === "team" ? "Squad averages" : "Group averages";
  const header: SquadHeader = {
    eyebrow: [club.trim(), "Performance testing"].filter(Boolean).join(" · "),
    title: title.trim() || autoTitle,
    subtitle: subtitle.trim() || autoSubtitle,
  };

  const setFilter = (k: keyof SquadFilters) => (v: string[]) => setFilters((f) => ({ ...f, [k]: v }));
  const changeGroup = (g: GroupBy) => {
    setGroupBy(g);
    setHl(null); // row keys change with the grouping
  };
  const changePeriod = (m: "round" | "all" | "custom") => {
    if (m === "custom" && report?.dates && !from && !to) {
      setFrom(report.dates.from);
      setTo(report.dates.to);
    }
    setPeriodMode(m);
  };

  async function download() {
    if (!report?.cards.length) return;
    setBusy(true);
    setPdfError(null);
    try {
      const [{ pdf }, { default: Doc }, { downloadBlob }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/components/teams/SquadComparisonPdf"),
        import("@/lib/generateAthletePdf"),
      ]);
      const logoSrc = `${window.location.origin}/fit2perform_logo_white.png`;
      const blob = await pdf(<Doc report={report} header={header} logoSrc={logoSrc} />).toBlob();
      const safe = [club, header.title].join(" ").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
      downloadBlob(blob, `${safe}_${perthToday()}.pdf`);
    } catch (e: unknown) {
      setPdfError(e instanceof Error ? e.message : "PDF generation failed");
    } finally {
      setBusy(false);
    }
  }

  if (!staffOk) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f8fafc] text-slate-900 athlete-frosted" data-theme="light">
        <p className="text-xs text-slate-400">Checking access…</p>
      </main>
    );
  }

  const rowOptions = report?.highlightOptions.map((r) => (
    <option key={r.key} value={r.key}>
      {r.label}
    </option>
  ));
  const pair = report?.highlightPair ?? null;

  return (
    <main className="min-h-screen bg-[#f8fafc] text-slate-900 athlete-frosted" data-theme="light">
      <DashboardNav lightTheme />
      <section className="mx-auto max-w-7xl px-4 pb-20 pt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/dashboard/teams" className="text-xs text-slate-500 hover:text-slate-800">
              ← Teams
            </Link>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Squad comparison report</h1>
          </div>
          <button
            type="button"
            disabled={!report?.cards.length || busy}
            onClick={() => void download()}
            className="rounded-full bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "Building PDF…" : "Download PDF"}
          </button>
        </div>
        {error ? <p className="mt-4 text-sm text-rose-600">{error}</p> : null}
        {pdfError ? <p className="mt-4 text-sm text-rose-600">{pdfError}</p> : null}
        {!data && !error ? <p className="mt-8 text-sm text-slate-500">Loading results…</p> : null}

        {data && options ? (
          <div className="mt-6 grid items-start gap-6 lg:grid-cols-[340px_1fr]">
            <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <Field label="One row per">
                <select value={groupBy} onChange={(e) => changeGroup(e.target.value as GroupBy)} className={inputCls}>
                  {GROUP_BY_OPTIONS.map((o) => (
                    <option key={o.v} value={o.v}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Chips label="Teams" options={options.teams} value={filters.teamIds} onChange={setFilter("teamIds")} />
              <Chips label="Age groups" options={options.ages} value={filters.ageGroups} onChange={setFilter("ageGroups")} />
              <Chips
                label="Gender"
                options={[
                  { v: "female", label: "Female" },
                  { v: "male", label: "Male" },
                ]}
                value={filters.sexes}
                onChange={setFilter("sexes")}
              />
              <Chips label="Sport" options={options.sports} value={filters.sports} onChange={setFilter("sports")} />
              <Chips label="Level" options={options.levels} value={filters.levels} onChange={setFilter("levels")} />
              <Chips
                label="Tests"
                options={TEAM_METRICS.map((m) => ({ v: m.metric as string, label: m.label }))}
                value={tests}
                onChange={setTests}
              />

              <Field label="Test dates">
                <Seg
                  value={periodMode}
                  options={[
                    { v: "round", label: "Latest round", title: "The 4 weeks up to the most recent test in this selection" },
                    { v: "all", label: "Any date" },
                    { v: "custom", label: "Custom" },
                  ]}
                  onChange={changePeriod}
                />
                {periodMode === "custom" ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
                    <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
                  </div>
                ) : null}
                <div className="mt-2">
                  <Seg
                    label="If tested twice, use"
                    value={pick}
                    options={[
                      { v: "latest", label: "Latest" },
                      { v: "best", label: "Best" },
                    ]}
                    onChange={setPick}
                  />
                </div>
              </Field>

              <Field label="Smallest group to show">
                <select value={minN} onChange={(e) => setMinN(Number(e.target.value))} className={inputCls}>
                  {[1, 3, 5, 8].map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "Any size" : `${n} players`}
                    </option>
                  ))}
                </select>
              </Field>

              {report && report.rows.length > 1 ? (
                <Field label="Highlights strip">
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={!!pair}
                      onChange={(e) =>
                        setHl(
                          e.target.checked
                            ? report.autoPair ?? { from: report.rows[0]!.key, to: report.rows[report.rows.length - 1]!.key }
                            : "none"
                        )
                      }
                    />
                    Show change between two groups
                  </label>
                  {pair ? (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <select aria-label="From row" value={pair.from} onChange={(e) => setHl({ ...pair, from: e.target.value })} className={inputCls}>
                        {rowOptions}
                      </select>
                      <select aria-label="To row" value={pair.to} onChange={(e) => setHl({ ...pair, to: e.target.value })} className={inputCls}>
                        {rowOptions}
                      </select>
                    </div>
                  ) : null}
                </Field>
              ) : null}

              <Field label="Heading">
                <div className="space-y-2">
                  <input aria-label="Club or program" value={club} onChange={(e) => setClub(e.target.value)} placeholder="Club or program name" className={inputCls} />
                  <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={autoTitle} className={inputCls} />
                  <input aria-label="Subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder={autoSubtitle || "Subtitle"} className={inputCls} />
                </div>
              </Field>
            </div>

            <div className="min-w-0">
              {report?.cards.length ? (
                <SquadComparisonPreview report={report} header={header} />
              ) : (
                <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
                  {customOk
                    ? "No results for this selection. Try clearing a filter, switching to Any date, or allowing smaller groups."
                    : "Pick a start and end date."}
                </p>
              )}
              {report ? (
                <div className="mt-3 space-y-1 text-xs text-slate-500">
                  <p>
                    {report.athleteCount} athlete{report.athleteCount === 1 ? "" : "s"} in this report.
                  </p>
                  {report.tooSmall.length ? <p>Too few players to show: {report.tooSmall.join(", ")}.</p> : null}
                  {report.missingInfo ? (
                    <p>
                      {report.missingInfo} tested athlete{report.missingInfo === 1 ? "" : "s"} left out because their age, gender,
                      sport or level isn&apos;t set.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>
    </main>
  );
}
