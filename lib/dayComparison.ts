/**
 * Test-day comparison: pick up to six test days for one athlete and compare
 * every test done on them, side by side.
 *
 * Rules
 * - A "test day" is a calendar date (session_date, first 10 chars).
 * - Every trial of the same test on the same day is pooled; each metric takes
 *   the best value of the day (max, or min for times). Zero / negative values
 *   are ignored (failed or landing-only trials store 0).
 * - Hawkins trials ("Countermovement Jump-CMJ:2") are grouped by test name
 *   with the trial number, side and redundant tags stripped, so CMJ:1..3 are
 *   one test and Left/Right sessions of a movement are one test with L/R rows.
 * - 1080 reps are grouped by what the rep actually was (sprint vs change of
 *   direction), not by the session label, because one 1080 session often
 *   holds both. See repKinds1080.
 * - Days are shown oldest first. Change = latest result vs the first result
 *   ("baseline") or vs the result before it ("previous").
 */
import { hopTestDisplayName, type ReportHopTestRow } from "@/lib/athleteReportData";
import {
  bucket,
  classify1080Reps,
  formatChartAxisDate,
  type ReportMetricRow,
  type ReportSessionRow,
} from "@/lib/reportCore";
import { isRunOfTwoKey, KIT_LABEL, RO2_TITLE, runOfTwoDays } from "@/lib/runOfTwo";

export type CompareFamily =
  | "sprint"
  | "cod"
  | "run_of_two"
  | "speed_other"
  | "cmj"
  | "dj"
  | "force_plate"
  | "isometric"
  | "hop";

/** One test order used everywhere: speed, COD, jumps, hops, strength. */
export const COMPARE_FAMILY_ORDER: CompareFamily[] = [
  "sprint",
  "cod",
  "run_of_two",
  "speed_other",
  "cmj",
  "dj",
  "force_plate",
  "hop",
  "isometric",
];

export const COMPARE_FAMILY_TITLE: Record<CompareFamily, string> = {
  sprint: "Sprint",
  cod: "Change of direction",
  run_of_two: RO2_TITLE,
  speed_other: "Other speed tests",
  cmj: "Countermovement jump",
  dj: "Drop jump",
  force_plate: "Other force plate tests",
  isometric: "Isometric strength",
  hop: "Hop tests",
};

const FAMILY_SHORT: Record<CompareFamily, string> = {
  sprint: "Sprint",
  cod: "COD",
  run_of_two: "Run of 2",
  speed_other: "Speed (other)",
  cmj: "CMJ",
  dj: "Drop jump",
  force_plate: "Force plate",
  isometric: "Isometrics",
  hop: "Hops",
};

type Side = "both" | "left" | "right";
const SIDES: Side[] = ["both", "left", "right"];

type KeySource = { key: string; tx?: (v: number) => number };

type MetricSpec = {
  id: string;
  label: string;
  /** Tried in order; the first source with any value on the day is used. */
  sources: KeySource[];
  agg: "max" | "min";
  unit: string;
  digits: number;
  higherBetter: boolean;
};

const metresToCm = (v: number) => v * 100;
const secondsToMs = (v: number) => (v > 25 ? v : v * 1000);

const spec = (
  id: string,
  label: string,
  sources: KeySource[] | string,
  agg: "max" | "min",
  unit: string,
  digits: number
): MetricSpec => ({
  id,
  label,
  sources: typeof sources === "string" ? [{ key: sources }] : sources,
  agg,
  unit,
  digits,
  higherBetter: agg === "max",
});

const msToKmh = (v: number) => v * 3.6;

const JUMP_HEIGHT = spec(
  "jump_height",
  "Jump height",
  [{ key: "fp_jump_height", tx: metresToCm }, { key: "fp_jump_height_cm_best" }],
  "max",
  "cm",
  1
);

const SPECS: Record<CompareFamily, MetricSpec[]> = {
  sprint: [
    spec("top_speed", "Top speed", [{ key: "top_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("accel_max", "Max acceleration", "accel_max", "max", "m/s²", 2),
    spec("split_0_5", "0–5 m", "split_0_5m_time", "min", "s", 2),
    spec("split_10", "0–10 m", "split_10m_time", "min", "s", 2),
    spec("split_20", "0–20 m", "split_20m_time", "min", "s", 2),
    spec("split_30", "0–30 m", "split_30m_time", "min", "s", 2),
    spec("split_40", "0–40 m", "split_40m_time", "min", "s", 2),
    spec("peak_force", "Peak force", "peak_force", "max", "N", 0),
    spec("peak_power", "Peak power", "peak_power", "max", "W", 0),
  ],
  cod: [
    // No total time (Nov 2026): it changes when an athlete overshoots a line.
    spec("cod_0_5", "0–5 m", "cod_0_5m_time", "min", "s", 2),
    spec("top_speed", "Top speed", [{ key: "top_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("decel_max", "Peak deceleration", "decel_max", "max", "m/s²", 2),
    spec("accel_max", "Peak re-acceleration", "accel_max", "max", "m/s²", 2),
  ],
  run_of_two: [
    spec("time", "Total time", "ro2_time", "min", "s", 2),
    spec("run1", "First run", "ro2_run1_time", "min", "s", 2),
    spec("run2", "Second run", "ro2_run2_time", "min", "s", 2),
    spec("split_0_5", "0–5 m", "ro2_0_5m_time", "min", "s", 2),
    spec("split_10", "0–10 m", "ro2_0_10m_time", "min", "s", 2),
    spec("top_speed", "Max velocity, first run", [{ key: "ro2_run1_top_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("start_accel", "Max acceleration, start", "ro2_start_accel", "max", "m/s²", 2),
    spec("start_force", "Avg force, start", "ro2_start_force", "max", "N/kg", 1),
    spec("start_power", "Avg power, start", "ro2_start_power", "max", "W/kg", 1),
    spec("decel_time", "Deceleration time", "ro2_decel_time", "min", "s", 2),
    spec("turn_decel", "Max deceleration", "ro2_turn_decel", "max", "m/s²", 2),
    spec("decel_peak", "Deceleration, peak force", "ro2_decel_peak_force", "max", "N/kg", 1),
    spec("decel_avg", "Deceleration, avg force", "ro2_decel_avg_force", "max", "N/kg", 1),
    spec("in_time", "5 m in, time", "ro2_turn_in_time", "min", "s", 2),
    spec("in_speed", "5 m in, peak velocity", [{ key: "ro2_in_peak_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("in_force", "5 m in, avg force", "ro2_in_avg_force", "max", "N/kg", 1),
    spec("in_power", "5 m in, avg power", "ro2_in_avg_power", "max", "W/kg", 1),
    spec("out_time", "5 m out, time", "ro2_turn_out_time", "min", "s", 2),
    spec("out_speed", "5 m out, peak velocity", [{ key: "ro2_out_peak_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("out_peak", "5 m out, peak force", "ro2_out_peak_force", "max", "N/kg", 1),
    spec("out_force", "5 m out, avg force", "ro2_out_avg_force", "max", "N/kg", 1),
    spec("out_power", "5 m out, avg power", "ro2_out_avg_power", "max", "W/kg", 1),
    spec("turn_time", "Turn time, 5 m in + 5 m out", "ro2_turn_time", "min", "s", 2),
    spec("cod_force", "Turn, avg force", "ro2_cod_avg_force", "max", "N/kg", 1),
    spec("top_speed2", "Max velocity, second run (cable assisted)", [{ key: "ro2_run2_top_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("turn_accel", "Max acceleration, second run", "ro2_turn_accel", "max", "m/s²", 2),
  ],
  speed_other: [
    spec("top_speed", "Top speed", [{ key: "top_speed", tx: msToKmh }], "max", "km/h", 1),
    spec("accel_max", "Max acceleration", "accel_max", "max", "m/s²", 2),
    spec("split_0_5", "0–5 m", "split_0_5m_time", "min", "s", 2),
    spec("split_10", "0–10 m", "split_10m_time", "min", "s", 2),
    spec("peak_force", "Peak force", "peak_force", "max", "N", 0),
    spec("peak_power", "Peak power", "peak_power", "max", "W", 0),
  ],
  cmj: [
    JUMP_HEIGHT,
    spec("mrsi", "mRSI", "fp_mrsi", "max", "", 2),
    spec("peak_prop_force", "Peak propulsive force", "fp_peak_propulsive_force", "max", "N", 0),
    spec("peak_prop_power", "Peak propulsive power", "fp_peak_propulsive_power", "max", "W", 0),
    spec(
      "rel_prop_power",
      "Relative propulsive power",
      "fp_peak_relative_propulsive_power",
      "max",
      "W/kg",
      1
    ),
    spec("prop_impulse", "Propulsive impulse", "fp_propulsive_impulse", "max", "N·s", 1),
    spec("brake_impulse", "Braking impulse", "fp_braking_impulse", "max", "N·s", 1),
    spec("peak_brake_force", "Peak braking force", "fp_peak_braking_force", "max", "N", 0),
  ],
  dj: [
    spec("rsi", "RSI", [{ key: "fp_rsi" }, { key: "fp_rsi_best" }], "max", "", 2),
    JUMP_HEIGHT,
    spec("contact_time", "Contact time", [{ key: "fp_contact_time", tx: secondsToMs }], "min", "ms", 0),
  ],
  force_plate: [
    spec("rsi", "RSI", [{ key: "fp_rsi" }, { key: "fp_peak_rsi" }, { key: "fp_rsi_best" }], "max", "", 2),
    spec("mrsi", "mRSI", [{ key: "fp_mrsi" }, { key: "fp_peak_mrsi" }], "max", "", 2),
    spec(
      "jump_height",
      "Jump height",
      [
        { key: "fp_jump_height", tx: metresToCm },
        { key: "fp_peak_jump_height", tx: metresToCm },
      ],
      "max",
      "cm",
      1
    ),
    spec(
      "contact_time",
      "Contact time",
      [
        { key: "fp_contact_time", tx: secondsToMs },
        { key: "fp_avg_contact_time", tx: secondsToMs },
      ],
      "min",
      "ms",
      0
    ),
    spec("peak_force", "Peak force", "fp_peak_force", "max", "N", 0),
  ],
  isometric: [
    spec("peak_force", "Peak force", "peak_force", "max", "N", 0),
    spec("peak_rfd", "Peak RFD", "peak_rfd", "max", "N/s", 0),
  ],
  hop: [spec("distance", "Distance", "best_cm", "max", "cm", 1)],
};

/** metric key -> [specIndex, sourceIndex] pairs, per family. */
const KEY_LOOKUP: Record<CompareFamily, Map<string, [number, number][]>> = (() => {
  const out = {} as Record<CompareFamily, Map<string, [number, number][]>>;
  for (const fam of COMPARE_FAMILY_ORDER) {
    const m = new Map<string, [number, number][]>();
    SPECS[fam].forEach((s, si) =>
      s.sources.forEach((src, ci) => {
        const list = m.get(src.key) ?? [];
        list.push([si, ci]);
        m.set(src.key, list);
      })
    );
    out[fam] = m;
  }
  return out;
})();

type TestDay = {
  family: CompareFamily;
  key: string;
  title: string;
  /** Raw session labels seen (1080 only; shown when the two days differ). */
  labels: Set<string>;
  /** `${specIdx}|${sourceIdx}|${side}` -> best value of the day */
  acc: Map<string, number>;
};

/** date (YYYY-MM-DD) -> test key -> that test's results on that day */
export type DayIndex = Map<string, Map<string, TestDay>>;

function getTestDay(
  index: DayIndex,
  date: string,
  family: CompareFamily,
  key: string,
  title: string
): TestDay {
  let day = index.get(date);
  if (!day) {
    day = new Map();
    index.set(date, day);
  }
  let td = day.get(key);
  if (!td) {
    td = { family, key, title, labels: new Set(), acc: new Map() };
    day.set(key, td);
  }
  return td;
}

function pushValue(td: TestDay, key: string, value: number | null, side: Side): void {
  if (value == null || !Number.isFinite(value) || value <= 0) return;
  const hits = KEY_LOOKUP[td.family].get(key);
  if (!hits) return;
  const specs = SPECS[td.family];
  for (const [si, ci] of hits) {
    const s = specs[si]!;
    const src = s.sources[ci]!;
    const v = src.tx ? src.tx(value) : value;
    if (!Number.isFinite(v)) continue;
    const k = `${si}|${ci}|${side}`;
    const cur = td.acc.get(k);
    if (cur == null || (s.agg === "max" ? v > cur : v < cur)) td.acc.set(k, v);
  }
}

/** `${specId}|${side}` -> value, using the first source that has data. */
function resolve(td: TestDay | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!td) return out;
  SPECS[td.family].forEach((s, si) => {
    for (let ci = 0; ci < s.sources.length; ci++) {
      let found = false;
      for (const side of SIDES) {
        const v = td.acc.get(`${si}|${ci}|${side}`);
        if (v != null) {
          out.set(`${s.id}|${side}`, v);
          found = true;
        }
      }
      if (found) break;
    }
  });
  return out;
}

// ─── 1080 ────────────────────────────────────────────────────────────────────

const LONG_SPLIT_KEYS = new Set([
  "split_10m_time",
  "split_20m_time",
  "split_30m_time",
  "split_40m_time",
]);

/**
 * classify1080Reps, plus: the 1080 labels a whole session by its first set,
 * so a "5-0-5" session can hold linear sprint reps too. A rep is treated as a
 * linear sprint when it has 10m+ split times, covers 15m+ without hard
 * braking, or sits in a COD-labelled session but covers 8m+ with no braking
 * recorded at all. Real COD reps always record a deceleration.
 */
function repKinds1080(
  label: string,
  rows: ReportMetricRow[]
): Map<string, "sprint" | "cod" | null> {
  const kinds = classify1080Reps(label, rows);
  const stats = new Map<string, { dist: number | null; decel: number | null; long: boolean }>();
  for (const r of rows) {
    const k = String(r.rep_index ?? "x");
    const g = stats.get(k) ?? { dist: null, decel: null, long: false };
    if (r.value != null && Number.isFinite(r.value)) {
      if (r.key === "total_distance") g.dist = Math.max(g.dist ?? 0, r.value);
      else if (r.key === "decel_max") g.decel = Math.max(g.decel ?? 0, r.value);
      else if (LONG_SPLIT_KEYS.has(r.key) && r.value > 0) g.long = true;
    }
    stats.set(k, g);
  }
  for (const [k, g] of stats) {
    const dist = g.dist ?? 0;
    if (
      g.long ||
      (dist >= 15 && (g.decel == null || g.decel < 4)) ||
      (kinds.get(k) === "cod" && g.decel == null && dist >= 8)
    ) {
      kinds.set(k, "sprint");
    }
  }
  return kinds;
}

function add1080Session(
  index: DayIndex,
  date: string,
  s: ReportSessionRow,
  rows: ReportMetricRow[]
): void {
  const label = (s.test_sub_type ?? "").trim().replace(/\s+/g, " ") || "Speed test";
  const kinds = repKinds1080(label, rows);
  for (const r of rows) {
    if (isRunOfTwoKey(r.key)) continue; // own test, see buildDayIndex
    const kind = kinds.get(String(r.rep_index ?? "x")) ?? null;
    const family: CompareFamily =
      kind === "sprint" ? "sprint" : kind === "cod" ? "cod" : "speed_other";
    const key = family === "speed_other" ? `speed_other:${label.toLowerCase()}` : family;
    const title =
      family === "speed_other" ? label : COMPARE_FAMILY_TITLE[family];
    const td = getTestDay(index, date, family, key, title);
    td.labels.add(label);
    pushValue(td, r.key, r.value, "both");
  }
}

// ─── Hawkins ─────────────────────────────────────────────────────────────────

function hawkinsFamily(testType: string | null): CompareFamily {
  const tt = (testType ?? "").toLowerCase();
  if (tt === "force_plate_cmj") return "cmj";
  if (tt === "force_plate_dj" || tt === "force_plate_dj_single") return "dj";
  if (tt === "force_plate_isometric") return "isometric";
  return "force_plate";
}

/** Tags that add nothing to the test name within a family. */
const REDUNDANT_TAGS: Partial<Record<CompareFamily, RegExp>> = {
  cmj: /^(cmj|counter ?movement jump|bilateral|double leg)$/i,
  dj: /^(dj|drop jump|ftm|bilateral|double leg)$/i,
  isometric: /^(ts isometric test|isometric test|isometric)$/i,
};

const DEFAULT_TEST_TITLE: Record<CompareFamily, string> = {
  ...COMPARE_FAMILY_TITLE,
  isometric: "Untagged isometric test",
  force_plate: "Force plate test",
};

function parseHawkinsName(
  subType: string | null,
  family: CompareFamily
): { tokens: string[]; side: "left" | "right" | null; singleLeg: boolean } {
  // Hawkins joins tags with a bare "-"; a spaced " - " is part of a tag name
  // ("Hip Abduction - Long Lever (0 degree)"), so protect it before splitting.
  const s = (subType ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/:\d+$/, "")
    .replace(/\s+-\s+/g, "\u0001");
  const tokens: string[] = [];
  let sawLeft = false;
  let sawRight = false;
  let singleLeg = false;
  const redundant = REDUNDANT_TAGS[family];
  for (const part of s ? s.split("-") : []) {
    const t = part.replace(/\u0001/g, " - ").trim();
    if (!t || /^\d+$/.test(t)) continue;
    const m = t.match(/^(single[\s-]?leg\s+)?(left|right|l|r)$/i);
    if (m) {
      if (m[2]!.toLowerCase().startsWith("l")) sawLeft = true;
      else sawRight = true;
      if (m[1]) singleLeg = true;
      continue;
    }
    if (/^single[\s-]?leg$/i.test(t)) {
      singleLeg = true;
      continue;
    }
    if (redundant?.test(t)) continue;
    // Body position is tagged inconsistently ("…-Left-Prone", "…-Prone-Right",
    // "Seated Knee Extension"), so isometrics ignore it, as the dashboard does.
    const name =
      family === "isometric"
        ? t.replace(/\b(prone|supine|seated|standing)\b/gi, " ").replace(/\s+/g, " ").trim()
        : t;
    if (!name) continue;
    tokens.push(name.charAt(0).toUpperCase() + name.slice(1));
  }
  if (sawLeft && sawRight) {
    // "Left-Right" describes the protocol, not a single side.
    tokens.push("Left", "Right");
    return { tokens, side: null, singleLeg };
  }
  return { tokens, side: sawLeft ? "left" : sawRight ? "right" : null, singleLeg };
}

function rowSide(r: ReportMetricRow): "left" | "right" | null {
  const sd = (r.side ?? "").toLowerCase();
  return sd === "left" || sd === "right" ? sd : null;
}

function addHawkinsSession(
  index: DayIndex,
  date: string,
  s: ReportSessionRow,
  rows: ReportMetricRow[]
): void {
  const family = hawkinsFamily(s.test_type);
  const parsed = parseHawkinsName(s.test_sub_type, family);
  const sessionSide = parsed.side ?? rows.map(rowSide).find((x) => x != null) ?? null;
  const singleLeg =
    parsed.singleLeg ||
    (s.test_type ?? "").toLowerCase() === "force_plate_dj_single" ||
    ((family === "cmj" || family === "dj") && sessionSide != null);
  const parts = [...parsed.tokens];
  if (singleLeg) parts.push("Single leg");
  const key = `${family}:${parts.join("|").toLowerCase()}`;
  const title = parts.join(" · ") || DEFAULT_TEST_TITLE[family];
  const td = getTestDay(index, date, family, key, title);
  for (const r of rows) {
    const side: Side = rowSide(r) ?? parsed.side ?? "both";
    pushValue(td, r.key, r.value, side);
  }
}

// ─── Index ───────────────────────────────────────────────────────────────────

export function buildDayIndex(
  sessions: ReportSessionRow[],
  metricsBySession: Map<string, ReportMetricRow[]>,
  hopTests: ReportHopTestRow[]
): DayIndex {
  const index: DayIndex = new Map();
  for (const s of sessions) {
    const date = s.session_date?.slice(0, 10);
    if (!date) continue;
    const rows = metricsBySession.get(s.id) ?? [];
    if (rows.length === 0) continue;
    const b = bucket(s.source);
    if (b === "1080" || (s.test_type ?? "").toLowerCase() === "1080_sprint") {
      add1080Session(index, date, s, rows);
    } else if (b === "hawkins") {
      addHawkinsSession(index, date, s, rows);
    }
  }
  // Run of 2: one test per kit. Worked out across the whole day, since with /
  // without pads comes from the order of the reps.
  for (const day of runOfTwoDays(sessions, metricsBySession)) {
    for (const rep of day.reps) {
      if (rep.excluded) continue;
      const td = getTestDay(
        index,
        day.date,
        "run_of_two",
        `run_of_two:${rep.kit ?? "unset"}`,
        rep.kit ? KIT_LABEL[rep.kit] : "Kit not set"
      );
      for (const [key, value] of Object.entries(rep.values)) pushValue(td, key, value, rep.side ?? "both");
    }
  }
  for (const h of hopTests) {
    const date = h.session_date?.slice(0, 10);
    if (!date || !h.test_type) continue;
    const side = (h.side ?? "").toLowerCase();
    const td = getTestDay(
      index,
      date,
      "hop",
      `hop:${h.test_type}`,
      hopTestDisplayName(h.test_type)
    );
    pushValue(td, "best_cm", h.best_cm, side === "left" || side === "right" ? side : "both");
  }
  // Drop tests (and days) that ended up with no usable values.
  for (const [date, day] of index) {
    for (const [k, td] of day) if (td.acc.size === 0) day.delete(k);
    if (day.size === 0) index.delete(date);
  }
  return index;
}

export function formatTestDay(date: string): string {
  return formatChartAxisDate(`${date}T12:00:00`);
}

export type TestDayOption = { date: string; label: string; summary: string };

/** Every test day, newest first, labelled with what was tested. */
export function listTestDays(index: DayIndex): TestDayOption[] {
  const dates = [...index.keys()].sort((a, b) => b.localeCompare(a));
  return dates.map((date) => {
    const fams = new Set<CompareFamily>();
    for (const td of index.get(date)!.values()) fams.add(td.family);
    const summary = COMPARE_FAMILY_ORDER.filter((f) => fams.has(f))
      .map((f) => FAMILY_SHORT[f])
      .join(", ");
    return { date, summary, label: `${formatTestDay(date)} · ${summary}` };
  });
}

// ─── Comparison ──────────────────────────────────────────────────────────────

/** Most test days shown side by side (keeps the PDF readable). */
export const MAX_COMPARE_DAYS = 6;

/** "baseline" = first result vs latest; "previous" = the result before the latest vs latest. */
export type CompareReference = "baseline" | "previous";

export type CompareTone = "better" | "worse" | "same" | "na";

/** LSI bands, same cut-offs as the dashboard (90 / 80). */
export type LsiBand = "good" | "watch" | "poor";

export type CompareRow = {
  id: string;
  /** Includes the unit, e.g. "Jump height (cm)". Cells are numbers only. */
  label: string;
  values: (number | null)[];
  cells: string[];
  /** Index of the best value in the row (null when fewer than 2 values). */
  bestIdx: number | null;
  /** e.g. "+3.8 · +11.5%" or "+5.3 pts" */
  change: string;
  tone: CompareTone;
  higherBetter: boolean;
  /** Set on LSI rows: band per day. */
  lsiBands: (LsiBand | null)[] | null;
};

export type CompareTest = {
  key: string;
  title: string;
  /** e.g. COD session labels that differ between days */
  note: string | null;
  /** How many of the selected days this test was done on. */
  daysTested: number;
  rows: CompareRow[];
};

export type CompareGroup = {
  family: CompareFamily;
  title: string;
  tests: CompareTest[];
};

export type DayComparisonData = {
  /** Selected days, oldest first. */
  dates: string[];
  /** dd/mm/yyyy per day */
  labels: string[];
  /** dd/mm/yy per day, for narrow columns */
  shortLabels: string[];
  reference: CompareReference;
  groups: CompareGroup[];
};

function lsiBand(v: number | null): LsiBand | null {
  if (v == null) return null;
  return v >= 90 ? "good" : v >= 80 ? "watch" : "poor";
}

function lsi(l: number | undefined, r: number | undefined): number | null {
  if (l == null || r == null) return null;
  const hi = Math.max(l, r);
  if (hi <= 0) return null;
  return (Math.min(l, r) / hi) * 100;
}

function buildRow(
  id: string,
  label: string,
  values: (number | null)[],
  digits: number,
  higherBetter: boolean,
  reference: CompareReference,
  isLsi = false
): CompareRow {
  const cells = values.map((v) => (v == null ? "—" : isLsi ? `${v.toFixed(1)}%` : v.toFixed(digits)));
  const present = values.flatMap((v, i) => (v == null ? [] : [i]));

  let bestIdx: number | null = null;
  if (present.length >= 2) {
    for (const i of present) {
      const v = values[i]!;
      if (bestIdx == null || (higherBetter ? v > values[bestIdx]! : v < values[bestIdx]!)) bestIdx = i;
    }
  }

  const base = { id, label, values, cells, bestIdx, higherBetter, lsiBands: isLsi ? values.map(lsiBand) : null };
  if (present.length < 2) return { ...base, change: "—", tone: "na" };

  const to = values[present[present.length - 1]!]!;
  const from = values[reference === "baseline" ? present[0]! : present[present.length - 2]!]!;
  const diff = to - from;
  if (Number(diff.toFixed(isLsi ? 1 : digits)) === 0) {
    return { ...base, change: isLsi ? "0 pts" : "0 · 0%", tone: "same" };
  }
  const sign = diff > 0 ? "+" : "-";
  let change: string;
  if (isLsi) {
    change = `${sign}${Math.abs(diff).toFixed(1)} pts`;
  } else {
    const pct = from !== 0 ? ` · ${sign}${Math.abs((diff / from) * 100).toFixed(1)}%` : "";
    change = `${sign}${Math.abs(diff).toFixed(digits)}${pct}`;
  }
  const better = higherBetter ? diff > 0 : diff < 0;
  return { ...base, change, tone: better ? "better" : "worse" };
}

function unitLabel(label: string, unit: string): string {
  return unit ? `${label} (${unit})` : label;
}

function compareTest(
  tds: (TestDay | undefined)[],
  labels: string[],
  reference: CompareReference
): CompareTest {
  const base = tds.find((t) => t != null)!;
  const specs = SPECS[base.family];
  const resolved = tds.map((t) => resolve(t));
  const rows: CompareRow[] = [];
  let lsiSpec: MetricSpec | null = null;

  for (const s of specs) {
    for (const side of SIDES) {
      const values = resolved.map((r) => r.get(`${s.id}|${side}`) ?? null);
      if (values.every((v) => v == null)) continue;
      const name = side === "both" ? s.label : `${s.label} ${side === "left" ? "L" : "R"}`;
      rows.push(
        buildRow(`${s.id}|${side}`, unitLabel(name, s.unit), values, s.digits, s.higherBetter, reference)
      );
    }
    // Run of 2: the result is a time, so an LSI on top speed would mislead.
    if (!lsiSpec && s.higherBetter && base.family !== "run_of_two") {
      if (resolved.some((r) => r.has(`${s.id}|left`) && r.has(`${s.id}|right`))) lsiSpec = s;
    }
  }

  if (lsiSpec) {
    const id = lsiSpec.id;
    const values = resolved.map((r) => lsi(r.get(`${id}|left`), r.get(`${id}|right`)));
    rows.push(buildRow(`lsi|${id}`, `LSI (${lsiSpec.label.toLowerCase()})`, values, 1, true, reference, true));
  }

  let note: string | null = null;
  if (base.family === "cod") {
    const perDay = tds.flatMap((t, i) =>
      t ? [{ label: labels[i]!, names: [...t.labels].sort().join(", ") }] : []
    );
    const distinct = new Set(perDay.map((d) => d.names.toLowerCase()));
    if (distinct.size > 1) {
      note = `Session labels differ (${perDay
        .map((d) => `${d.label}: ${d.names}`)
        .join("; ")}), so times may not be like for like.`;
    }
  }

  return {
    key: base.key,
    title: base.title,
    note,
    daysTested: tds.filter((t) => t != null).length,
    rows,
  };
}

/** Compare any number of test days (oldest first in the result). */
export function compareTestDays(
  index: DayIndex,
  dates: string[],
  reference: CompareReference = "baseline"
): DayComparisonData {
  const sorted = [...new Set(dates)].sort();
  const labels = sorted.map(formatTestDay);
  const shortLabels = labels.map((l) => (l.length === 10 ? `${l.slice(0, 6)}${l.slice(8)}` : l));
  const days = sorted.map((d) => index.get(d) ?? new Map<string, TestDay>());

  const keys = new Set<string>();
  for (const day of days) for (const k of day.keys()) keys.add(k);

  const byFamily = new Map<CompareFamily, CompareTest[]>();
  for (const key of keys) {
    const tds = days.map((day) => day.get(key));
    const t = compareTest(tds, labels, reference);
    if (t.rows.length === 0) continue;
    const fam = tds.find((x) => x != null)!.family;
    const list = byFamily.get(fam) ?? [];
    list.push(t);
    byFamily.set(fam, list);
  }

  const groups: CompareGroup[] = [];
  for (const family of COMPARE_FAMILY_ORDER) {
    const tests = byFamily.get(family);
    if (!tests?.length) continue;
    tests.sort((x, y) => {
      const px = x.daysTested >= 2 ? 0 : 1;
      const py = y.daysTested >= 2 ? 0 : 1;
      return px - py || x.title.localeCompare(y.title);
    });
    groups.push({ family, title: COMPARE_FAMILY_TITLE[family], tests });
  }
  return { dates: sorted, labels, shortLabels, reference, groups };
}

/** Default selection: the most recent test days, up to `count`. */
export function defaultCompareDays(options: TestDayOption[], count = 4): string[] {
  return options.slice(0, count).map((o) => o.date);
}

// ─── Latest results ──────────────────────────────────────────────────────────

/** Headline metrics per family for the latest-results cards. */
const HEADLINE_SPECS: Record<CompareFamily, string[]> = {
  sprint: ["top_speed", "split_10", "split_0_5"],
  cod: ["cod_0_5", "decel_max"],
  run_of_two: ["time", "turn_time"],
  speed_other: ["top_speed", "split_0_5"],
  cmj: ["jump_height", "mrsi"],
  dj: ["rsi", "contact_time"],
  force_plate: ["rsi", "jump_height"],
  hop: ["distance"],
  isometric: ["peak_force"],
};

export type LatestResultCard = {
  family: CompareFamily;
  familyTitle: string;
  key: string;
  title: string;
  latestDate: string;
  latestLabel: string;
  /** Previous day this test was done, if any. */
  prevLabel: string | null;
  note: string | null;
  /** cells = [previous, latest] (or [latest] when there is no previous day). */
  rows: CompareRow[];
};

/**
 * For every test: the latest test day it was done vs the previous day it was
 * done, headline metrics only. Same engine (best of day, same grouping) as
 * Compare test days, so the two always agree.
 */
export function latestResults(index: DayIndex): LatestResultCard[] {
  const datesDesc = [...index.keys()].sort((a, b) => b.localeCompare(a));
  const seen = new Map<string, string[]>();
  for (const d of datesDesc) {
    for (const key of index.get(d)!.keys()) {
      const list = seen.get(key) ?? [];
      if (list.length < 2) list.push(d);
      seen.set(key, list);
    }
  }

  const cards: LatestResultCard[] = [];
  for (const [key, dates] of seen) {
    const [latest, prev] = dates as [string, string | undefined];
    const days = prev ? [prev, latest] : [latest];
    const labels = days.map(formatTestDay);
    const tds = days.map((d) => index.get(d)!.get(key));
    const test = compareTest(tds, labels, "baseline");
    const family = tds[tds.length - 1]!.family;
    const wanted = HEADLINE_SPECS[family];
    const rows = test.rows
      .filter((r) => {
        const [specId, side] = r.id.split("|");
        if (specId === "lsi") return wanted.includes(side!);
        return wanted.includes(specId!);
      })
      .sort((a, b) => {
        const ia = wanted.indexOf(a.id.startsWith("lsi|") ? a.id.split("|")[1]! : a.id.split("|")[0]!);
        const ib = wanted.indexOf(b.id.startsWith("lsi|") ? b.id.split("|")[1]! : b.id.split("|")[0]!);
        const la = a.id.startsWith("lsi|") ? 1 : 0;
        const lb = b.id.startsWith("lsi|") ? 1 : 0;
        return ia - ib || la - lb;
      })
      .filter((r) => r.values[r.values.length - 1] != null);
    if (rows.length === 0) continue;
    cards.push({
      family,
      familyTitle: COMPARE_FAMILY_TITLE[family],
      key,
      title: test.title,
      latestDate: latest,
      latestLabel: labels[labels.length - 1]!,
      prevLabel: prev ? labels[0]! : null,
      note: test.note,
      rows,
    });
  }

  const order = new Map(COMPARE_FAMILY_ORDER.map((f, i) => [f, i]));
  cards.sort(
    (a, b) =>
      order.get(a.family)! - order.get(b.family)! ||
      b.latestDate.localeCompare(a.latestDate) ||
      a.title.localeCompare(b.title)
  );
  return cards;
}

