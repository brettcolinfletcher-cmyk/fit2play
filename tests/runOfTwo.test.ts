import { describe, expect, it } from "vitest";
import { buildDayIndex, latestResults } from "@/lib/dayComparison";
import { computePerformanceSummary } from "@/lib/performanceSummary";
import { isLinearSprintSession, rowsOfRepKind, type ReportMetricRow, type ReportSessionRow } from "@/lib/reportCore";
import {
  bestRunOfTwo,
  isRunOfTwoExercise,
  kitFromText,
  RO2_METRICS,
  runOfTwoDays,
  runOfTwoMetrics,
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
