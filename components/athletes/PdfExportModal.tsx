"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type ReportHopTestRow,
  type ReportMetricRow,
  type ReportSessionRow,
} from "@/lib/athleteReportData";
import {
  MAX_COMPARE_DAYS,
  buildDayIndex,
  defaultCompareDays,
  listTestDays,
  type CompareReference,
} from "@/lib/dayComparison";
import {
  athleteDisplayName,
  downloadBlob,
  generateAthletePdfBlob,
  inDateRange,
  logPdfReport,
  pdfFileName,
  type AthleteForPdf,
} from "@/lib/generateAthletePdf";
import { generateRunOfTwoPdfBlob, loadRunOfTwoPlayer, runOfTwoFileName } from "@/lib/generateRunOfTwoPdf";
import { formatChartAxisDate } from "@/lib/reportCore";
import type { CriteriaResolver, ReportVisibility } from "@/lib/reportSections";
import { runOfTwoDays } from "@/lib/runOfTwo";
import { supabase } from "@/lib/supabaseClient";

type Props = {
  open: boolean;
  onClose: () => void;
  athlete: AthleteForPdf;
  sessions: ReportSessionRow[];
  metricsBySession: Map<string, ReportMetricRow[]>;
  hopTests: ReportHopTestRow[];
  sectionComments: Record<string, string | null>;
  rangeStart: string | null;
  rangeEnd: string | null;
  visibility: ReportVisibility;
  criteria: CriteriaResolver;
};

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200";

export default function PdfExportModal({
  open,
  onClose,
  athlete,
  sessions,
  metricsBySession,
  hopTests,
  sectionComments,
  rangeStart,
  rangeEnd,
  visibility,
  criteria,
}: Props) {
  const [exportFrom, setExportFrom] = useState<string | null>(null);
  const [exportTo, setExportTo] = useState<string | null>(null);
  const [mode, setMode] = useState<"best" | "date_comparison" | "run_of_two">("best");
  const [includeRunOfTwo, setIncludeRunOfTwo] = useState(true);
  const [runOfTwoDate, setRunOfTwoDate] = useState<string | null>(null);
  const [compareDays, setCompareDays] = useState<string[]>([]);
  const [reference, setReference] = useState<CompareReference>("baseline");
  const [includeSingleDayTests, setIncludeSingleDayTests] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeTargets, setIncludeTargets] = useState(false);
  const [includeAnthropometry, setIncludeAnthropometry] = useState(true);
  const [summaryComment, setSummaryComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setExportFrom(rangeStart);
    setExportTo(rangeEnd);
    setFormError(null);
    setMode("best");
    setIncludeNotes(false);
    setIncludeTargets(false);
    setIncludeAnthropometry(true);
    setIncludeRunOfTwo(true);
    setRunOfTwoDate(null);
    setSummaryComment("");
  }, [open, rangeStart, rangeEnd]);

  const scopeSessions = useMemo(
    () => sessions.filter((s) => inDateRange(s.session_date, exportFrom, exportTo)),
    [sessions, exportFrom, exportTo]
  );

  const scopeHopTests = useMemo(
    () => hopTests.filter((h) => inDateRange(h.session_date, exportFrom, exportTo)),
    [hopTests, exportFrom, exportTo]
  );

  const dayOptions = useMemo(
    () => listTestDays(buildDayIndex(scopeSessions, metricsBySession, scopeHopTests)),
    [scopeSessions, metricsBySession, scopeHopTests]
  );

  const runDays = useMemo(
    () => (visibility.isSectionVisible("run_of_two") ? runOfTwoDays(scopeSessions, metricsBySession) : []),
    [scopeSessions, metricsBySession, visibility]
  );
  const runDay = runDays.find((d) => d.date === runOfTwoDate) ?? runDays[0] ?? null;

  // Default: the last 4 test days in the export range.
  useEffect(() => {
    if (!open) return;
    setCompareDays(defaultCompareDays(dayOptions));
  }, [open, dayOptions]);

  const toggleCompareDay = (date: string) => {
    setCompareDays((cur) =>
      cur.includes(date)
        ? cur.filter((d) => d !== date)
        : cur.length >= MAX_COMPARE_DAYS
          ? cur
          : [...cur, date]
    );
  };

  const athleteName = athleteDisplayName(athlete);

  const onGenerate = useCallback(async () => {
    setFormError(null);
    if (scopeSessions.length === 0) {
      setFormError("No sessions in the selected export date range.");
      return;
    }
    if (mode === "date_comparison") {
      if (compareDays.length < 2) {
        setFormError("Tick at least two test days to compare.");
        return;
      }
    }
    if (mode === "run_of_two" && !runDay) {
      setFormError("No run between wickets tests in this date range.");
      return;
    }

    setBusy(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setFormError("You must be signed in to export.");
        setBusy(false);
        return;
      }

      const trimmedComment = summaryComment.trim();
      if (mode === "run_of_two" && runDay) {
        const blob = await generateRunOfTwoPdfBlob({
          player: await loadRunOfTwoPlayer(athlete.id, athleteName, runDay),
          comment: trimmedComment,
          clinicalNote: includeNotes ? (sectionComments.run_of_two ?? null) : null,
        });
        await logPdfReport({
          athleteId: athlete.id,
          userId: user.id,
          rangeStart: runDay.date,
          rangeEnd: runDay.date,
          mode,
          compareDays: [runDay.date],
          includeNotes,
          summaryComment: trimmedComment,
        });
        downloadBlob(blob, runOfTwoFileName(athleteName, runDay.date));
        onClose();
        return;
      }

      const blob = await generateAthletePdfBlob({
        athlete,
        sessions: scopeSessions,
        metricsBySession,
        hopTests: scopeHopTests,
        sectionComments,
        rangeStart: exportFrom,
        rangeEnd: exportTo,
        visibility,
        criteria,
        mode: mode === "date_comparison" ? "date_comparison" : "best",
        compareDays,
        reference,
        includeSingleDayTests,
        includeNotes,
        includeTargets,
        includeAnthropometry,
        includeRunOfTwo: includeRunOfTwo && runDays.length > 0,
        summaryComment: trimmedComment,
      });

      // Logged after a successful render so failed exports leave no record.
      await logPdfReport({
        athleteId: athlete.id,
        userId: user.id,
        rangeStart: exportFrom,
        rangeEnd: exportTo,
        mode,
        compareDays,
        includeNotes,
        summaryComment: trimmedComment,
      });

      downloadBlob(blob, pdfFileName(athleteName));
      onClose();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not generate PDF.");
    } finally {
      setBusy(false);
    }
  }, [
    athlete,
    athleteName,
    criteria,
    compareDays,
    exportFrom,
    exportTo,
    includeAnthropometry,
    includeNotes,
    includeRunOfTwo,
    includeSingleDayTests,
    includeTargets,
    metricsBySession,
    mode,
    onClose,
    reference,
    runDay,
    runDays.length,
    scopeHopTests,
    scopeSessions,
    sectionComments,
    summaryComment,
    visibility,
  ]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-export-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
      >
        <h2 id="pdf-export-title" className="text-base font-semibold text-slate-100">
          Export PDF Report
        </h2>

        <div className="mt-5 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-400">Date range</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-slate-500">From</label>
                <input
                  type="date"
                  value={exportFrom ?? ""}
                  onChange={(e) => setExportFrom(e.target.value || null)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500">To</label>
                <input
                  type="date"
                  value={exportTo ?? ""}
                  onChange={(e) => setExportTo(e.target.value || null)}
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-400">Report</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setMode("best")}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === "best"
                    ? "border-lime-400 bg-lime-400/15 text-lime-300"
                    : "border-slate-700 bg-slate-950 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                }`}
              >
                Best in range
              </button>
              <button
                type="button"
                onClick={() => setMode("date_comparison")}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === "date_comparison"
                    ? "border-lime-400 bg-lime-400/15 text-lime-300"
                    : "border-slate-700 bg-slate-950 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                }`}
              >
                Compare test days
              </button>
              {runDays.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setMode("run_of_two")}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                    mode === "run_of_two"
                      ? "border-lime-400 bg-lime-400/15 text-lime-300"
                      : "border-slate-700 bg-slate-950 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                  }`}
                >
                  Run between wickets
                </button>
              ) : null}
            </div>
          </div>

          {mode === "date_comparison" && (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-slate-400">
                  Test days <span className="font-normal text-slate-500">(2 to {MAX_COMPARE_DAYS})</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[...dayOptions].reverse().map((o) => {
                    const on = compareDays.includes(o.date);
                    return (
                      <button
                        key={o.date}
                        type="button"
                        title={o.summary}
                        aria-pressed={on}
                        onClick={() => toggleCompareDay(o.date)}
                        className={`rounded-lg border px-2.5 py-1 text-left text-xs transition-colors ${
                          on ? "border-lime-400 bg-lime-400/15 text-lime-300" : "border-slate-700 bg-slate-950 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                        }`}
                      >
                        <span className="block font-medium">{o.label.split(" · ")[0]}</span>
                        <span className="block text-[10px] opacity-80">{o.summary}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Change compared with</span>
                {(["baseline", "previous"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReference(r)}
                    className={`rounded-full border px-3 py-1 font-medium transition-colors ${
                      reference === r ? "border-lime-400 bg-lime-400/15 text-lime-300" : "border-slate-700 bg-slate-950 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                    }`}
                  >
                    {r === "baseline" ? "Baseline (first day)" : "Previous test"}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={includeSingleDayTests}
                  onChange={(e) => setIncludeSingleDayTests(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-lime-500 focus:ring-lime-500/40"
                />
                Include tests done on only one of these days
              </label>
            </div>
          )}

          {mode === "run_of_two" && runDays.length > 1 ? (
            <label className="block text-xs font-medium text-slate-400">
              Test day
              <select value={runDay?.date ?? ""} onChange={(e) => setRunOfTwoDate(e.target.value)} className={inputClass}>
                {runDays.map((d) => (
                  <option key={d.date} value={d.date}>
                    {formatChartAxisDate(d.date)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {mode === "best" && runDays.length > 0 ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={includeRunOfTwo}
                onChange={(e) => setIncludeRunOfTwo(e.target.checked)}
                className="rounded border-slate-600 bg-slate-950 text-lime-500 focus:ring-lime-500/40"
              />
              Include run between wickets ({formatChartAxisDate(runDays[0]!.date)})
            </label>
          ) : null}

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeNotes}
              onChange={(e) => setIncludeNotes(e.target.checked)}
              className="rounded border-slate-600 bg-slate-950 text-lime-500 focus:ring-lime-500/40"
            />
            Include clinical notes
          </label>

          {mode !== "run_of_two" ? (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={includeTargets}
                  onChange={(e) => setIncludeTargets(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-lime-500 focus:ring-lime-500/40"
                />
                Show targets in the performance summary
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={includeAnthropometry}
                  onChange={(e) => setIncludeAnthropometry(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 text-lime-500 focus:ring-lime-500/40"
                />
                Show height and weight (anthropometry)
              </label>
            </>
          ) : null}

          <div>
            <label className="block text-xs font-medium text-slate-400">Summary comment</label>
            <textarea
              value={summaryComment}
              onChange={(e) => setSummaryComment(e.target.value)}
              rows={4}
              placeholder="Overall clinical summary for this report period…"
              className={`${inputClass} mt-1 resize-y`}
            />
          </div>

          {formError ? <p className="text-xs text-rose-400">{formError}</p> : null}
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void onGenerate()}
            disabled={busy}
            className="rounded-lg border border-lime-500/50 bg-lime-500/15 px-4 py-2 text-xs font-medium text-lime-200 hover:bg-lime-500/25 disabled:opacity-50"
          >
            {busy ? "Working…" : "Generate & Download"}
          </button>
        </div>
      </div>
    </div>
  );
}
