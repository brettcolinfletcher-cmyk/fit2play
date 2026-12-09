/** Shared by the on-screen preview and the PDF so the two stay in step. */
export const SQUAD_COLOURS = {
  navy: "#0f172a",
  page: "#f1f5f9",
  ink: "#0f172a",
  muted: "#475569",
  headerSub: "#cbd5e1",
  bar: "#334155",
  track: "#e2e8f0",
  top: "#84cc16",
  lime: "#a3e635",
  best: "#c2410c",
} as const;

export type SquadHeader = { eyebrow: string; title: string; subtitle: string };
