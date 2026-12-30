import { Buffer } from "node:buffer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { insertSyncLog } from "./syncLog";
import { syncExternalTeams, type ExternalMembership } from "./externalTeams";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { isRunOfTwoExercise, RO2_VERSION, RO2_VERSION_KEY, runOfTwoLegs, runOfTwoMetrics, type RunOfTwoLeg } from "@/lib/runOfTwo";

const MOTION_BASE = "https://publicapi.1080motion.com";
const MAX_TIME_SERIES_SAMPLES = 2000;

// ─── Helpers ────────────────────────────────────────────────────────────────

// 1080's own Client record field name for height hasn't been confirmed
// against a live payload (this sandbox can't reach publicapi.1080motion.com
// to check) — try the plausible field-name variants and normalise
// meters-vs-centimeters heuristically. Logged once via console.log (not
// pushed into `errors`, which would incorrectly flip sync `ok` to false)
// so the real field name is visible in Vercel function logs if none of
// these guesses match.
const HEIGHT_FIELD_CANDIDATES = [
  "height",
  "heightCm",
  "height_cm",
  "Height",
  "HeightCm",
  "athleteHeight",
  "stature",
  "heightInCentimeters",
  "heightInMeters",
];

function extractHeightCm(row: Record<string, unknown>): number | null {
  for (const key of HEIGHT_FIELD_CANDIDATES) {
    const raw = row[key];
    if (raw == null) continue;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n <= 0) continue;
    if (n > 1 && n < 2.5) return n * 100; // meters -> cm
    if (n >= 50 && n <= 250) return n; // already cm
  }
  return null;
}

// Confirmed from the live Client payload (Vercel log, Oct 2026): keys are
// id, created, displayName, height, weight, group, historicalMeasurements.
// No sex/gender or date of birth is exposed. Hawkins is the PRIMARY source of
// body weight (see refresh_athlete_weight_from_hawkins); 1080 weight is only
// used to fill an athlete whose weight_kg is still empty. Unit of `weight` is
// assumed kg (not confirmed). Values outside 15-250 are treated as junk.
const WEIGHT_FIELD_CANDIDATES = ["weight", "weightKg", "weight_kg", "Weight", "WeightKg", "bodyWeight", "bodyMass"];

function extractWeightKg(row: Record<string, unknown>): number | null {
  for (const key of WEIGHT_FIELD_CANDIDATES) {
    const raw = row[key];
    if (raw == null) continue;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isFinite(n)) continue;
    if (n >= 15 && n <= 250) return Math.round(n * 10) / 10;
  }
  return null;
}

function splitAthleteName(name: string): { first_name: string; last_name: string } {
  const n = name.trim();
  const comma = n.indexOf(",");
  if (comma > 0) {
    return { last_name: n.slice(0, comma).trim(), first_name: n.slice(comma + 1).trim() };
  }
  const parts = n.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: "", last_name: "" };
  if (parts.length === 1) return { first_name: parts[0], last_name: "" };
  return { first_name: parts[0], last_name: parts.slice(1).join(" ") };
}

function asArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object" && "data" in payload) {
    const d = (payload as { data: unknown }).data;
    if (Array.isArray(d)) return d;
  }
  return [];
}

function normalizeSide(side: unknown): string | null {
  // API may return integer (0=Unknown, 1=Left, 2=Right) or string
  if (typeof side === "number") {
    if (side === 1) return "left";
    if (side === 2) return "right";
    return null;
  }
  if (typeof side === "string") {
    const s = side.toLowerCase();
    if (s === "left") return "left";
    if (s === "right") return "right";
  }
  return null;
}

// session_date is a DATE column. Converting to UTC put any session done before
// 8am Perth time on the previous day, so keep the local date instead: 1080
// timestamps carry their own offset (e.g. "2026-11-29T07:15:06+08:00"), so the
// date part is already local. Anything else is read as Perth time.
const PERTH_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Australia/Perth",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function tsToDate(ts: unknown): string {
  if (typeof ts === "string") {
    if (/^\d{4}-\d{2}-\d{2}T[^Z]*[+-]\d{2}:?\d{2}$/.test(ts.trim())) return ts.trim().slice(0, 10);
    const d = new Date(ts);
    return PERTH_DATE.format(Number.isNaN(d.getTime()) ? new Date() : d);
  }
  if (typeof ts === "number") {
    return PERTH_DATE.format(new Date(ts > 1e12 ? ts : ts * 1000));
  }
  return PERTH_DATE.format(new Date());
}

// 1080's public API rate-limits (HTTP 429) when every session is fetched back
// to back. Space calls out and retry 429s (and 5xx) with backoff, honouring
// Retry-After when it is sent.
const MOTION_MIN_GAP_MS = 250;
const MOTION_MAX_RETRIES = 5;
let lastMotionCall = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function motionFetch(url: string, init: RequestInit, timeoutMs = 60_000): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const wait = lastMotionCall + MOTION_MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastMotionCall = Date.now();
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MOTION_MAX_RETRIES) return res;
    const ra = Number(res.headers.get("retry-after"));
    const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(2000 * 2 ** attempt, 20_000);
    await sleep(backoff);
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

type MetricRow = {
  session_id: string;
  key: string;
  value: number;
  rep_index: number | null;
  side: string | null;
  unit: string | null;
};

// ─── Metric extraction ────────────────────────────────────────────────────────

/** Rep numbers (same running count as the metrics) that belong to a run-of-2 set. */
function runOfTwoRepIndexes(trainingData: unknown[]): { ro2: Set<number>; total: number } {
  const ro2 = new Set<number>();
  let repIndex = 0;
  for (const setData of trainingData) {
    if (!setData || typeof setData !== "object") continue;
    const sd = setData as Record<string, unknown>;
    if (!Array.isArray(sd.motionGroups)) continue;
    for (const mg of sd.motionGroups) {
      if (!mg || typeof mg !== "object") continue;
      repIndex++;
      if (isRunOfTwoExercise(sd.exerciseName)) ro2.add(repIndex);
    }
  }
  return { ro2, total: repIndex };
}

/** Rows for run_of_two_series (the graphs). Only reps with both lengths and samples. */
function runOfTwoSeriesRows(sessionId: string, trainingData: unknown[], massKg: number | null) {
  const rows: { session_id: string; rep_index: number; legs: RunOfTwoLeg[]; mass_kg: number | null }[] = [];
  let repIndex = 0;
  for (const setData of trainingData) {
    if (!setData || typeof setData !== "object") continue;
    const sd = setData as Record<string, unknown>;
    if (!Array.isArray(sd.motionGroups)) continue;
    for (const mg of sd.motionGroups) {
      if (!mg || typeof mg !== "object") continue;
      repIndex++;
      const motions = (mg as Record<string, unknown>).motions;
      if (!isRunOfTwoExercise(sd.exerciseName) || !Array.isArray(motions)) continue;
      const legs = runOfTwoLegs(motions, (m) => decodeSampleDataBinary(m.sampleData));
      if (legs) rows.push({ session_id: sessionId, rep_index: repIndex, legs, mass_kg: massKg });
    }
  }
  return rows;
}

function tsToEpochSeconds(ts: unknown): number {
  const ms = typeof ts === "string" ? Date.parse(ts) : typeof ts === "number" ? (ts > 1e12 ? ts : ts * 1000) : NaN;
  return Number.isFinite(ms) ? Math.round(ms / 1000) : 0;
}

function extractMetricsFromTrainingData(
  sessionId: string,
  trainingData: unknown[],
  startedAtSec: number,
  massKg: number | null
): MetricRow[] {
  const rows: MetricRow[] = [];

  // repIndex is a running counter across the WHOLE session (all "sets" /
  // trainingData entries combined), not reset per set — this must match
  // sync1080SprintTimeSeries's repCounter (also global) below, since
  // downstream code correlates a rep between the metrics table and
  // sprint_time_series by rep_index. Before this fix they used two
  // different, uncorrelated numbering schemes for the same session (found
  // during a data audit, Aug 2026) — harmless as long as nothing joined
  // across the two tables by rep_index, but a landmine for anything that
  // needs to (e.g. Phase D per-leg analysis).
  let repIndex = 0;
  for (const setData of trainingData) {
    if (!setData || typeof setData !== "object") continue;
    const sd = setData as Record<string, unknown>;
    const motionGroups = sd.motionGroups;
    if (!Array.isArray(motionGroups)) continue;

    for (const mg of motionGroups) {
      if (!mg || typeof mg !== "object") continue;
      const mgObj = mg as Record<string, unknown>;
      repIndex++;
      const side = normalizeSide(mgObj.side);

      const motions = mgObj.motions;
      if (!Array.isArray(motions)) continue;

      // Run of 2 (cricket shuttle): both lengths matter, so it skips the
      // single-motion rule below and is stored under its own ro2_* keys.
      if (isRunOfTwoExercise(sd.exerciseName)) {
        const firstMotion = motions[0] as Record<string, unknown> | undefined;
        const ro2Side = side ?? normalizeSide(firstMotion?.side) ?? normalizeSide(sd.side);
        for (const m of runOfTwoMetrics(motions, startedAtSec, [mgObj.comment, sd.exerciseName], (m) =>
          decodeSampleDataBinary(m.sampleData), massKg
        )) {
          rows.push({ session_id: sessionId, rep_index: repIndex, side: ro2Side, ...m });
        }
        continue;
      }

      // A motionGroup can carry more than one `motion` entry for the same
      // rep/side. Confirmed real case (session 91706a68, "5-0-5 Assisted
      // start", rep 1, side left): EVERY numeric field came in two versions
      // — one set consistent with the athlete's actual sprint effort
      // (top_speed ~6.1-6.9 m/s, total_distance 10m, peak_power up to 740W)
      // and one ~8-9x smaller across distance/speed/force/power alike
      // (top_speed ~0.68-0.78 m/s, total_distance ~1.2m, peak_power ~93W) —
      // consistent with the resistance unit's own load-arm/cable motion
      // being tracked as a second `motion` alongside the athlete's, on
      // resisted/assisted-start sessions. total_time was the one field that
      // nearly agreed between the two (~2.37s vs ~2.49s), as expected if
      // both are simultaneous readings of roughly the same rep duration.
      //
      // Pushing every motion unfiltered means both readings land under the
      // identical (session_id, key, rep_index, side) row identity with
      // nothing to tell them apart — any consumer reading "the" value for a
      // rep is picking one arbitrarily. Instead, when a group has more than
      // one motion, keep only the one with the largest totalDistance: a
      // resistance/load-arm attachment point virtually always displaces
      // less over a rep than the athlete's own whole-body effort, so the
      // furthest-travelled motion is the athlete's. Groups with exactly one
      // motion (the normal case for unresisted sessions) are unaffected.
      let primaryMotion: unknown = motions[0];
      if (motions.length > 1) {
        let bestDistance = -Infinity;
        for (const motion of motions) {
          if (!motion || typeof motion !== "object") continue;
          const d = (motion as Record<string, unknown>).totalDistance;
          if (typeof d === "number" && d > bestDistance) {
            bestDistance = d;
            primaryMotion = motion;
          }
        }
      }

      if (!primaryMotion || typeof primaryMotion !== "object") continue;
      const m = primaryMotion as Record<string, unknown>;

      const push = (key: string, value: unknown, unit: string | null = null) => {
        if (typeof value === "number" && !Number.isNaN(value) && isFinite(value) && value !== 0) {
          rows.push({ session_id: sessionId, key, value, rep_index: repIndex, side, unit });
        }
      };

      // Peak values
      const peaks = m.peakValues as Record<string, unknown> | undefined;
      if (peaks) {
        push("peak_speed", peaks.speed, "m/s");
        push("peak_force", peaks.force, "N");
        push("peak_power", peaks.power, "W");
        push("peak_acceleration", peaks.acceleration, "m/s2");
      }

      // Average values
      const avgs = m.averageValues as Record<string, unknown> | undefined;
      if (avgs) {
        push("avg_speed", avgs.speed, "m/s");
        push("avg_force", avgs.force, "N");
        push("avg_power", avgs.power, "W");
        push("avg_acceleration", avgs.acceleration, "m/s2");
      }

      // Top-level motion values
      push("top_speed", m.topSpeed, "m/s");
      push("total_distance", m.totalDistance, "m");
      push("total_time", m.totalTime, "s");

      // Accel/decel stats (sprint only)
      const stats = m.accelDecelStats as Record<string, unknown> | undefined;
      if (stats) {
        push("accel_max", stats.accelerationMax, "m/s2");
        push("decel_max", stats.decelerationMax, "m/s2");
        push("decel_time", stats.decelerationTime, "s");
        push("top_speed_position", stats.topSpeedPosition, "m");
      }

      // Load settings
      const res = m.resistanceValues as Record<string, unknown> | undefined;
      if (res) {
        push("external_load", res.concentricLoad, "kg");
      }
    }
  }

  return rows;
}

function extractSplitMetrics(
  sessionId: string,
  splitData: unknown,
  reps: { ro2: Set<number>; total: number }
): MetricRow[] {
  const rows: MetricRow[] = [];
  if (!splitData || typeof splitData !== "object") return rows;

  const sd = splitData as Record<string, unknown>;
  const reports = sd.reports;
  if (!Array.isArray(reports)) return rows;
  // Leave run-of-2 reps out. If the report count doesn't line up with the reps
  // there is no telling which reports are shuttles, so store none: sprint splits
  // are also derived from the time series (refresh_sprint_splits).
  if (reps.ro2.size > 0 && reports.length !== reps.total) return rows;

  let repIndex = 0;
  for (const report of reports) {
    if (!report || typeof report !== "object") continue;
    repIndex++;
    if (reps.ro2.has(repIndex)) continue;
    const r = report as Record<string, unknown>;
    const splits = r.splits;
    if (!Array.isArray(splits)) continue;

    for (const split of splits) {
      if (!split || typeof split !== "object") continue;
      const s = split as Record<string, unknown>;
      const start = typeof s.start === "number" ? s.start : null;
      const end = typeof s.end === "number" ? s.end : null;
      if (start === null || end === null) continue;

      const distance = Math.round(end - start);
      if (distance <= 0) continue;

      if (typeof s.time === "number" && s.time > 0) {
        rows.push({
          session_id: sessionId,
          key: `split_${distance}m_time`,
          value: s.time,
          rep_index: repIndex,
          side: null,
          unit: "s",
        });
      }
      // topSpeed from split is derived from smooth filtered curve — preferred over raw peaks
      if (typeof s.topSpeed === "number" && s.topSpeed > 0) {
        rows.push({
          session_id: sessionId,
          key: `split_${distance}m_top_speed`,
          value: s.topSpeed,
          rep_index: repIndex,
          side: null,
          unit: "m/s",
        });
      }
      if (typeof s.maxForce === "number" && s.maxForce > 0) {
        rows.push({
          session_id: sessionId,
          key: `split_${distance}m_max_force`,
          value: s.maxForce,
          rep_index: repIndex,
          side: null,
          unit: "N",
        });
      }
    }
  }

  return rows;
}

// ─── In-rep time series (sampleData) ──────────────────────────────────────────

type DecodedMotionSample = {
  t: number;
  position: number;
  speed: number;
  acceleration: number;
  force: number;
};

type SprintSeriesPayload = {
  t: number[];
  x: number[];
  v: number[];
  a: number[];
  f: number[];
  p: number[];
};

function decodeSampleDataBinary(sampleData: unknown): DecodedMotionSample[] {
  if (typeof sampleData !== "string" || sampleData.trim() === "") return [];
  let buf: Buffer;
  try {
    buf = Buffer.from(sampleData, "base64");
  } catch {
    return [];
  }
  const samples: DecodedMotionSample[] = [];
  for (let i = 0; i + 20 <= buf.length; i += 20) {
    samples.push({
      t: buf.readFloatLE(i),
      position: buf.readFloatLE(i + 4),
      speed: buf.readFloatLE(i + 8),
      acceleration: buf.readFloatLE(i + 12),
      force: buf.readFloatLE(i + 16),
    });
  }
  return samples;
}

function downsampleSamples<T>(samples: T[], max: number): T[] {
  if (samples.length <= max) return samples;
  const step = Math.max(1, Math.ceil(samples.length / max));
  const out: T[] = [];
  for (let i = 0; i < samples.length; i += step) {
    out.push(samples[i]);
    if (out.length >= max) break;
  }
  return out;
}

function samplesToSeriesPayload(samples: DecodedMotionSample[]): SprintSeriesPayload {
  const t = samples.map((s) => s.t);
  const x = samples.map((s) => s.position);
  const v = samples.map((s) => s.speed);
  const a = samples.map((s) => s.acceleration);
  const f = samples.map((s) => s.force);
  const p = v.map((vi, i) => {
    const fi = f[i];
    if (Number.isFinite(vi) && Number.isFinite(fi)) return vi * fi;
    return 0;
  });
  return { t, x, v, a, f, p };
}

async function fetchTrainingDataWithSamples(
  externalId: string,
  headers: HeadersInit,
  errors: string[]
): Promise<unknown[]> {
  const url = `${MOTION_BASE}/TrainingData/Session/${encodeURIComponent(externalId)}?includeSamples=true`;
  const tdRes = await motionFetch(url, { headers });
  if (!tdRes.ok) {
    errors.push(`time series ${externalId}: TrainingData HTTP ${tdRes.status}`);
    return [];
  }
  const tdRaw = await tdRes.json();
  if (Array.isArray(tdRaw)) return tdRaw;
  return asArray(tdRaw);
}

/**
 * After metrics sync: pull raw per-rep samples into sprint_time_series.
 * Skips sessions that already have any time-series rows.
 */
async function sync1080SprintTimeSeries(
  supabase: SupabaseClient,
  headers: HeadersInit,
  errors: string[]
): Promise<number> {
  let inserted = 0;

  const { data: sessions, error: listErr } = await supabase
    .from("sessions")
    .select("id, external_id, exercise_names")
    .eq("source", "1080")
    .eq("test_type", "1080_sprint")
    .not("external_id", "is", null);

  if (listErr) {
    errors.push(`time series: list sessions — ${listErr.message}`);
    return 0;
  }

  for (const srow of sessions ?? []) {
    const sessionId = srow.id as string;
    const externalId = srow.external_id as string;
    if (!externalId) continue;
    // Run-of-2 reps have no sprint curve; don't re-download these every night.
    const names = (srow.exercise_names ?? []) as string[];
    if (names.length > 0 && names.every(isRunOfTwoExercise)) continue;

    const { count, error: cntErr } = await supabase
      .from("sprint_time_series")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId);

    if (cntErr) {
      errors.push(`time series count ${sessionId}: ${cntErr.message}`);
      continue;
    }
    if ((count ?? 0) > 0) continue;

    let trainingData: unknown[];
    try {
      trainingData = await fetchTrainingDataWithSamples(
        externalId,
        headers,
        errors
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`time series session ${externalId}: fetch ${msg}`);
      continue;
    }

    const rowsToInsert: {
      session_id: string;
      rep_index: number;
      series: SprintSeriesPayload;
    }[] = [];

    let repCounter = 0;
    for (const setData of trainingData) {
      if (!setData || typeof setData !== "object") continue;
      const sd = setData as Record<string, unknown>;
      const motionGroups = sd.motionGroups;
      if (!Array.isArray(motionGroups)) continue;

      for (const mg of motionGroups) {
        if (!mg || typeof mg !== "object") continue;
        const mgObj = mg as Record<string, unknown>;
        repCounter++;
        if (isRunOfTwoExercise(sd.exerciseName)) continue;
        const motions = mgObj.motions;
        if (!Array.isArray(motions)) continue;

        // Same dual-motion issue as extractMetricsFromTrainingData above
        // (see its comment): on resisted/assisted-start sessions a group can
        // carry a second, much-shorter-distance `motion` alongside the
        // athlete's real effort. Concatenating both motions' sampleData
        // (the old behaviour) blended two physically different position/
        // speed tracks into one array, which would garble the sprint curve
        // for affected reps rather than merely picking a duplicate number.
        // Keep only the motion with the largest totalDistance, same as the
        // metrics extractor, so the time series and the metrics table agree
        // on which motion is "the athlete's" for a given rep.
        let primaryMotion: unknown = motions[0];
        if (motions.length > 1) {
          let bestDistance = -Infinity;
          for (const motion of motions) {
            if (!motion || typeof motion !== "object") continue;
            const d = (motion as Record<string, unknown>).totalDistance;
            if (typeof d === "number" && d > bestDistance) {
              bestDistance = d;
              primaryMotion = motion;
            }
          }
        }

        const combined: DecodedMotionSample[] =
          primaryMotion && typeof primaryMotion === "object"
            ? decodeSampleDataBinary((primaryMotion as Record<string, unknown>).sampleData)
            : [];

        if (combined.length === 0) continue;

        const down = downsampleSamples(combined, MAX_TIME_SERIES_SAMPLES);
        const series = samplesToSeriesPayload(down);
        if (series.t.length === 0) continue;

        rowsToInsert.push({
          session_id: sessionId,
          rep_index: repCounter,
          series,
        });
      }
    }

    if (rowsToInsert.length === 0) continue;

    const { data: insData, error: insErr } = await supabase
      .from("sprint_time_series")
      .insert(rowsToInsert)
      .select("id");

    if (insErr) {
      errors.push(`time series insert ${externalId}: ${insErr.message}`);
    } else {
      inserted += insData?.length ?? 0;
    }
  }

  return inserted;
}

// ─── Main sync ────────────────────────────────────────────────────────────────

export type Motion1080SyncResult = {
  ok: boolean;
  sessionsProcessed: number;
  timeSeriesRowsInserted: number;
  error?: string;
};

export async function runMotion1080Sync(
  supabase: SupabaseClient
): Promise<Motion1080SyncResult> {
  const errors: string[] = [];
  let sessionsProcessed = 0;
  // Sessions whose metrics were rewritten this run (derived split rows must be rebuilt for them).
  const processedSessionIds: string[] = [];

  const apiKey = process.env.MOTION_API_KEY ?? "";
  if (!apiKey) {
    const msg = "Missing MOTION_API_KEY";
    await insertSyncLog(supabase, "1080", 0, msg);
    return { ok: false, sessionsProcessed: 0, timeSeriesRowsInserted: 0, error: msg };
  }

  const headers = { "X-1080-API-Key": apiKey, Accept: "application/json" };

  try {
    // ── 1. Sync athletes ──────────────────────────────────────────────────────
    const athletesRes = await motionFetch(`${MOTION_BASE}/Client`, { headers });
    if (!athletesRes.ok) {
      throw new Error(`1080 /Client ${athletesRes.status}: ${(await athletesRes.text()).slice(0, 200)}`);
    }
    const motionAthletes = asArray(await athletesRes.json());

    // Extra 1080 clients merged into an existing athlete (see the merge_athletes()
    // SQL function). They resolve to the kept athlete and never create a new row.
    const { data: aliasRows } = await supabase
      .from("athlete_external_aliases")
      .select("external_id, athlete_id")
      .eq("source", "1080");
    const motionAliases = new Map<string, string>(
      (aliasRows ?? []).map((a) => [String(a.external_id), String(a.athlete_id)])
    );

    let loggedSampleClient = false;
    for (const raw of motionAthletes) {
      if (!raw || typeof raw !== "object") continue;
      const row = raw as Record<string, unknown>;
      const extId = row.id != null ? String(row.id) : null;
      if (!extId) continue;
      if (motionAliases.has(extId)) continue;

      if (!loggedSampleClient) {
        // One-time diagnostic — not pushed into `errors` (would flip sync
        // `ok` to false for a non-error). Check Vercel function logs for
        // this line if height still isn't coming across after a sync.
        console.log("[1080 sync] sample Client record keys:", Object.keys(row).join(", "));
        // Keys only (no values): historicalMeasurements' shape isn't known yet.
        const hm = row.historicalMeasurements;
        if (Array.isArray(hm) && hm.length > 0 && hm[0] && typeof hm[0] === "object") {
          console.log("[1080 sync] sample historicalMeasurements keys:", Object.keys(hm[0] as object).join(", "));
        }
        loggedSampleClient = true;
      }

      const nameStr =
        typeof row.displayName === "string"
          ? row.displayName
          : [row.firstName, row.lastName].filter(Boolean).join(" ") || "";
      const { first_name, last_name } = nameStr
        ? splitAthleteName(nameStr)
        : { first_name: "", last_name: "" };

      const heightCm = extractHeightCm(row);
      const weightKg = extractWeightKg(row);
      // Fill-if-empty only: never overwrites a Hawkins-derived (or hand-entered) weight.
      const fillWeightIfEmpty = async () => {
        if (weightKg == null) return;
        const { error: wErr } = await supabase
          .from("athletes")
          .update({ weight_kg: weightKg })
          .eq("motion1080_external_id", extId)
          .is("weight_kg", null);
        if (wErr) errors.push(`athlete ${extId} weight: ${wErr.message}`);
      };

      // Height: measured heights entered in Fit2Play (0.1 cm) are the source of
      // truth; 1080 profiles store whole cm, so 1080 only fills a blank height.
      const fillHeightIfEmpty = async (athleteId: string) => {
        if (heightCm == null) return;
        const { error: hErr } = await supabase
          .from("athletes")
          .update({ height_cm: heightCm })
          .eq("id", athleteId)
          .is("height_cm", null);
        if (hErr) errors.push(`athlete ${extId} height: ${hErr.message}`);
      };

      // Link to an athlete another source (e.g. Hawkins) already created, instead
      // of making a duplicate: if nobody holds this 1080 id yet, and exactly one
      // athlete with the same name has no 1080 id, claim that record.
      const { data: existing } = await supabase
        .from("athletes")
        .select("id, first_name, last_name")
        .eq("motion1080_external_id", extId)
        .maybeSingle();
      if (!existing && first_name) {
        let q = supabase
          .from("athletes")
          .select("id")
          .is("motion1080_external_id", null)
          .ilike("first_name", first_name);
        q = last_name ? q.ilike("last_name", last_name) : q.is("last_name", null);
        const { data: sameName } = await q.limit(2);
        if (sameName && sameName.length === 1) {
          const linkId = (sameName[0] as { id: string }).id;
          const { error: linkErr } = await supabase
            .from("athletes")
            .update({ motion1080_external_id: extId })
            .eq("id", linkId);
          if (linkErr) errors.push(`athlete ${extId} link: ${linkErr.message}`);
          await fillHeightIfEmpty(linkId);
          await fillWeightIfEmpty();
          continue;
        }
      }

      // Existing athletes keep their Fit2Play name (corrected spelling); the
      // 1080 name is only used when the athlete is first created.
      if (existing) {
        // Our spelling is kept, but a profile renamed to a different person in 1080
        // would send that person's tests to the wrong athlete. Flag it (ids only).
        const ours = existing as { id: string; first_name: string | null; last_name: string | null };
        const same = (x: string | null, y: string) => (x ?? "").trim().toLowerCase() === y.trim().toLowerCase();
        if (nameStr && !same(ours.first_name, first_name) && !same(ours.last_name, last_name)) {
          console.warn(`[1080 sync] profile ${extId} now has a different name in 1080 than athlete ${ours.id}`);
        }
        await fillHeightIfEmpty((existing as { id: string }).id);
        await fillWeightIfEmpty();
        continue;
      }
      const { error: upErr } = await supabase.from("athletes").insert({
        motion1080_external_id: extId,
        first_name: first_name || null,
        last_name: last_name || null,
        ...(heightCm != null ? { height_cm: heightCm } : {}),
      });
      if (upErr) errors.push(`athlete ${extId}: ${upErr.message}`);
      else await fillWeightIfEmpty();
    }

    // ── 1b. Groups → teams (add-only; never fails the sync) ────────────────
    try {
      const memberships: ExternalMembership[] = [];
      const groupNames = new Map<string, string>();
      let sampleLogged = false;
      for (const raw of motionAthletes) {
        if (!raw || typeof raw !== "object") continue;
        const r = raw as Record<string, unknown>;
        if (r.id == null) continue;
        const g = r.group;
        if (!sampleLogged && g != null) {
          console.log("[1080 sync] teams: sample group value:", JSON.stringify({ group: g, groupId: r.groupId }).slice(0, 300));
          sampleLogged = true;
        }
        const gObj = g && typeof g === "object" ? (g as { id?: unknown; name?: unknown }) : null;
        const gName = typeof g === "string" ? g : typeof gObj?.name === "string" ? gObj.name : null;
        const gId =
          r.groupId != null && r.groupId !== "" ? String(r.groupId) : gObj?.id != null ? String(gObj.id) : null;
        if (!gId || !gName) continue;
        groupNames.set(gId, gName);
        memberships.push({ athleteExtId: String(r.id), teamExtId: gId });
      }
      const teamRes = await syncExternalTeams(
        supabase,
        "1080",
        [...groupNames].map(([extId, name]) => ({ extId, name })),
        memberships
      );
      console.log("[1080 sync] teams:", JSON.stringify(teamRes));
    } catch (e) {
      console.warn("[1080 sync] teams: skipped:", e instanceof Error ? e.message : e);
    }

    // ── 2. List sessions ──────────────────────────────────────────────────────
    const listRes = await motionFetch(`${MOTION_BASE}/Session/Search?take=500`, { headers });
    if (!listRes.ok) {
      throw new Error(`1080 Session/Search ${listRes.status}: ${(await listRes.text()).slice(0, 200)}`);
    }
    const summaries = asArray(await listRes.json());

    // Sessions deleted in Fit2Play. 1080's API keeps returning sessions deleted
    // in the 1080 app, so these are skipped rather than re-created.
    const { data: excludedRows } = await supabase
      .from("sync_excluded_sessions")
      .select("external_id")
      .eq("source", "1080");
    const excludedIds = new Set((excludedRows ?? []).map((r) => String(r.external_id)));

    // Diagnostic: show which fields 1080 sends per session, and any that look
    // like a deleted / archived flag, so deleted sessions can be skipped
    // automatically once the field is known. Visible in Vercel function logs.
    {
      const first = summaries.find((x) => x && typeof x === "object") as
        | Record<string, unknown>
        | undefined;
      if (first) {
        console.log("[1080 sync] session summary fields:", JSON.stringify(Object.keys(first)));
        console.log("[1080 sync] example summary:", JSON.stringify(first).slice(0, 1500));
      }
      const flagPattern = /(delet|archiv|hidden|hide|remov|status|active|visible|trash)/i;
      const flagValues = new Map<string, Map<string, number>>();
      for (const x of summaries) {
        if (!x || typeof x !== "object") continue;
        for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
          if (!flagPattern.test(k)) continue;
          const counts = flagValues.get(k) ?? new Map<string, number>();
          const key = JSON.stringify(v);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          flagValues.set(k, counts);
        }
      }
      for (const [k, counts] of flagValues) {
        console.log(`[1080 sync] flag-like field "${k}":`, JSON.stringify(Object.fromEntries(counts)));
      }
      if (excludedIds.size > 0) {
        for (const x of summaries) {
          const id = x && typeof x === "object" ? (x as Record<string, unknown>).id : null;
          if (id != null && excludedIds.has(String(id))) {
            console.log("[1080 sync] excluded session still listed by 1080:", JSON.stringify(x).slice(0, 1500));
          }
        }
      }
    }

    const athleteIdCache = new Map<string, string>();

    // Existing 1080 sessions. Older sessions that already have a test type are
    // complete, so their TrainingData/Split are not fetched again (this was
    // ~280 API calls per run and is what tripped 1080's rate limit). Recent
    // sessions are still refreshed in case reps were added later.
    const REFRESH_DAYS = 3;
    const refreshCutoff = PERTH_DATE.format(new Date(Date.now() - REFRESH_DAYS * 86_400_000));
    const { data: existingRows } = await supabase
      .from("sessions")
      .select("id, sync_dedupe_key, test_sub_type, session_date, exercise_names")
      .eq("source", "1080")
      .not("sync_dedupe_key", "is", null);
    // Sessions staff moved to another athlete (wrong player picked on the device).
    const { data: lockedRows, error: lockErr } = await supabase
      .from("sessions")
      .select("sync_dedupe_key, athlete_id")
      .eq("source", "1080")
      .eq("athlete_locked", true);
    // Without this list a moved session would be handed back to the wrong player.
    if (lockErr) throw new Error(`locked sessions: ${lockErr.message}`);
    const lockedAthlete = new Map(
      (lockedRows ?? []).map((r) => [String(r.sync_dedupe_key), String(r.athlete_id)])
    );
    // Shuttle sessions saved before run of 2 existed, or with an older version of
    // its calculations, get pulled once more.
    const { data: ro2Rows, error: ro2Err } = await fetchAllRows<{ session_id: string }>((from, to) =>
      supabase
        .from("metrics")
        .select("session_id")
        .eq("key", RO2_VERSION_KEY)
        .gte("value", RO2_VERSION)
        .order("id")
        .range(from, to)
    );
    const ro2Done = new Set(ro2Rows.map((r) => String(r.session_id)));
    const needsRunOfTwo = (r: { id: unknown; exercise_names: unknown }) =>
      !ro2Err &&
      Array.isArray(r.exercise_names) &&
      r.exercise_names.some(isRunOfTwoExercise) &&
      !ro2Done.has(String(r.id));
    const completeKeys = new Set(
      (existingRows ?? [])
        .filter((r) => r.test_sub_type && String(r.session_date) < refreshCutoff && !needsRunOfTwo(r))
        .map((r) => String(r.sync_dedupe_key))
    );

    // ── 3. Process each session ───────────────────────────────────────────────
    for (const sum of summaries) {
      if (!sum || typeof sum !== "object") continue;
      const s = sum as Record<string, unknown>;
      const wid = s.id != null ? String(s.id) : null;
      const clientId =
        s.clientId != null ? String(s.clientId)
        : s.client_id != null ? String(s.client_id)
        : null;
      if (!wid || !clientId) continue;
      if (excludedIds.has(wid)) continue;
      // Explicit deleted flags, if 1080 ever sends them.
      if (s.isDeleted === true || s.deleted === true || s.IsDeleted === true) continue;

      // Resolve internal athlete ID
      let internalAthleteId =
        athleteIdCache.get(clientId) ?? motionAliases.get(clientId);
      if (!internalAthleteId) {
        const { data: ath } = await supabase
          .from("athletes")
          .select("id")
          .eq("motion1080_external_id", clientId)
          .maybeSingle();
        if (!ath?.id) {
          errors.push(`session ${wid}: no athlete for clientId ${clientId}`);
          continue;
        }
        internalAthleteId = ath.id as string;
        athleteIdCache.set(clientId, internalAthleteId);
      }

      const sessionDate = tsToDate(s.timestamp);
      const syncDedupeKey = `1080:${wid}`;
      internalAthleteId = lockedAthlete.get(syncDedupeKey) ?? internalAthleteId;

      // ── 3a. Upsert session ────────────────────────────────────────────────
      const { data: sess, error: sErr } = await supabase
        .from("sessions")
        .upsert(
          {
            athlete_id: internalAthleteId,
            test_type: "1080_sprint",
            file_name: null,
            source: "1080",
            external_id: wid,
            session_date: sessionDate,
            device: "1080 Motion",
            sync_dedupe_key: syncDedupeKey,
          },
          { onConflict: "sync_dedupe_key" }
        )
        .select("id")
        .single();

      if (sErr || !sess?.id) {
        errors.push(`session ${wid}: upsert failed — ${sErr?.message ?? "no id"}`);
        continue;
      }

      const sessionId = sess.id as string;
      sessionsProcessed++;
      if (completeKeys.has(syncDedupeKey) && sessionDate < refreshCutoff) continue;
      processedSessionIds.push(sessionId);

      let reps: ReturnType<typeof runOfTwoRepIndexes> = { ro2: new Set(), total: 0 };
      try {
        // ── 3b. Fetch TrainingData (actual metrics) ───────────────────────────
        const tdRes = await motionFetch(`${MOTION_BASE}/TrainingData/Session/${wid}`, { headers });

        if (!tdRes.ok) {
          errors.push(`session ${wid} TrainingData: HTTP ${tdRes.status}`);
        } else {
          const tdRaw = await tdRes.json();
          const trainingData = Array.isArray(tdRaw) ? tdRaw : [];

          reps = runOfTwoRepIndexes(trainingData);

          // Run of 2 needs the position samples for its 0-5 m, 0-10 m and turn
          // times. If they can't be fetched the other metrics are still saved.
          let metricSource: unknown[] = trainingData;
          let massKg: number | null = null;
          if (reps.ro2.size > 0) {
            try {
              const sampled = await fetchTrainingDataWithSamples(wid, headers, errors);
              if (runOfTwoRepIndexes(sampled).total === reps.total) metricSource = sampled;
              const { data: ath } = await supabase
                .from("athletes")
                .select("weight_kg")
                .eq("id", internalAthleteId)
                .maybeSingle();
              const kg = Number((ath as { weight_kg?: unknown } | null)?.weight_kg);
              massKg = Number.isFinite(kg) && kg > 0 ? kg : null;
            } catch (e) {
              errors.push(`session ${wid} run of 2 samples: ${e instanceof Error ? e.message : String(e)}`);
            }
          }

          // Derive exercise name from first set. A shuttle set only names the
          // session when there is nothing else in it: test_sub_type decides how
          // the session's other reps are read (sprint or COD).
          let exerciseName: string | null = null;
          if (trainingData.length > 0) {
            const first = (trainingData.find((t) => {
              const n = t && typeof t === "object" ? (t as Record<string, unknown>).exerciseName : null;
              return typeof n === "string" && !isRunOfTwoExercise(n);
            }) ?? trainingData[0]) as Record<string, unknown>;
            if (typeof first.exerciseName === "string") exerciseName = first.exerciseName;
          }

          // Every exercise in the session, one per set (e.g. a 30m sprint set
          // then a 5-10-5 set). test_sub_type keeps the first set's name for
          // existing code; reports use exercise_names to label the COD test.
          const exerciseNames = [
            ...new Set(
              trainingData
                .map((t) => (t && typeof t === "object" ? (t as Record<string, unknown>).exerciseName : null))
                .filter((n): n is string => typeof n === "string" && n.trim() !== "")
                .map((n) => n.trim())
            ),
          ];

          // Update session with exercise name(s)
          await supabase
            .from("sessions")
            .update({ test_sub_type: exerciseName, exercise_names: exerciseNames.length ? exerciseNames : null })
            .eq("id", sessionId);

          // Clear old metrics and insert new
          await supabase.from("metrics").delete().eq("session_id", sessionId);

          // Shuttle curves saved before run of 2 existed would feed the sprint splits.
          if (reps.ro2.size > 0) {
            await supabase
              .from("sprint_time_series")
              .delete()
              .eq("session_id", sessionId)
              .in("rep_index", [...reps.ro2]);
          }

          const metricRows = extractMetricsFromTrainingData(sessionId, metricSource, tsToEpochSeconds(s.timestamp), massKg);
          const seriesRows = reps.ro2.size > 0 ? runOfTwoSeriesRows(sessionId, metricSource, massKg) : [];
          if (seriesRows.length > 0) {
            const { error: serErr } = await supabase
              .from("run_of_two_series")
              .upsert(seriesRows, { onConflict: "session_id,rep_index" });
            if (serErr) errors.push(`session ${wid} run of 2 curves: ${serErr.message}`);
          }
          if (reps.ro2.size > 0) {
            // Shows in Vercel logs how 1080 laid the shuttle out (no athlete details).
            console.log(
              `[1080 sync] run of 2 session ${wid}:`,
              JSON.stringify(
                trainingData.flatMap((t) => {
                  const sd = (t ?? {}) as { exerciseName?: unknown; motionGroups?: unknown };
                  if (!isRunOfTwoExercise(sd.exerciseName) || !Array.isArray(sd.motionGroups)) return [];
                  return (sd.motionGroups as { side?: unknown; motions?: unknown }[]).map((g) => ({
                    side: g?.side ?? null,
                    motions: (Array.isArray(g?.motions) ? (g.motions as Record<string, unknown>[]) : []).map((m) => [
                      m?.totalDistance,
                      m?.totalTime,
                      m?.isEccentric,
                    ]),
                  }));
                })
              ).slice(0, 1500)
            );
          }
          if (metricRows.length > 0) {
            const { error: mErr } = await supabase.from("metrics").insert(metricRows);
            if (mErr) errors.push(`session ${wid} metrics insert: ${mErr.message}`);
          }
        }

        // ── 3c. Fetch Split data ──────────────────────────────────────────────
        const splitRes = await motionFetch(
          `${MOTION_BASE}/Split/Session/${wid}?splitLength=5&includeRawPeaksAndAverages=false`,
          { headers },
          30_000
        );

        if (splitRes.ok) {
          const splitRaw = await splitRes.json();
          const splitRows = extractSplitMetrics(sessionId, splitRaw, reps);
          if (splitRows.length > 0) {
            await supabase.from("metrics").insert(splitRows);
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`session ${wid}: ${msg}`);
      }
    }

    const timeSeriesRowsInserted = await sync1080SprintTimeSeries(
      supabase,
      headers,
      errors
    );

    // Cumulative 5/10/20/30/40 m split times, derived from the time series. The
    // loop above rewrote these sessions' metrics (which wipes the derived rows),
    // so rebuild them now. A failure only warns: it must not fail the run, since
    // a failed run doesn't advance the sync watermark.
    if (processedSessionIds.length > 0) {
      const { error: splitErr } = await supabase.rpc("refresh_sprint_splits", {
        p_session_ids: processedSessionIds,
      });
      if (splitErr) console.warn(`1080 sync: split refresh failed: ${splitErr.message}`);
    }

    const errStr = errors.length ? errors.join(" | ") : null;
    await insertSyncLog(supabase, "1080", sessionsProcessed, errStr);
    return {
      ok: errors.length === 0,
      sessionsProcessed,
      timeSeriesRowsInserted,
      error: errStr ?? undefined,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await insertSyncLog(supabase, "1080", sessionsProcessed, msg);
    return {
      ok: false,
      sessionsProcessed,
      timeSeriesRowsInserted: 0,
      error: msg,
    };
  }
}
