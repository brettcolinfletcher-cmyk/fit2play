"use client";

import type { SquadReport } from "@/lib/squadComparison";
import { SQUAD_COLOURS as C, type SquadHeader } from "@/components/teams/squadComparisonTheme";

// Inline colours on purpose: the .athlete-frosted theme rewrites slate classes.
const FONT_FACES = `
@font-face { font-family: "F2P Barlow"; src: url(/fonts/Barlow-Regular.ttf); font-weight: 400; font-display: swap; }
@font-face { font-family: "F2P Barlow"; src: url(/fonts/Barlow-Medium.ttf); font-weight: 500; font-display: swap; }
@font-face { font-family: "F2P Barlow"; src: url(/fonts/Barlow-Bold.ttf); font-weight: 700; font-display: swap; }
@font-face { font-family: "F2P Barlow Condensed"; src: url(/fonts/BarlowCondensed-Bold.ttf); font-weight: 700; font-display: swap; }
`;
const HEAD = { fontFamily: '"F2P Barlow Condensed", sans-serif', fontWeight: 700 } as const;
const BODY = { fontFamily: '"F2P Barlow", sans-serif' } as const;

/** On-screen version of the PDF (SquadComparisonPdf). */
export default function SquadComparisonPreview({ report, header }: { report: SquadReport; header: SquadHeader }) {
  const longest = Math.max(0, ...report.rows.map((r) => r.label.length));
  const labelCh = Math.min(18, Math.max(8, longest));
  const noun = report.noun;
  return (
    <div className="overflow-hidden rounded-2xl shadow-sm" style={{ ...BODY, background: C.page, color: C.ink }}>
      <style>{FONT_FACES}</style>
      <div className="px-5 pb-6 pt-6 sm:px-8" style={{ background: C.navy }}>
        <div className="flex items-start justify-between gap-4">
          <p className="text-xs uppercase" style={{ color: C.lime, fontWeight: 700, letterSpacing: "0.12em" }}>
            {header.eyebrow}
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/fit2perform_logo_white.png" alt="Fit2Perform" className="-mt-2 h-10 w-auto" />
        </div>
        <p className="mt-3 text-4xl sm:text-5xl" style={{ ...HEAD, color: "#ffffff" }}>
          {header.title}
        </p>
        <p className="mt-1 text-sm" style={{ color: C.headerSub }}>
          {header.subtitle}
        </p>
      </div>

      <div className="px-5 pb-6 sm:px-8">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 py-4 text-xs" style={{ color: C.muted }}>
          <span className="flex items-center gap-1.5">
            <i className="block h-2.5 w-5 rounded-sm" style={{ background: C.bar }} />
            {noun === "squad" ? "Squad" : "Group"} average
          </span>
          <span className="flex items-center gap-1.5">
            <i className="block h-2.5 w-5 rounded-sm" style={{ background: C.top }} />
            Best {noun} average
          </span>
          <span className="flex items-center gap-1.5">
            <i className="block h-4 w-[3px]" style={{ background: C.best }} />
            Best individual in the {noun}
          </span>
        </div>

        <div className={`grid gap-4 ${report.cards.length > 1 ? "md:grid-cols-2" : ""}`}>
          {report.cards.map((card) => (
            <div key={card.metric.metric} className="rounded-[12px] p-4" style={{ background: "#ffffff" }}>
              <p className="text-lg" style={HEAD}>
                {card.metric.label.replace("0-5", "0–5")}{" "}
                <span className="text-xs" style={{ ...BODY, fontWeight: 500, color: C.muted }}>
                  ({card.unitLabel})
                </span>
              </p>
              <div className="flex justify-end text-[10px]" style={{ fontWeight: 700, letterSpacing: "0.08em" }}>
                <span className="w-11 text-right" style={{ color: C.muted }}>AVG</span>
                <span className="w-11 text-right" style={{ color: C.best }}>BEST</span>
              </div>
              {report.rows.map((r, i) => {
                const c = card.cells[i];
                return (
                  <div
                    key={r.key}
                    className="flex h-6 items-center text-xs"
                    title={c ? `${r.label}: ${c.n} player${c.n === 1 ? "" : "s"}` : `${r.label}: not enough results`}
                  >
                    <span className="shrink-0 truncate pr-2" style={{ width: `${labelCh}ch`, color: C.muted }}>
                      {r.label}
                    </span>
                    <span className="relative h-3 flex-1 rounded-sm" style={{ background: C.track }}>
                      {c ? (
                        <>
                          <i className="absolute inset-y-0 left-0 rounded-sm" style={{ width: `${c.avgFrac * 100}%`, background: c.isTop ? C.top : C.bar }} />
                          <i className="absolute -inset-y-[3px] w-[3px] -translate-x-1/2" style={{ left: `${c.bestFrac * 100}%`, background: C.best }} />
                        </>
                      ) : null}
                    </span>
                    <span className="w-11 text-right text-[13px]" style={{ fontWeight: 700 }}>{c?.avgText ?? "–"}</span>
                    <span className="w-11 text-right text-[13px]" style={{ fontWeight: 700, color: C.best }}>{c?.bestText ?? "–"}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {report.highlights.length ? (
          <div className="mt-4 grid grid-cols-2 gap-4 rounded-[12px] px-5 py-4 md:grid-cols-4" style={{ background: C.navy }}>
            {report.highlights.map((h) => (
              <div key={h.label}>
                <p className="text-3xl" style={{ ...HEAD, color: C.lime }}>{h.value}</p>
                <p className="text-xs" style={{ color: C.headerSub }}>{h.label}</p>
              </div>
            ))}
          </div>
        ) : null}

        <div className="mt-3 space-y-0.5 text-xs" style={{ color: C.muted }}>
          {report.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
      </div>
    </div>
  );
}
