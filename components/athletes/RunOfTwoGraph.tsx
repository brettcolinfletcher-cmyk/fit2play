"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ZoomableChart from "@/components/charts/ZoomableChart";
import {
  CHART_AXIS_LINE,
  CHART_AXIS_TICK,
  CHART_BLUE,
  CHART_GRID,
  CHART_LIME,
  CHART_REFERENCE_STROKE,
  CHART_TOOLTIP_STYLE,
} from "@/components/athletes/chartTheme";
import { supabase } from "@/lib/supabaseClient";
import {
  alignCurves,
  KIT_LABEL,
  runOfTwoCurve,
  totalUnit,
  type CurveMetric,
  type Kit,
  type RunOfTwoDay,
  type RunOfTwoLeg,
  type RunOfTwoRep,
} from "@/lib/runOfTwo";

/**
 * Speed / acceleration / force / power through a run of 2, like the 1080 screen,
 * but with two runs on top of each other: left vs right, or with vs without
 * pads. Uses the fastest run of the day for each. Blue = left, lime = right,
 * dashed = with pads.
 */

const METRICS: { key: CurveMetric; label: string; unit: string; digits: number }[] = [
  { key: "speed", label: "Speed", unit: "km/h", digits: 1 },
  { key: "acceleration", label: "Acceleration", unit: "m/s²", digits: 1 },
  { key: "force", label: "Force", unit: "N/kg", digits: 1 },
  { key: "power", label: "Power", unit: "W/kg", digits: 1 },
];

type Side = "left" | "right";
export type SeriesRow = { session_id: string; rep_index: number; legs: RunOfTwoLeg[]; mass_kg: number | string | null };

function Pills<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={o.key === value}
          onClick={() => onChange(o.key)}
          className={`rounded-full border px-3 py-1 text-xs ${
            o.key === value
              ? "border-lime-400 bg-lime-400/15 text-lime-300"
              : "border-slate-700 text-slate-400 hover:border-slate-600"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const repId = (r: { sessionId: string; repIndex: number | null }) => `${r.sessionId}|${r.repIndex}`;

export function RunOfTwoGraphView({ day, rows }: { day: RunOfTwoDay; rows: SeriesRow[] }) {
  const [metric, setMetric] = useState<CurveMetric>("speed");
  const [over, setOver] = useState<"distance" | "t">("distance");
  const [compare, setCompare] = useState<"sides" | "kit">("sides");
  const [kit, setKit] = useState<Kit>("no_pads");
  const [side, setSide] = useState<Side>("left");
  const [size, setSize] = useState<"perKg" | "total">("perKg");

  const byRep = useMemo(() => new Map(rows.map((r) => [`${r.session_id}|${r.rep_index}`, r])), [rows]);

  const base = METRICS.find((x) => x.key === metric)!;
  const wholeUnit = totalUnit(base);
  const showTotal = wholeUnit != null && size === "total";
  const m = showTotal ? { ...base, unit: wholeUnit, digits: 0 } : base;

  const lines = useMemo(() => {
    const fastest = (k: Kit, s: Side): RunOfTwoRep | null =>
      day.reps
        .filter((r) => !r.excluded && r.kit === k && r.side === s && r.values.ro2_time && byRep.has(repId(r)))
        .sort((a, b) => a.values.ro2_time! - b.values.ro2_time!)[0] ?? null;
    const wanted: [Kit, Side][] =
      compare === "sides" ? [[kit, "left"], [kit, "right"]] : [["no_pads", side], ["pads", side]];
    return wanted.flatMap(([k, s]) => {
      const rep = fastest(k, s);
      if (!rep) return [];
      const row = byRep.get(repId(rep))!;
      const kg = Number(row.mass_kg);
      const mass = Number.isFinite(kg) && kg > 0 ? kg : null;
      return [{
        key: `${k}_${s}`,
        name: compare === "sides" ? (s === "left" ? "Left" : "Right") : KIT_LABEL[k],
        time: rep.values.ro2_time!,
        color: s === "left" ? CHART_BLUE : CHART_LIME,
        dash: k === "pads" ? "7 5" : undefined,
        turn: { distance: row.legs[0]!.d.at(-1) ?? 0, t: row.legs[0]!.t.at(-1) ?? 0 },
        curve: runOfTwoCurve(row.legs, mass).map((p) =>
          showTotal && mass
            ? { ...p, force: p.force == null ? null : p.force * mass, power: p.power == null ? null : p.power * mass }
            : p
        ),
      }];
    });
  }, [byRep, compare, day, kit, side, showTotal]);

  const data = useMemo(
    () => alignCurves(Object.fromEntries(lines.map((l) => [l.key, l.curve])), metric, over),
    [lines, metric, over]
  );
  const xUnit = over === "distance" ? "m" : "s";
  const turn = lines.length ? lines.reduce((n, l) => n + l.turn[over], 0) / lines.length : null;
  const hasValues = data.some((d) => lines.some((l) => d[l.key] != null));

  return (
    <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Pills label="Show" options={METRICS} value={metric} onChange={setMetric} />
        <Pills
          label="Over"
          options={[{ key: "distance", label: "By distance" }, { key: "t", label: "By time" }]}
          value={over}
          onChange={setOver}
        />
        {wholeUnit ? (
          <Pills
            label="Force and power as"
            options={[{ key: "perKg", label: `Per kg (${base.unit})` }, { key: "total", label: `Total (${wholeUnit})` }]}
            value={size}
            onChange={setSize}
          />
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Pills
          label="Compare"
          options={[{ key: "sides", label: "Left vs right" }, { key: "kit", label: "With vs without pads" }]}
          value={compare}
          onChange={setCompare}
        />
        {compare === "sides" ? (
          <Pills
            label="Kit"
            options={[{ key: "no_pads", label: KIT_LABEL.no_pads }, { key: "pads", label: KIT_LABEL.pads }]}
            value={kit}
            onChange={setKit}
          />
        ) : (
          <Pills
            label="Side"
            options={[{ key: "left", label: "Left" }, { key: "right", label: "Right" }]}
            value={side}
            onChange={setSide}
          />
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
        {lines.map((l) => (
          <span key={l.key} className="flex items-center gap-2">
            <svg width="26" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="26" y2="3" stroke={l.color} strokeWidth="3" strokeDasharray={l.dash} />
            </svg>
            {l.name} · {l.time.toFixed(2)} s
          </span>
        ))}
      </div>

      {!hasValues ? (
        <p className="mt-4 text-xs text-slate-500">
          {lines.length === 0
            ? "No efforts to show for this choice. Check the kit is set for each effort below."
            : "Force and power need the player's body weight."}
        </p>
      ) : (
        <ZoomableChart title={`Run of 2: ${m.label.toLowerCase()} (${m.unit})`} height={280} className="mt-2">
          {(height) => (
            <ResponsiveContainer width="100%" height={height}>
              <LineChart data={data} margin={{ top: 18, right: 12, bottom: 4, left: 0 }}>
                <CartesianGrid {...CHART_GRID} />
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={[0, "dataMax"]}
                  ticks={over === "distance" ? [0, 5, 10, 15, 20, 25, 30, 35] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}
                  tick={CHART_AXIS_TICK}
                  axisLine={CHART_AXIS_LINE}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v} ${xUnit}`}
                />
                <YAxis
                  tick={CHART_AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  tickFormatter={(v: number) => String(Math.round(v))}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  labelStyle={{ color: "#e2e8f0" }}
                  labelFormatter={(v) => `${Number(v).toFixed(over === "distance" ? 1 : 2)} ${xUnit}`}
                  formatter={(v, name) => [`${(Math.round(Number(v) * 10 ** m.digits) / 10 ** m.digits || 0).toFixed(m.digits)} ${m.unit}`, name]}
                />
                {over === "distance" && turn != null
                  ? [
                      { x1: turn - 5, x2: turn, name: "5 m in" },
                      { x1: turn, x2: turn + 5, name: "5 m out" },
                    ].map((z) => (
                      <ReferenceArea
                        key={z.name}
                        x1={Math.round(z.x1 * 10) / 10}
                        x2={Math.round(z.x2 * 10) / 10}
                        fill="#94a3b8"
                        fillOpacity={0.12}
                        label={{ value: z.name, position: "insideTop", fill: "#64748b", fontSize: 11 }}
                      />
                    ))
                  : null}
                {metric !== "speed" ? <ReferenceLine y={0} stroke={CHART_REFERENCE_STROKE} /> : null}
                {turn != null ? (
                  <ReferenceLine
                    x={Math.round(turn * 10) / 10}
                    stroke={CHART_REFERENCE_STROKE}
                    strokeDasharray="4 4"
                    label={{ value: "Turn", position: "top", fill: "#64748b", fontSize: 11 }}
                  />
                ) : null}
                {lines.map((l) => (
                  <Line
                    key={l.key}
                    dataKey={l.key}
                    name={l.name}
                    type="linear"
                    stroke={l.color}
                    strokeWidth={2.5}
                    strokeDasharray={l.dash}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </ZoomableChart>
      )}
      <p className="mt-2 text-xs text-slate-500">
        Fastest effort of the day for each line, smoothed.{" "}
        {metric === "speed"
          ? "The cable resists the run to the turn and helps on the run back, so expect a higher speed after the turn."
          : "Above zero is speeding up, below zero is braking."}
      </p>
    </div>
  );
}

export default function RunOfTwoGraph({ day }: { day: RunOfTwoDay }) {
  const ids = [...new Set(day.reps.map((r) => r.sessionId))].sort().join(",");
  const [loaded, setLoaded] = useState<{ ids: string; rows: SeriesRow[]; error: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("run_of_two_series")
      .select("session_id, rep_index, legs, mass_kg")
      .in("session_id", ids.split(","))
      .then(({ data, error }) => {
        if (!cancelled) setLoaded({ ids, rows: (data ?? []) as SeriesRow[], error: error?.message ?? null });
      });
    return () => {
      cancelled = true;
    };
  }, [ids]);

  if (loaded?.ids !== ids) return <p className="mt-4 text-xs text-slate-500">Loading graph…</p>;
  if (loaded.error) return <p className="mt-4 text-xs text-rose-500">Could not load the graph: {loaded.error}</p>;
  if (loaded.rows.length === 0) {
    return <p className="mt-4 text-xs text-slate-500">No graph saved for this day yet. It comes in with the 1080 sync.</p>;
  }
  return <RunOfTwoGraphView day={day} rows={loaded.rows} />;
}
