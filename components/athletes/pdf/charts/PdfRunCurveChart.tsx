import { Line, Polyline, Rect, Svg, Text, View } from "@react-pdf/renderer";
import { PDF_CHART, PDF_FONT, pdfCardStyles } from "./pdfChartTheme";

/**
 * Speed (or another measure) through a run of 2, measured from the turn, with
 * the 5 m in and 5 m out zones shaded. Up to a handful of lines on one axis.
 */

export type RunCurveLine = { name: string; color: string; dashed?: boolean; points: { x: number; y: number }[] };

const SPAN = 18; // m either side of the turn
const STEP = 5;

export default function PdfRunCurveChart({
  title,
  caption,
  unit,
  lines,
  widthPt = 484,
  heightPt = 150,
}: {
  title: string;
  caption: string;
  unit: string;
  lines: RunCurveLine[];
  widthPt?: number;
  heightPt?: number;
}) {
  const shown = lines.filter((l) => l.points.length > 1);
  if (shown.length === 0) return null;
  const pad = { l: 26, r: 6, t: 14, b: 16 };
  const w = widthPt - pad.l - pad.r;
  const h = heightPt - pad.t - pad.b;
  const top = Math.ceil(Math.max(...shown.flatMap((l) => l.points.map((p) => p.y))) / STEP) * STEP;
  const x = (v: number) => pad.l + ((Math.max(-SPAN, Math.min(SPAN, v)) + SPAN) / (2 * SPAN)) * w;
  const y = (v: number) => pad.t + (1 - v / top) * h;
  return (
    <View style={pdfCardStyles.card} wrap={false}>
      <Text style={pdfCardStyles.title}>
        {title} ({unit})
      </Text>
      <Text style={[pdfCardStyles.caption, { marginBottom: 2 }]}>{caption}</Text>
      <Svg width={widthPt} height={heightPt}>
        <Rect x={x(-5)} y={pad.t} width={x(5) - x(-5)} height={h} fill="#94a3b8" fillOpacity={0.12} />
        {Array.from({ length: Math.round(top / STEP) + 1 }, (_, i) => i * STEP).map((v) => (
          <Line key={v} x1={pad.l} x2={pad.l + w} y1={y(v)} y2={y(v)} stroke={PDF_CHART.grid} strokeWidth={0.6} strokeDasharray="2 5" />
        ))}
        {Array.from({ length: Math.round(top / STEP) + 1 }, (_, i) => i * STEP).map((v) => (
          <Text key={`t${v}`} x={pad.l - 5} y={y(v) + 2} style={{ fontSize: 6.5, fontFamily: PDF_FONT }} fill={PDF_CHART.axisLabel} textAnchor="end">
            {String(v)}
          </Text>
        ))}
        <Line x1={x(0)} x2={x(0)} y1={pad.t} y2={pad.t + h} stroke={PDF_CHART.axisLabel} strokeWidth={0.7} strokeDasharray="3 3" />
        {[-15, -10, -5, 0, 5, 10, 15].map((v) => (
          <Text key={v} x={x(v)} y={pad.t + h + 10} style={{ fontSize: 6.5, fontFamily: PDF_FONT }} fill={PDF_CHART.axisLabel} textAnchor="middle">
            {v === 0 ? "Turn" : `${Math.abs(v)} m`}
          </Text>
        ))}
        {[{ at: -2.5, name: "5 m in" }, { at: 2.5, name: "5 m out" }].map((z) => (
          <Text key={z.name} x={x(z.at)} y={pad.t - 4} style={{ fontSize: 6.5, fontFamily: PDF_FONT }} fill={PDF_CHART.axisLabel} textAnchor="middle">
            {z.name}
          </Text>
        ))}
        {shown.map((l) => (
          <Polyline
            key={l.name}
            points={l.points.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ")}
            stroke={l.color}
            strokeWidth={1.5}
            strokeDasharray={l.dashed ? "4 3" : undefined}
            fill="none"
          />
        ))}
      </Svg>
      <View style={[pdfCardStyles.legendRow, { marginTop: 3 }]}>
        {shown.map((l) => (
          <View key={l.name} style={pdfCardStyles.legendItem}>
            <Svg width={18} height={4} style={{ marginRight: 4 }}>
              <Line x1={0} x2={18} y1={2} y2={2} stroke={l.color} strokeWidth={1.8} strokeDasharray={l.dashed ? "4 3" : undefined} />
            </Svg>
            <Text style={pdfCardStyles.legendText}>{l.name}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
