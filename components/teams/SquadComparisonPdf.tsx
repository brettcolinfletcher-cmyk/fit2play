import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { SquadCard, SquadReport } from "@/lib/squadComparison";
import { SQUAD_COLOURS as C, type SquadHeader } from "@/components/teams/squadComparisonTheme";

Font.register({
  family: "Barlow",
  fonts: [
    { src: "/fonts/Barlow-Regular.ttf", fontWeight: 400 },
    { src: "/fonts/Barlow-Medium.ttf", fontWeight: 500 },
    { src: "/fonts/Barlow-Bold.ttf", fontWeight: 700 },
  ],
});
Font.register({ family: "Barlow Condensed", src: "/fonts/BarlowCondensed-Bold.ttf", fontWeight: 700 });
Font.registerHyphenationCallback((word) => [word]);

const W = 595;
const A4_H = 842;
const PAD = 32;
const GAP = 12;
const CARD_PAD = 14;
const HEADER_H = 128;
const LEGEND_H = 34;
const CARD_HEAD_H = 34;
const STRIP_H = 64;
const NOTES_H = 48;
const ROW_H = 15.5;
const ROW_H_MAX = 22;

/** One page, always. A4 when the content is close to it, otherwise as tall as it needs to be. */
export function squadPdfLayout(report: SquadReport): { height: number; rowH: number } {
  const cardRows = Math.ceil(report.cards.length / 2);
  const fixed =
    HEADER_H +
    LEGEND_H +
    cardRows * (CARD_HEAD_H + CARD_PAD * 2 - 4 + GAP) +
    (report.highlights.length ? STRIP_H + 4 : 0) +
    NOTES_H;
  const lines = Math.max(1, cardRows * report.rows.length);
  const natural = fixed + lines * ROW_H;
  if (natural > A4_H || natural < 600) return { height: Math.ceil(natural), rowH: ROW_H };
  return { height: A4_H, rowH: Math.min(ROW_H_MAX, (A4_H - fixed) / lines) };
}

const s = StyleSheet.create({
  page: { fontFamily: "Barlow", fontSize: 8, color: C.ink, backgroundColor: C.page },
  header: { height: HEADER_H, backgroundColor: C.navy, paddingHorizontal: PAD, paddingTop: 26 },
  headerTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", height: 30 },
  eyebrow: { fontSize: 8.5, fontWeight: 700, color: C.lime, letterSpacing: 1.1, textTransform: "uppercase", maxWidth: 400 },
  logo: { width: 78, height: 30, marginTop: -8 },
  title: { fontFamily: "Barlow Condensed", fontWeight: 700, fontSize: 34, lineHeight: 1.1, color: "#ffffff", maxLines: 1, textOverflow: "ellipsis" },
  subtitle: { fontSize: 10, color: C.headerSub, marginTop: 3, maxLines: 1, textOverflow: "ellipsis" },
  legend: { height: LEGEND_H, paddingHorizontal: PAD, flexDirection: "row", alignItems: "center" },
  legendText: { fontSize: 7.5, color: C.muted, marginLeft: 5, marginRight: 16 },
  cards: { paddingHorizontal: PAD, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  card: { backgroundColor: "#ffffff", borderRadius: 7, paddingHorizontal: CARD_PAD, paddingTop: CARD_PAD - 2, paddingBottom: CARD_PAD - 2, marginBottom: GAP },
  cardHead: { height: CARD_HEAD_H },
  cardTitle: { fontFamily: "Barlow Condensed", fontWeight: 700, fontSize: 13 },
  unit: { fontFamily: "Barlow", fontWeight: 500, fontSize: 7.5, color: C.muted },
  colHead: { position: "absolute", bottom: 2, right: 0, flexDirection: "row" },
  num: { width: 33, textAlign: "right", fontSize: 8.5, fontWeight: 700 },
  numHead: { width: 33, textAlign: "right", fontSize: 6.5, fontWeight: 700, letterSpacing: 0.6 },
  row: { flexDirection: "row", alignItems: "center" },
  rowLabel: { fontSize: 7.5, color: C.muted, paddingRight: 5, maxLines: 1, textOverflow: "ellipsis" },
  strip: { marginHorizontal: PAD, height: STRIP_H, marginTop: 4, backgroundColor: C.navy, borderRadius: 7, paddingHorizontal: 16, flexDirection: "row", alignItems: "center" },
  stripValue: { fontFamily: "Barlow Condensed", fontWeight: 700, fontSize: 24, lineHeight: 1.1, color: C.lime },
  stripLabel: { fontSize: 7, color: C.headerSub, paddingRight: 8 },
  notes: { paddingHorizontal: PAD, paddingTop: 9, paddingBottom: 18, minHeight: NOTES_H },
  note: { fontSize: 6.8, lineHeight: 1.45, color: C.muted },
});

function Card({ card, report, width, labelW, rowH }: { card: SquadCard; report: SquadReport; width: number; labelW: number; rowH: number }) {
  const barW = width - CARD_PAD * 2 - labelW - 66;
  const barH = 9;
  return (
    <View style={[s.card, { width }]}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle}>
          {card.metric.label.replace("0-5", "0–5")} <Text style={s.unit}>({card.unitLabel})</Text>
        </Text>
        <View style={s.colHead}>
          <Text style={[s.numHead, { color: C.muted }]}>AVG</Text>
          <Text style={[s.numHead, { color: C.best }]}>BEST</Text>
        </View>
      </View>
      {report.rows.map((r, i) => {
        const c = card.cells[i];
        return (
          <View key={r.key} style={[s.row, { height: rowH }]}>
            <Text style={[s.rowLabel, { width: labelW }]}>{r.label}</Text>
            <View style={{ width: barW, height: barH + 4 }}>
              <View style={{ position: "absolute", top: 2, left: 0, width: barW, height: barH, borderRadius: 2, backgroundColor: C.track }} />
              {c ? (
                <View style={{ position: "absolute", top: 2, left: 0, width: barW * c.avgFrac, height: barH, borderRadius: 2, backgroundColor: c.isTop ? C.top : C.bar }} />
              ) : null}
              {c ? (
                <View style={{ position: "absolute", top: 0, left: Math.min(barW - 1, barW * c.bestFrac - 1), width: 2, height: barH + 4, backgroundColor: C.best }} />
              ) : null}
            </View>
            <Text style={s.num}>{c?.avgText ?? "–"}</Text>
            <Text style={[s.num, { color: C.best }]}>{c?.bestText ?? "–"}</Text>
          </View>
        );
      })}
    </View>
  );
}

export default function SquadComparisonPdf({ report, header, logoSrc }: { report: SquadReport; header: SquadHeader; logoSrc: string }) {
  const { height, rowH } = squadPdfLayout(report);
  const inner = W - PAD * 2;
  const single = report.cards.length === 1;
  const cardW = single ? inner : (inner - GAP) / 2;
  const longest = Math.max(0, ...report.rows.map((r) => r.label.length));
  const labelW = Math.min(single ? 170 : 92, Math.max(46, longest * 4 + 8));
  return (
    <Document title={header.title} author="Fit2Perform">
      <Page size={[W, height]} style={s.page} wrap={false}>
        <View style={s.header}>
          <View style={s.headerTop}>
            <Text style={s.eyebrow}>{header.eyebrow}</Text>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            <Image src={logoSrc} style={s.logo} />
          </View>
          <Text style={s.title}>{header.title}</Text>
          <Text style={s.subtitle}>{header.subtitle}</Text>
        </View>
        <View style={s.legend}>
          <View style={{ width: 14, height: 7, borderRadius: 1.5, backgroundColor: C.bar }} />
          <Text style={s.legendText}>{report.noun === "squad" ? "Squad" : "Group"} average</Text>
          <View style={{ width: 14, height: 7, borderRadius: 1.5, backgroundColor: C.top }} />
          <Text style={s.legendText}>Best {report.noun} average</Text>
          <View style={{ width: 2, height: 11, backgroundColor: C.best }} />
          <Text style={s.legendText}>Best individual in the {report.noun}</Text>
        </View>
        <View style={s.cards}>
          {report.cards.map((c) => (
            <Card key={c.metric.metric} card={c} report={report} width={cardW} labelW={labelW} rowH={rowH} />
          ))}
        </View>
        {report.highlights.length ? (
          <View style={s.strip}>
            {report.highlights.map((h) => (
              <View key={h.label} style={{ width: `${100 / Math.max(2, report.highlights.length)}%` }}>
                <Text style={s.stripValue}>{h.value}</Text>
                <Text style={s.stripLabel}>{h.label}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={s.notes}>
          {report.notes.map((n) => (
            <Text key={n} style={s.note}>
              {n}
            </Text>
          ))}
        </View>
      </Page>
    </Document>
  );
}
