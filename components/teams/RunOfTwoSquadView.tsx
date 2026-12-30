"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  CHART_AXIS_LINE,
  CHART_AXIS_TICK,
  CHART_GRID,
  CHART_REFERENCE_STROKE,
  CHART_TOOLTIP_STYLE,
} from "@/components/athletes/chartTheme";
import ZoomableChart from "@/components/charts/ZoomableChart";
import { Card, Seg } from "@/components/teamGps/ui";
import { KIT_LABEL, RO2_METRICS, type CurveMetric, type Kit, type RunOfTwoMetricDef } from "@/lib/runOfTwo";
import {
  averageCurve,
  fastestCurve,
  ordinal,
  PADS_PARTS,
  padsChange,
  playerProfiles,
  playerValue,
  RO2_COLUMNS,
  RO2_HEADLINES,
  ro2Metric,
  RUN_PARTS,
  SIDE_GAP_METRICS,
  sideColour,
  sideResult,
  sideText,
  squadColour,
  squadColumn,
  squadFindings,
  startTurnLayout,
  turnCentred,
  valueUnit,
  type RunOfTwoPlayer,
} from "@/lib/runOfTwoSquad";

/** Everything below the controls on the squad run between wickets page. */

type Props = {
  players: RunOfTwoPlayer[];
  kit: Kit;
  /** The table's own switch sets the same choice as the bar at the top of the page. */
  onKit: (kit: Kit) => void;
  total: boolean;
};

const signed = (v: number, digits: number) => {
  const r = Number(v.toFixed(digits)) || 0;
  return `${r > 0 ? "+" : ""}${r.toFixed(digits)}`;
};

function Headlines({ players }: { players: RunOfTwoPlayer[] }) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {RO2_HEADLINES.map((h) => {
        const m = ro2Metric(h.key);
        const change = padsChange(players, m);
        return (
          <div key={h.key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs text-slate-500">
              {h.label} ({m.unit})
            </p>
            <dl className="mt-2 grid grid-cols-2 gap-2">
              {(["no_pads", "pads"] as const).map((k) => {
                const avg = squadColumn(players, m, k).average;
                return (
                  <div key={k}>
                    <dt className="text-[11px] text-slate-500">{k === "pads" ? "Pads" : "No pads"}</dt>
                    <dd className="text-xl font-semibold tabular-nums text-slate-900">{avg == null ? "—" : avg.toFixed(m.digits)}</dd>
                  </div>
                );
              })}
            </dl>
            <p className="mt-2 text-xs text-slate-500">
              {change ? `Pads ${signed(change.diff, m.digits)} ${m.unit}, worse in ${change.worseCount} of ${change.n}` : "Needs efforts in each kit"}
            </p>
          </div>
        );
      })}
    </div>
  );
}

function PadsCost({ players }: { players: RunOfTwoPlayer[] }) {
  const rows = PADS_PARTS.flatMap((x) => {
    const c = padsChange(players, ro2Metric(x.key));
    return c ? [{ ...x, c }] : [];
  });
  const max = Math.max(5, ...rows.map((r) => Math.abs(r.c.worsePct)));
  return (
    <Card title="What the pads cost" subtitle="Squad average, players with efforts both ways">
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">Needs players with efforts both with and without pads.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map(({ key, label, c }) => (
            <li key={key} className="text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">{label}</span>
                <span className="font-semibold tabular-nums text-slate-800">
                  {Math.abs(c.worsePct) < 0.5 ? "No change" : `${Math.abs(c.worsePct).toFixed(1)}% ${c.worsePct > 0 ? "worse" : "better"}`}
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-slate-100">
                <div
                  className="h-2 rounded-full"
                  style={{ width: `${(Math.abs(c.worsePct) / max) * 100}%`, background: c.worsePct >= 0 ? "#f59e0b" : "#84cc16" }}
                />
              </div>
              <p className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                {c.without.toFixed(c.metric.digits)} to {c.with.toFixed(c.metric.digits)} {c.metric.unit} · worse in {c.worseCount} of {c.n}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const CURVES: { v: CurveMetric; label: string; unit: string }[] = [
  { v: "speed", label: "Speed", unit: "km/h" },
  { v: "force", label: "Force", unit: "N/kg" },
  { v: "power", label: "Power", unit: "W/kg" },
];
/** Blue and lime stay reserved for left and right. */
const PLAYER_COLORS = ["#f43f5e", "#7c3aed", "#0d9488", "#f59e0b"];

function CompareRuns({ players, kit }: { players: RunOfTwoPlayer[]; kit: Kit }) {
  const [metric, setMetric] = useState<CurveMetric>("speed");
  const [picked, setPicked] = useState<string[]>([]);
  const shown = picked.flatMap((id) => players.find((p) => p.athleteId === id) ?? []);
  const other: Kit = kit === "pads" ? "no_pads" : "pads";
  const unit = CURVES.find((c) => c.v === metric)!.unit;

  const { data, lines } = useMemo(() => {
    const chosen = picked.flatMap((id) => players.find((p) => p.athleteId === id) ?? []);
    const rows = new Map<number, Record<string, number | null>>();
    const put = (x: number, key: string, y: number | null) => rows.set(x, { ...(rows.get(x) ?? { x }), [key]: y });
    const avg = averageCurve(players, kit, metric);
    avg.forEach((p) => put(p.x, "avg", p.y));
    const otherAvg = chosen.length ? [] : averageCurve(players, other, metric);
    otherAvg.forEach((p) => put(p.x, "other", p.y));
    const curves = Object.fromEntries(chosen.map((p) => [p.athleteId, fastestCurve(p, kit)]));
    turnCentred(curves, metric).forEach((r) => chosen.forEach((p) => put(r.x, p.athleteId, r[p.athleteId] ?? null)));
    const dash = (k: Kit) => (k === "pads" ? "7 5" : undefined);
    return {
      data: [...rows.values()].sort((a, b) => a.x! - b.x!),
      lines: [
        ...(avg.length ? [{ key: "avg", name: chosen.length ? "Squad average" : `Squad average, ${KIT_LABEL[kit].toLowerCase()}`, color: "#0f172a", dash: dash(kit) }] : []),
        ...(otherAvg.length ? [{ key: "other", name: `Squad average, ${KIT_LABEL[other].toLowerCase()}`, color: "#94a3b8", dash: dash(other) }] : []),
        ...chosen.flatMap((p, i) => {
          const c = curves[p.athleteId];
          return c ? [{ key: p.athleteId, name: `${p.name} ${c.time.toFixed(2)} s`, color: PLAYER_COLORS[i]!, dash: dash(kit) }] : [];
        }),
      ],
    };
  }, [players, picked, kit, other, metric]);

  return (
    <Card
      title="Compare efforts"
      subtitle={`Each player's fastest effort ${KIT_LABEL[kit].toLowerCase()}, lined up at the turn. Dashed = with pads.`}
      right={<Seg value={metric} onChange={setMetric} options={CURVES.map((c) => ({ v: c.v, label: c.label }))} />}
    >
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <select
          aria-label="Add a player to the graph"
          value=""
          disabled={shown.length >= PLAYER_COLORS.length}
          onChange={(e) => e.target.value && setPicked((v) => [...v, e.target.value])}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
        >
          <option value="">{shown.length >= PLAYER_COLORS.length ? "Four players at most" : "Add a player…"}</option>
          {players
            .filter((p) => !picked.includes(p.athleteId))
            .map((p) => (
              <option key={p.athleteId} value={p.athleteId}>
                {p.name}
              </option>
            ))}
        </select>
        {shown.map((p) => (
          <button
            key={p.athleteId}
            type="button"
            aria-label={`Remove ${p.name}`}
            onClick={() => setPicked((v) => v.filter((x) => x !== p.athleteId))}
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-600 hover:border-slate-300"
          >
            {p.name} ✕
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
        {lines.map((l) => (
          <span key={l.key} className="flex items-center gap-2">
            <svg width="26" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="26" y2="3" stroke={l.color} strokeWidth="3" strokeDasharray={l.dash} />
            </svg>
            {l.name}
          </span>
        ))}
      </div>
      {data.length === 0 ? (
        <p className="mt-4 text-xs text-slate-500">No graph data for these efforts.</p>
      ) : (
        <ZoomableChart title={`Run between wickets: ${metric} (${unit})`} height={280} className="mt-2">
          {(height) => (
            <ResponsiveContainer width="100%" height={height}>
              <LineChart data={data} margin={{ top: 18, right: 12, bottom: 4, left: 0 }}>
                <CartesianGrid {...CHART_GRID} />
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={[-18, 18]}
                  ticks={[-15, -10, -5, 0, 5, 10, 15]}
                  tick={CHART_AXIS_TICK}
                  axisLine={CHART_AXIS_LINE}
                  tickLine={false}
                  allowDataOverflow
                  tickFormatter={(v: number) => (v === 0 ? "Turn" : `${Math.abs(v)} m`)}
                />
                <YAxis tick={CHART_AXIS_TICK} axisLine={false} tickLine={false} width={44} tickFormatter={(v: number) => String(Math.round(v))} />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  labelStyle={{ color: "#e2e8f0" }}
                  itemStyle={{ color: "#e2e8f0" }}
                  labelFormatter={(v) => {
                    const x = Number(v);
                    return x === 0 ? "At the turn" : `${Math.abs(x).toFixed(1)} m ${x < 0 ? "before" : "after"} the turn`;
                  }}
                  formatter={(v, name) => [`${(Number(v) || 0).toFixed(1)} ${unit}`, name]}
                />
                {[{ x1: -5, x2: 0, name: "5 m in" }, { x1: 0, x2: 5, name: "5 m out" }].map((z) => (
                  <ReferenceArea
                    key={z.name}
                    x1={z.x1}
                    x2={z.x2}
                    fill="#94a3b8"
                    fillOpacity={0.12}
                    label={{ value: z.name, position: "insideTop", fill: "#64748b", fontSize: 11 }}
                  />
                ))}
                <ReferenceLine x={0} stroke={CHART_REFERENCE_STROKE} strokeDasharray="4 4" />
                {metric !== "speed" ? <ReferenceLine y={0} stroke={CHART_REFERENCE_STROKE} /> : null}
                {lines.map((l) => (
                  <Line
                    key={l.key}
                    dataKey={l.key}
                    name={l.name}
                    type="linear"
                    stroke={l.color}
                    strokeWidth={l.key === "avg" ? 3 : 2}
                    strokeDasharray={l.dash}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </ZoomableChart>
      )}
      <p className="mt-2 text-[0.7rem] text-slate-400">
        {metric === "speed"
          ? "The cable resists the run to the turn and helps on the run back, so expect a higher speed after the turn."
          : "Above zero is speeding up, below zero is braking."}
      </p>
    </Card>
  );
}

const GROUPS: { v: string; label: string; metrics: { m: RunOfTwoMetricDef; label: string }[] }[] = (() => {
  const out = [
    {
      v: "key",
      label: "Key measures",
      metrics: [...RO2_COLUMNS, { key: "ro2_turn_time", label: "Turn time" }].map((c) => ({ m: ro2Metric(c.key), label: c.label })),
    },
  ];
  const short: Record<string, string> = {
    Times: "Times",
    Start: "Start",
    "Deceleration: top speed to the turn": "Deceleration",
    "Change of direction: 5 m in": "5 m in",
    "Change of direction: 5 m out": "5 m out",
    "Change of direction: combined, 5 m in + 5 m out": "Turn combined",
    "Run back": "Run back",
  };
  for (const m of RO2_METRICS) {
    if (m.group) out.push({ v: m.group, label: short[m.group] ?? m.group, metrics: [] });
    out.at(-1)!.metrics.push({ m, label: m.label });
  }
  return out;
})();

function SquadResults({ players, kit, onKit, total }: Props) {
  const [group, setGroup] = useState("key");
  const [show, setShow] = useState<"results" | "change">("results");
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 }>({ col: 0, dir: 1 });
  const metrics = GROUPS.find((g) => g.v === group)!.metrics;

  const cols = metrics.map(({ m, label }) => {
    const { unit, digits } = valueUnit(m, total);
    if (show === "results") {
      const c = squadColumn(players, m, kit, total);
      return {
        label,
        unit,
        average: c.average == null ? "—" : c.average.toFixed(digits),
        cells: new Map([...c.cells].map(([id, x]) => [id, { v: x.value, text: x.value.toFixed(digits), bg: squadColour(x.z), title: `${x.rank} of ${c.cells.size}${x.z == null ? "" : `, ${Math.abs(x.z).toFixed(1)} SD ${x.z >= 0 ? "better" : "worse"} than average`}` }])),
      };
    }
    const cells = new Map<string, { v: number; text: string; bg?: string; title?: string }>();
    for (const p of players) {
      const a = playerValue(p, m, "no_pads", total);
      const b = playerValue(p, m, "pads", total);
      if (a != null && b != null) cells.set(p.athleteId, { v: b - a, text: signed(b - a, digits) });
    }
    const v = [...cells.values()].map((x) => x.v);
    return { label, unit, average: v.length ? signed(v.reduce((x, y) => x + y, 0) / v.length, digits) : "—", cells };
  });
  const sortCol = sort.col < 0 ? null : cols[Math.min(sort.col, cols.length - 1)]!;
  const sorted = [...players].sort((a, b) => {
    if (!sortCol) return a.name.localeCompare(b.name) * sort.dir;
    const x = sortCol.cells.get(a.athleteId)?.v;
    const y = sortCol.cells.get(b.athleteId)?.v;
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return (x - y) * sort.dir;
  });
  const by = (col: number, first: 1 | -1) => setSort((s) => ({ col, dir: s.col === col ? ((-s.dir) as 1 | -1) : first }));
  const arrow = (col: number) => (sort.col === col ? (sort.dir === 1 ? " ▲" : " ▼") : "");

  return (
    <Card
      title="Squad results"
      subtitle={
        show === "results"
          ? `Best effort of the day ${KIT_LABEL[kit].toLowerCase()}. Click a column to sort, a name to open the player.`
          : "Best effort with pads minus best effort without. Click a column to sort."
      }
      right={
        <Seg<Kit | "change">
          value={show === "change" ? "change" : kit}
          onChange={(v) => {
            setShow(v === "change" ? "change" : "results");
            if (v !== "change") onKit(v);
          }}
          options={[
            { v: "no_pads", label: KIT_LABEL.no_pads },
            { v: "pads", label: KIT_LABEL.pads },
            { v: "change", label: "Change with pads" },
          ]}
        />
      }
    >
      <div className="mt-3 overflow-x-auto pb-1">
        <Seg value={group} onChange={(v) => { setGroup(v); setSort({ col: 0, dir: 1 }); }} options={GROUPS.map((g) => ({ v: g.v, label: g.label }))} />
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[0.68rem] text-slate-500">
              <th scope="col" className="py-2 text-left font-medium">
                <button type="button" onClick={() => by(-1, 1)} className="hover:text-slate-800">Player{arrow(-1)}</button>
              </th>
              {cols.map((c, i) => (
                <th key={`${i}-${c.label}`} scope="col" className="px-1 py-2 text-center align-bottom font-medium">
                  <button type="button" onClick={() => by(i, metrics[i]!.m.better === "low" ? 1 : -1)} className="hover:text-slate-800">
                    {c.label}{arrow(i)}
                    <span className="block font-normal text-slate-400">{c.unit}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.athleteId} className="border-b border-slate-100">
                <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-medium text-slate-800">
                  <Link href={`/dashboard/athletes/${p.athleteId}#run_of_two`} className="hover:underline">
                    {p.name}
                  </Link>
                </th>
                {cols.map((c, i) => {
                  const x = c.cells.get(p.athleteId);
                  return (
                    <td key={i} title={x?.title} className="px-1 py-1.5 text-center tabular-nums text-slate-800" style={{ background: x?.bg }}>
                      {x?.text ?? "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-300 bg-slate-50 font-semibold text-slate-800">
              <th scope="row" className="py-2 text-left">Squad average</th>
              {cols.map((c, i) => (
                <td key={i} className="px-1 py-2 text-center tabular-nums">{c.average}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {show === "results" ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[0.7rem] text-slate-500">
          <span>Worse</span>
          <span
            aria-hidden="true"
            className="inline-block h-3 w-40 rounded-sm border border-slate-200"
            style={{ background: `linear-gradient(to right, ${squadColour(-2)}, ${squadColour(0)}, ${squadColour(2)})` }}
          />
          <span>Better</span>
          <span className="ml-2">
            White is the squad average. Colour gets stronger the further a score is from it, up to 2 standard deviations.
          </span>
        </div>
      ) : null}
    </Card>
  );
}

function StartVsTurn({ players, kit }: { players: RunOfTwoPlayer[]; kit: Kit }) {
  const chart = startTurnLayout(players, kit, 520, 300);
  return (
    <Card title="Where each player is quick" subtitle={`0–10 m time against turn time, ${KIT_LABEL[kit].toLowerCase()}. Dashed lines are the squad average.`}>
      {!chart ? (
        <p className="mt-3 text-xs text-slate-500">Needs at least three players.</p>
      ) : (
        <svg viewBox={`0 0 ${chart.W} ${chart.H}`} className="mt-3 w-full" role="img" aria-label="0 to 10 metre time against turn time for each player" fontSize={7.5}>
          <line x1={chart.ax} x2={chart.ax} y1={chart.pad.t} y2={chart.H - chart.pad.b} stroke="#cbd5e1" strokeDasharray="4 4" />
          <line x1={chart.pad.l} x2={chart.W - chart.pad.r} y1={chart.ay} y2={chart.ay} stroke="#cbd5e1" strokeDasharray="4 4" />
          <g fill="#64748b">
            <text x={chart.W - chart.pad.r} y={chart.pad.t - 3} textAnchor="end">Quick start, quick turn</text>
            <text x={chart.pad.l} y={chart.pad.t - 3}>Slow start, quick turn</text>
            <text x={chart.W - chart.pad.r} y={chart.H - chart.pad.b - 3} textAnchor="end">Quick start, slow turn</text>
            <text x={chart.pad.l} y={chart.H - chart.pad.b - 3}>Slow start, slow turn</text>
            {chart.xTicks.map((t) => (
              <text key={t} x={chart.px(t)} y={chart.H - chart.pad.b + 9} textAnchor="middle">{t.toFixed(1)}</text>
            ))}
            {chart.yTicks.map((t) => (
              <text key={t} x={chart.pad.l - 5} y={chart.py(t) + 2.5} textAnchor="end">{t.toFixed(1)}</text>
            ))}
            <text x={(chart.W + chart.pad.l) / 2} y={chart.H - 3} textAnchor="middle">
              0–10 m time (s), quicker to the right. Up = quicker turn time (s).
            </text>
          </g>
          {chart.labels.map(({ q, left, y }) => (
            <g key={q.p.athleteId}>
              <title>{`${q.p.name}: 0–10 m ${q.x.toFixed(2)} s, turn ${q.y.toFixed(2)} s`}</title>
              <circle cx={chart.px(q.x)} cy={chart.py(q.y)} r={3.2} fill="#0f172a" />
              <text x={chart.px(q.x) + (left ? -6 : 6)} y={y} textAnchor={left ? "end" : "start"} fill="#0f172a">{q.p.name}</text>
            </g>
          ))}
        </svg>
      )}
    </Card>
  );
}

const TH = "px-1 py-2 text-center font-medium";
const NAME_CELL = "whitespace-nowrap py-1.5 pr-3 text-left font-medium text-slate-800";

function PartsTable({ players }: { players: RunOfTwoPlayer[] }) {
  const profiles = playerProfiles(players);
  return (
    <Card title="Strongest and weakest part of the run" subtitle="Rank in the squad for each part, averaged across the efforts with and without pads">
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[620px] text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[0.68rem] text-slate-500">
              <th scope="col" className="py-2 pr-3 text-left font-medium">Player</th>
              {RUN_PARTS.map((q) => (
                <th key={q.key} scope="col" className={TH}>{q.label}</th>
              ))}
              <th scope="col" className="py-2 pl-4 text-left font-medium">Strongest</th>
              <th scope="col" className="py-2 pl-4 text-left font-medium">Weakest</th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.athleteId} className="border-b border-slate-100">
                <th scope="row" className={NAME_CELL}>{p.name}</th>
                {p.parts.map((x, i) => (
                  <td
                    key={RUN_PARTS[i]!.key}
                    className="px-1 py-1.5 text-center tabular-nums text-slate-800"
                    style={{ background: squadColour(x?.z) }}
                    title={x ? `${Math.abs(x.z).toFixed(1)} SD ${x.z >= 0 ? "better" : "worse"} than average` : undefined}
                  >
                    {x ? ordinal(x.rank) : "—"}
                  </td>
                ))}
                <td className="py-1.5 pl-4 text-slate-700">{p.strongest ?? "—"}</td>
                <td className="py-1.5 pl-4 text-slate-700">{p.weakest ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[0.7rem] text-slate-500">
        Same colours as the squad results: green is better than the squad average, red is worse. Strongest and weakest compare a
        player&apos;s own parts, so a quick player&apos;s weakest part can still be green. Parts too close to
        separate are listed together. &quot;Even&quot; means there is little between all of them.
      </p>
    </Card>
  );
}

function SidesTable({ players }: { players: RunOfTwoPlayer[] }) {
  return (
    <Card title="Left vs right" subtitle="The better side and by how much, averaged across the efforts with and without pads">
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[0.68rem] text-slate-500">
              <th scope="col" className="py-2 pr-3 text-left font-medium">Player</th>
              {SIDE_GAP_METRICS.map((g) => (
                <th key={g.key} scope="col" className={TH}>{g.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.athleteId} className="border-b border-slate-100">
                <th scope="row" className={NAME_CELL}>{p.name}</th>
                {SIDE_GAP_METRICS.map((g) => {
                  const r = sideResult(p, g.key, g.limit);
                  return (
                    <td
                      key={g.key}
                      className={`px-1 py-1.5 text-center tabular-nums ${r?.flagged ? "font-semibold text-slate-900" : "text-slate-500"}`}
                      style={{ background: sideColour(r) }}
                    >
                      {sideText(r)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[0.7rem] text-slate-500">
        Coloured = the same side was better both with and without pads, by more than normal variation (blue left, lime right).
        0–10 m compares the starting foot, the turn compares turning direction. With one effort per side in each kit, treat
        these as a reason to retest, not a finding.
      </p>
    </Card>
  );
}

export default function RunOfTwoSquadView({ players, kit, onKit, total }: Props) {
  const findings = useMemo(() => squadFindings(players), [players]);
  return (
    <>
      <Card title="Key points">
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-700 marker:text-lime-500">
          {findings.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </Card>
      <Headlines players={players} />
      <SquadResults players={players} kit={kit} onKit={onKit} total={total} />
      <CompareRuns players={players} kit={kit} />
      <div className="grid gap-x-5 lg:grid-cols-[2fr_3fr]">
        <PadsCost players={players} />
        <StartVsTurn players={players} kit={kit} />
      </div>
      <div className="grid gap-x-5 lg:grid-cols-[3fr_2fr]">
        <PartsTable players={players} />
        <SidesTable players={players} />
      </div>
    </>
  );
}
