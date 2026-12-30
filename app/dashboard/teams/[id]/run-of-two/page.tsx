"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import DashboardNav from "@/components/DashboardNav";
import { Seg } from "@/components/teamGps/ui";
import RunOfTwoSquadView from "@/components/teams/RunOfTwoSquadView";
import { downloadBlob } from "@/lib/generateAthletePdf";
import { generateRunOfTwoPdfBlob, generateSquadRunOfTwoPdfBlob, runOfTwoFileName } from "@/lib/generateRunOfTwoPdf";
import { toCsv } from "@/lib/csv";
import { formatChartAxisDate } from "@/lib/reportCore";
import { perthToday } from "@/lib/retestDue";
import type { Kit } from "@/lib/runOfTwo";
import { loadTeamRunOfTwo, playersOn, squadAverages, type RunOfTwoTeamData } from "@/lib/runOfTwoReportData";
import { runOfTwoCsvRows } from "@/lib/runOfTwoSquad";
import { useRequireDashboardStaff } from "@/lib/useRequireDashboardStaff";

const LATEST = "latest";

export default function TeamRunOfTwoPage() {
  const staffOk = useRequireDashboardStaff();
  const { id } = useParams<{ id: string }>();
  const [loaded, setLoaded] = useState<RunOfTwoTeamData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [kit, setKit] = useState<Kit>("no_pads");
  const [size, setSize] = useState<"perKg" | "total">("perKg");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    if (!staffOk || !id) return;
    let cancelled = false;
    loadTeamRunOfTwo(id)
      .then((d) => {
        if (cancelled) return;
        setLoaded(d);
        setError(null);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [staffOk, id]);

  const data = loaded?.team.id === id ? loaded : null;
  const dates = useMemo(
    () => [...new Set((data?.athletes ?? []).flatMap((a) => a.days.map((d) => d.date)))].sort().reverse(),
    [data]
  );
  const day = picked ?? dates[0] ?? null;
  const date = day === LATEST ? null : day;
  const players = useMemo(() => (data && day ? playersOn(data, date) : []), [data, day, date]);
  const missed = (data?.athletes ?? []).filter((a) => !players.some((p) => p.athleteId === a.id)).map((a) => a.name);
  const unset = players.filter((p) => p.day.reps.some((r) => !r.excluded && r.kit == null)).map((p) => p.name);
  const dateLabel = date ? `Tested ${formatChartAxisDate(date)}` : "Latest test for each player";

  async function squadPdf() {
    if (!data) return;
    setBusy("Building PDF…");
    setPdfError(null);
    try {
      const blob = await generateSquadRunOfTwoPdfBlob({ teamName: data.team.name, dateLabel, players, total: size === "total", comment });
      downloadBlob(blob, runOfTwoFileName(data.team.name, date ?? perthToday()));
    } catch (e: unknown) {
      setPdfError(e instanceof Error ? e.message : "Could not build the PDF.");
    } finally {
      setBusy(null);
    }
  }

  function csv() {
    if (!data) return;
    // The mark at the start makes Excel read accented names correctly.
    const blob = new Blob(["\uFEFF" + toCsv(runOfTwoCsvRows(players))], { type: "text/csv;charset=utf-8" });
    downloadBlob(blob, runOfTwoFileName(data.team.name, date ?? perthToday()).replace(/\.pdf$/, ".csv"));
  }

  async function playerPdfs() {
    if (!data) return;
    setPdfError(null);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const team = { teamName: data.team.name, squad: date ? squadAverages(players) : null };
      for (const [i, player] of players.entries()) {
        setBusy(`Player ${i + 1} of ${players.length}…`);
        let name = runOfTwoFileName(player.name, player.day.date);
        if (zip.file(name)) name = name.replace(/\.pdf$/, `_${i + 1}.pdf`);
        zip.file(name, await generateRunOfTwoPdfBlob({ player, comment: "", clinicalNote: null, team }));
      }
      downloadBlob(await zip.generateAsync({ type: "blob" }), runOfTwoFileName(`${data.team.name} players`, date ?? perthToday()).replace(/\.pdf$/, ".zip"));
    } catch (e: unknown) {
      setPdfError(e instanceof Error ? e.message : "Could not build the player PDFs.");
    } finally {
      setBusy(null);
    }
  }

  if (!staffOk) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f8fafc] athlete-frosted" data-theme="light">
        <p className="text-xs text-slate-400">Checking access…</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f8fafc] text-slate-900 athlete-frosted" data-theme="light">
      <DashboardNav lightTheme />
      <section className="mx-auto max-w-7xl px-4 pb-20 pt-8">
        <Link href="/dashboard/teams" className="text-xs text-slate-400 hover:text-slate-600">
          ← Teams
        </Link>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">{data?.team.name ?? "Team"} · Run between wickets</h1>
            <p className="mt-1 text-sm text-slate-500">
              {error ? "" : !data ? "Loading…" : players.length ? `${players.length} player${players.length === 1 ? "" : "s"} · ${dateLabel}` : "No run of 2 tests for this squad yet."}
            </p>
          </div>
          {players.length ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {busy ? <span className="text-slate-500" role="status">{busy}</span> : null}
              <button
                type="button"
                disabled={!!busy}
                onClick={csv}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50"
              >
                Download CSV
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void playerPdfs()}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50"
              >
                All player PDFs (zip)
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void squadPdf()}
                className="rounded-lg bg-lime-400 px-3 py-2 font-semibold text-slate-950 hover:bg-lime-300 disabled:opacity-50"
              >
                Download squad PDF
              </button>
            </div>
          ) : null}
        </div>
        {error ? <p className="mt-4 text-sm text-rose-600">{error}</p> : null}
        {pdfError ? <p className="mt-3 text-sm text-rose-600">{pdfError}</p> : null}

        {players.length ? (
          <>
            <div className="sticky top-16 z-20 mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
              {dates.length > 1 ? (
                <label className="flex items-center gap-1.5 text-xs text-slate-400">
                  Test day
                  <select
                    value={day ?? ""}
                    onChange={(e) => setPicked(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
                  >
                    {dates.map((d) => (
                      <option key={d} value={d}>
                        {formatChartAxisDate(d)}
                      </option>
                    ))}
                    <option value={LATEST}>Latest for each player</option>
                  </select>
                </label>
              ) : null}
              <Seg label="Efforts" value={kit} onChange={setKit} options={[{ v: "no_pads", label: "Without pads" }, { v: "pads", label: "With pads" }]} />
              <Seg label="Force and power" value={size} onChange={setSize} options={[{ v: "perKg", label: "Per kg" }, { v: "total", label: "Total" }]} />
            </div>
            {unset.length ? (
              <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Some efforts aren&apos;t marked with or without pads, so they are left out: {unset.join(", ")}. Set them on the player&apos;s page.
              </p>
            ) : null}
            {missed.length ? <p className="mt-3 text-xs text-slate-500">No efforts on this day: {missed.join(", ")}.</p> : null}

            <RunOfTwoSquadView players={players} kit={kit} onKit={setKit} total={size === "total"} />

            <label className="mt-6 block text-xs text-slate-500">
              Summary for coaches, added to the top of the squad PDF (optional)
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
              />
            </label>
          </>
        ) : null}
      </section>
    </main>
  );
}
