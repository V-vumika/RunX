# AI layer

The **AI Explanation** result tab is available in the workspace and interview
mode. Generate is an explicit action: it never runs automatically or per step.
The deterministic Explain/Complexity panels and grading remain unchanged.

## Setup

Put these values in `.env.local` for development and Vercel's server environment
for deployment, then restart/redeploy:

```dotenv
GEMINI_API_KEY=your-google-ai-studio-key
GEMINI_MODEL=gemini-3.5-flash-lite
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
AI_GUEST_COOKIE_SECRET=your-random-secret-of-at-least-32-characters
```

Keep all four values server-only: never add `NEXT_PUBLIC_` prefixes. The existing
public Supabase URL and anon key are also required for verified user identity.
Apply `supabase/migrations/20261223010000_ai_explanation_usage.sql` in the same
Supabase project before enabling the feature in production. Local development can
use the in-memory fallback described below without quota credentials or migration.
Use the same cookie secret across
deployment instances; rotating it changes guest identities. Never put the admin
key in the browser client or its auth cookies.

No new SDK dependency is needed. The server uses `fetch` with Google's
[generateContent API](https://ai.google.dev/api/generate-content), sending the key
in a header, never in a URL. The default
[Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
can be overridden with a generateContent-compatible text model through
`GEMINI_MODEL`. Old `OPENAI_*`/`EXPLAIN_PROVIDER` settings are no longer read.
Missing Gemini configuration produces a fixed error; unavailable quota storage
only blocks explanations in production. Local code execution still works normally.

## Request and response

- `context.ts` creates and validates an allowlisted payload: current Python/JS
  source (up to 24,000 characters), rules-based title/complexity, and a matching
  completed run summary if one exists.
- `execution-store.ts` records the source/language belonging to a completed
  result. Editing during or after a run cannot attach its output to other code.
- The run summary contains at most 6,000 stdout characters, a bounded error
  type/message/line, a truncation flag and up to 256 source-line visits. Synthetic
  driver lines, stdin, input values, stack variables, tracebacks, identities and
  URL/share fragments are not included as extra properties. Secrets written
  inside code/output are still part of that explicitly submitted content.
- `POST /api/explain` checks origin, JSON structure and streamed body size. It
  keeps responses private/non-cacheable and returns fixed errors without
  provider exception details. It never logs submitted code, output or keys.
- `explain.ts` keeps credentials server-side, supplies program data separately
  from instructions, requests a concise plain-text summary, line highlights,
  latest-run explanation and potential edge cases, and does not execute code.
  The model is told to retain the rules classifier's complexity class.
- Provider calls have a 25-second deadline and 4,096-output-token budget. Only
  complete text candidates are accepted; thinking parts are excluded. This does
  not promise zero provider retention. The client cancels obsolete requests after edits, new runs or tab
  unmount, and has its own timeout. Explanation text is escaped React text,
  never rendered as HTML, and can be collapsed or copied.
- The endpoint remains available to guests: **3 explanations/day per browser
  identity**, or **10/day per verified signed-in user**, resetting at midnight
  UTC. `usage.ts` calls `auth.getUser()` and uses a signed HttpOnly guest cookie;
  client IDs, tiers and limits are never trusted. No IP fingerprinting is used.
  Clearing cookies or switching browsers can reset guest identity, so guest quotas
  are a soft limit, not a deployment-wide spending cap.
- Supabase stores only subject IDs, reservation IDs, day, status and timestamps.
  RLS blocks direct client access, and quota RPCs are service-role-only. Advisory
  transaction locks make reservations atomic across Vercel instances. Failures
  release their credit; abandoned reservations expire after two minutes. A credit
  already committed cannot be refunded by a late retry. Delivery can still fail
  after commit (for example a dropped browser connection).
- Active identities discard history older than seven days on reservation. Inactive
  rows remain until database maintenance removes them. A production cleanup job
  can delete old rows; no submitted code/output is ever stored in this table.
- Exhaustion returns `429`, `code: "daily_limit"`, safe usage metadata and
  `Retry-After`. A provider `429` has `code: "provider_rate_limit"` and stays a
  normal retryable error. In production, missing/broken quota storage fails closed
  with `503`. With `NODE_ENV=development` (`npm run dev`), missing configuration,
  missing quota tables/functions, or database failures fall back to process-local
  daily counters with the same 3/10 limits, UTC reset, refunds and reservation
  expiry. A temporary signing secret is generated if the guest secret is absent.
  Counters and that secret survive module reloads but reset on server restart and
  are not shared across processes. Switching from durable to local storage starts
  a separate local usage history. If Auth is unavailable locally, the fallback
  uses a guest identity. Development server logs include underlying quota errors
  with configured credentials redacted; no submitted code or output is logged.
- The limit card shows the reset time in the browser's timezone and re-enables
  Generate at reset. Guests can use the existing Google sign-in helper. Upgrade /
  Pay opens a placeholder modal only: there are no paid plans, checkout, payment
  requests or quota bypasses. Code execution, copy and collapse still work.

Google OAuth, guest-run prompting, existing PostHog events and editor keyboard
handlers are not changed. Explanations are kept only in the mounted panel's
memory and are not added to saved runs, URLs or analytics.

## Tests

`npm test` covers context/provenance, allowlisting/limits, mocked Gemini responses,
provider failures, cancellation/timeouts, verified quota identities, signed guest
cookies, failed-generation refunds and daily-limit API responses.
`supabase/tests/ai_explanation_usage.sql` verifies daily buckets, tiers, lease
expiry, idempotent settlement and client-role permissions on a disposable database.
No live API requests are made by the suite. A real generation requires your
server-side key; implementation verification does not send private code to a
real provider.
