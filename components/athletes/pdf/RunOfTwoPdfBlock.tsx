import { Fragment } from "react";
import { Text, View } from "@react-pdf/renderer";
import PdfRunCurveChart, { type RunCurveLine } from "@/components/athletes/pdf/charts/PdfRunCurveChart";
import { PDF_CHART } from "@/components/athletes/pdf/charts/pdfChartTheme";
import { shell } from "@/components/athletes/pdf/PdfReportShell";
import { bestRunOfTwo, KIT_LABEL, RO2_METRICS, sideGap, totalUnit, type Kit } from "@/lib/runOfTwo";
import {
  fastestCurve,
  KITS,
  padsChange,
  RO2_HEADLINES,
  ro2Metric,
  turnCentred,
  type PlayerCurve,
  type RunOfTwoPlayer,
} from "@/lib/runOfTwoSquad";
import type { SquadAverages } from "@/lib/runOfTwoReportData";

/** Run between wickets results for one player: used in the player report and, shortened, in the athlete PDF. */

/** Lines that aren't a left/right side: pale = without pads, amber dashed = with pads. */
export const KIT_LINE: Record<Kit, { color: string; dashed: boolean }> = {
  no_pads: { color: "#e2e8f0", dashed: false },
  pads: { color: "#fbbf24", dashed: true },
};

const SIDES = ["left", "right"] as const;
const cell = (v: number | null, digits: number) => (v == null ? "–" : v.toFixed(digits));
const signed = (v: number, digits: number) => {
  const r = Number(v.toFixed(digits)) || 0; // no "-0.0"
  return `${r > 0 ? "+" : ""}${r.toFixed(digits)}`;
};

export function PdfHeadlineTiles({
  values,
  squad,
}: {
  values: { key: string; label: string; none: number | null; pads: number | null }[];
  squad?: SquadAverages | null;
}) {
  return (
    <View style={{ flexDirection: "row", marginHorizontal: -3 }} wrap={false}>
      {values.map((v) => {
        const m = ro2Metric(v.key);
        const avg = squad?.[v.key];
        const diff = v.none != null && v.pads != null ? v.pads - v.none : null;
        return (
          <View key={v.key} style={{ width: "25%", paddingHorizontal: 3 }}>
            <View style={{ borderWidth: 0.75, borderColor: "#e5e7eb", borderRadius: 5, padding: 7, backgroundColor: "#fafafa" }}>
              <Text style={{ fontSize: 7, color: "#6b7280", fontWeight: 600, marginBottom: 4 }}>
                {v.label} ({m.unit})
              </Text>
              <View style={{ flexDirection: "row" }}>
                {([["No pads", v.none, avg?.no_pads], ["Pads", v.pads, avg?.pads]] as const).map(([name, value, sq]) => (
                  <View key={name} style={{ width: "50%" }}>
                    <Text style={{ fontSize: 6.5, color: "#6b7280" }}>{name}</Text>
                    <Text style={{ fontSize: 13, fontWeight: 700, color: "#111827" }}>{cell(value, m.digits)}</Text>
                    {avg ? <Text style={{ fontSize: 6.5, color: "#6b7280" }}>Squad {cell(sq ?? null, m.digits)}</Text> : null}
                  </View>
                ))}
              </View>
              <Text style={{ fontSize: 6.5, color: "#6b7280", marginTop: 3 }}>
                {diff == null ? "Needs an effort in each kit" : `Pads ${signed(diff, m.digits)} ${m.unit}`}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function curveLines(entries: { name: string; color: string; dashed?: boolean; curve: PlayerCurve | null }[]): RunCurveLine[] {
  const rows = turnCentred(Object.fromEntries(entries.map((e, i) => [`c${i}`, e.curve])), "speed");
  return entries.flatMap((e, i) =>
    e.curve
      ? [{
          name: `${e.name}, ${e.curve.time.toFixed(2)} s`,
          color: e.color,
          dashed: e.dashed,
          points: rows.flatMap((r) => (r[`c${i}`] == null ? [] : [{ x: r.x, y: r[`c${i}`]! }])),
        }]
      : []
  );
}

/** Shown in the shortened table inside the athlete PDF. */
const SHORT = new Set([
  "ro2_time",
  "ro2_0_10m_time",
  "ro2_run1_top_speed",
  "ro2_turn_in_time",
  "ro2_in_avg_force",
  "ro2_turn_out_time",
  "ro2_out_avg_force",
  "ro2_turn_time",
]);
const SHORT_LABEL: Record<string, string> = {
  ro2_turn_in_time: "5 m into the turn: time",
  ro2_in_avg_force: "5 m into the turn: average deceleration force",
  ro2_turn_out_time: "5 m out of the turn: time",
  ro2_out_avg_force: "5 m out of the turn: average acceleration force",
};

const W = { metric: 157, v: 47, gap: 42, pads: 66 };
const num = { textAlign: "center" as const, fontSize: 8, color: "#111827" };
const small = { fontSize: 6, color: "#6b7280", textAlign: "center" as const };
const th = { fontSize: 6.5, fontWeight: 700 as const, color: "#374151", textAlign: "center" as const };

function SideTable({ player, short }: { player: RunOfTwoPlayer; short: boolean }) {
  const { day } = player;
  const metrics = short ? RO2_METRICS.filter((m) => SHORT.has(m.key)) : RO2_METRICS;
  const kg = day.massKg;
  return (
    <View>
      {/* Repeats at the top of each page the table runs onto. */}
      <View style={{ backgroundColor: "#f0fdf4", paddingVertical: 4, borderBottomWidth: 0.75, borderBottomColor: "#d1d5db" }} fixed={!short}>
        <View style={{ flexDirection: "row" }}>
          <Text style={{ width: W.metric }} />
          {KITS.map((k) => (
            <Text key={k} style={[th, { width: W.v * 2 + W.gap }]}>
              {KIT_LABEL[k]}
            </Text>
          ))}
          <Text style={[th, { width: W.pads }]}>Pads vs none</Text>
        </View>
        <View style={{ flexDirection: "row", marginTop: 2 }}>
          <Text style={[th, { width: W.metric, textAlign: "left", paddingLeft: 4 }]}>Best of the day</Text>
          {KITS.map((k) => (
            <Fragment key={k}>
              <Text style={[th, { width: W.v, color: "#2563eb" }]}>Left</Text>
              <Text style={[th, { width: W.v, color: "#4d7c0f" }]}>Right</Text>
              <Text style={[th, { width: W.gap, fontWeight: 400 }]}>L/R gap</Text>
            </Fragment>
          ))}
          <Text style={{ width: W.pads }} />
        </View>
      </View>
      {metrics.map((m, i) => {
        const none = bestRunOfTwo(day, m, "no_pads");
        const pads = bestRunOfTwo(day, m, "pads");
        const diff = none != null && pads != null ? pads - none : null;
        const unit = kg ? totalUnit(m) : null;
        const total = (v: number | null) =>
          unit && v != null ? <Text style={small}>{`${Math.round(v * kg!) || 0} ${unit}`}</Text> : null;
        return (
          <View key={`${i}-${m.key}`} wrap={false} minPresenceAhead={m.group ? 40 : undefined}>
            {m.group && !short ? (
              <Text style={{ fontSize: 7, fontWeight: 700, color: "#111827", marginTop: 6, marginBottom: 2, paddingLeft: 4 }}>{m.group}</Text>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 2.2, borderBottomWidth: 0.5, borderBottomColor: "#f3f4f6" }}>
              <Text style={{ width: W.metric, fontSize: 7.5, paddingLeft: 4 }}>
                {(short && SHORT_LABEL[m.key]) || m.label} ({m.unit})
              </Text>
              {KITS.map((k) => {
                const [l, r] = SIDES.map((s) => bestRunOfTwo(day, m, k, s)) as [number | null, number | null];
                const gap = sideGap(m, l, r);
                return (
                  <Fragment key={k}>
                    {[l, r].map((v, j) => (
                      <View key={j} style={{ width: W.v }}>
                        <Text style={num}>{cell(v, m.digits)}</Text>
                        {total(v)}
                      </View>
                    ))}
                    <Text style={[small, { width: W.gap, fontSize: 7 }]}>
                      {gap == null ? "–" : gap.better == null ? "Even" : `${gap.better === "left" ? "L" : "R"} ${gap.pct.toFixed(1)}%`}
                    </Text>
                  </Fragment>
                );
              })}
              <View style={{ width: W.pads }}>
                <Text style={num}>{diff == null ? "–" : signed(diff, m.digits)}</Text>
                {total(diff)}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function playerHeadlines(player: RunOfTwoPlayer) {
  return RO2_HEADLINES.map((h) => {
    const m = ro2Metric(h.key);
    return { ...h, none: bestRunOfTwo(player.day, m, "no_pads"), pads: bestRunOfTwo(player.day, m, "pads") };
  });
}

export default function RunOfTwoPdfBlock({
  player,
  squad = null,
  short = false,
}: {
  player: RunOfTwoPlayer;
  squad?: SquadAverages | null;
  /** The version that sits inside the athlete performance report. */
  short?: boolean;
}) {
  const kit: Kit = fastestCurve(player, "no_pads") ? "no_pads" : "pads";
  const both = padsChange([player], ro2Metric("ro2_time")) != null;
  return (
    <View>
      <PdfHeadlineTiles values={playerHeadlines(player)} squad={squad} />
      <View style={{ marginTop: 8 }}>
        {both ? (
          <PdfRunCurveChart
            title="Speed through the run of 2: with and without pads"
            caption="Fastest effort of the day in each. The cable helps on the run back, so expect a higher speed after the turn."
            unit="km/h"
            heightPt={short ? 130 : 145}
            lines={curveLines(KITS.map((k) => ({ name: KIT_LABEL[k], ...KIT_LINE[k], curve: fastestCurve(player, k) })))}
          />
        ) : null}
        {!short || !both ? (
          <PdfRunCurveChart
            title={`Speed through the run of 2: left vs right, ${KIT_LABEL[kit].toLowerCase()}`}
            caption="Fastest effort of the day on each side. Side = starting foot and turning direction."
            unit="km/h"
            heightPt={145}
            lines={curveLines([
              { name: "Left", color: PDF_CHART.limbLeft, curve: fastestCurve(player, kit, "left") },
              { name: "Right", color: PDF_CHART.limbRight, curve: fastestCurve(player, kit, "right") },
            ])}
          />
        ) : null}
      </View>
      {short ? null : <Text style={shell.banner} break>ALL RESULTS</Text>}
      <SideTable player={player} short={short} />
      <Text style={shell.note}>
        Left and right compare the two turning directions, not one leg in isolation. Force and power are worked out from
        speed and body weight{player.day.massKg ? ` (${player.day.massKg.toFixed(1)} kg)` : ""}: per kg on top, total
        underneath. With one effort per side, a left/right gap under about 10% on the 5 m averages, or 20% on peak forces and
        deceleration, is normal variation. Side gaps in 5 m in and 5 m out often cancel out, so judge a turning side on the
        turn time.
      </Text>
    </View>
  );
}
