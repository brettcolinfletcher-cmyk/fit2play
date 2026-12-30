import { describe, expect, it } from "vitest";
import type { Kit, RunOfTwoDay } from "@/lib/runOfTwo";
import {
  averageCurve,
  averageDistance,
  fastestCurve,
  padsChange,
  playerFindings,
  ordinal,
  playerProfiles,
  playerValue,
  ro2Metric,
  runOfTwoCsvRows,
  SIDE_GAP_METRICS,
  sideResult,
  sideText,
  squadColour,
  squadColumn,
  squadFindings,
  startTurnLayout,
  type RunOfTwoPlayer,
} from "@/lib/runOfTwoSquad";
import { playersOn, squadAverages, withBodyMass } from "@/lib/runOfTwoReportData";

type V = Record<string, number>;
/** Reps in order: no pads L, no pads R, pads L, pads R. */
function player(name: string, reps: [V, V, V, V], massKg: number | null = 60): RunOfTwoPlayer {
  const kits: Kit[] = ["no_pads", "no_pads", "pads", "pads"];
  const day: RunOfTwoDay = {
    date: "2026-12-28",
    massKg,
    reps: reps.map((values, i) => ({
      sessionId: `s-${name}`,
      repIndex: i + 1,
      side: i % 2 ? "right" : "left",
      kit: kits[i]!,
      excluded: false,
      setByStaff: false,
      startedAt: i,
      values,
    })),
  };
  return { athleteId: name, name, day, series: [] };
}
const times = (name: string, a: number, b: number, c: number, d: number) =>
  player(name, [{ ro2_time: a }, { ro2_time: b }, { ro2_time: c }, { ro2_time: d }]);

/** Out and back over `reach` metres at a steady speed. */
const leg = (reach: number, speed: number, toward: boolean) => {
  const n = Math.round((reach / speed) * 50);
  const t = Array.from({ length: n + 1 }, (_, i) => i / 50);
  return { toward, t, d: t.map((x) => Math.min(reach, x * speed)), f: t.map(() => 30) };
};

describe("squad numbers", () => {
  const squad = [times("A", 8, 8.2, 8.3, 8.4), times("B", 8.5, 8.4, 8.4, 8.6), times("C", 9, 9.1, 9.3, 9.2)];
  const time = ro2Metric("ro2_time");

  it("ranks on the best run and averages the squad", () => {
    const c = squadColumn(squad, time, "no_pads");
    expect(c.average).toBeCloseTo((8 + 8.4 + 9) / 3);
    expect(c.cells.get("A")).toMatchObject({ value: 8, rank: 1, z: null });
    expect(c.cells.get("C")).toMatchObject({ rank: 3 });
  });

  it("ties players who show the same number", () => {
    const c = squadColumn([times("A", 8.001, 9, 9, 9), times("B", 8.004, 9, 9, 9), times("C", 8.5, 9, 9, 9)], time, "no_pads");
    expect([...c.cells.values()].map((x) => x.rank)).toEqual([1, 1, 3]);
  });

  it("colours by distance from the average, so close scores look alike", () => {
    const c = squadColumn([7.8, 7.95, 7.96, 8.1, 8.3, 8.6].map((t, i) => times(`P${i}`, t, 9, 9, 9)), time, "no_pads");
    const z = (i: number) => c.cells.get(`P${i}`)!.z!;
    expect(z(0)).toBeGreaterThan(1);
    expect(z(5)).toBeLessThan(-1.5);
    expect(z(1) - z(2)).toBeLessThan(0.05);
    expect([...c.cells.values()].reduce((n, x) => n + x.z!, 0)).toBeCloseTo(0);
  });

  it("fades from white at the average and stops at 2 SD", () => {
    expect(squadColour(0)).toBe("#ffffff");
    expect(squadColour(null)).toBe("#ffffff");
    expect(squadColour(2)).toBe("#6ee79a");
    expect(squadColour(5)).toBe(squadColour(2));
    expect(squadColour(-2)).toBe("#f98f8f");
  });

  it("shows force as a total only when body weight is known", () => {
    const m = ro2Metric("ro2_in_avg_force");
    const reps: [V, V, V, V] = [{ ro2_in_avg_force: 4 }, {}, {}, {}];
    expect(playerValue(player("A", reps, 60), m, "no_pads", true)).toBe(240);
    expect(playerValue(player("A", reps, null), m, "no_pads", true)).toBeNull();
    expect(playerValue(player("A", reps, null), m, "no_pads")).toBe(4);
  });

  it("counts pads change on players with both kits, plus = worse for times and speeds", () => {
    const noPads = player("D", [{ ro2_time: 7 }, {}, {}, {}]);
    expect(padsChange([...squad, noPads], time)).toMatchObject({ n: 3, worseCount: 2 });
    const speed = player("E", [{ ro2_run1_top_speed: 6 }, {}, { ro2_run1_top_speed: 5.4 }, {}]);
    expect(padsChange([speed], ro2Metric("ro2_run1_top_speed"))!.worsePct).toBeCloseTo(10);
    expect(padsChange([noPads], time)).toBeNull();
  });

  it("averages distance per kit and says when pads runs were shorter", () => {
    const d = (t: number, m: number) => ({ ro2_time: t, ro2_distance: m });
    const p = player("A", [d(8, 35), d(8.1, 34.8), d(8.2, 33.6), d(8.3, 33.4)]);
    expect(averageDistance([p], "no_pads")).toBeCloseTo(34.9);
    expect(squadFindings([p]).join(" ")).toContain("1.4 m shorter");
    expect(playerFindings(p)[0]).toContain("0.20 s slower with pads (8.00 to 8.20 s)");
    expect(squadFindings(squad).join(" ")).not.toContain("shorter");
  });
});

describe("left vs right", () => {
  it("flags only a gap that is the same side in both kits and over the limit", () => {
    const steady = sideResult(times("A", 8, 8.4, 8.1, 8.5), "ro2_time", 3)!;
    expect(steady.flagged).toBe(true);
    expect(sideText(steady)).toBe("L 5.0%");
    expect(sideResult(times("B", 8, 8.8, 8.8, 8), "ro2_time", 3)).toMatchObject({ flagged: false });
    expect(sideResult(times("C", 8, 8.1, 8, 8.1), "ro2_time", 3)!.flagged).toBe(false);
  });

  it("judges the whole turn, not 5 m in and 5 m out, which trade off against each other", () => {
    const keys = SIDE_GAP_METRICS.map((g) => g.key);
    expect(keys).toContain("ro2_turn_time");
    expect(keys.some((k) => /turn_(in|out)|_in_|_out_/.test(k))).toBe(false);
  });

  it("names the better side in the key points", () => {
    expect(squadFindings([times("A", 8, 8.4, 8.1, 8.5)]).at(-1)).toContain("A (total time left)");
  });

  it("never flags on one kit, and has the right sign for higher-is-better", () => {
    const p = player("A", [{ ro2_in_avg_force: 3 }, { ro2_in_avg_force: 4 }, {}, {}]);
    expect(sideResult(p, "ro2_in_avg_force", 6)).toEqual({ gap: 25, flagged: false });
    expect(sideResult(player("B", [{}, {}, {}, {}]), "ro2_time", 3)).toBeNull();
  });
});

describe("player profiles", () => {
  const row = (name: string, ten: number, out: number) => {
    const v = { ro2_0_10m_time: ten, ro2_turn_out_time: out };
    return player(name, [v, v, v, v]);
  };
  const squad = [row("Quick", 2.1, 1.5), row("Slow", 2.7, 1.4), ...["a", "b", "c", "d"].map((n) => row(n, 2.4, 1.4))];

  it("compares a player's own parts, so nobody with results is left blank", () => {
    const by = Object.fromEntries(playerProfiles(squad).map((p) => [p.name, p]));
    expect(by.Quick).toMatchObject({ strongest: "Start", weakest: "Out of the turn" });
    expect(by.Quick!.parts.map((x) => x?.rank ?? null)).toEqual([1, null, null, 6]);
    expect(by.Slow).toMatchObject({ strongest: "Out of the turn", weakest: "Start" });
    expect(by.a).toMatchObject({ strongest: "Even", weakest: "Even" });
  });
  it("lists near ties together instead of picking one", () => {
    const base = { ro2_0_10m_time: 2.4, ro2_turn_in_time: 1.3, ro2_turn_out_time: 1.4 };
    const mk = (name: string, v: V) => player(name, [v, v, v, v]);
    const group = [
      mk("Tie", { ro2_0_10m_time: 2.6, ro2_turn_in_time: 1.2, ro2_turn_out_time: 1.6 }),
      ...["a", "b", "c", "d", "e"].map((n) => mk(n, base)),
    ];
    const tie = playerProfiles(group)[0]!;
    expect(tie.weakest).toMatch(/^(Start, out of the turn|Out of the turn, start)$/);
    expect(tie.strongest).toBe("Into the turn");
  });
  it("has nothing to compare in a small group", () => {
    expect(playerProfiles(squad.slice(0, 3)).every((p) => p.strongest == null && p.parts.every((x) => x == null))).toBe(true);
  });
  it("writes ranks properly", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  });
});

describe("curves", () => {
  const withCurve = (name: string, reach: number, speed: number): RunOfTwoPlayer => {
    const p = times(name, 8, 8.5, 9, 9);
    return {
      ...p,
      series: [1, 2, 3, 4].map((i) => ({ session_id: `s-${name}`, rep_index: i, legs: [leg(reach, speed, false), leg(reach, speed, true)], mass_kg: 60 })),
    };
  };

  it("uses the fastest run and lines players up at the turn", () => {
    const a = withCurve("A", 17, 5);
    expect(fastestCurve(a, "no_pads")!.rep.repIndex).toBe(1);
    const avg = averageCurve([a, withCurve("B", 16, 5)], "no_pads", "speed");
    const at = (x: number) => avg.find((p) => p.x === x)!.y;
    expect(at(0)).toBeLessThan(1);
    expect(at(-10)).toBeCloseTo(18, 0);
    // Only A ran the 17th metre, so there is no average there.
    expect(Math.min(...avg.map((p) => p.x))).toBeGreaterThanOrEqual(-16);
  });

  it("has no curve when no graph was saved", () => {
    expect(fastestCurve(times("A", 8, 8, 8, 8), "no_pads")).toBeNull();
    expect(averageCurve([times("A", 8, 8, 8, 8)], "no_pads", "speed")).toEqual([]);
  });
});

describe("start vs turn chart", () => {
  it("puts the quickest top right and needs three players", () => {
    const row = (name: string, ten: number, turn: number) => player(name, [{ ro2_0_10m_time: ten, ro2_turn_time: turn }, {}, {}, {}]);
    const squad = [row("Best", 2.2, 2.6), row("Mid", 2.4, 2.7), row("Last", 2.6, 2.9)];
    const c = startTurnLayout(squad, "no_pads", 500, 200)!;
    expect(c.px(2.2)).toBeGreaterThan(c.px(2.6));
    expect(c.py(2.6)).toBeLessThan(c.py(2.9));
    expect(startTurnLayout(squad.slice(0, 2), "no_pads", 500, 200)).toBeNull();
  });
});

describe("picking the day", () => {
  const day = (date: string): RunOfTwoDay => ({ ...times("A", 8, 8, 8, 8).day, date });
  const data = {
    team: { id: "t", name: "T" },
    athletes: [
      { id: "a", name: "A", series: [], days: [day("2027-01-10"), day("2026-12-28")] },
      { id: "b", name: "B", series: [], days: [day("2026-12-28")] },
      { id: "c", name: "C", series: [], days: [] },
    ],
  };
  it("takes one date, or each player's latest", () => {
    expect(playersOn(data, "2027-01-10").map((p) => p.name)).toEqual(["A"]);
    expect(playersOn(data, null).map((p) => p.day.date)).toEqual(["2027-01-10", "2026-12-28"]);
  });
  it("gives no squad average under five players", () => {
    expect(squadAverages(playersOn(data, null))).toBeNull();
  });
  it("takes body weight from the graph when the results don't have it", () => {
    const d = { ...times("A", 8, 8, 8, 8).day, massKg: null };
    const s = { session_id: "s-A", rep_index: 1, legs: [], mass_kg: "71.3" };
    expect(withBodyMass(d, [s]).massKg).toBe(71.3);
    expect(withBodyMass(d, [{ ...s, session_id: "other" }]).massKg).toBeNull();
  });
});

describe("CSV", () => {
  it("has one row per run in page units, per kg and total, and keeps left-out runs marked", () => {
    const p = player("A", [{ ro2_time: 8.1234, ro2_run1_top_speed: 6, ro2_in_avg_force: 4, ro2_decel_peak_force: 6 }, { ro2_time: 8 }, {}, {}], 60);
    p.day.reps[1]!.excluded = true;
    const rows = runOfTwoCsvRows([p]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      Player: "A",
      Effort: 1,
      Side: "left",
      Pads: "without",
      Counted: "yes",
      "Total time (s)": 8.123,
      "Start: Max velocity, run to turn (km/h)": 21.6,
      "5 m in: Average deceleration force (N/kg)": 4,
      "5 m in: Average deceleration force (N)": 240,
      "Deceleration: Peak force (N)": 360,
    });
    expect(Object.keys(rows[0]!)).toEqual(expect.arrayContaining(["Turn, 5 m in + 5 m out: Turn time (s)", "5 m out: Time (s)"]));
    expect(rows[1]!.Counted).toBe("no");
    expect(rows[2]).toMatchObject({ Pads: "with", "Total time (s)": null });
    expect(Object.keys(rows[0]!).join("")).toMatch(/^[\x20-\x7e]+$/);
  });
  it("leaves totals blank without a body weight", () => {
    const [row] = runOfTwoCsvRows([player("A", [{ ro2_in_avg_force: 4 }, {}, {}, {}], null)]);
    expect(row!["5 m in: Average deceleration force (N)"]).toBeNull();
  });
});
