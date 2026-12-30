import { describe, expect, it } from "vitest";
import { buildDayIndex, latestResults } from "@/lib/dayComparison";
import { computePerformanceSummary } from "@/lib/performanceSummary";
import { isLinearSprintSession, rowsOfRepKind, type ReportMetricRow, type ReportSessionRow } from "@/lib/reportCore";
import {
  alignCurves,
  bestRunOfTwo,
  isRunOfTwoExercise,
  kitFromText,
  startOutput,
  RO2_METRICS,
  runOfTwoCurve,
  runOfTwoDays,
  runOfTwoLegs,
  runOfTwoMetrics,
  sideGap,
  timeToDistance,
  totalUnit,
  turnWindows,
  type RepConditions,
} from "@/lib/runOfTwo";

const leg = (dist: number, time: number, top = 6, accel = 5, decel = 6) => ({
  totalDistance: dist,
  totalTime: time,
  topSpeed: top,
  accelDecelStats: { accelerationMax: accel, decelerationMax: decel },
});
const asMap = (ms: { key: string; value: number }[]) => Object.fromEntries(ms.map((m) => [m.key, m.value]));

/** reps: [side, run1, run2] in the order done. */
function session(
  id: string,
  startedAt: number,
  reps: ["left" | "right", number, number][],
  rep_conditions: RepConditions | null = null,
  label = "Shuttle Run"
) {
  const s: ReportSessionRow = {
    id, session_date: "2026-12-28", test_type: "1080_sprint", test_sub_type: label,
    exercise_names: [label], source: "1080", rep_conditions,
  };
  const rows: ReportMetricRow[] = reps.flatMap(([side, a, b], i) =>
    runOfTwoMetrics([leg(17.7, a), leg(17.7, b)], startedAt).map((m) => ({
      session_id: id, key: m.key, value: m.value, rep_index: i + 1, side,
    }))
  );
  return { s, rows };
}
const load = (...xs: ReturnType<typeof session>[]) => ({
  sessions: xs.map((x) => x.s),
  metrics: new Map(xs.map((x) => [x.s.id, x.rows])),
});

describe("run of 2: reading a 1080 rep", () => {
  it("adds both lengths together", () => {
    const m = asMap(runOfTwoMetrics([leg(17.7, 3.1, 6.1, 5, 7), leg(17.6, 3.3, 6.4, 4.5, 3)], 100));
    expect(m.ro2_time).toBeCloseTo(6.4);
    expect(m.ro2_top_speed).toBe(6.4);
    expect(m.ro2_turn_decel).toBe(7); // first run
    expect(m.ro2_turn_accel).toBe(4.5); // second run
  });
  it("gives no total time when only one length was recorded", () => {
    const m = asMap(runOfTwoMetrics([leg(17.7, 3.1)], 100));
    expect(m.ro2_time).toBeUndefined();
    expect(m.ro2_run1_time).toBe(3.1);
  });
  it("ignores the machine's own short cable movement", () => {
    const m = asMap(runOfTwoMetrics([leg(2, 3.1), leg(17.7, 3.1), leg(17.7, 3.2)], 100));
    expect(m.ro2_time).toBeCloseTo(6.3);
  });
  it("only matches the shuttle exercise", () => {
    expect(isRunOfTwoExercise("Shuttle Run")).toBe(true);
    expect(isRunOfTwoExercise("Run of 2 - no pads")).toBe(true);
    expect(isRunOfTwoExercise("Shuttle 3 x 20 m")).toBe(false);
    expect(isRunOfTwoExercise("Run of 20")).toBe(false);
    expect(isRunOfTwoExercise("5-0-5 Assisted start")).toBe(false);
    expect(isRunOfTwoExercise("Running (LR)")).toBe(false);
  });
});

describe("run of 2: split and turn times", () => {
  /** Constant speed over `dist` metres; dir -1 = running back towards the machine. */
  const steady = (dist: number, speed: number, dir: 1 | -1) =>
    Array.from({ length: Math.round((dist / speed) * 100) + 1 }, (_, i) => ({
      t: i / 100, position: -100 + dir * speed * (i / 100),
    }));
  const read = (m: Record<string, unknown>) => m.s as { t: number; position: number }[];

  it("measures from where the length started, in either direction", () => {
    expect(timeToDistance(steady(17.5, 5, 1), 5)).toBeCloseTo(1);
    expect(timeToDistance(steady(17.5, 5, -1), 10)).toBeCloseTo(2);
    expect(timeToDistance(steady(8, 5, 1), 10)).toBeNull();
    expect(timeToDistance([], 5)).toBeNull();
  });
  it("turn time is 5 m in plus 5 m out, however far the player ran", () => {
    for (const dist of [17.5, 16.5]) {
      const m = asMap(runOfTwoMetrics(
        [{ ...leg(dist, dist / 5), s: steady(dist, 5, 1) }, { ...leg(dist, dist / 4), s: steady(dist, 4, -1) }], 1, [], read
      ));
      expect(m.ro2_0_5m_time).toBeCloseTo(1);
      expect(m.ro2_0_10m_time).toBeCloseTo(2);
      expect(m.ro2_turn_time).toBeCloseTo(1 + 1.25);
    }
  });
  it("still gives the other metrics when there are no samples", () => {
    const m = asMap(runOfTwoMetrics([leg(17.7, 3), leg(17.7, 3)], 1, [], () => []));
    expect(m.ro2_time).toBe(6);
    expect(m.ro2_0_5m_time).toBeUndefined();
    expect(m.ro2_turn_time).toBeUndefined();
  });
  it("left / right gap names the better side", () => {
    const time = RO2_METRICS.find((m) => m.key === "ro2_time")!;
    const speed = RO2_METRICS.find((m) => m.key === "ro2_run1_top_speed")!;
    expect(sideGap(time, 8, 8.2)).toEqual({ better: "left", pct: expect.closeTo(2.5) });
    expect(sideGap(speed, 24, 25)).toEqual({ better: "right", pct: expect.closeTo(4) });
    expect(sideGap(time, 8, 8)).toEqual({ better: null, pct: 0 });
    expect(sideGap(time, 8, null)).toBeNull();
  });
});

describe("run of 2: force and power by phase", () => {
  /** Speeds up at `a`, brakes at `b` (m/s2), 200 samples a second, constant cable pull. */
  const rep = (a: number, b: number, top: number, cable: number, dir: 1 | -1 = 1) => {
    const t1 = top / a, t2 = top / b, out = [];
    for (let i = 0; i <= Math.round((t1 + t2) * 200); i++) {
      const t = i / 200;
      const d = t <= t1 ? (a * t * t) / 2 : (top * t1) / 2 + top * (t - t1) - (b * (t - t1) ** 2) / 2;
      out.push({ t, position: -100 + dir * d, force: cable });
    }
    return out;
  };
  const near = (got: number, want: number, pct = 8) => expect(Math.abs(got / want - 1) * 100).toBeLessThan(pct);

  it("recovers a known acceleration", () => {
    near(startOutput(rep(3, 5, 6, 0), 70, false)!.force, 3);
  });
  it("corrects for the cable, which works opposite ways out and back", () => {
    const out = startOutput(rep(3, 5, 6, 35), 70, false)!; // 0.5 N/kg
    const back = startOutput(rep(3, 5, 6, 35, -1), 70, true)!;
    expect(out.force - back.force).toBeCloseTo(1);
  });
  it("needs samples and a body weight", () => {
    expect(startOutput([], 70, false)).toBeNull();
    expect(startOutput(rep(3, 5, 6, 0), 0, false)).toBeNull();
    const m = asMap(runOfTwoMetrics([leg(17, 3), leg(17, 3)], 1, [], () => rep(3, 5, 6, 0), null));
    expect(m.ro2_start_force).toBeUndefined();
    expect(m.ro2_in_avg_force).toBeUndefined();
  });
});

describe("run of 2: graphs", () => {
  /** 17.5 m each way: 3 m/s2 up to 6 m/s, then 5 m/s2 down to a stop. 200 Hz, 35 N of cable. */
  const track = (dir: 1 | -1) => {
    const up = 2, down = 1.2, cruise = (17.5 - 6 - 3.6) / 6, end = up + cruise + down;
    return Array.from({ length: Math.round(end * 200) + 1 }, (_, i) => {
      const t = i / 200;
      const d = t <= up ? 1.5 * t * t : t <= up + cruise ? 6 + 6 * (t - up)
        : 6 + 6 * cruise + 6 * (t - up - cruise) - 2.5 * (t - up - cruise) ** 2;
      return { t, position: -100 + dir * d, force: 35 };
    });
  };
  const motions = [{ ...leg(17.5, 4.5), isEccentric: false, s: track(1) }, { ...leg(17.5, 4.5), isEccentric: true, s: track(-1) }];
  const legs = runOfTwoLegs(motions, (m) => m.s as { t: number; position: number }[])!;
  const curve = runOfTwoCurve(legs, 70);

  it("thins the samples to about 50 a second and keeps the ends", () => {
    expect(legs[0]!.t.length).toBeGreaterThan(200);
    expect(legs[0]!.t.length).toBeLessThan(260);
    expect(legs[0]!.d.at(-1)).toBeCloseTo(17.5, 1);
  });
  it("runs 0 to 35 m, hits zero speed at the turn and the right top speed", () => {
    expect(curve.at(-1)!.distance).toBeCloseTo(35, 0);
    const turn = curve.reduce((a, b) => (Math.abs(b.distance - 17.5) < Math.abs(a.distance - 17.5) ? b : a));
    expect(turn.speed).toBeLessThan(2);
    expect(Math.max(...curve.map((p) => p.speed))).toBeCloseTo(21.6, 0);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!.distance).toBeGreaterThanOrEqual(curve[i - 1]!.distance - 1e-6);
  });
  it("braking is negative, and force takes the cable out", () => {
    expect(Math.min(...curve.map((p) => p.acceleration))).toBeLessThan(-3.5);
    const first = curve.find((p) => p.t > 1)!;
    expect(first.force! - first.acceleration).toBeCloseTo(0.5);
    const back = curve.findLast((p) => p.t < 6)!;
    expect(back.force! - back.acceleration).toBeCloseTo(-0.5);
    expect(runOfTwoCurve(legs, null)[50]!.force).toBeNull();
  });
  it("lines two runs up on one axis and leaves gaps past the end", () => {
    const rows = alignCurves({ a: curve, b: curve.filter((p) => p.distance <= 20) }, "speed", "distance");
    expect(rows[100]).toMatchObject({ x: 10 });
    expect(rows[100]!.a).toBeCloseTo(rows[100]!.b!);
    expect(rows[300]!.b).toBeNull();
    expect(rows[300]!.a).not.toBeNull();
  });
  it("averages the 5 m in and 5 m out separately and together", () => {
    const w = turnWindows(legs, 70)!;
    // Last 5 m: 1.4 m at 6 m/s then braking to a stop = 1.43 s. First 5 m out: 3 m/s2 for 1.83 s. Cable helps both by 0.5.
    expect(w.inForce!).toBeCloseTo(6 / 1.433 - 0.5, 0);
    expect(w.outForce!).toBeCloseTo(3 - 0.5, 0);
    expect(w.force!).toBeCloseTo((w.inForce! * 1.433 + w.outForce! * 1.826) / 3.259, 1);
    expect(w.inSpeed).toBeCloseTo(6, 0);
    expect(w.outSpeed).toBeCloseTo(5.48, 0);
    expect(turnWindows(legs, null)!.inForce).toBeNull();
  });
  it("deceleration comes from 1080's own numbers, less the cable", () => {
    const ms = motions.map((m) => ({ ...m, accelDecelStats: { accelerationMax: 5.5, decelerationMax: 7, decelerationTime: 1.5 } }));
    const m = asMap(runOfTwoMetrics(ms, 1, [], (x) => x.s as { t: number; position: number }[], 70));
    expect(m.ro2_decel_time).toBe(1.5);
    expect(m.ro2_decel_peak_force).toBeCloseTo(6.5);
    expect(m.ro2_decel_avg_force).toBeCloseTo(6 / 1.5 - 0.5);
    expect(m.ro2_out_peak_force).toBeCloseTo(5);
  });
  it("needs both lengths", () => {
    expect(runOfTwoLegs(motions.slice(0, 1), (m) => m.s as { t: number; position: number }[])).toBeNull();
  });
});

describe("run of 2: labels typed on the 1080", () => {
  it.each([
    ["Run of 2 - no pads", "no_pads"], ["without bat and pads", "no_pads"], ["No bat/pads", "no_pads"],
    ["Run of 2 - pads", "pads"], ["with pads", "pads"], ["PADS + bat", "pads"],
    ["Run of 2", null], ["slipped", null], ["", null], [null, null],
  ])("%s -> %s", (text, kit) => expect(kitFromText(text)).toBe(kit));

  it("label beats the order, and the comment beats the exercise name", () => {
    const s = session("a", 100, [["left", 3, 3]]).s;
    const rows = [["pads", "Run of 2 - no pads"], [null, "Run of 2 - no pads"], [null, "Run of 2 - pads"]].flatMap(
      (labels, i) => runOfTwoMetrics([leg(17.7, 3), leg(17.7, 3)], 1, labels).map((m) => ({
        session_id: "a", key: m.key, value: m.value, rep_index: i + 1, side: "left",
      }))
    );
    const day = runOfTwoDays([s], new Map([["a", rows]]))[0]!;
    expect(day.reps.map((r) => r.kit)).toEqual(["pads", "no_pads", "pads"]);
  });
  it("a shuttle with more than one turn is not a run of 2", () => {
    const s = session("a", 100, [["left", 3, 3]]).s;
    const rows = runOfTwoMetrics([leg(20, 3), leg(20, 3), leg(20, 3)], 1).map((m) => ({
      session_id: "a", key: m.key, value: m.value, rep_index: 1, side: "left",
    }));
    expect(runOfTwoDays([s], new Map([["a", rows]]))).toEqual([]);
  });
});

describe("run of 2: totals from per kg", () => {
  it("keeps the body weight used, out of the results", () => {
    const { s } = session("a", 100, [["left", 3, 3]]);
    const rows = runOfTwoMetrics([leg(17.7, 3), leg(17.7, 3)], 1, [], undefined, 63.8).map((m) => ({
      session_id: "a", key: m.key, value: m.value, rep_index: 1, side: "left",
    }));
    const day = runOfTwoDays([s], new Map([["a", rows]]))[0]!;
    expect(day.massKg).toBe(63.8);
    expect(day.reps[0]!.values.ro2_body_mass).toBeUndefined();
    expect(runOfTwoDays([s], new Map([["a", rows.filter((r) => r.key !== "ro2_body_mass")]]))[0]!.massKg).toBeNull();
  });
  it("only force and power have a total", () => {
    expect(RO2_METRICS.filter((m) => totalUnit(m)).every((m) => /force|power/i.test(m.label))).toBe(true);
    expect(totalUnit({ unit: "N/kg" })).toBe("N");
    expect(totalUnit({ unit: "s" })).toBeNull();
  });
});

describe("run of 2: with and without pads", () => {
  const four: ["left" | "right", number, number][] = [["left", 3, 3], ["right", 3, 3.1], ["left", 3.2, 3.2], ["right", 3.2, 3.4]];

  it("first two are without pads, last two with", () => {
    const { sessions, metrics } = load(session("a", 100, four));
    const [day] = runOfTwoDays(sessions, metrics);
    expect(day!.reps.map((r) => r.kit)).toEqual(["no_pads", "no_pads", "pads", "pads"]);
    const time = RO2_METRICS[0]!;
    expect(bestRunOfTwo(day!, time, "no_pads", "right")).toBeCloseTo(6.1);
    expect(bestRunOfTwo(day!, time, "pads")).toBeCloseTo(6.4);
  });
  it("orders by start time when the runs are in separate sessions", () => {
    const { sessions, metrics } = load(
      session("a", 200, four.slice(2)), session("b", 100, four.slice(0, 2))
    );
    const [day] = runOfTwoDays(sessions, metrics);
    expect(day!.reps.map((r) => [r.sessionId, r.kit])).toEqual([
      ["b", "no_pads"], ["b", "no_pads"], ["a", "pads"], ["a", "pads"],
    ]);
  });
  it("does not guess when there aren't four runs", () => {
    const { sessions, metrics } = load(session("a", 100, four.slice(0, 3)));
    expect(runOfTwoDays(sessions, metrics)[0]!.reps.every((r) => r.kit == null)).toBe(true);
  });
  it("sorts itself out once a repeated run is left out", () => {
    const { sessions, metrics } = load(session("a", 100, [["left", 9, 9], ...four], { "1": "exclude" }));
    expect(runOfTwoDays(sessions, metrics)[0]!.reps.map((r) => r.kit)).toEqual([null, "no_pads", "no_pads", "pads", "pads"]);
  });
  it("a staff choice wins", () => {
    const { sessions, metrics } = load(session("a", 100, four, { "1": "pads" }));
    expect(runOfTwoDays(sessions, metrics)[0]!.reps[0]!.kit).toBe("pads");
  });
});

describe("run of 2 stays out of sprint and COD", () => {
  const four: ["left" | "right", number, number][] = [["left", 3, 3], ["right", 3, 3.1], ["left", 3.2, 3.2], ["right", 3.2, 3.4]];

  it("is its own test in latest results", () => {
    const { sessions, metrics } = load(session("a", 100, four));
    const cards = latestResults(buildDayIndex(sessions, metrics, []));
    expect(cards.map((c) => [c.family, c.title])).toEqual([["run_of_two", "With pads"], ["run_of_two", "Without pads"]]);
    expect(cards.flatMap((c) => c.rows).some((r) => r.id.startsWith("lsi"))).toBe(false);
  });

  // Same session also holding a sprint, which is how 1080 often saves a test day.
  it.each(["Shuttle Run", "Running (LR)", "5-10-5 Assisted start"])("adds nothing to a session named %s", (label) => {
    const { sessions, metrics } = load(session("a", 100, four, null, label));
    expect(rowsOfRepKind(label, metrics.get("a")!, "cod").filter((r) => !r.key.startsWith("ro2_"))).toEqual([]);
    expect(buildDayIndex(sessions, metrics, []).get("2026-12-28")!.has("sprint")).toBe(false);
    expect(buildDayIndex(sessions, metrics, []).get("2026-12-28")!.has("cod")).toBe(false);
    const values = computePerformanceSummary(sessions, metrics, {}).flatMap((c) => c.metrics.map((m) => m.value));
    expect(values.every((v) => v == null)).toBe(true);
  });
  it("a shuttle-only session is not a sprint session", () => {
    const { sessions, metrics } = load(session("a", 100, four));
    expect(isLinearSprintSession(sessions[0]!, metrics)).toBe(false);
  });
});
