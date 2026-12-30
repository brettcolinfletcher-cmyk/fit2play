import { Circle, Line, Svg, Text, View } from "@react-pdf/renderer";
import PdfReportShell, { PdfFindings, shell } from "@/components/athletes/pdf/PdfReportShell";
import PdfRunCurveChart from "@/components/athletes/pdf/charts/PdfRunCurveChart";
import { PDF_FONT } from "@/components/athletes/pdf/charts/pdfChartTheme";
import { KIT_LINE, PdfHeadlineTiles } from "@/components/athletes/pdf/RunOfTwoPdfBlock";
import { KIT_LABEL, type Kit } from "@/lib/runOfTwo";
import {
  averageCurve,
  KITS,
  PADS_PARTS,
  padsChange,
  ordinal,
  playerProfiles,
  playerValue,
  RO2_COLUMNS,
  RO2_HEADLINES,
  ro2Metric,
  RUN_PARTS,
  SIDE_GAP_METRICS,
  sideColour,
  sideResult,
  sideText,
  squadColour,
  squadColumn,
  squadFindings,
  startTurnLayout,
  valueUnit,
  type RunOfTwoPlayer,
} from "@/lib/runOfTwoSquad";

/** Run between wickets report for a squad: the PDF of app/dashboard/teams/[id]/run-of-two. */

const NAME_W = 101;
/** Column widths of the last table: 515 pt in all. */
const PW = { name: 87, part: 38, text: 66, side: 36 };
const th = { fontSize: 6.5, fontWeight: 700 as const, color: "#6b7280", paddingVertical: 4, paddingHorizontal: 2 };
const td = { fontSize: 8, paddingVertical: 3, paddingHorizontal: 2 };
const row = { flexDirection: "row" as const, borderBottomWidth: 0.5, borderBottomColor: "#e5e7eb" };
const avgRow = { flexDirection: "row" as const, backgroundColor: "#f1f5f9", borderTopWidth: 1, borderTopColor: "#cbd5e1" };

function ResultsTable({ players, kit, total }: { players: RunOfTwoPlayer[]; kit: Kit; total: boolean }) {
  const cols = RO2_COLUMNS.map((c) => ({ ...c, col: squadColumn(players, ro2Metric(c.key), kit, total) }));
  const w = (515 - NAME_W) / cols.length;
  const order = cols[0]!.col.cells;
  const sorted = players
    .filter((p) => cols.some((c) => c.col.cells.has(p.athleteId)))
    .sort((a, b) => (order.get(a.athleteId)?.value ?? Infinity) - (order.get(b.athleteId)?.value ?? Infinity));
  if (sorted.length === 0) return null;
  return (
    <View>
      <View style={[row, { borderBottomColor: "#9ca3af" }]}>
        <Text style={[th, { width: NAME_W }]}>Player</Text>
        {cols.map((c) => (
          <Text key={c.key} style={[th, { width: w, textAlign: "center" }]}>
            {c.label}
            {"\n"}
            <Text style={{ fontWeight: 400 }}>{valueUnit(c.col.metric, total).unit}</Text>
          </Text>
        ))}
      </View>
      {sorted.map((p) => (
        <View key={p.athleteId} style={row} wrap={false}>
          <Text style={[td, { width: NAME_W, fontWeight: 600, color: "#111827" }]}>{p.name}</Text>
          {cols.map((c) => {
            const v = c.col.cells.get(p.athleteId);
            return (
              <Text
                key={c.key}
                style={[td, { width: w, textAlign: "center", color: "#111827", backgroundColor: squadColour(v?.z) }]}
              >
                {v ? v.value.toFixed(valueUnit(c.col.metric, total).digits) : "–"}
              </Text>
            );
          })}
        </View>
      ))}
      <View style={avgRow} wrap={false}>
        <Text style={[td, { width: NAME_W, fontWeight: 700 }]}>Squad average</Text>
        {cols.map((c) => (
          <Text key={c.key} style={[td, { width: w, textAlign: "center", fontWeight: 700 }]}>
            {c.col.average == null ? "–" : c.col.average.toFixed(valueUnit(c.col.metric, total).digits)}
          </Text>
        ))}
      </View>
    </View>
  );
}

function PadsBars({ players }: { players: RunOfTwoPlayer[] }) {
  const rows = PADS_PARTS.flatMap((x) => {
    const c = padsChange(players, ro2Metric(x.key));
    return c ? [{ ...x, c }] : [];
  });
  if (rows.length === 0) return null;
  const max = Math.max(5, ...rows.map((r) => Math.abs(r.c.worsePct)));
  return (
    <View wrap={false}>
      {rows.map(({ key, label, c }) => (
        <View key={key} style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
          <Text style={{ width: 118, fontSize: 8 }}>{label}</Text>
          <View style={{ flex: 1, height: 8, backgroundColor: "#f1f5f9", borderRadius: 4 }}>
            <View
              style={{
                width: `${(Math.abs(c.worsePct) / max) * 100}%`,
                height: 8,
                borderRadius: 4,
                backgroundColor: c.worsePct >= 0 ? "#f59e0b" : "#84cc16",
              }}
            />
          </View>
          <Text style={{ width: 62, fontSize: 8, fontWeight: 700, textAlign: "right", color: "#111827" }}>
            {Math.abs(c.worsePct) < 0.5 ? "No change" : `${Math.abs(c.worsePct).toFixed(1)}% ${c.worsePct > 0 ? "worse" : "better"}`}
          </Text>
          <Text style={{ width: 128, fontSize: 7, textAlign: "right", color: "#6b7280" }}>
            {`${c.without.toFixed(c.metric.digits)} to ${c.with.toFixed(c.metric.digits)} ${c.metric.unit} · worse in ${c.worseCount} of ${c.n}`}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Start speed against turning speed: who is quick where. */
function StartTurnChart({ players, kit }: { players: RunOfTwoPlayer[]; kit: Kit }) {
  const chart = startTurnLayout(players, kit, 505, 230);
  if (!chart) return null;
  const { W, H, pad, px, py, ax, ay, xTicks, yTicks, labels } = chart;
  const corner = { fontSize: 6.5, fontFamily: PDF_FONT };
  return (
    <View wrap={false} style={{ borderWidth: 0.75, borderColor: "#e5e7eb", borderRadius: 6, padding: 5 }}>
      <Svg width={W} height={H}>
        <Line x1={ax} x2={ax} y1={pad.t} y2={H - pad.b} stroke="#cbd5e1" strokeWidth={0.8} strokeDasharray="3 3" />
        <Line x1={pad.l} x2={W - pad.r} y1={ay} y2={ay} stroke="#cbd5e1" strokeWidth={0.8} strokeDasharray="3 3" />
        <Text x={W - pad.r} y={pad.t - 3} style={corner} fill="#6b7280" textAnchor="end">Quick start, quick turn</Text>
        <Text x={pad.l} y={pad.t - 3} style={corner} fill="#6b7280">Slow start, quick turn</Text>
        <Text x={W - pad.r} y={H - pad.b - 3} style={corner} fill="#6b7280" textAnchor="end">Quick start, slow turn</Text>
        <Text x={pad.l} y={H - pad.b - 3} style={corner} fill="#6b7280">Slow start, slow turn</Text>
        {xTicks.map((t) => (
          <Text key={`x${t}`} x={px(t)} y={H - pad.b + 9} style={corner} fill="#6b7280" textAnchor="middle">{t.toFixed(1)}</Text>
        ))}
        {yTicks.map((t) => (
          <Text key={`y${t}`} x={pad.l - 5} y={py(t) + 2} style={corner} fill="#6b7280" textAnchor="end">{t.toFixed(1)}</Text>
        ))}
        <Text x={(W + pad.l) / 2} y={H - 3} style={{ fontSize: 7, fontFamily: PDF_FONT }} fill="#374151" textAnchor="middle">
          0–10 m time (s), quicker to the right. Up = quicker turn time (s).
        </Text>
        {labels.map(({ q }) => (
          <Circle key={q.p.athleteId} cx={px(q.x)} cy={py(q.y)} r={3} fill="#0f172a" />
        ))}
        {labels.map(({ q, left, y }) => (
          <Text key={q.p.athleteId} x={px(q.x) + (left ? -6 : 6)} y={y} style={corner} fill="#111827" textAnchor={left ? "end" : "start"}>
            {q.p.name}
          </Text>
        ))}
      </Svg>
    </View>
  );
}

export default function RunOfTwoSquadPdf({
  teamName,
  dateLabel,
  players,
  total,
  comment,
  generated,
}: {
  teamName: string;
  dateLabel: string;
  players: RunOfTwoPlayer[];
  /** Force as totals (N) instead of per kg. */
  total: boolean;
  comment: string | null;
  generated: string;
}) {
  const profiles = playerProfiles(players);
  const efforts = players.reduce((n, p) => n + p.day.reps.filter((r) => !r.excluded).length, 0);
  const kitUsed = KITS.filter((k) => players.some((p) => playerValue(p, ro2Metric("ro2_time"), k) != null));
  return (
    <PdfReportShell
      title={teamName}
      type="Run Between Wickets Squad Report (run of 2)"
      meta={dateLabel}
      pills={[{ label: "Players", value: String(players.length) }, { label: "Efforts", value: String(efforts) }]}
      generated={generated}
    >
      {comment ? (
        <View>
          <Text style={shell.banner}>SUMMARY</Text>
          <Text style={shell.body}>{comment}</Text>
        </View>
      ) : null}
      <Text style={shell.banner}>KEY POINTS</Text>
      <PdfFindings items={squadFindings(players)} />

      <Text style={shell.banner}>SQUAD AVERAGE</Text>
      <PdfHeadlineTiles
        values={RO2_HEADLINES.map((h) => ({
          ...h,
          none: squadColumn(players, ro2Metric(h.key), "no_pads").average,
          pads: squadColumn(players, ro2Metric(h.key), "pads").average,
        }))}
      />
      <View style={{ marginTop: 8 }}>
        <PdfRunCurveChart
          title="Squad average speed through the run of 2"
          caption="Each player's fastest effort, lined up at the turn. The cable helps on the run back, so expect a higher speed after the turn."
          unit="km/h"
          lines={KITS.map((k) => ({ name: KIT_LABEL[k], ...KIT_LINE[k], points: averageCurve(players, k, "speed") }))}
        />
      </View>

      {kitUsed.length === 2 ? (
        <View wrap={false}>
          <Text style={shell.banner}>WHAT THE PADS COST</Text>
          <PadsBars players={players} />
        </View>
      ) : null}

      {kitUsed.map((k, i) => (
        <View key={k} wrap={false} break={i === 0}>
          <Text style={shell.banner}>{`RESULTS ${KIT_LABEL[k].toUpperCase()}`}</Text>
          <ResultsTable players={players} kit={k} total={total} />
        </View>
      ))}
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
        <Text style={{ fontSize: 6.5, color: "#6b7280", marginRight: 4 }}>Worse</Text>
        {Array.from({ length: 17 }, (_, i) => (i - 8) / 4).map((z) => (
          <View key={z} style={{ width: 6, height: 8, backgroundColor: squadColour(z) }} />
        ))}
        <Text style={{ fontSize: 6.5, color: "#6b7280", marginLeft: 4 }}>
          Better. White is the squad average; colour gets stronger the further a score is from it, up to 2 standard deviations.
        </Text>
      </View>
      <Text style={shell.note}>
        Best effort of the day for each measure, quickest total time first. 5 m in and 5 m out are the last 5 m into the turn and
        the first 5 m out of it. Forces are the player&apos;s own, worked out from speed and body weight.
      </Text>

      <Text style={shell.banner} break>WHERE EACH PLAYER IS QUICK</Text>
      <StartTurnChart players={players} kit={kitUsed[0] ?? "no_pads"} />
      <Text style={shell.note}>{`${KIT_LABEL[kitUsed[0] ?? "no_pads"]}. Dashed lines are the squad average.`}</Text>

      <View wrap={false}>
        <Text style={shell.banner}>STRONGEST AND WEAKEST PART, LEFT VS RIGHT</Text>
        <View style={{ flexDirection: "row" }}>
          <Text style={{ width: PW.name }} />
          <Text style={[th, { width: PW.part * RUN_PARTS.length + PW.text * 2, color: "#111827" }]}>Rank in the squad</Text>
          <Text style={[th, { flex: 1, textAlign: "center", color: "#111827" }]}>Better side</Text>
        </View>
        <View style={[row, { borderBottomColor: "#9ca3af" }]}>
          <Text style={[th, { width: PW.name }]}>Player</Text>
          {RUN_PARTS.map((q) => (
            <Text key={q.key} style={[th, { width: PW.part, textAlign: "center" }]}>{q.label}</Text>
          ))}
          <Text style={[th, { width: PW.text, paddingLeft: 6 }]}>Strongest</Text>
          <Text style={[th, { width: PW.text }]}>Weakest</Text>
          {SIDE_GAP_METRICS.map((g) => (
            <Text key={g.key} style={[th, { width: PW.side, textAlign: "center" }]}>{g.label}</Text>
          ))}
        </View>
        {players.map((p, i) => (
          <View key={p.athleteId} style={row} wrap={false}>
            <Text style={[td, { width: PW.name, fontSize: 7.5, fontWeight: 600, color: "#111827" }]}>{p.name}</Text>
            {profiles[i]!.parts.map((x, j) => (
              <Text key={RUN_PARTS[j]!.key} style={[td, { width: PW.part, fontSize: 7.5, textAlign: "center", color: "#111827", backgroundColor: squadColour(x?.z) }]}>
                {x ? ordinal(x.rank) : "–"}
              </Text>
            ))}
            <Text style={[td, { width: PW.text, fontSize: 7, paddingLeft: 6 }]}>{profiles[i]!.strongest ?? "–"}</Text>
            <Text style={[td, { width: PW.text, fontSize: 7 }]}>{profiles[i]!.weakest ?? "–"}</Text>
            {SIDE_GAP_METRICS.map((g) => {
              const r = sideResult(p, g.key, g.limit);
              return (
                <Text
                  key={g.key}
                  style={[
                    td,
                    { width: PW.side, fontSize: 7, textAlign: "center", color: r?.flagged ? "#111827" : "#6b7280" },
                    r?.flagged ? { fontWeight: 700, backgroundColor: sideColour(r) } : {},
                  ]}
                >
                  {sideText(r)}
                </Text>
              );
            })}
          </View>
        ))}
        <Text style={shell.note}>
          Averaged across the efforts with and without pads. Strongest and weakest compare a player&apos;s own parts, so a quick
          player&apos;s weakest part can still be green; parts too close to separate are listed together. Better side: coloured when the same side was better both with and without
          pads by more than normal variation (blue left, lime right). 0–10 m compares the starting foot, the turn compares turning
          direction. With one effort per side in each kit, treat these as a reason to retest, not a finding.
        </Text>
      </View>
    </PdfReportShell>
  );
}

