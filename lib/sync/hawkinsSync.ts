import type { SupabaseClient } from "@supabase/supabase-js";
import { insertSyncLog } from "./syncLog";
import { syncExternalTeams, type ExternalMembership } from "./externalTeams";

// YYYY-MM-DD in Perth time (en-CA formats as ISO date).
const PERTH_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Australia/Perth",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function splitAthleteName(name: string): { first_name: string; last_name: string } {
  const n = name.trim();
  const comma = n.indexOf(",");
  if (comma > 0) {
    return {
      last_name: n.slice(0, comma).trim(),
      first_name: n.slice(comma + 1).trim(),
    };
  }
  const parts = n.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: "", last_name: "" };
  if (parts.length === 1) return { first_name: parts[0], last_name: "" };
  return { first_name: parts[0], last_name: parts.slice(1).join(" ") };
}

function mapHawkinsTestType(name: string | undefined): string {
  const n = (name || "").toLowerCase();
  if (n.includes("countermovement") || n === "cmj") return "force_plate_cmj";
  if (n.includes("drop jump")) return "force_plate_dj";
  if (n.includes("mid-thigh") || n.includes("imtp")) return "force_plate_imtp";
  if (n.includes("isometric")) return "force_plate_isometric";
  if (n.includes("sprint")) return "1080_sprint";
  if (n.includes("calf")) return "force_plate_calf";
  return "force_plate";
}

// Keys that are NOT metrics — skip these when extracting top-level numeric fields
const HAWKINS_NON_METRIC_KEYS = new Set([
  "id", "timestamp", "segment", "testType", "athlete", "active",
]);

// Jump-type tests ("fpPanelKind" === "jump" in SessionTestSummaryPanels.tsx) are read
// everywhere downstream — ForcePlateCMJSection, ForcePlateDJSection, athleteSnapshot,
// compareMetrics, qualityModel, pdfReportChartData — via keys prefixed "fp_" (e.g.
// "fp_jump_height", "fp_left_avg_propulsive_force"). That convention comes from the
// manual CSV-upload path (lib/uploadForceplateNormalize.ts). Isometric/IMTP/calf tests
// are read as bare canonical keys by DynamometrySection instead — do NOT prefix those.
const HAWKINS_JUMP_TEST_TYPES = new Set([
  "force_plate_cmj",
  "force_plate_dj",
  "force_plate",
]);

function flattenMetrics(
  test: Record<string, unknown>,
  testType: string
): { key: string; value: number }[] {
  const out: { key: string; value: number }[] = [];
  const prefix = HAWKINS_JUMP_TEST_TYPES.has(testType) ? "fp_" : "";
  for (const [k, v] of Object.entries(test)) {
    if (HAWKINS_NON_METRIC_KEYS.has(k)) continue;
    if (typeof v === "number" && !Number.isNaN(v)) {
      // Convert to snake_case canonical key
      const canonicalKey = k
        .replace(/\(.*?\)/g, "")   // strip units in parens e.g. "Peak Force(N)" -> "Peak Force"
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      out.push({ key: `${prefix}${canonicalKey}`, value: v });
    }
  }
  return out;
}

function hawkinsAthleteId(test: Record<string, unknown>): string | null {
  const a = test.athlete;
  if (a && typeof a === "object" && "id" in a) {
    const id = (a as { id: unknown }).id;
    return id != null ? String(id) : null;
  }
  return null;
}

function hawkinsAthleteSide(test: Record<string, unknown>): string | null {
  // Side comes from testType.tags, not athlete.side
  const tt = test.testType;
  if (tt && typeof tt === "object") {
    const tags = (tt as { tags?: { name?: string }[] }).tags ?? [];
    for (const tag of tags) {
      const n = (tag.name ?? "").toLowerCase();
      if (n === "left") return "left";
      if (n === "right") return "right";
    }
  }
  return null;
}

function normalizeHawkinsAthleteList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (
    payload &&
    typeof payload === "object" &&
    Array.isArray((payload as { data?: unknown }).data)
  ) {
    return (payload as { data: unknown[] }).data;
  }
  return [];
}

export type HawkinsSyncResult = {
  ok: boolean;
  sessionsProcessed: number;
  error?: string;
};

// Optional explicit window, in unix seconds — used for manual backfill runs.
// When provided, the automatic watermark lookup below is skipped entirely.
export type HawkinsSyncRange = { fromUnix: number; toUnix: number };

export async function runHawkinsSync(
  supabase: SupabaseClient,
  range?: HawkinsSyncRange
): Promise<HawkinsSyncResult> {
  const errors: string[] = [];
  let sessionsProcessed = 0;

  const refreshToken = process.env.HAWKINS_REFRESH_TOKEN;
  const apiBase = process.env.HAWKINS_API_BASE;
  const tokenUrl = process.env.HAWKINS_TOKEN_URL;

  if (!refreshToken || !apiBase || !tokenUrl) {
    const msg =
      "Missing HAWKINS_REFRESH_TOKEN, HAWKINS_API_BASE, or HAWKINS_TOKEN_URL";
    await insertSyncLog(supabase, "hawkins", 0, msg);
    return { ok: false, sessionsProcessed: 0, error: msg };
  }

  try {
    const athletesUrl = `${apiBase}/athletes`;

    const tokenRes = await fetch(tokenUrl, {
      method: "GET",
      headers: {
       "Authorization": `Bearer ${refreshToken}`,
        "Accept": "application/json",
      },
    });
    const bodyText = await tokenRes.text();
    if (!tokenRes.ok) {
      throw new Error(`Hawkins token failed [url=${process.env.HAWKINS_TOKEN_URL}]: status ${tokenRes.status}, body: ${bodyText}`);
    }
    let tokenJson: { access_token?: string };
    try {
      tokenJson = JSON.parse(bodyText) as { access_token?: string };
    } catch {
      throw new Error(`Hawkins token invalid JSON: ${bodyText}`);
    }
    const accessToken = tokenJson.access_token;
    if (!accessToken) {
      throw new Error(`Hawkins token missing access_token: ${bodyText}`);
    }

    const authHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    };

    const athletesRes = await fetch(athletesUrl, {
      headers: authHeaders,
    });
    if (!athletesRes.ok) {
      const t = await athletesRes.text();
      throw new Error(`Hawkins /athletes ${athletesRes.status}: ${t.slice(0, 200)}`);
    }
    const hawkinsAthletes = (await athletesRes.json()) as unknown;
    const athleteList = normalizeHawkinsAthleteList(hawkinsAthletes);

    // Extra Hawkins profiles that were merged into an existing athlete (see the
    // merge_athletes() SQL function). They resolve to the kept athlete and must
    // never create a new athlete row or overwrite the kept athlete's name.
    const { data: aliasRows } = await supabase
      .from("athlete_external_aliases")
      .select("external_id, athlete_id")
      .eq("source", "hawkins");
    const hawkinsAliases = new Map<string, string>(
      (aliasRows ?? []).map((a) => [String(a.external_id), String(a.athlete_id)])
    );

    for (const raw of athleteList) {
      if (!raw || typeof raw !== "object") continue;
      const row = raw as { id?: unknown; name?: unknown };
      const extId = row.id != null ? String(row.id) : null;
      const nameStr = typeof row.name === "string" ? row.name : "";
      if (!extId || !nameStr) continue;
      if (hawkinsAliases.has(extId)) continue;

      const { first_name, last_name } = splitAthleteName(nameStr);
      // Names are only set when an athlete is first created: Fit2Play holds the
      // corrected spelling, so an existing athlete is never renamed to the
      // Hawkins spelling. A new Hawkins profile is first linked to an existing
      // athlete with the same name and no Hawkins id (e.g. created from a squad
      // list or by the 1080 sync) instead of creating a duplicate.
      let upErr: { message: string } | null = null;
      const { data: linked } = await supabase
        .from("athletes")
        .select("id")
        .eq("hawkins_external_id", extId)
        .maybeSingle();
      if (!linked) {
        let sameName: { id: string }[] | null = null;
        if (first_name) {
          let q = supabase
            .from("athletes")
            .select("id")
            .is("hawkins_external_id", null)
            .ilike("first_name", first_name);
          q = last_name ? q.ilike("last_name", last_name) : q.is("last_name", null);
          sameName = (await q.limit(2)).data as { id: string }[] | null;
        }
        if (sameName && sameName.length === 1) {
          ({ error: upErr } = await supabase
            .from("athletes")
            .update({ hawkins_external_id: extId })
            .eq("id", sameName[0].id));
        } else {
          ({ error: upErr } = await supabase.from("athletes").insert({
            hawkins_external_id: extId,
            first_name: first_name || null,
            last_name: last_name || null,
          }));
        }
      }
      if (upErr) {
        errors.push(`athlete ${extId}: ${upErr.message}`);
      }

      // Optional profile fields on the Hawkins athlete record (API v1.14+):
      // `dob` (YYYY-MM-DD) and `height` (cm). Hawkins exposes no weight or sex
      // here. Fill-if-empty only (.is(col, null)) so nothing entered by hand in
      // Fit2Play, or written by the 1080 sync (source of truth for height and
      // weight), is ever overwritten.
      if (!upErr) {
        const profile = raw as Record<string, unknown>;
        const dob =
          typeof profile.dob === "string" && /^\d{4}-\d{2}-\d{2}/.test(profile.dob)
            ? profile.dob.slice(0, 10)
            : null;
        const hRaw = profile.height;
        const hNum = typeof hRaw === "number" ? hRaw : typeof hRaw === "string" ? Number(hRaw) : NaN;
        const heightCm = Number.isFinite(hNum) && hNum >= 50 && hNum <= 250 ? hNum : null;

        if (dob) {
          const { error: dobErr } = await supabase
            .from("athletes")
            .update({ date_of_birth: dob })
            .eq("hawkins_external_id", extId)
            .is("date_of_birth", null);
          if (dobErr) errors.push(`athlete ${extId} dob: ${dobErr.message}`);
        }
        if (heightCm != null) {
          const { error: hErr } = await supabase
            .from("athletes")
            .update({ height_cm: heightCm })
            .eq("hawkins_external_id", extId)
            .is("height_cm", null);
          if (hErr) errors.push(`athlete ${extId} height: ${hErr.message}`);
        }
      }
    }

    // Reconcile roster: the Hawkins key is scoped to the Fit2Play teams, so any
    // Hawkins-linked athlete no longer returned by /athletes is archived (soft,
    // reversible from the Archived tab; sessions/metrics untouched). Skipped when
    // the list is empty so a bad response can never archive everyone.
    const liveHawkinsIds = new Set<string>();
    for (const raw of athleteList) {
      const id = (raw as { id?: unknown } | null)?.id;
      if (id != null) liveHawkinsIds.add(String(id));
    }
    if (liveHawkinsIds.size > 0) {
      const { data: linked, error: linkErr } = await supabase
        .from("athletes")
        .select("id, hawkins_external_id")
        .not("hawkins_external_id", "is", null)
        .neq("status", "archived");
      if (linkErr) {
        errors.push(`roster reconcile: ${linkErr.message}`);
      } else {
        const staleIds = (linked ?? [])
          .filter((a) => !liveHawkinsIds.has(String(a.hawkins_external_id)))
          .map((a) => a.id as string);
        for (let i = 0; i < staleIds.length; i += 100) {
          const { error: archErr } = await supabase
            .from("athletes")
            .update({ status: "archived" })
            .in("id", staleIds.slice(i, i + 100));
          if (archErr) errors.push(`roster reconcile archive: ${archErr.message}`);
        }
      }
    }

    // ── Teams from Hawkins (add-only; never fails the sync) ─────────────────
    try {
      const memberships: ExternalMembership[] = [];
      const teamNames = new Map<string, string>();
      for (const raw of athleteList) {
        const r = raw as { id?: unknown; teams?: unknown } | null;
        if (!r || r.id == null || !Array.isArray(r.teams)) continue;
        for (const t of r.teams) {
          if (typeof t === "string" || typeof t === "number") {
            memberships.push({ athleteExtId: String(r.id), teamExtId: String(t) });
          } else if (t && typeof t === "object" && (t as { id?: unknown }).id != null) {
            const o = t as { id: unknown; name?: unknown };
            memberships.push({ athleteExtId: String(r.id), teamExtId: String(o.id) });
            if (typeof o.name === "string") teamNames.set(String(o.id), o.name);
          }
        }
      }
      if (memberships.length) {
        const tr = await fetch(`${apiBase}/teams`, { headers: authHeaders });
        if (tr.ok) {
          for (const t of normalizeHawkinsAthleteList(await tr.json())) {
            const o = t as { id?: unknown; name?: unknown } | null;
            if (o && o.id != null && typeof o.name === "string") teamNames.set(String(o.id), o.name);
          }
        } else {
          console.warn(`[hawkins sync] teams: /teams ${tr.status}`);
        }
        const teamRes = await syncExternalTeams(
          supabase,
          "hawkins",
          [...teamNames].map(([extId, name]) => ({ extId, name })),
          memberships
        );
        console.log("[hawkins sync] teams:", JSON.stringify(teamRes));
      } else {
        const first = athleteList[0];
        console.log(
          "[hawkins sync] teams: athlete records carry no team list; keys:",
          first && typeof first === "object" ? Object.keys(first).join(", ") : "none"
        );
      }
    } catch (e) {
      console.warn("[hawkins sync] teams: skipped:", e instanceof Error ? e.message : e);
    }

    let fromUnix: number;
    let nowUnix: number;

    if (range) {
      // Manual backfill call — use the caller's explicit window verbatim.
      fromUnix = range.fromUnix;
      nowUnix = range.toUnix;
    } else {
      // Watermark = last SUCCESSFUL sync only (errors IS NULL). A failed run must
      // never advance the window: otherwise one failure stamps sync_log with "now"
      // and every subsequent run asks Hawkins for a near-empty recent window.
      const { data: lastLog } = await supabase
        .from("sync_log")
        .select("synced_at")
        .eq("source", "hawkins")
        .is("errors", null)
        .order("synced_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      // Re-sync a small overlap so boundary tests are never missed; duplicates are
      // idempotent via sync_dedupe_key (upsert onConflict).
      const OVERLAP_SECONDS = 3600;
      nowUnix = Math.floor(Date.now() / 1000);
      // IMPORTANT: this fallback only fires when there has NEVER been a
      // successful sync yet, so it must stay small. Hawkins' /tests endpoint
      // 500s (empty body) once the requested window's response gets too large
      // — a full year (the old value here) reliably triggers that, which meant
      // this fallback ran on *every* cron tick forever and could never
      // succeed once, so the watermark could never advance either. 7 days is
      // safe for normal daily testing volume. Anything older than 7 days at
      // the time this ships needs an explicit backfill call with `range`.
      fromUnix = lastLog?.synced_at
        ? Math.floor(new Date(lastLog.synced_at as string).getTime() / 1000) -
          OVERLAP_SECONDS
        : nowUnix - 86400 * 7;
    }

    // CORRECTED (per Hawkin Dynamics' public API reference at
    // connect.hawkindynamics.com/api): incremental sync uses `syncFrom` /
    // `syncTo` as a bounded pair — NOT `from`/`to`/`sync=true`, which is what
    // this used to send. `from`/`to` alone is documented for month-granularity
    // historical bulk export, and `syncFrom` without a paired `syncTo` fetches
    // unbounded-to-now, which is almost certainly why every previous attempt
    // — including small windows and the "full export" probe — 500'd with an
    // empty body: none of the old param combinations match a real API mode.
    const testsUrl = `${apiBase}?syncFrom=${fromUnix}&syncTo=${nowUnix}`;
    const testsRes = await fetch(testsUrl, { headers: authHeaders });
    if (!testsRes.ok) {
      const t = await testsRes.text();
      throw new Error(`Hawkins tests ${testsRes.status}: ${t.slice(0, 200)}`);
    }
    const testsPayload = (await testsRes.json()) as unknown;
    const tests = Array.isArray(testsPayload)
      ? testsPayload
      : Array.isArray((testsPayload as { data?: unknown })?.data)
        ? (testsPayload as { data: unknown[] }).data
        : [];

    const athleteIdCache = new Map<string, string>();

    // Sessions deleted in Fit2Play: never re-created by a backfill or overlap window.
    const { data: excludedRows } = await supabase
      .from("sync_excluded_sessions")
      .select("external_id")
      .eq("source", "hawkins");
    const excludedIds = new Set((excludedRows ?? []).map((r) => String(r.external_id)));
    const skippedNoAthlete = new Set<string>();
    // Athletes who had a body-weight reading (CMJ system weight / Weigh In) in this run.
    const weightAthleteIds = new Set<string>();

    for (const raw of tests) {
      if (!raw || typeof raw !== "object") continue;
      const test = raw as Record<string, unknown>;
      const hawkinsTestId =
        test.id != null ? String(test.id) : JSON.stringify(test).slice(0, 64);
      if (excludedIds.has(hawkinsTestId)) continue;
      // Tests disabled in Hawkins (a tester rejected the trial) come back with
      // active=false. Drop them, including any copy saved before it was disabled.
      if (test.active === false) {
        const { data: stale } = await supabase
          .from("sessions")
          .select("id")
          .eq("sync_dedupe_key", `hawkins:${hawkinsTestId}`)
          .maybeSingle();
        if (stale?.id) {
          await supabase.from("metrics").delete().eq("session_id", stale.id);
          await supabase.from("sessions").delete().eq("id", stale.id);
        }
        continue;
      }
      const extAthleteId = hawkinsAthleteId(test);
      if (!extAthleteId) {
        errors.push(`test ${hawkinsTestId}: missing athlete id`);
        continue;
      }

      let internalAthleteId =
        athleteIdCache.get(extAthleteId) ?? hawkinsAliases.get(extAthleteId);
      if (!internalAthleteId) {
        const { data: ath, error: aErr } = await supabase
          .from("athletes")
          .select("id")
          .eq("hawkins_external_id", extAthleteId)
          .maybeSingle();
        if (aErr) {
          errors.push(`test ${hawkinsTestId}: athlete lookup ${aErr.message}`);
          continue;
        }
        if (!ath?.id) {
          // Test belongs to an athlete outside the key's roster (usually inactive
          // in Hawkins). Skip quietly so it doesn't count as a failed run and
          // block the watermark.
          skippedNoAthlete.add(extAthleteId);
          continue;
        }
        internalAthleteId = ath.id as string;
        athleteIdCache.set(extAthleteId, internalAthleteId);
      }

      const tsRaw = test.timestamp;
      const tsMs =
        typeof tsRaw === "number"
          ? tsRaw > 1e12
            ? tsRaw
            : tsRaw * 1000
          : Date.now();
      // Perth calendar date. A plain ISO string is UTC, so tests before 8am Perth
      // were dated the previous day (and one testing morning split across two dates).
      const sessionDate = PERTH_DATE.format(new Date(tsMs));

      const typeName =
        test.testType && typeof test.testType === "object" && "name" in test.testType
          ? String((test.testType as { name: unknown }).name)
          : undefined;
      const testType = mapHawkinsTestType(typeName);
      const side = hawkinsAthleteSide(test);
      // Store segment as test_sub_type (e.g. "TS Isometric Test-Abduction-Right-Supine:1")
      const segment = typeof test.segment === "string" ? test.segment : null;

      const flat = flattenMetrics(test, testType);

      const syncDedupeKey = `hawkins:${hawkinsTestId}`;

      const { data: sess, error: sErr } = await supabase
        .from("sessions")
        .upsert(
          {
            athlete_id: internalAthleteId,
            test_type: testType,
            test_sub_type: segment,
            file_name: null,
            source: "hawkins",
            external_id: hawkinsTestId,
            session_date: sessionDate,
            device: "Hawkins",
            sync_dedupe_key: syncDedupeKey,
          },
          { onConflict: "sync_dedupe_key" }
        )
        .select("id")
        .single();

      if (sErr || !sess?.id) {
        errors.push(`test ${hawkinsTestId}: session ${sErr?.message ?? "no id"}`);
        continue;
      }

      const sessionId = sess.id as string;
      sessionsProcessed += 1;

      await supabase.from("metrics").delete().eq("session_id", sessionId);

      if (flat.length > 0) {
        const rows = flat.map(({ key, value }) => ({
          session_id: sessionId,
          key,
          value,
          rep_index: null as number | null,
          side,
          unit: null as string | null,
        }));
        const { error: mErr } = await supabase.from("metrics").insert(rows);
        if (mErr) {
          errors.push(`test ${hawkinsTestId} metrics: ${mErr.message}`);
        }
      }

      if (flat.some((f) => f.key === "fp_system_weight" || f.key === "fp_weight_in_newtons")) {
        weightAthleteIds.add(internalAthleteId);
      }
    }

    // Hawkins is the primary source of athlete body weight. The DB function picks
    // the right reading (Weigh In first, else the latest CMJ system weight) from
    // ALL stored sessions, so an old-window backfill can never overwrite a newer
    // weight. A failure here only warns: it must not fail the run, because a failed
    // run does not advance the sync watermark.
    if (weightAthleteIds.size > 0) {
      const { error: wErr } = await supabase.rpc("refresh_athlete_weight_from_hawkins", {
        p_athlete_ids: [...weightAthleteIds],
      });
      if (wErr) console.warn(`Hawkins sync: weight refresh failed: ${wErr.message}`);
    }

    if (skippedNoAthlete.size > 0) {
      console.warn(
        `Hawkins sync: skipped tests for ${skippedNoAthlete.size} athlete(s) not on roster: ${[...skippedNoAthlete].join(", ")}`
      );
    }

    const errStr = errors.length ? errors.join(" | ") : null;
    await insertSyncLog(supabase, "hawkins", sessionsProcessed, errStr);
    return {
      ok: errors.length === 0,
      sessionsProcessed,
      error: errStr ?? undefined,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await insertSyncLog(supabase, "hawkins", sessionsProcessed, msg);
    return { ok: false, sessionsProcessed, error: msg };
  }
}
// Tue 14 Apr 2026 09:26:42 AWST
