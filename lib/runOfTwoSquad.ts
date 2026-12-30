import { rankValues, worsening } from "@/lib/teamReport";
import {
  alignCurves,
  bestRunOfTwo,
  KIT_LABEL,
  RO2_METRICS,
  runOfTwoCurve,
  totalUnit,
  type CurveMetric,
  type Kit,
  type RunOfTwoCurvePoint,
  type RunOfTwoDay,
  type RunOfTwoLeg,
  type RunOfTwoMetricDef,
  type RunOfTwoRep,
} from "@/lib/runOfTwo";

/**
 * Run between wickets reports: the sums behind the squad page, the squad PDF
 * and the player PDF, so all three always show the same numbers. No data
 * access here (that's lib/runOfTwoReportData.ts).
 */

export type RunOfTwoSeriesRow = {
  session_id: string;
  rep_index: number;
  legs: RunOfTwoLeg[];
  mass_kg: number | string | null;
};

export type RunOfTwoPlayer = {
  athleteId: string;
  name: string;
  day: RunOfTwoDay;
  series: RunOfTwoSeriesRow[];
};

export const KITS: Kit[] = ["no_pads", "pads"];

export function ro2Metric(key: string): RunOfTwoMetricDef {
  return RO2_METRICS.find((m) => m.key === key)!;
}

/** The four numbers that show where a run of 2 is won or lost. */
export const RO2_HEADLINES: { key: string; label: string }[] = [
  { key: "ro2_time", label: "Total time" },
  { key: "ro2_0_10m_time", label: "0–10 m" },
  { key: "ro2_turn_time", label: "Turn time" },
  { key: "ro2_run1_top_speed", label: "Max velocity, run to turn" },
];

/** Short table columns, in running order. The full list is RO2_METRICS. */
export const RO2_COLUMNS: { key: string; label: string }[] = [
  { key: "ro2_time", label: "Total" },
  { key: "ro2_0_10m_time", label: "0–10 m" },
  { key: "ro2_run1_top_speed", label: "Max velocity" },
  { key: "ro2_turn_in_time", label: "5 m in" },
  { key: "ro2_decel_peak_force", label: "Peak decel force" },
  { key: "ro2_in_avg_force", label: "Avg decel force" },
  { key: "ro2_turn_out_time", label: "5 m out" },
  { key: "ro2_out_peak_force", label: "Peak accel force" },
  { key: "ro2_out_avg_force", label: "Avg accel force" },
];

const mean = (v: number[]): number | null => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

/** A player's best for a metric; force and power as totals (N, W) when asked and body weight is known. */
export function playerValue(p: RunOfTwoPlayer, m: RunOfTwoMetricDef, kit: Kit, total = false): number | null {
  const v = bestRunOfTwo(p.day, m, kit);
  if (v == null || !total || !/\/kg$/.test(m.unit)) return v;
  return p.day.massKg ? v * p.day.massKg : null;
}

export function valueUnit(m: RunOfTwoMetricDef, total: boolean): { unit: string; digits: number } {
  return total && /\/kg$/.test(m.unit) ? { unit: m.unit.replace("/kg", ""), digits: 0 } : { unit: m.unit, digits: m.digits };
}

/** Fewest players for an average and spread worth comparing against. */
const MIN_SQUAD = 6;

/** Standard deviations from the group's average, + = better. Null with too few values or no spread. */
export function squadZ(values: number[], better: "low" | "high"): number[] | null {
  if (values.length < MIN_SQUAD) return null;
  const avg = mean(values)!;
  const sd = Math.sqrt(values.reduce((n, v) => n + (v - avg) ** 2, 0) / (values.length - 1));
  if (!(sd > 0)) return null;
  return values.map((v) => ((v - avg) / sd) * (better === "low" ? -1 : 1));
}

const BETTER = [110, 231, 154];
const WORSE = [249, 143, 143];
/** Full colour from here out (about 2 to 3 in 100 players each side on a bell curve). */
export const FULL_COLOUR_SD = 2;

/** White at the squad average, fading to green (better) or red (worse) by 2 standard deviations. */
export function squadColour(z: number | null | undefined): string {
  if (z == null || !Number.isFinite(z)) return "#ffffff";
  const share = Math.min(1, Math.abs(z) / FULL_COLOUR_SD);
  return `#${(z > 0 ? BETTER : WORSE).map((c) => Math.round(255 + (c - 255) * share).toString(16).padStart(2, "0")).join("")}`;
}

export type SquadColumn = {
  metric: RunOfTwoMetricDef;
  average: number | null;
  /** `z`: standard deviations better (+) or worse (-) than the squad average. Null when there are too few players. */
  cells: Map<string, { value: number; rank: number; z: number | null }>;
};

/** Values, ranks, distance from the squad average and the average itself, for one metric. */
export function squadColumn(players: RunOfTwoPlayer[], metric: RunOfTwoMetricDef, kit: Kit, total = false): SquadColumn {
  const entries = players.flatMap((p) => {
    const value = playerValue(p, metric, kit, total);
    return value == null ? [] : [{ id: p.athleteId, value }];
  });
  // Ranked and coloured on what is shown, so two players on 2.41 s tie and look the same.
  const digits = valueUnit(metric, total).digits;
  const shown = entries.map((e) => ({ id: e.id, value: Number(e.value.toFixed(digits)) }));
  const ranks = rankValues(shown, metric.better === "low");
  const zs = squadZ(shown.map((e) => e.value), metric.better);
  return {
    metric,
    average: mean(entries.map((e) => e.value)),
    cells: new Map(
      entries.map((e, i) => [e.id, { value: e.value, rank: ranks.get(e.id)!, z: zs?.[i] ?? null }])
    ),
  };
}

export type PadsChange = {
  metric: RunOfTwoMetricDef;
  /** Players with a run in both kits: only they are counted. */
  n: number;
  without: number;
  with: number;
  diff: number;
  /** Plus = worse with pads, whichever way the metric runs. */
  worsePct: number;
  worseCount: number;
};

export function padsChange(players: RunOfTwoPlayer[], metric: RunOfTwoMetricDef): PadsChange | null {
  const pairs = players.flatMap((p) => {
    const a = playerValue(p, metric, "no_pads");
    const b = playerValue(p, metric, "pads");
    return a == null || b == null ? [] : [{ a, b, worse: worsening(b, a, metric.better === "low") ?? 0 }];
  });
  if (pairs.length === 0) return null;
  const without = mean(pairs.map((x) => x.a))!;
  const withPads = mean(pairs.map((x) => x.b))!;
  return {
    metric,
    n: pairs.length,
    without,
    with: withPads,
    diff: withPads - without,
    worsePct: worsening(withPads, without, metric.better === "low") ?? 0,
    worseCount: pairs.filter((x) => x.worse > 0).length,
  };
}

/** Parts of the run the pads can cost, in running order. Fixed distances, so bat reach doesn't matter. */
export const PADS_PARTS: { key: string; label: string }[] = [
  { key: "ro2_0_10m_time", label: "0–10 m time" },
  { key: "ro2_run1_top_speed", label: "Max velocity, run to turn" },
  { key: "ro2_turn_in_time", label: "5 m in: time" },
  { key: "ro2_in_avg_force", label: "5 m in: average force" },
  { key: "ro2_turn_out_time", label: "5 m out: time" },
  { key: "ro2_out_avg_force", label: "5 m out: average force" },
];

/** Metres covered over the run, averaged per kit. With the bat, players turn earlier. */
export function averageDistance(players: RunOfTwoPlayer[], kit: Kit): number | null {
  return mean(
    players.flatMap((p) => {
      const d = mean(
        p.day.reps.filter((r) => !r.excluded && r.kit === kit).flatMap((r) => (r.values.ro2_distance ? [r.values.ro2_distance] : []))
      );
      return d == null ? [] : [d];
    })
  );
}

// ─── Left vs right ───────────────────────────────────────────────────────────

/**
 * Metrics worth comparing side to side, and the average gap (%, across both
 * kits) a player needs before it's more than run-to-run variation.
 *
 * From 15 WA Cricket players, 28 Dec 2026: how far each player's gap without
 * pads disagreed with her gap with pads gives the variation in one gap, and
 * these are the 95% limits for the average of two.
 *
 * 5 m in and 5 m out are left out on purpose. Their side gaps ran opposite ways
 * (r = -0.7) and cancelled in the turn time. Most of each came from the last half
 * metre around the turn, i.e. where 1080 splits the two lengths, and what was left
 * didn't repeat between kits. The whole turn doesn't depend on that split.
 */
export const SIDE_GAP_METRICS: { key: string; label: string; limit: number }[] = [
  { key: "ro2_time", label: "Total time", limit: 3 },
  { key: "ro2_0_10m_time", label: "0–10 m", limit: 4 },
  { key: "ro2_turn_time", label: "Turn time", limit: 2.5 },
  { key: "ro2_cod_avg_force", label: "Turn avg force", limit: 4 },
];

export type SideResult = {
  /** Average gap across the kits, as a share of the better side. Plus = right better, minus = left. */
  gap: number;
  /** Same side better in both kits, by more than the limit. */
  flagged: boolean;
};

export function sideResult(p: RunOfTwoPlayer, key: string, limit: number): SideResult | null {
  const m = ro2Metric(key);
  const gaps = KITS.flatMap((kit) => {
    const l = bestRunOfTwo(p.day, m, kit, "left");
    const r = bestRunOfTwo(p.day, m, kit, "right");
    if (l == null || r == null) return [];
    const best = m.better === "low" ? Math.min(l, r) : Math.max(l, r);
    return [((m.better === "low" ? l - r : r - l) / best) * 100];
  });
  const gap = mean(gaps);
  if (gap == null) return null;
  return { gap, flagged: gaps.length === 2 && gaps[0]! * gaps[1]! > 0 && Math.abs(gap) >= limit };
}

export const sideText = (r: SideResult | null): string =>
  r == null ? "–" : Math.abs(r.gap) < 0.05 ? "Even" : `${r.gap > 0 ? "R" : "L"} ${Math.abs(r.gap).toFixed(1)}%`;

// ─── Where each player stands out ────────────────────────────────────────────

export const RUN_PARTS: { key: string; label: string }[] = [
  { key: "ro2_0_10m_time", label: "Start" },
  { key: "ro2_run1_top_speed", label: "Max velocity" },
  { key: "ro2_turn_in_time", label: "Into the turn" },
  { key: "ro2_turn_out_time", label: "Out of the turn" },
];

/** A player whose parts all sit within this many standard deviations of each other has no strong or weak one. */
const EVEN_SD = 0.5;
/** Parts this close to the strongest (or weakest) one share the label: too close to pick between. */
const TIE_SD = 0.25;

export type PlayerProfile = {
  athleteId: string;
  name: string;
  /** In RUN_PARTS order. Null when there is nothing to compare. */
  parts: ({ z: number; rank: number } | null)[];
  /**
   * Best and worst of her own parts, each judged against the squad. Near ties are
   * listed together ("Start, max velocity"). "Even" when there's little between them all.
   */
  strongest: string | null;
  weakest: string | null;
};

/** How each part of the run compares with the squad, averaged over both kits. */
export function playerProfiles(players: RunOfTwoPlayer[]): PlayerProfile[] {
  const columns = RUN_PARTS.map(({ key }) => {
    const m = ro2Metric(key);
    const byPlayer = new Map<string, number[]>();
    for (const kit of KITS) {
      const vals = players.flatMap((p) => {
        const v = playerValue(p, m, kit);
        return v == null ? [] : [{ id: p.athleteId, v }];
      });
      squadZ(vals.map((x) => x.v), m.better)?.forEach((z, i) => {
        const id = vals[i]!.id;
        byPlayer.set(id, [...(byPlayer.get(id) ?? []), z]);
      });
    }
    const entries = [...byPlayer].map(([id, z]) => ({ id, value: mean(z)! }));
    const ranks = rankValues(entries, false);
    return new Map(entries.map((e) => [e.id, { z: e.value, rank: ranks.get(e.id)! }]));
  });
  return players.map((p) => {
    const parts = columns.map((c) => c.get(p.athleteId) ?? null);
    const known = parts.flatMap((x, i) => (x ? [{ label: RUN_PARTS[i]!.label, z: x.z }] : [])).sort((a, b) => b.z - a.z);
    const top = known[0];
    const low = known.at(-1);
    const compare = known.length >= 2 && top && low;
    const even = compare && top.z - low.z < EVEN_SD;
    return {
      athleteId: p.athleteId,
      name: p.name,
      parts,
      strongest: !compare ? null : even ? "Even" : list(known.filter((x) => top.z - x.z < TIE_SD)),
      weakest: !compare ? null : even ? "Even" : list(known.filter((x) => x.z - low.z < TIE_SD).reverse()),
    };
  });
}

/** "Out of the turn, start": the first one keeps its capital. */
function list(parts: { label: string }[]): string {
  return parts.map((x, i) => (i ? x.label.charAt(0).toLowerCase() + x.label.slice(1) : x.label)).join(", ");
}

export function ordinal(n: number): string {
  const tens = n % 100;
  return `${n}${tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

/** Tint for a flagged side: the app's left blue and right lime, lightened. */
export const sideColour = (r: SideResult | null): string | undefined => (!r?.flagged ? undefined : r.gap > 0 ? "#d9f99d" : "#bfdbfe");

// ─── Curves ──────────────────────────────────────────────────────────────────

export type PlayerCurve = { points: RunOfTwoCurvePoint[]; turn: number; time: number; rep: RunOfTwoRep };

/** Curve for the fastest run in a kit (and side, when given). Null when no graph was saved. */
export function fastestCurve(p: Pick<RunOfTwoPlayer, "day" | "series">, kit: Kit, side?: "left" | "right"): PlayerCurve | null {
  const rowFor = (r: RunOfTwoRep) => p.series.find((s) => s.session_id === r.sessionId && s.rep_index === r.repIndex);
  const rep = p.day.reps
    .filter((r) => !r.excluded && r.kit === kit && (side == null || r.side === side) && r.values.ro2_time && rowFor(r))
    .sort((a, b) => a.values.ro2_time! - b.values.ro2_time!)[0];
  if (!rep) return null;
  const row = rowFor(rep)!;
  const kg = Number(row.mass_kg);
  const points = runOfTwoCurve(row.legs, Number.isFinite(kg) && kg > 0 ? kg : null);
  if (points.length === 0) return null;
  return { points, turn: row.legs[0]!.d.at(-1)!, time: rep.values.ro2_time!, rep };
}

export type CurveRow = { x: number } & Record<string, number | null>;

/**
 * Curves on one axis, measured from the turn (minus = on the way there), so
 * players who turned at slightly different spots still line up.
 */
export function turnCentred(curves: Record<string, PlayerCurve | null>, metric: CurveMetric): CurveRow[] {
  const START = 25; // m, longer than any run between wickets
  const shifted: Record<string, RunOfTwoCurvePoint[]> = {};
  for (const [k, c] of Object.entries(curves)) {
    if (c) shifted[k] = c.points.map((p) => ({ ...p, distance: p.distance - c.turn + START }));
  }
  return alignCurves(shifted, metric, "distance")
    .map((r) => {
      const at = Number(r.x);
      const row: CurveRow = { ...r, x: Math.round((at - START) * 10) / 10 };
      // alignCurves holds the first value before a curve starts; blank it instead.
      for (const [k, c] of Object.entries(shifted)) if (at < c[0]!.distance - 1e-9) row[k] = null;
      return row;
    })
    .filter((r) => Object.entries(r).some(([k, v]) => k !== "x" && v != null));
}

/** Average line across players, drawn only where at least 80% of them have data. */
export function averageCurve(players: RunOfTwoPlayer[], kit: Kit, metric: CurveMetric): { x: number; y: number }[] {
  const curves = Object.fromEntries(players.map((p) => [p.athleteId, fastestCurve(p, kit)]));
  const n = Object.values(curves).filter(Boolean).length;
  if (n === 0) return [];
  return turnCentred(curves, metric).flatMap((r) => {
    const v = Object.entries(r).flatMap(([k, y]) => (k !== "x" && y != null ? [y] : []));
    return v.length >= n * 0.8 ? [{ x: r.x, y: mean(v)! }] : [];
  });
}

// ─── Start vs turn chart ─────────────────────────────────────────────────────

/**
 * Layout for the 0–10 m against turn time chart (page and PDF draw the same
 * one). Both axes are flipped, so quicker is right and up. Each name takes the
 * first spot clear of other names and dots: right of its dot, left, then higher
 * or lower. Null with fewer than three players.
 */
export function startTurnLayout(players: RunOfTwoPlayer[], kit: Kit, W: number, H: number) {
  const pts = players.flatMap((player) => {
    const x = playerValue(player, ro2Metric("ro2_0_10m_time"), kit);
    const y = playerValue(player, ro2Metric("ro2_turn_time"), kit);
    return x == null || y == null ? [] : [{ player, x, y }];
  });
  if (pts.length < 3) return null;
  const pad = { l: 30, r: 8, t: 12, b: 24 };
  const range = (v: number[]) => {
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const m = (hi - lo) * 0.1 || 0.05;
    return [lo - m, hi + m] as const;
  };
  const [x0, x1] = range(pts.map((q) => q.x));
  const [y0, y1] = range(pts.map((q) => q.y));
  const px = (v: number) => pad.l + ((x1 - v) / (x1 - x0)) * (W - pad.l - pad.r);
  const py = (v: number) => pad.t + ((v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const ticks = (lo: number, hi: number) => {
    const out: number[] = [];
    for (let t = Math.ceil(lo * 10) / 10; t <= hi; t = Math.round((t + 0.1) * 10) / 10) out.push(t);
    return out;
  };

  const placed: { x0: number; x1: number; y: number }[] = [];
  const dots = pts.map((q) => ({ x: px(q.x), y: py(q.y) }));
  const labels = [...pts]
    .sort((a, b) => a.y - b.y)
    .map((q) => {
      const cx = px(q.x);
      const cy = py(q.y);
      const len = q.player.name.length * 4.2;
      const box = (s: { left: boolean; y: number }) =>
        s.left ? { x0: cx - 6 - len, x1: cx - 6, y: s.y } : { x0: cx + 6, x1: cx + 6 + len, y: s.y };
      const spots = [0, 8, -8, 16, -16, 24].flatMap((dy) => [false, true].map((left) => ({ left, y: cy + 2.5 + dy })));
      const spot =
        spots.find((s) => {
          const r = box(s);
          return (
            r.x0 >= pad.l &&
            r.x1 <= W - 2 &&
            !placed.some((o) => o.x0 < r.x1 && r.x0 < o.x1 && Math.abs(o.y - r.y) < 7.5) &&
            !dots.some((d) => d.x > r.x0 - 3 && d.x < r.x1 + 3 && Math.abs(d.y - (r.y - 2.5)) < 6 && (d.x !== cx || d.y !== cy))
          );
        }) ?? spots[0]!;
      placed.push(box(spot));
      return { q: { p: q.player, x: q.x, y: q.y }, left: spot.left, y: spot.y };
    });
  return {
    W,
    H,
    pad,
    px,
    py,
    ax: px(mean(pts.map((q) => q.x))!),
    ay: py(mean(pts.map((q) => q.y))!),
    xTicks: ticks(x0, x1),
    yTicks: ticks(y0, y1),
    labels,
  };
}

// ─── Plain-language findings ─────────────────────────────────────────────────

const s2 = (v: number) => `${v.toFixed(2)} s`;
/** Table label to mid-sentence wording: "Avg decel force" -> "average deceleration force". */
const lower = (label: string) =>
  (label.charAt(0).toLowerCase() + label.slice(1)).replace(/^avg/, "average").replace("decel ", "deceleration ").replace("accel ", "acceleration ");
const join = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function squadFindings(players: RunOfTwoPlayer[]): string[] {
  const out: string[] = [];
  const time = ro2Metric("ro2_time");
  const quickest = KITS.flatMap((kit) => {
    const best = [...squadColumn(players, time, kit).cells].filter(([, c]) => c.rank === 1);
    if (!best.length) return [];
    return [{
      who: join(best.map(([id]) => players.find((p) => p.athleteId === id)!.name)),
      what: `${KIT_LABEL[kit].toLowerCase()} (${s2(best[0]![1].value)})`,
    }];
  });
  if (quickest.length === 2 && quickest[0]!.who === quickest[1]!.who) {
    out.push(`Quickest: ${quickest[0]!.who}, both ${quickest[0]!.what} and ${quickest[1]!.what}.`);
  } else if (quickest.length) {
    out.push(`Quickest: ${quickest.map((q) => `${q.who} ${q.what}`).join(", ")}.`);
  }

  const total = padsChange(players, time);
  if (total) {
    const dir = total.diff >= 0 ? "added" : "took off";
    let text = `Pads ${dir} ${s2(Math.abs(total.diff))} on average (${total.without.toFixed(2)} to ${s2(total.with)}). ${total.worseCount} of ${total.n} players were slower.`;
    const a = averageDistance(players, "no_pads");
    const b = averageDistance(players, "pads");
    if (a != null && b != null && a - b >= 0.3) {
      text += ` The efforts with pads were also ${(a - b).toFixed(1)} m shorter, most likely because the bat lets players turn earlier, so the real cost is higher than the total time shows.`;
    }
    out.push(text);
  }

  const parts = PADS_PARTS.flatMap((x) => {
    const c = padsChange(players, ro2Metric(x.key));
    return c && !x.key.includes("force") ? [{ label: x.label.replace(": ", " "), pct: c.worsePct }] : [];
  }).sort((a, b) => b.pct - a.pct);
  if (parts.length >= 2 && parts[0]!.pct >= 1) {
    out.push(
      `The biggest cost of pads is ${lower(parts[0]!.label)} (${parts[0]!.pct.toFixed(0)}% worse). The smallest is ${lower(parts.at(-1)!.label)} (${parts.at(-1)!.pct < 0.5 ? "no real change" : `${parts.at(-1)!.pct.toFixed(0)}%`}).`
    );
  }

  const flagged = players.flatMap((p) => {
    const parts = SIDE_GAP_METRICS.flatMap((g) => {
      const r = sideResult(p, g.key, g.limit);
      return r?.flagged ? [`${lower(g.label)} ${r.gap > 0 ? "right" : "left"}`] : [];
    });
    return parts.length ? [`${p.name} (${parts.join(", ")})`] : [];
  });
  out.push(
    flagged.length
      ? `Better on one side both with and without pads: ${join(flagged)}. Retest before acting on it.`
      : "No player had a left/right difference that held both with and without pads."
  );
  return out;
}

/** The same, for one player. */
export function playerFindings(p: RunOfTwoPlayer): string[] {
  const out: string[] = [];
  const c = padsChange([p], ro2Metric("ro2_time"));
  if (c) {
    const same = Math.abs(c.diff) < 0.005;
    let text = same
      ? `The best effort was the same with and without pads (${s2(c.with)}).`
      : `The best effort was ${s2(Math.abs(c.diff))} ${c.diff > 0 ? "slower" : "quicker"} with pads (${c.without.toFixed(2)} to ${s2(c.with)}).`;
    const a = averageDistance([p], "no_pads");
    const b = averageDistance([p], "pads");
    if (a != null && b != null && a - b >= 0.3) {
      text += ` The efforts with pads were ${(a - b).toFixed(1)} m shorter, most likely because the bat lets the turn happen earlier, so compare the 0–10 m and turn times too.`;
    }
    out.push(text);
  }
  const parts = PADS_PARTS.flatMap((x) => {
    const d = padsChange([p], ro2Metric(x.key));
    return d && !x.key.includes("force") ? [{ label: x.label.replace(": ", " "), pct: d.worsePct }] : [];
  }).sort((a, b) => b.pct - a.pct);
  if (parts.length && parts[0]!.pct >= 2) out.push(`The biggest cost of pads is ${lower(parts[0]!.label)} (${parts[0]!.pct.toFixed(0)}% worse).`);

  const sides = SIDE_GAP_METRICS.flatMap((g) => {
    const r = sideResult(p, g.key, g.limit);
    return r?.flagged ? [`${lower(g.label)} (${r.gap > 0 ? "right" : "left"} better by ${Math.abs(r.gap).toFixed(1)}%)`] : [];
  });
  const bothKits = KITS.every((k) => (["left", "right"] as const).every((s) => bestRunOfTwo(p.day, ro2Metric("ro2_time"), k, s) != null));
  if (sides.length) out.push(`The same side was better with and without pads for: ${sides.join("; ")}. Retest before acting on it.`);
  else if (bothKits) out.push("No left/right difference was clear both with and without pads.");
  return out;
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

const CSV_PREFIX: [RegExp, string][] = [
  [/^Start/, "Start: "],
  [/^Deceleration/, "Deceleration: "],
  // First, as its heading ends with "5 m out" too.
  [/combined/, "Turn, 5 m in + 5 m out: "],
  [/5 m in$/, "5 m in: "],
  [/5 m out$/, "5 m out: "],
  [/^Run back/, "Run back: "],
];

/**
 * One row per effort, in the order they were done, with every measure in the units
 * the page shows and force and power both per kg and total. Efforts left out by
 * staff stay in, marked "no" under Counted.
 */
export function runOfTwoCsvRows(players: RunOfTwoPlayer[]): Record<string, string | number | null>[] {
  const round = (v: number, digits = 3) => Number(v.toFixed(digits));
  const plain = (t: string) => t.replace(/–/g, "-").replace(/²/g, "2");
  const seen = new Set<string>();
  let prefix = "";
  const cols = RO2_METRICS.flatMap((m) => {
    if (m.group) prefix = CSV_PREFIX.find(([re]) => re.test(m.group!))?.[1] ?? "";
    // 1080's max decel is in the table twice, under two headings.
    if (seen.has(m.key)) return [];
    seen.add(m.key);
    return [{ m, name: plain(prefix + m.label) }];
  });
  return players.flatMap((p) =>
    p.day.reps.map((r, i) => {
      const kg = p.day.massKg;
      const row: Record<string, string | number | null> = {
        Player: p.name,
        Date: p.day.date,
        Effort: i + 1,
        Side: r.side,
        Pads: r.kit == null ? null : r.kit === "pads" ? "with" : "without",
        Counted: r.excluded ? "no" : "yes",
        "Body weight (kg)": kg,
        "Distance (m)": r.values.ro2_distance == null ? null : round(r.values.ro2_distance, 2),
      };
      for (const { m, name } of cols) {
        const raw = r.values[m.key];
        const v = raw == null ? null : raw * (m.scale ?? 1);
        row[`${name} (${plain(m.unit)})`] = v == null ? null : round(v);
        const whole = totalUnit(m);
        if (whole) row[`${name} (${whole})`] = v == null || !kg ? null : round(v * kg, 1);
      }
      return row;
    })
  );
}
