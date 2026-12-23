import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeAuthNext } from "@/lib/supabase/redirect";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  let destination = "/app?auth_error=oauth_failed";
  if (code && !url.searchParams.has("error")) {
    try {
      const supabase = await createClient();
      if (supabase) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error) destination = safeAuthNext(url.searchParams.get("next"));
      }
    } catch {
      // Never put provider error messages, tokens or the OAuth code in the redirect.
    }
  }
  // Use the request origin, never an untrusted forwarded-host or return URL.
  const response = NextResponse.redirect(new URL(destination, url.origin), 303);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
