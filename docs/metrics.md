# Metric keys

## Canonical keys in `metrics.key`

Dashboard charts, comparison, PDF builders, and sync paths expect **canonical** snake_case keys. Do not write camelCase CSV column names to the database.

## 1080 sprint — CSV / form → database

Manual upload forms send field names that match 1080 CSV column headers. Translation happens **at write time** in the API routes below (not on read).

| CSV / form field | DB key (`metrics.key`) |
|------------------|------------------------|
| `peakSpeed`      | `top_speed`            |
| `peakForce`      | `peak_force`           |
| `peakPower`      | `peak_power`           |
| `split5m`        | `split_5m_time`        |
| `split10m`       | `split_10m_time`       |
| `split20m`       | `split_20m_time`       |

### Write paths

- `app/api/upload-1080/route.ts` — staff upload (`collectMetricRows` + legacy flat `metrics` payload)
- `app/api/upload/1080/route.ts` — sync/automation upload (`sets[]` objects keyed by CSV field names)

### Already canonical (no remap on read)

- `lib/sync/motion1080Sync.ts` — 1080 Motion API sync writes canonical keys directly

## Read paths

Query `metrics` and use keys as stored. **Do not** add read-side alias maps; production data uses canonical keys only.

## Out of scope for this document

- `lib/parse1080Csv.ts` / `lib/load1080.ts` — CSV parsing column names (upstream of upload routes)
- Force plate / Hawkins keys — see upload normalizers and `lib/uploadForceplateNormalize.ts`
- Hop tests — `hop_tests` table, not `metrics.key`

## Run of 2 (cricket) — 1080 shuttle

Written only by `lib/sync/motion1080Sync.ts` (logic in `lib/runOfTwo.ts`). Shuttle reps never get the general 1080 keys, so they stay out of sprint, COD, ranking, squad and target numbers.

| Key | Meaning | Unit |
| --- | --- | --- |
| `ro2_time` | First run + second run (only when both were recorded) | s |
| `ro2_run1_time`, `ro2_run2_time` | Each run | s |
| `ro2_0_5m_time`, `ro2_0_10m_time` | First run, from the standing start | s |
| `ro2_turn_in_time`, `ro2_turn_out_time` | Last 5 m into the turn, first 5 m out | s |
| `ro2_turn_time` | The two added (like a 5-0-5) | s |
| `ro2_start_accel` | Max acceleration on the first run | m/s2 |
| `ro2_start_force`, `ro2_start_power` | Average horizontal force and power, start to 90% of top speed. All force and power here come from speed change and body mass, corrected for the cable (1080's own force is only the cable) | N/kg, W/kg |
| `ro2_decel_time` | 1080's deceleration time: top speed to the turn | s |
| `ro2_decel_peak_force` | 1080's max deceleration, cable corrected. Falls inside the last 5 m, so also the 5 m in peak | N/kg |
| `ro2_decel_avg_force` | Top speed / deceleration time, cable corrected | N/kg |
| `ro2_in_peak_speed`, `ro2_out_peak_speed` | Fastest within 5 m in / 5 m out | m/s |
| `ro2_in_avg_force`, `ro2_out_avg_force`, `ro2_cod_avg_force` | Average over 5 m in, 5 m out, and both | N/kg |
| `ro2_in_avg_power`, `ro2_out_avg_power` | Same windows | W/kg |
| `ro2_out_peak_force` | 1080's max acceleration out of the turn, cable corrected | N/kg |
| `ro2_body_mass` | Body weight used for the rep. Total N or W = per kg value x this | kg |
| `ro2_version` | Calculation version. Raising `RO2_VERSION` in lib/runOfTwo.ts makes the next sync re-pull older sessions once | |
| `ro2_run1_top_speed`, `ro2_run2_top_speed` | Per run. The cable resists the first and assists the second, so compare like with like | m/s |
| `ro2_top_speed` | Fastest across both runs (nearly always the assisted one, not shown) | m/s |
| `ro2_turn_decel` | Max deceleration on the first run (into the turn) | m/s2 |
| `ro2_turn_accel` | Max acceleration on the second run (out of the turn) | m/s2 |
| `ro2_distance` | Both runs added | m |
| `ro2_kit` | Kit typed on the 1080 (run comment, else exercise name): 1 = without pads, 2 = with pads. Absent when neither says | |
| `ro2_started_at` | Session start, epoch seconds. Used to order reps, not a result | |

`side` = starting foot and turning side. Counts as run of 2: any 1080 exercise named "Run of 2 ...", or the stock "Shuttle Run", with two lengths. Kit: staff choice, then `ro2_kit`, then order: with four reps on the day, the first two are without pads and the last two with. `sessions.rep_conditions` holds staff corrections per rep.

### Run between wickets reports

- Player: Export PDF > "Run between wickets" (own report), or the "Include run between wickets" tick in "Best in range". Latest day in the date range.
- Squad: `/dashboard/teams/[id]/run-of-two` (button on the team card once a member has a run of 2), with a squad PDF, a zip of player PDFs and a CSV (one row per effort, `runOfTwoCsvRows`).
- All the sums are in `lib/runOfTwoSquad.ts`. The page and PDFs only lay them out.
- Every number is the best run of the day per metric and kit. "Pads vs none" only counts players with both.
- Runs with pads are about 1.2 m shorter (turning earlier with the bat), so total time understates the cost of pads. 0–10 m, 5 m in and 5 m out are fixed distances and compare fairly.
- Left/right is flagged only when the same side is better in both kits and the average gap is over `SIDE_GAP_METRICS[].limit`. Limits come from 15 players on 28 Dec 2026: recheck them once there is more data. 5 m in and 5 m out are not compared side to side: their gaps run opposite ways (r = -0.7) and mostly come from the last half metre, where 1080 splits the turn. Turn time is.
- Squad table colours: standard deviations from this squad's average on each measure (white = average, full green or red at 2 SD). Needs six players. Not a norm: it only compares players with each other.
- Wording: an "effort" is one whole run of 2 = "run to turn" (`ro2_run1_*`) + "run back" (`ro2_run2_*`).
