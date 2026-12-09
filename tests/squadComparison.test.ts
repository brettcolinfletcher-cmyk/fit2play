import { describe, expect, it } from "vitest";
import {
  ageGroupFromDob,
  buildProfiles,
  buildSquadReport,
  dateRangeLabel,
  NO_FILTERS,
  shortTeamLabels,
  type SquadReportInput,
} from "@/lib/squadComparison";

const teams = [
  { id: "u13", name: "PSC U13 Male - team 1", sport: "Soccer", level: "junior" },
  { id: "u18", name: "PSC U18's Male - Team 1", sport: "Soccer", level: "junior" },
  { id: "all", name: "Fit2Play", sport: null, level: null },
];
const ath = (id: string, over = {}) => ({ id, sex: "male", primary_sport: "Soccer", level: null, date_of_birth: null, ...over });
const athletes = [ath("a"), ath("b"), ath("c"), ath("d"), ath("e", { sex: "female", level: "elite", date_of_birth: "1998-01-01" }), ath("f", { sex: null })];
const members = [
  ...["a", "b", "c", "d", "e", "f"].map((athlete_id) => ({ athlete_id, team_id: "all" })),
  { athlete_id: "a", team_id: "u13" },
  { athlete_id: "b", team_id: "u13" },
  { athlete_id: "c", team_id: "u18" },
  { athlete_id: "d", team_id: "u18" },
  { athlete_id: "b", team_id: "u18" }, // plays up: in both squads
];
const r = (a: string, m: string, v: number | string, d = "2026-11-29") => ({ a, m, v, d });
const results = [
  r("a", "max_speed", "20"), r("b", "max_speed", 22), r("c", "max_speed", 26), r("d", "max_speed", 27),
  r("a", "max_speed", 21, "2026-11-10"), r("c", "max_speed", 30, "2026-06-01"),
  r("a", "cod", 1.7), r("b", "cod", 1.6), r("c", "cod", 1.4), r("d", "cod", 1.5),
  r("e", "max_speed", 28), r("f", "max_speed", 24),
];

function run(over: Partial<SquadReportInput> = {}) {
  return buildSquadReport({
    ...buildProfiles(teams, athletes, members, "2026-12-09"),
    results,
    filters: NO_FILTERS,
    groupBy: "team",
    metrics: ["max_speed", "cod"],
    period: { mode: "round" },
    pick: "latest",
    minN: 1,
    highlight: null,
    ...over,
  });
}

describe("squad comparison", () => {
  it("averages each squad, skips the catch-all team, marks the best average", () => {
    const rep = run();
    expect(rep.rows.map((x) => x.label)).toEqual(["U13 Team 1", "U18 Team 1"]);
    const [speed, cod] = rep.cards;
    expect(speed!.cells.map((c) => [c!.avgText, c!.bestText, c!.n, c!.isTop])).toEqual([
      ["21.0", "22.0", 2, false],
      ["25.0", "27.0", 3, true],
    ]);
    // COD: lowest is best.
    expect(cod!.cells.map((c) => [c!.avgText, c!.bestText, c!.isTop])).toEqual([
      ["1.65", "1.60", false],
      ["1.50", "1.40", true],
    ]);
    expect(rep.highlights[0]).toEqual({ value: "+19%", label: "Max speed, U13 to U18" });
    expect(rep.highlights[1]!.value).toBe("0.15 s");
  });

  it("uses latest or best in the period, and any date when asked", () => {
    expect(run({ pick: "best" }).cards[0]!.cells[0]!.avgText).toBe("21.5");
    expect(run({ pick: "best" }).cards[0]!.cells[1]!.bestText).toBe("27.0");
    expect(run({ pick: "best", period: { mode: "all" } }).cards[0]!.cells[1]!.bestText).toBe("30.0");
    expect(run({ period: { mode: "custom", from: "2026-11-01", to: "2026-11-15" } }).cards[0]!.cells[0]!.avgText).toBe("21.0");
  });

  it("groups by age once per athlete, with date of birth as the fallback", () => {
    const rep = run({ groupBy: "age" });
    expect(rep.rows.map((x) => x.label)).toEqual(["U13", "U18", "Open age"]);
    expect(rep.cards[0]!.cells.map((c) => c!.n)).toEqual([2, 2, 1]);
    expect(rep.missingInfo).toBe(1); // f: no squad, no date of birth
  });

  it("filters by gender, level and age group", () => {
    expect(run({ groupBy: "sex" }).rows.map((x) => x.label)).toEqual(["Female", "Male"]);
    expect(run({ groupBy: "sex", filters: { ...NO_FILTERS, levels: ["elite"] } }).athleteCount).toBe(1);
    const u18 = run({ filters: { ...NO_FILTERS, ageGroups: ["U18"] } });
    expect(u18.rows).toHaveLength(1);
    expect(u18.cards[0]!.cells[0]!.n).toBe(3);
  });

  it("only compares like with like in the automatic highlights", () => {
    // Open age here is one woman, U13 and U18 are boys.
    const rep = run({ groupBy: "age" });
    expect(rep.autoPair).toEqual({ from: "U13", to: "U18" });
    expect(run({ groupBy: "sex" }).highlights).toEqual([]);
    expect(run({ groupBy: "sex", highlight: { from: "female", to: "male" } }).highlights).toHaveLength(1);
    expect(run({ highlight: "none" }).highlightPair).toBeNull();
  });

  it("hides small groups and copes with nothing selected", () => {
    const rep = run({ minN: 3 });
    expect(rep.rows.map((x) => x.key)).toEqual(["u18"]);
    expect(rep.tooSmall).toEqual(["PSC U13 Male - team 1"]);
    expect(run({ minN: 99 }).cards).toEqual([]);
    expect(run({ results: [] }).dates).toBeNull();
  });
});

describe("labels", () => {
  it("shortens team names only as far as they stay unique", () => {
    expect(shortTeamLabels(["PSC U15's Male - Team 1", "SS WA under 13's Female"])).toEqual(["PSC U15 Male Team 1", "SS WA U13 Female"]);
    expect(shortTeamLabels(["AC MILAN"])).toEqual(["AC MILAN"]);
    expect(shortTeamLabels(["Glory", "Glory Male"])).toEqual(["Glory", "Glory Male"]);
  });
  it("works out age group with an October rollover", () => {
    expect(ageGroupFromDob("2014-05-01", "2026-11-29")).toBe("U13");
    expect(ageGroupFromDob("2014-05-01", "2026-08-01")).toBe("U12");
    expect(ageGroupFromDob("1990-05-01", "2026-08-01")).toBe("Open age");
    expect(ageGroupFromDob(null, "2026-08-01")).toBeNull();
  });
  it("formats dates", () => {
    expect(dateRangeLabel("2026-11-28", "2026-11-29")).toBe("28–29 November 2026");
    expect(dateRangeLabel("2026-11-29", "2026-11-29")).toBe("29 November 2026");
    expect(dateRangeLabel("2025-12-30", "2026-01-02")).toBe("30 December 2025 – 2 January 2026");
  });
});
