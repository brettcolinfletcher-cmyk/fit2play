import { Text, View } from "@react-pdf/renderer";
import PdfReportShell, { pdfDay, PdfFindings, shell } from "@/components/athletes/pdf/PdfReportShell";
import RunOfTwoPdfBlock from "@/components/athletes/pdf/RunOfTwoPdfBlock";
import { playerFindings, type RunOfTwoPlayer } from "@/lib/runOfTwoSquad";
import type { SquadAverages } from "@/lib/runOfTwoReportData";

/** Run between wickets report for one player. */
export default function RunOfTwoPdfDocument({
  player,
  teamName,
  squad,
  comment,
  clinicalNote,
  generated,
}: {
  player: RunOfTwoPlayer;
  teamName: string | null;
  squad: SquadAverages | null;
  comment: string | null;
  clinicalNote: string | null;
  generated: string;
}) {
  const efforts = player.day.reps.filter((r) => !r.excluded).length;
  return (
    <PdfReportShell
      title={player.name}
      type="Run Between Wickets Report (run of 2)"
      meta={`Tested ${pdfDay(player.day.date)}`}
      pills={[...(teamName ? [{ label: "Team", value: teamName }] : []), { label: "Efforts", value: String(efforts) }]}
      generated={generated}
    >
      {comment ? (
        <View>
          <Text style={shell.banner}>SUMMARY</Text>
          <Text style={shell.body}>{comment}</Text>
        </View>
      ) : null}
      <Text style={shell.banner}>KEY POINTS</Text>
      <PdfFindings items={playerFindings(player)} />
      <Text style={shell.banner}>RESULTS</Text>
      <RunOfTwoPdfBlock player={player} squad={squad} />
      {clinicalNote ? (
        <View wrap={false}>
          <Text style={shell.banner}>CLINICAL NOTE</Text>
          <Text style={shell.body}>{clinicalNote}</Text>
        </View>
      ) : null}
    </PdfReportShell>
  );
}
