"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

/**
 * Client gate for routes that only staff may access. Redirects non-staff to
 * /dashboard/athlete/me and unauthenticated users to /login.
 * Returns true only after role === "staff" is confirmed.
 */
export function useRequireDashboardStaff() {
  const router = useRouter();
  const [confirmedStaff, setConfirmedStaff] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
            // Stored session, no network round trip. Page data is still protected by RLS.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (cancelled) return;
      if (!user) {
        router.replace("/login");
        return;
      }
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();
      if (cancelled) return;
      if (error || profile?.role !== "staff") {
        router.replace("/dashboard/athlete/me");
        return;
      }
      setConfirmedStaff(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return confirmedStaff;
}
