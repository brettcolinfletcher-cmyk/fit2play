/**
 * Run of 2 (cricket): run to the far crease, turn, run back. Tested on the 1080
 * with the "Shuttle Run" exercise, first without pads and bat, then with them.
 * Left / right = starting foot and the side the player turns to.
 *
 * Kept apart from sprint and 5-0-5 / 5-10-5 data on purpose: the sync stores
 * these reps under their own ro2_* metric keys and never under the general ones
 * (top_speed, decel_max ...), so they can't reach sprint, COD, ranking, squad or
 * target numbers.
 *
 * Dependency-free: used by the sync, server routes and client components.
 */

export const RO2_TITLE = "Run of 2 (cricket)";

/** Session start (epoch seconds) on every run-of-2 rep. Orders reps within a day. */
export const RO2_STARTED_AT = "ro2_started_at";

/** Kit read from 1080 (exercise name or run comment): 1 = without pads, 2 = with pads. */
export const RO2_KIT = "ro2_kit";

/**
 * A custom exercise named "Run of 2 ...", or 1080's stock "Shuttle Run" (what the
 * test was first recorded under). A custom shuttle with any other name is a
 * different test and is left alone.
 */
export function isRunOfTwoExercise(name: unknown): boolean {
  return typeof name === "string" && /run of (2|two)\b|^\s*shuttle run\s*$/i.test(name);
}

/** "Run of 2 pads", "no pads", "without bat and pads" ... null when it doesn't say. */
export function kitFromText(text: unknown): Kit | null {
  if (typeof text !== "string") return null;
  if (/\b(no|without|w\/o)\b[^,.;]*\b(pads?|kit|bat)\b|\bunpadded\b/i.test(text)) return "no_pads";
  if (/\b(pads?|padded|kit)\b/i.test(text)) return "pads";
  return null;
}

export function isRunOfTwoKey(key: string): boolean {
  return key.startsWith("ro2_");
}

// ─── Sync: 1080 rep -> metrics ───────────────────────────────────────────────

export type RunOfTwoMetric = { key: string; value: number; unit: string | null };

/** One 1080 sample: seconds since the length started, position in metres. */
export type RunOfTwoSample = { t: number; position: number };

/**
 * Time at which a length first covered `metres`, interpolated between samples.
 * Null when it never got that far. Position is machine-relative, so distance is
 * measured from the first sample.
 */
export function timeToDistance(samples: RunOfTwoSample[], metres: number): number | null {
  const x0 = samples[0]?.position;
  if (x0 == null) return null;
  let prevD = 0;
  let prevT = samples[0]!.t;
  for (const s of samples) {
    const d = Math.abs(s.position - x0);
    if (d >= metres) {
      return d === prevD ? s.t : prevT + ((s.t - prevT) * (metres - prevD)) / (d - prevD);
    }
    prevD = d;
    prevT = s.t;
  }
  return null;
}

/** Metres either side of the turn that count as turn time (same idea as a 5-0-5). */
const TURN_METRES = 5;

function posNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Metrics for one rep. 1080 saves each length of a shuttle as its own `motion`
 * inside the rep, so a full run of 2 has two. A much shorter motion (under half
 * the longest) is the machine's own cable movement and is dropped.
 *
 * With only one length recorded there is no total time: one run is not a run of 2.
 * Three or more lengths is some other shuttle, so nothing but the marker is stored.
 * `readSamples` decodes a length's position samples; without it (or without samples)
 * the 0-5 m, 0-10 m and turn times are left out.
 * `labels` = run comment, then exercise name: the first that mentions pads sets the kit.
 */
export function runOfTwoMetrics(
  motions: unknown[],
  startedAtSec: number,
  labels: unknown[] = [],
  readSamples?: (motion: Record<string, unknown>) => RunOfTwoSample[]
): RunOfTwoMetric[] {
  const all = motions
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
    .map((m) => ({ m, dist: posNum(m.totalDistance) ?? 0 }));
  const longest = Math.max(0, ...all.map((x) => x.dist));
  const legs = all.filter((x) => longest > 0 && x.dist >= longest * 0.5);

  const out: RunOfTwoMetric[] = [{ key: RO2_STARTED_AT, value: startedAtSec, unit: null }];
  if (legs.length === 0 || legs.length > 2) return out;
  const kit = labels.map(kitFromText).find((k) => k != null);
  if (kit) out.push({ key: RO2_KIT, value: kit === "pads" ? 2 : 1, unit: null });
  const push = (key: string, value: number | null, unit: string) => {
    if (value != null) out.push({ key, value, unit });
  };
  const stat = (leg: Record<string, unknown> | undefined, key: string) =>
    posNum((leg?.accelDecelStats as Record<string, unknown> | undefined)?.[key]);

  const [a, b] = legs.map((x) => x.m);
  const t1 = posNum(a?.totalTime);
  const t2 = posNum(b?.totalTime);
  push("ro2_run1_time", t1, "s");
  push("ro2_run2_time", t2, "s");
  if (t1 != null && t2 != null) push("ro2_time", t1 + t2, "s");
  const speeds = legs.map((x) => posNum(x.m.topSpeed)).filter((v): v is number => v != null);
  push("ro2_top_speed", speeds.length ? Math.max(...speeds) : null, "m/s");
  // Braking into the turn is on the first run, accelerating out of it on the second.
  push("ro2_start_accel", stat(a, "accelerationMax"), "m/s2");
  push("ro2_turn_decel", stat(a, "decelerationMax"), "m/s2");
  push("ro2_turn_accel", stat(b, "accelerationMax"), "m/s2");
  // Split times: first run from the standing start, turn time = last 5 m into the
  // turn + first 5 m out. The turn is wherever the player actually turned, so it
  // isn't affected by reaching in with the bat.
  if (readSamples && a) {
    const run1 = readSamples(a);
    const run2 = b ? readSamples(b) : [];
    push("ro2_0_5m_time", timeToDistance(run1, 5), "s");
    push("ro2_0_10m_time", timeToDistance(run1, 10), "s");
    const last = run1[run1.length - 1];
    const reach = last ? Math.abs(last.position - run1[0]!.position) : 0;
    const entry = reach > TURN_METRES ? timeToDistance(run1, reach - TURN_METRES) : null;
    const turnIn = last && entry != null ? last.t - entry : null;
    const turnOut = timeToDistance(run2, TURN_METRES);
    push("ro2_turn_in_time", turnIn, "s");
    push("ro2_turn_out_time", turnOut, "s");
    if (turnIn != null && turnOut != null) push("ro2_turn_time", turnIn + turnOut, "s");
  }
  push("ro2_distance", legs.reduce((n, x) => n + x.dist, 0), "m");
  return out;
}

// ─── Reading: reps -> with / without pads ────────────────────────────────────

export type Kit = "no_pads" | "pads";
/** Staff choice per rep, stored on sessions.rep_conditions as { "<rep_index>": choice }. */
export type RepCondition = Kit | "exclude";
export type RepConditions = Record<string, RepCondition>;

export const KIT_LABEL: Record<Kit, string> = { no_pads: "Without pads", pads: "With pads" };

export type RunOfTwoSide = "left" | "right" | null;

export type RunOfTwoRep = {
  sessionId: string;
  repIndex: number | null;
  side: RunOfTwoSide;
  /** null = can't tell; needs setting on the athlete page. */
  kit: Kit | null;
  excluded: boolean;
  /** True when staff set the kit (or left the rep out) by hand. */
  setByStaff: boolean;
  startedAt: number;
  values: Record<string, number>;
};

export type RunOfTwoDay = { date: string; reps: RunOfTwoRep[] };

type SessionLike = {
  id: string;
  session_date: string | null;
  rep_conditions?: RepConditions | null;
};
type MetricLike = {
  key: string;
  value: number | null;
  rep_index: number | null;
  side?: string | null;
};

/**
 * Every run-of-2 day, newest first, reps in the order they were done.
 *
 * Kit: a staff choice wins, then what was typed on the 1080 (RO2_KIT). Otherwise,
 * with exactly four reps on the day, the first two are without pads
 * and the last two with. Any other count is ambiguous (a missed or repeated
 * run), so kit is left unset rather than guessed. Reps marked "exclude" don't
 * count towards the four.
 */
export function runOfTwoDays(
  sessions: SessionLike[],
  metricsBySession: Map<string, MetricLike[]>
): RunOfTwoDay[] {
  const byDate = new Map<string, RunOfTwoRep[]>();
  for (const s of sessions) {
    const date = s.session_date?.slice(0, 10);
    if (!date) continue;
    const reps = new Map<string, RunOfTwoRep>();
    for (const r of metricsBySession.get(s.id) ?? []) {
      if (!isRunOfTwoKey(r.key) || r.value == null) continue;
      const v = Number(r.value);
      if (!Number.isFinite(v)) continue;
      const k = String(r.rep_index ?? "x");
      let rep = reps.get(k);
      if (!rep) {
        const choice = s.rep_conditions?.[k];
        const sd = (r.side ?? "").toLowerCase();
        rep = {
          sessionId: s.id,
          repIndex: r.rep_index,
          side: sd === "left" || sd === "right" ? sd : null,
          kit: choice === "pads" || choice === "no_pads" ? choice : null,
          excluded: choice === "exclude",
          setByStaff: choice != null,
          startedAt: 0,
          values: {},
        };
        reps.set(k, rep);
      }
      if (r.key === RO2_STARTED_AT) rep.startedAt = v;
      else if (r.key === RO2_KIT) rep.kit ??= v === 2 ? "pads" : "no_pads";
      else rep.values[r.key] = v;
    }
    const usable = [...reps.values()].filter((r) => Object.keys(r.values).length > 0);
    if (usable.length) byDate.set(date, [...(byDate.get(date) ?? []), ...usable]);
  }

  const days: RunOfTwoDay[] = [];
  for (const [date, reps] of byDate) {
    reps.sort(
      (a, b) =>
        a.startedAt - b.startedAt ||
        a.sessionId.localeCompare(b.sessionId) ||
        (a.repIndex ?? 0) - (b.repIndex ?? 0)
    );
    const counted = reps.filter((r) => !r.excluded);
    if (counted.length === 4) {
      counted.forEach((r, i) => {
        if (r.kit == null) r.kit = i < 2 ? "no_pads" : "pads";
      });
    }
    days.push({ date, reps });
  }
  return days.sort((a, b) => b.date.localeCompare(a.date));
}

export type RunOfTwoMetricDef = {
  key: string;
  label: string;
  unit: string;
  digits: number;
  better: "low" | "high";
  scale?: number;
};

export const RO2_METRICS: RunOfTwoMetricDef[] = [
  { key: "ro2_time", label: "Total time", unit: "s", digits: 2, better: "low" },
  { key: "ro2_run1_time", label: "First run", unit: "s", digits: 2, better: "low" },
  { key: "ro2_run2_time", label: "Second run", unit: "s", digits: 2, better: "low" },
  { key: "ro2_0_5m_time", label: "0–5 m", unit: "s", digits: 2, better: "low" },
  { key: "ro2_0_10m_time", label: "0–10 m", unit: "s", digits: 2, better: "low" },
  { key: "ro2_turn_time", label: "Turn time, 5 m in + 5 m out", unit: "s", digits: 2, better: "low" },
  { key: "ro2_top_speed", label: "Max velocity", unit: "km/h", digits: 1, better: "high", scale: 3.6 },
  { key: "ro2_start_accel", label: "Max acceleration, start", unit: "m/s²", digits: 2, better: "high" },
  { key: "ro2_turn_decel", label: "Max deceleration, into the turn", unit: "m/s²", digits: 2, better: "high" },
  { key: "ro2_turn_accel", label: "Max acceleration, out of the turn", unit: "m/s²", digits: 2, better: "high" },
];

/** Best value on the day for a kit (and side, when given), in display units. */
export function bestRunOfTwo(
  day: RunOfTwoDay,
  metric: RunOfTwoMetricDef,
  kit: Kit,
  side?: "left" | "right"
): number | null {
  const vals = day.reps
    .filter((r) => !r.excluded && r.kit === kit && (side == null || r.side === side))
    .map((r) => r.values[metric.key])
    .filter((v): v is number => v != null && v > 0);
  if (vals.length === 0) return null;
  return (metric.better === "low" ? Math.min(...vals) : Math.max(...vals)) * (metric.scale ?? 1);
}

export type SideGap = { better: "left" | "right" | null; pct: number };

/** Left vs right for one metric: which side did better, and by what share of the better side. */
export function sideGap(metric: RunOfTwoMetricDef, left: number | null, right: number | null): SideGap | null {
  if (left == null || right == null || left <= 0 || right <= 0) return null;
  const best = metric.better === "low" ? Math.min(left, right) : Math.max(left, right);
  const pct = (Math.abs(left - right) / best) * 100;
  if (Number(pct.toFixed(1)) === 0) return { better: null, pct: 0 };
  return { better: best === left ? "left" : "right", pct };
}
