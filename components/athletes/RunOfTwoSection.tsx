"use client";

import { Fragment, useMemo, useState } from "react";
import RunOfTwoGraph from "@/components/athletes/RunOfTwoGraph";
import SectionComment from "@/components/athletes/SectionComment";
import { formatChartAxisDate, type ReportMetricRow, type ReportSessionRow } from "@/lib/reportCore";
import {
  bestRunOfTwo,
  KIT_LABEL,
  RO2_METRICS,
  RO2_TITLE,
  runOfTwoDays,
  sideGap,
  totalUnit,
  type Kit,
  type RepCondition,
  type RunOfTwoRep,
} from "@/lib/runOfTwo";

/**
 * Run of 2 (cricket) on the clinician athlete page: best of the day with and
 * without pads, left and right turn, and what the pads cost. Reps are sorted
 * into kit by order (lib/runOfTwo.ts); staff can correct any rep here.
 */

const KITS: Kit[] = ["no_pads", "pads"];
const SIDES = ["left", "right"] as const;

type Props = {
  athleteId: string;
  sessions: ReportSessionRow[];
  metricsBySession: Map<string, ReportMetricRow[]>;
  sectionComment: string | null;
  /** value null = back to the automatic rule. Resolves to an error message, or null when saved. */
  onSetCondition: (sessionId: string, repIndex: number, value: RepCondition | null) => Promise<string | null>;
};

/** The four numbers that show where a run of 2 is won or lost. */
const HEADLINES: { key: string; label: string }[] = [
  { key: "ro2_time", label: "Total time" },
  { key: "ro2_0_10m_time", label: "0–10 m" },
  { key: "ro2_turn_time", label: "Turn time" },
  { key: "ro2_run1_top_speed", label: "Max velocity, run to turn" },
];

const fmt = (v: number | null, digits: number) => (v == null ? "—" : v.toFixed(digits));

export default function RunOfTwoSection({
  athleteId,
  sessions,
  metricsBySession,
  sectionComment,
  onSetCondition,
}: Props) {
  const days = useMemo(() => runOfTwoDays(sessions, metricsBySession), [sessions, metricsBySession]);
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const day = days.find((d) => d.date === picked) ?? days[0];
  if (!day) return null;

  const unset = day.reps.filter((r) => !r.excluded && r.kit == null).length;
  const incomplete = day.reps.some((r) => !r.excluded && r.values.ro2_time == null);

  async function change(rep: RunOfTwoRep, value: string) {
    if (rep.repIndex == null) return;
    const id = `${rep.sessionId}|${rep.repIndex}`;
    setSaving(id);
    setError(null);
    const err = await onSetCondition(rep.sessionId, rep.repIndex, value === "auto" ? null : (value as RepCondition));
    setSaving(null);
    if (err) setError(`Could not save: ${err}`);
  }

  return (
    <section id="run_of_two" className="scroll-mt-28 mt-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-lime-300">{RO2_TITLE}</h2>
          <p className="mt-1 text-xs text-slate-500">
            Best effort of the day. Left and right are the starting foot and turning side. L/R gap shows the better side
            and by how much. Turn time is measured either side of where the player turned, so bat reach doesn&apos;t change it.
          </p>
        </div>
        {days.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            {days.map((d) => (
              <button
                key={d.date}
                type="button"
                aria-pressed={d.date === day.date}
                onClick={() => setPicked(d.date)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  d.date === day.date
                    ? "border-lime-400 bg-lime-400/15 text-lime-300"
                    : "border-slate-700 text-slate-400 hover:border-slate-600"
                }`}
              >
                {formatChartAxisDate(d.date)}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">{formatChartAxisDate(day.date)}</p>
        )}
      </div>

      {unset > 0 ? (
        <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          {day.reps.length === 1 ? "1 effort" : `${day.reps.length} efforts`} on this day, so with and without pads can&apos;t
          be worked out from the order (it needs four). Set the kit for the efforts marked &quot;Not set&quot; below.
        </p>
      ) : null}
      {incomplete ? (
        <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          Some efforts only have one length recorded, so they have no total time.
        </p>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {HEADLINES.map((h) => {
          const m = RO2_METRICS.find((x) => x.key === h.key)!;
          const none = bestRunOfTwo(day, m, "no_pads");
          const pads = bestRunOfTwo(day, m, "pads");
          const diff = none != null && pads != null ? pads - none : null;
          return (
            <div key={h.key} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <p className="text-xs text-slate-400">
                {h.label} ({m.unit})
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-2">
                {([["No pads", none], ["Pads", pads]] as const).map(([name, v]) => (
                  <div key={name}>
                    <dt className="text-[11px] text-slate-500">{name}</dt>
                    <dd className="font-mono text-xl font-semibold text-slate-100">{fmt(v, m.digits)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-slate-500">
                {diff == null
                  ? "Needs an effort in each kit"
                  : `Pads ${diff > 0 ? "+" : ""}${diff.toFixed(m.digits)} ${m.unit}`}
              </p>
            </div>
          );
        })}
      </div>

      <RunOfTwoGraph day={day} />

      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="text-xs text-slate-400">
              <th scope="col" rowSpan={2} className="pb-2 text-left font-medium">
                Metric
              </th>
              {KITS.map((k) => (
                <th key={k} scope="colgroup" colSpan={3} className="pb-1 text-center font-medium">
                  {KIT_LABEL[k]}
                </th>
              ))}
              <th scope="col" rowSpan={2} className="pb-2 text-right font-medium">
                Pads vs none
              </th>
            </tr>
            <tr className="text-[11px] text-slate-500">
              {KITS.flatMap((k) => [
                ...SIDES.map((s) => (
                  <th key={`${k}-${s}`} scope="col" className="pb-2 text-center font-medium">
                    <span
                      aria-hidden="true"
                      className="mr-1 inline-block h-2 w-2 rounded-full"
                      style={{ background: s === "left" ? "#60a5fa" : "#a3e635" }}
                    />
                    {s === "left" ? "Left" : "Right"}
                  </th>
                )),
                <th key={`${k}-gap`} scope="col" className="pb-2 text-center font-medium">
                  L/R gap
                </th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {RO2_METRICS.map((m, row) => {
              const none = bestRunOfTwo(day, m, "no_pads");
              const pads = bestRunOfTwo(day, m, "pads");
              const diff = none != null && pads != null ? pads - none : null;
              // Force and power: per kg, with the total for this player underneath.
              const unit = day.massKg ? totalUnit(m) : null;
              const total = (v: number | null | undefined, sign = false) =>
                unit && v != null ? (
                  <span className="block text-[11px] text-slate-500">
                    {sign && v > 0 ? "+" : ""}
                    {Math.round(v * day.massKg!) || 0} {unit}
                  </span>
                ) : null;
              return (
                <Fragment key={`${row}-${m.key}`}>
                {m.group ? (
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={8}
                      className="pb-1 pt-4 text-left text-[0.65rem] font-semibold uppercase tracking-wide text-slate-500"
                    >
                      {m.group}
                    </th>
                  </tr>
                ) : null}
                <tr className="border-t border-slate-800">
                  <th scope="row" className="py-2 pr-3 text-left text-xs font-normal text-slate-400">
                    {m.label} ({unit ? `${m.unit}, total ${unit} below` : m.unit})
                  </th>
                  {KITS.flatMap((k) => {
                    const [left, right] = SIDES.map((s) => bestRunOfTwo(day, m, k, s));
                    const gap = sideGap(m, left ?? null, right ?? null);
                    return [
                      ...[left, right].map((v, i) => (
                        <td key={`${k}-${SIDES[i]}`} className="py-2 text-center font-mono text-slate-100">
                          {fmt(v ?? null, m.digits)}
                          {total(v)}
                        </td>
                      )),
                      <td key={`${k}-gap`} className="py-2 text-center font-mono text-xs text-slate-400">
                        {gap == null
                          ? "—"
                          : gap.better == null
                            ? "Even"
                            : `${gap.better === "left" ? "L" : "R"} ${gap.pct.toFixed(1)}%`}
                      </td>,
                    ];
                  })}
                  <td className="py-2 text-right font-mono text-slate-300">
                    {diff == null ? "—" : `${diff > 0 ? "+" : ""}${diff.toFixed(m.digits)}`}
                    {total(diff, true)}
                  </td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <p className="mt-4 text-xs text-slate-500">
          Left and right compare the two turning directions, not one leg in isolation: both legs work in every effort.
          Force and power are worked out from speed and body weight
          {day.massKg ? ` (${day.massKg.toFixed(1)} kg)` : ""}. With one effort per side, treat a left/right gap as
          normal variation when it is under about 10% for the 5 m in and 5 m out averages, or under about 20% for peak
          forces and the deceleration numbers. Side gaps in 5 m in and 5 m out often cancel out, so judge a turning side on
          the turn time. A shorter deceleration time only means better braking when the top speed
          is similar.
        </p>
      </div>

      <details className="mt-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4" open={unset > 0}>
        <summary className="cursor-pointer text-xs font-medium text-slate-400">
          Efforts in order ({day.reps.length}), change kit or leave one out
        </summary>
        <ul className="mt-3 space-y-2">
          {day.reps.map((r, i) => {
            const id = `${r.sessionId}|${r.repIndex}`;
            const auto = r.setByStaff ? "Automatic" : r.kit ? `Automatic (${KIT_LABEL[r.kit].toLowerCase()})` : "Not set";
            return (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span className={r.excluded ? "line-through" : undefined}>
                  Effort {i + 1} · {r.side ?? "side not set"} · {fmt(r.values.ro2_time ?? null, 2)} s
                </span>
                <select
                  aria-label={`Kit for effort ${i + 1}`}
                  disabled={saving === id || r.repIndex == null}
                  value={r.excluded ? "exclude" : r.setByStaff && r.kit ? r.kit : "auto"}
                  onChange={(e) => void change(r, e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                >
                  <option value="auto">{auto}</option>
                  <option value="no_pads">{KIT_LABEL.no_pads}</option>
                  <option value="pads">{KIT_LABEL.pads}</option>
                  <option value="exclude">Leave out</option>
                </select>
              </li>
            );
          })}
        </ul>
        {error ? <p className="mt-2 text-xs text-rose-500">{error}</p> : null}
      </details>

      <SectionComment athleteId={athleteId} section="run_of_two" initialComment={sectionComment} />
    </section>
  );
}
