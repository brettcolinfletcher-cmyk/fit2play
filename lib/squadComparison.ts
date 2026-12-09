/**
 * Squad comparison report: group averages and best individual score per test,
 * for any mix of teams, age groups, sports, genders and levels.
 *
 * Pure: takes already-loaded data, so it can be unit tested. Values come from
 * squad_comparison_results(), which uses the same definitions as the team
 * report and the ranking dials.
 */

import { TEAM_METRICS, type TeamMetricDef, type TeamMetricKey } from "@/lib/teamReport";
import { ageGroupFromName, sexFromName } from "@/lib/performanceNorms";
import { LEVELS, levelLabel } from "@/lib/athleteLevels";

export type GroupBy = "team" | "age" | "age_sex" | "sex" | "sport" | "level";
export type Sex = "male" | "female";

export const GROUP_BY_OPTIONS: { v: GroupBy; label: string }[] = [
  { v: "team", label: "Team" },
  { v: "age", label: "Age group" },
  { v: "age_sex", label: "Age + gender" },
  { v: "sex", label: "Gender" },
  { v: "sport", label: "Sport" },
  { v: "level", label: "Level" },
];

/** One athlete-test-day from squad_comparison_results(). */
export type SquadResult = { a: string; m: string; d: string; v: number | string };

export type RawTeam = { id: string; name: string; sport: string | null; level: string | null };
export type RawAthlete = {
  id: string;
  sex: string | null;
  primary_sport: string | null;
  level: string | null;
  date_of_birth: string | null;
};

export type SquadTeam = RawTeam & {
  ageGroup: string | null;
  /** No sport, level or age group: a holding list (e.g. "Fit2Play"), not a squad. */
  catchAll: boolean;
};

export type SquadAthlete = {
  id: string;
  teamIds: string[];
  sex: Sex | null;
  sport: string | null;
  level: string | null;
  ageGroup: string | null;
};

/** Empty array = no filter. */
export type SquadFilters = { teamIds: string[]; ageGroups: string[]; sexes: string[]; sports: string[]; levels: string[] };

export const NO_FILTERS: SquadFilters = { teamIds: [], ageGroups: [], sexes: [], sports: [], levels: [] };

export const ROUND_DAYS = 28;
export const OPEN_AGE = "Open age";

// ── Profiles ───────────────────────────────────────────────────────────────

/**
 * Age group from date of birth. The season rolls over in October, so a player
 * born in 2014 is U13 from October 2026 (matches how the squads are named).
 */
export function ageGroupFromDob(dob: string | null, today: string): string | null {
  if (!dob) return null;
  const season = Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 10 ? 1 : 0);
  const n = season - Number(dob.slice(0, 4));
  if (!Number.isFinite(n) || n < 5) return null;
  return n > 20 ? OPEN_AGE : `U${n}`;
}

export function ageOrder(group: string | null): number {
  if (!group) return 999;
  const m = group.match(/^U(\d+)/);
  return m ? Number(m[1]) : 100;
}

const clean = (s: string | null | undefined) => s?.trim() || null;

/**
 * Athlete's own gender, sport and level win; blanks fall back to their squads.
 * Age group is the squad's (first joined), else worked out from date of birth.
 * `members` must be in join order.
 */
export function buildProfiles(
  rawTeams: RawTeam[],
  rawAthletes: RawAthlete[],
  members: { athlete_id: string; team_id: string }[],
  today: string
): { teams: SquadTeam[]; athletes: SquadAthlete[] } {
  const teams = rawTeams.map((t) => {
    const ageGroup = ageGroupFromName(t.name);
    return { ...t, ageGroup, catchAll: !clean(t.sport) && !t.level && !ageGroup };
  });
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const teamsOf = new Map<string, SquadTeam[]>();
  for (const m of members) {
    const t = teamById.get(m.team_id);
    if (!t) continue;
    teamsOf.set(m.athlete_id, [...(teamsOf.get(m.athlete_id) ?? []), t]);
  }
  const first = <T,>(list: SquadTeam[], f: (t: SquadTeam) => T | null): T | null => {
    for (const t of list) {
      const v = f(t);
      if (v != null) return v;
    }
    return null;
  };
  const athletes = rawAthletes.map((a) => {
    const own = teamsOf.get(a.id) ?? [];
    return {
      id: a.id,
      teamIds: own.map((t) => t.id),
      sex: a.sex === "male" || a.sex === "female" ? (a.sex as Sex) : first(own, (t) => sexFromName(t.name)),
      sport: clean(a.primary_sport) ?? first(own, (t) => clean(t.sport)),
      level: a.level ?? first(own, (t) => t.level),
      ageGroup: first(own, (t) => t.ageGroup) ?? ageGroupFromDob(a.date_of_birth, today),
    };
  });
  return { teams, athletes };
}

// ── Labels ─────────────────────────────────────────────────────────────────

const SEX_WORDS = /\s*\(?\b(?:female|male|girls|boys|women|men)\b\)?/gi;

/** "PSC U15's Male - Team 1" to "U15 Team 1" when every team shares the club and gender. */
export function shortTeamLabels(names: string[]): string[] {
  const sexes = new Set(names.map((n) => sexFromName(n)));
  const sameSex = sexes.size === 1;
  let out = names.map((n) => {
    let s = n.replace(/\b(?:under|u)[\s-]?(\d{1,2})(?:['’]?s)?(?!\d)/gi, "U$1");
    if (sameSex) s = s.replace(SEX_WORDS, "");
    return s.replace(/\s+-\s+/g, " ").replace(/\bteam\b/g, "Team").replace(/\s+/g, " ").trim();
  });
  // Drop leading words every label shares (the club), stopping before the age group.
  while (out.length > 1) {
    const word = out[0]!.split(" ")[0]!;
    if (/^U\d/.test(word) || !out.every((s) => s.startsWith(`${word} `))) break;
    out = out.map((s) => s.slice(word.length + 1));
  }
  // Never let two different teams end up with the same label.
  return new Set(out).size === names.length ? out : names;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "29 November 2026", "28–29 November 2026", "3 October – 29 November 2026". */
export function dateRangeLabel(from: string, to: string): string {
  const p = (d: string) => ({ y: d.slice(0, 4), m: MONTHS[Number(d.slice(5, 7)) - 1]!, d: String(Number(d.slice(8, 10))) });
  const a = p(from);
  const b = p(to);
  if (from === to) return `${b.d} ${b.m} ${b.y}`;
  if (a.y !== b.y) return `${a.d} ${a.m} ${a.y} – ${b.d} ${b.m} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${a.m} – ${b.d} ${b.m} ${b.y}`;
  return `${a.d}–${b.d} ${b.m} ${b.y}`;
}

// ── Report ─────────────────────────────────────────────────────────────────

export type SquadPeriod = { mode: "round" } | { mode: "all" } | { mode: "custom"; from: string; to: string };

export type SquadReportInput = {
  teams: SquadTeam[];
  athletes: SquadAthlete[];
  results: SquadResult[];
  filters: SquadFilters;
  groupBy: GroupBy;
  metrics: TeamMetricKey[];
  period: SquadPeriod;
  /** Which result counts when someone tested more than once in the period. */
  pick: "latest" | "best";
  /** Groups with fewer results than this on a test are left off it. */
  minN: number;
  /** highlightOptions keys for the strip; null = automatic, "none" = off. */
  highlight: { from: string; to: string } | "none" | null;
};

export type SquadRow = { key: string; label: string; ageGroup: string | null };

export type SquadCell = {
  avg: number;
  best: number;
  n: number;
  avgText: string;
  bestText: string;
  /** 0 to 1 of the card's scale (starts at zero, ends at the largest number shown). */
  avgFrac: number;
  bestFrac: number;
  isTop: boolean;
};

export type SquadCard = { metric: TeamMetricDef; unitLabel: string; cells: (SquadCell | null)[] };

export type SquadHighlight = { value: string; label: string };

export type SquadReport = {
  rows: SquadRow[];
  cards: SquadCard[];
  highlights: SquadHighlight[];
  /** What the strip compares, or null when it is off. */
  highlightPair: { from: string; to: string } | null;
  /** Youngest to oldest within one gender, or null when there's no like-for-like pair. */
  autoPair: { from: string; to: string } | null;
  /** Rows the strip can compare. By team, whole age groups come first. */
  highlightOptions: { key: string; label: string }[];
  /** First and last test date actually used. */
  dates: { from: string; to: string } | null;
  athleteCount: number;
  noun: "squad" | "group";
  notes: string[];
  /** Tested athletes left out because the grouping or a filter needs a detail they don't have. */
  missingInfo: number;
  /** Groups with results, but too few to show. */
  tooSmall: string[];
};

type Group = { key: string; label: string; ageGroup: string | null; sort: (string | number)[]; ids: Set<string> };

function addDays(d: string, n: number): string {
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const sexLabel = (s: Sex) => (s === "male" ? "Male" : "Female");

function groupFor(a: SquadAthlete, by: Exclude<GroupBy, "team">): Omit<Group, "ids"> | null {
  switch (by) {
    case "age":
      return a.ageGroup
        ? { key: a.ageGroup, label: a.ageGroup, ageGroup: a.ageGroup, sort: [ageOrder(a.ageGroup)] }
        : null;
    case "age_sex":
      return a.ageGroup && a.sex
        ? {
            key: `${a.ageGroup}|${a.sex}`,
            label: `${a.ageGroup} ${sexLabel(a.sex)}`,
            ageGroup: a.ageGroup,
            sort: [ageOrder(a.ageGroup), a.sex],
          }
        : null;
    case "sex":
      return a.sex ? { key: a.sex, label: sexLabel(a.sex), ageGroup: null, sort: [a.sex] } : null;
    case "sport":
      return a.sport ? { key: a.sport.toLowerCase(), label: a.sport, ageGroup: null, sort: [a.sport.toLowerCase()] } : null;
    case "level": {
      const label = levelLabel(a.level);
      return label
        ? { key: a.level!, label, ageGroup: null, sort: [-LEVELS.findIndex((l) => l.value === a.level)] }
        : null;
    }
  }
}

function compareSort(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? "";
    const y = b[i] ?? "";
    const c =
      typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
    if (c !== 0) return c;
  }
  return 0;
}

const nRange = (ns: number[]) => {
  const lo = Math.min(...ns);
  const hi = Math.max(...ns);
  return lo === hi ? `${hi}` : `${lo}–${hi}`;
};

const HIGHLIGHT_ORDER: TeamMetricKey[] = ["max_speed", "jump_height", "adductor", "cod", "acceleration", "deceleration"];

function signed(n: number, decimals: number): string {
  const t = Math.abs(n).toFixed(decimals);
  return Number(t) === 0 ? t : `${n > 0 ? "+" : "−"}${t}`;
}

function highlightFor(def: TeamMetricDef, from: number, to: number, span: string): SquadHighlight | null {
  if (!(from > 0) || !(to > 0)) return null;
  const pct = `${signed((to / from - 1) * 100, 0)}%`;
  switch (def.metric) {
    case "jump_height":
      return { value: `${signed(to - from, 0)} cm`, label: `${def.label}, ${span}` };
    case "adductor":
      return { value: to / from >= 1.5 ? `×${(to / from).toFixed(1)}` : pct, label: `${def.label}, ${span}` };
    case "cod":
      return {
        value: `${Math.abs(to - from).toFixed(2)} s`,
        label: `${to <= from ? "Quicker" : "Slower"} ${def.label.replace("0-5", "0–5")}, ${span}`,
      };
    default:
      return { value: pct, label: `${def.label}, ${span}` };
  }
}

export function buildSquadReport(input: SquadReportInput): SquadReport {
  const { filters: f, groupBy, minN } = input;
  const defs = TEAM_METRICS.filter((m) => input.metrics.includes(m.metric));
  const wanted = new Set<string>(defs.map((m) => m.metric));
  const results = input.results
    .map((r) => ({ ...r, v: Number(r.v), d: r.d.slice(0, 10) }))
    .filter((r) => wanted.has(r.m) && Number.isFinite(r.v));
  const hasResults = new Set(results.map((r) => r.a));

  // 1. Put athletes into groups.
  const groups = new Map<string, Group>();
  const missing = new Set<string>();
  const add = (g: Omit<Group, "ids">, id: string) => {
    const cur = groups.get(g.key) ?? { ...g, ids: new Set<string>() };
    cur.ids.add(id);
    groups.set(g.key, cur);
  };
  /** true = passes, false = filtered out, null = can't tell (detail not set). */
  const check = (list: string[], v: string | null): boolean | null =>
    list.length === 0 ? true : v == null ? null : list.includes(v);

  const teamById = new Map(input.teams.map((t) => [t.id, t]));
  for (const a of input.athletes) {
    if (!hasResults.has(a.id)) continue;
    if (f.teamIds.length && !a.teamIds.some((id) => f.teamIds.includes(id))) continue;
    const base = [check(f.sexes, a.sex), check(f.sports, a.sport), check(f.levels, a.level)];
    if (base.includes(false)) continue;

    if (groupBy === "team") {
      for (const id of a.teamIds) {
        const t = teamById.get(id);
        if (!t || (f.teamIds.length ? !f.teamIds.includes(id) : t.catchAll)) continue;
        // The squad's own age group decides here, so a player in two squads isn't moved.
        const age = check(f.ageGroups, t.ageGroup ?? a.ageGroup);
        if (age === false) continue;
        if (age === null || base.includes(null)) missing.add(a.id);
        else add({ key: id, label: t.name, ageGroup: t.ageGroup, sort: [ageOrder(t.ageGroup), t.name] }, a.id);
      }
      continue;
    }
    const age = check(f.ageGroups, a.ageGroup);
    if (age === false) continue;
    const g = groupFor(a, groupBy);
    if (age === null || base.includes(null) || !g) missing.add(a.id);
    else add(g, a.id);
  }

  // 2. Period, then one value per athlete per test.
  const placed = new Set([...groups.values()].flatMap((g) => [...g.ids]));
  const pool = results.filter((r) => placed.has(r.a) || missing.has(r.a));
  const placedDates = pool.filter((r) => placed.has(r.a)).map((r) => r.d);
  const last = placedDates.reduce<string | null>((x, d) => (!x || d > x ? d : x), null);
  const win =
    input.period.mode === "custom"
      ? { from: input.period.from, to: input.period.to }
      : input.period.mode === "round" && last
        ? { from: addDays(last, -(ROUND_DAYS - 1)), to: last }
        : { from: "0000-01-01", to: "9999-12-31" };
  const inWin = pool.filter((r) => r.d >= win.from && r.d <= win.to);
  const lower = new Map<string, boolean>(defs.map((m) => [m.metric, m.lowerIsBetter]));
  const chosen = new Map<string, { v: number; d: string }>();
  for (const r of inWin) {
    if (!placed.has(r.a)) continue;
    const k = `${r.a}|${r.m}`;
    const cur = chosen.get(k);
    const better = cur && (lower.get(r.m) ? r.v < cur.v : r.v > cur.v);
    if (!cur || (input.pick === "latest" ? r.d > cur.d : better)) chosen.set(k, { v: r.v, d: r.d });
  }

  // 3. Averages and bests.
  const ordered = [...groups.values()].sort((a, b) => compareSort(a.sort, b.sort));
  const stats = ordered.map((g) =>
    defs.map((def) => {
      const vals = [...g.ids].flatMap((id) => {
        const c = chosen.get(`${id}|${def.metric}`);
        return c ? [c.v] : [];
      });
      if (!vals.length) return null;
      return {
        n: vals.length,
        avg: vals.reduce((s, v) => s + v, 0) / vals.length,
        best: def.lowerIsBetter ? Math.min(...vals) : Math.max(...vals),
      };
    })
  );
  const keep = ordered.map((_, i) => stats[i]!.some((s) => s && s.n >= minN));
  const tooSmall = ordered.filter((_, i) => !keep[i] && stats[i]!.some(Boolean)).map((g) => g.label);
  const shown = ordered.filter((_, i) => keep[i]);
  const shownStats = stats.filter((_, i) => keep[i]).map((r) => r.map((s) => (s && s.n >= minN ? s : null)));
  const labels = groupBy === "team" ? shortTeamLabels(shown.map((g) => g.label)) : shown.map((g) => g.label);
  const rows: SquadRow[] = shown.map((g, i) => ({ key: g.key, label: labels[i]!, ageGroup: g.ageGroup }));

  const cards: SquadCard[] = defs.flatMap((def, mi) => {
    const col = shownStats.map((r) => r[mi]!);
    const have = col.filter((s): s is NonNullable<typeof s> => !!s);
    if (!have.length) return [];
    const scale = Math.max(...have.flatMap((s) => [s.avg, s.best]));
    const rounded = have.map((s) => Number(s.avg.toFixed(def.decimals)));
    const top = def.lowerIsBetter ? Math.min(...rounded) : Math.max(...rounded);
    return [
      {
        metric: def,
        unitLabel: def.lowerIsBetter ? `${def.unit} · lower is faster` : def.unit,
        cells: col.map((s) =>
          s
            ? {
                ...s,
                avgText: s.avg.toFixed(def.decimals),
                bestText: s.best.toFixed(def.decimals),
                avgFrac: scale > 0 ? s.avg / scale : 0,
                bestFrac: scale > 0 ? s.best / scale : 0,
                isTop: have.length > 1 && Number(s.avg.toFixed(def.decimals)) === top,
              }
            : null
        ),
      },
    ];
  });

  // 4. Highlight strip: youngest to oldest by default, or the two sides picked.
  const sexById = new Map(input.athletes.map((a) => [a.id, a.sex]));
  type Side = { key: string; label: string; ageGroup: string | null; sex: string; ids: Set<string> };
  const rowSides: Side[] = shown.map((g, i) => {
    const sexes = new Set([...g.ids].map((id) => sexById.get(id) ?? "unknown"));
    return { key: g.key, label: labels[i]!, ageGroup: g.ageGroup, sex: sexes.size === 1 ? [...sexes][0]! : "mixed", ids: g.ids };
  });
  // By team: pool squads of the same age and gender, so "U13 to U18" covers both U13 squads.
  const pooled = new Map<string, Side>();
  if (groupBy === "team" && new Set(rowSides.map((r) => r.ageGroup).filter(Boolean)).size > 1) {
    const oneSex = new Set(rowSides.map((r) => r.sex)).size === 1;
    for (const r of rowSides) {
      if (!r.ageGroup) continue;
      const key = `age:${r.ageGroup}:${r.sex}`;
      const label = oneSex || r.sex === "unknown" ? r.ageGroup : `${r.ageGroup} ${r.sex}`;
      pooled.set(key, { ...r, key, label, ids: new Set([...(pooled.get(key)?.ids ?? []), ...r.ids]) });
    }
  }
  const sides = [...pooled.values(), ...rowSides];
  let autoPair: { from: string; to: string } | null = null;
  let widest = 0;
  const candidates = pooled.size ? [...pooled.values()] : rowSides;
  for (const x of candidates) {
    for (const y of candidates) {
      if (!x.ageGroup || !y.ageGroup || x.sex !== y.sex || x.sex === "mixed") continue;
      const gap = ageOrder(y.ageGroup) - ageOrder(x.ageGroup);
      if (gap > widest) {
        widest = gap;
        autoPair = { from: x.key, to: y.key };
      }
    }
  }
  const wantedPair = input.highlight === "none" ? null : input.highlight ?? autoPair;
  const fromSide = sides.find((x) => x.key === wantedPair?.from);
  const toSide = sides.find((x) => x.key === wantedPair?.to);
  const pair = fromSide && toSide ? { from: fromSide.key, to: toSide.key } : null;
  const highlights: SquadHighlight[] = [];
  if (fromSide && toSide && fromSide !== toSide) {
    const mean = (side: Side, metric: string): number | null => {
      const vals = [...side.ids].flatMap((id) => chosen.get(`${id}|${metric}`)?.v ?? []);
      return vals.length && vals.length >= minN ? vals.reduce((t, v) => t + v, 0) / vals.length : null;
    };
    for (const key of HIGHLIGHT_ORDER) {
      const card = cards.find((c) => c.metric.metric === key);
      const x = mean(fromSide, key);
      const y = mean(toSide, key);
      const h = card && x != null && y != null ? highlightFor(card.metric, x, y, `${fromSide.label} to ${toSide.label}`) : null;
      if (h && highlights.length < 4) highlights.push(h);
    }
  }

  // 5. Footnotes.
  const noun = groupBy === "team" ? "squad" : "group";
  const shownIds = new Set(shown.flatMap((g) => [...g.ids]));
  const used = [...chosen.entries()].filter(([k]) => shownIds.has(k.split("|")[0]!));
  const usedDates = used.map(([, c]) => c.d).sort();
  const rowNs = rows.map((_, i) => cards.flatMap((c) => (c.cells[i] ? [c.cells[i]!.n] : [])));
  const notes: string[] = [];
  if (cards.length) {
    const small = rows.flatMap((r, i) => (Math.max(...rowNs[i]!) < 10 ? [`${r.label} (${nRange(rowNs[i]!)})`] : []));
    notes.push(
      `Averages and best individual scores from Fit2Perform testing, ${nRange(rowNs.flat())} players per ${noun}.` +
        (small.length && small.length < rows.length ? ` Smaller ${noun}s: ${small.join(", ")}.` : "")
    );
    if (groupBy === "team") {
      const absent = input.teams.filter((t) => f.teamIds.includes(t.id) && !rows.some((r) => r.key === t.id));
      if (absent.length) notes.push(`Not included (not enough results): ${absent.map((t) => t.name).join(", ")}.`);
    }
  }

  return {
    rows,
    cards,
    highlights,
    highlightPair: pair,
    autoPair,
    highlightOptions: sides.map(({ key, label }) => ({ key, label })),
    dates: usedDates.length ? { from: usedDates[0]!, to: usedDates[usedDates.length - 1]! } : null,
    athleteCount: new Set(used.map(([k]) => k.split("|")[0]!)).size,
    noun,
    notes,
    missingInfo: new Set(inWin.filter((r) => missing.has(r.a) && !placed.has(r.a)).map((r) => r.a)).size,
    tooSmall,
  };
}
