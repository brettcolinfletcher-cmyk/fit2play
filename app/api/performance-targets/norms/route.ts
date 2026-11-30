import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { staffOrServerAuthorized } from "@/lib/routeAuth";
import { recomputeGroupNorms } from "@/lib/performanceNorms";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Recalculate group-norm targets (sport · sex · age group) from the latest results. */
export async function POST(request: Request) {
  if (!(await staffOrServerAuthorized(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  try {
    const groups = await recomputeGroupNorms(supabase);
    return NextResponse.json({ ok: true, groups });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
