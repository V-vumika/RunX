import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseNewSavedRun, readRunBody } from "@/lib/supabase/saved-runs";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const SUMMARY = "id,title,language,created_at";
const FULL_RUN = "id,user_id,title,language,code,stdin,inputs,created_at";

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    if (!supabase) return reply({ error: "Saved runs are not configured." }, 503);
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return reply({ error: "Sign in to view saved runs." }, 401);
    const id = new URL(request.url).searchParams.get("id");
    if (id !== null) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        return reply({ error: "Invalid run ID." }, 400);
      }
      const { data, error } = await supabase.from("saved_runs").select(FULL_RUN).eq("user_id", user.id).eq("id", id).maybeSingle();
      if (error) return reply({ error: "Could not load the saved run." }, 500);
      return data ? reply({ run: data }) : reply({ error: "Saved run not found." }, 404);
    }
    const { data, error } = await supabase.from("saved_runs").select(SUMMARY).eq("user_id", user.id)
      .order("created_at", { ascending: false }).limit(50);
    if (error) return reply({ error: "Could not load saved runs." }, 500);
    return reply({ runs: data });
  } catch {
    return reply({ error: "Saved runs are temporarily unavailable." }, 503);
  }
}

export async function POST(request: Request) {
  // Cookie-authenticated writes must originate from this app, not another site.
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid origin." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return reply({ error: "Expected JSON." }, 415);
  }
  try {
    const supabase = await createClient();
    if (!supabase) return reply({ error: "Saved runs are not configured." }, 503);
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return reply({ error: "Sign in to save a run." }, 401);
    let run;
    try { run = parseNewSavedRun(await readRunBody(request)); } catch { /* Invalid or oversized JSON. */ }
    if (!run) return reply({ error: "Use a title (1–120 characters), Python/JavaScript code (up to 100 KB), stdin (16 KB) and text inputs (32 KB)." }, 400);
    const { data, error } = await supabase.from("saved_runs").insert({ ...run, user_id: user.id }).select(SUMMARY).single();
    if (error) return reply({ error: "Could not save the run. Please try again." }, 500);
    return reply({ run: data }, 201);
  } catch {
    // Database errors can echo SQL/data: keep messages fixed and never log payloads.
    return reply({ error: "Saved runs are temporarily unavailable." }, 503);
  }
}
