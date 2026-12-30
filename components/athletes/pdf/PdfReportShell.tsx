import type { ReactNode } from "react";
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PDF_FONT } from "@/components/athletes/pdf/charts/pdfChartTheme";

/** Letterhead, footer and shared styles for the run between wickets PDFs, matching the athlete and team reports. */

// Same self-hosted font as the athlete report (registering twice is harmless).
Font.register({
  family: PDF_FONT,
  fonts: [
    { src: "/fonts/PlusJakartaSans-Regular.ttf", fontWeight: 400 },
    { src: "/fonts/PlusJakartaSans-Italic.ttf", fontWeight: 400, fontStyle: "italic" },
    { src: "/fonts/PlusJakartaSans-Medium.ttf", fontWeight: 500 },
    { src: "/fonts/PlusJakartaSans-SemiBold.ttf", fontWeight: 600 },
    { src: "/fonts/PlusJakartaSans-Bold.ttf", fontWeight: 700 },
  ],
});
Font.registerHyphenationCallback((word) => [word]);

const LOGO = "https://www.fit2perform.com.au/fit2perform_logo_white.png";

export const shell = StyleSheet.create({
  page: {
    paddingTop: 24,
    paddingBottom: 56,
    paddingHorizontal: 40,
    fontSize: 8,
    fontFamily: PDF_FONT,
    color: "#374151",
    backgroundColor: "#ffffff",
  },
  // Pulled up over the page padding, which is there for pages 2 onwards.
  limeBar: { marginTop: -24, marginHorizontal: -40, height: 4, backgroundColor: "#84cc16" },
  headerBand: {
    marginHorizontal: -40,
    marginBottom: 12,
    paddingTop: 20,
    paddingBottom: 18,
    paddingHorizontal: 40,
    backgroundColor: "#111827",
    flexDirection: "row",
    alignItems: "flex-start",
  },
  headerName: { fontSize: 20, fontWeight: 700, color: "#ffffff", marginBottom: 3 },
  headerType: { fontSize: 9, color: "#cbd5e1", marginBottom: 2 },
  headerMeta: { fontSize: 8, color: "#94a3b8" },
  pillRow: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  pill: {
    flexDirection: "row",
    paddingVertical: 2,
    paddingHorizontal: 7,
    backgroundColor: "#1e293b",
    borderRadius: 9999,
    marginRight: 4,
  },
  pillLabel: { fontSize: 6.5, color: "#94a3b8", textTransform: "uppercase", marginRight: 5, fontWeight: 700 },
  pillValue: { fontSize: 7, color: "#e2e8f0", fontWeight: 600 },
  banner: {
    fontSize: 10,
    fontWeight: 700,
    color: "#111827",
    marginTop: 14,
    marginBottom: 6,
    paddingLeft: 9,
    borderLeftWidth: 5,
    borderLeftColor: "#84cc16",
  },
  body: { fontSize: 8.5, lineHeight: 1.45 },
  note: { fontSize: 7, color: "#6b7280", marginTop: 4, lineHeight: 1.4 },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#84cc16",
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: "#9ca3af",
  },
});

export function pdfDay(ymd: string): string {
  return new Date(`${ymd.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function PdfFindings({ items }: { items: string[] }) {
  return (
    <View>
      {items.map((t) => (
        <View key={t} style={{ flexDirection: "row", marginBottom: 3 }} wrap={false}>
          <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: "#84cc16", marginTop: 4, marginRight: 6 }} />
          <Text style={[shell.body, { flex: 1 }]}>{t}</Text>
        </View>
      ))}
    </View>
  );
}

export default function PdfReportShell({
  title,
  type,
  meta,
  pills,
  generated,
  children,
}: {
  title: string;
  type: string;
  meta: string;
  pills: { label: string; value: string }[];
  /** YYYY-MM-DD */
  generated: string;
  children: ReactNode;
}) {
  return (
    <Document title={`${title}: ${type}`}>
      <Page size="A4" style={shell.page} wrap>
        <View style={shell.limeBar} />
        <View style={shell.headerBand}>
          <View style={{ width: 96, marginRight: 20 }}>
            <Image src={LOGO} style={{ width: 96 }} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={shell.headerName}>{title}</Text>
            <Text style={shell.headerType}>{type}</Text>
            <Text style={shell.headerMeta}>{meta}</Text>
            <View style={shell.pillRow}>
              {pills.map((p) => (
                <View key={p.label} style={shell.pill}>
                  <Text style={shell.pillLabel}>{p.label}</Text>
                  <Text style={shell.pillValue}>{p.value}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
        {children}
        <View style={shell.footer} fixed>
          <Text>Fit2Perform Performance Testing · fit2perform.com.au</Text>
          <Text render={({ pageNumber, totalPages }) => `Generated ${pdfDay(generated)} · Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
