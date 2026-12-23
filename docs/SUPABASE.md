# Google sign-in and saved runs

RunX remains usable without an account. Accounts add explicit, private saves of
the editor's code, language, stdin and function inputs. Snapshots, stdout and
errors are not stored. Opening a save restores the editor; Run regenerates its
trace in the existing worker. Both the workspace and interview header expose
Sign in with Google, Sign out, Save Run and Saved Runs. Saved runs open in the
main workspace so interview starter effects cannot overwrite them.

## Setup

Use Node.js 22 or newer; the installed Supabase SDK requires it. The package
engine and CI workflow both declare this minimum.

1. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in
   `.env.local`, and in the Vercel environments where accounts should work.
   These are public project credentials, never a service-role key. Restart the
   dev server or redeploy after changing them; Next embeds public variables at
   build time. Missing configuration disables accounts without blocking Run.
2. Apply `supabase/migrations/20261223000000_saved_runs.sql` once using the
   project's Supabase SQL Editor, or your existing migration deployment process.
   It creates a fresh table or adds `inputs` to the existing RunX table. It
   preserves existing rows and installs restrictive owner policies even when
   older permissive policies exist. It revokes anonymous access and limits
   authenticated clients to SELECT/INSERT; update/delete UI is not included.
3. In Google Cloud, configure a Web application OAuth client. Its authorized
   redirect URI is the callback shown by Supabase's Google provider settings,
   typically `https://<project-ref>.supabase.co/auth/v1/callback`.
4. Enable Google in Supabase Authentication and put the Google client ID/secret
   there. They are not RunX environment variables. The required scopes are
   `openid`, `userinfo.email`, and `userinfo.profile`; no offline Google access
   or Google API tokens are requested by RunX.
5. Set the Supabase Auth Site URL to the deployed RunX origin. Add exact allowed
   redirect URLs `http://localhost:3000/auth/callback` and
   `https://<your-runx-domain>/auth/callback`. Add each preview origin separately
   if testing OAuth on previews. The browser sends only this fixed callback URL.
6. Sign in, save a titled Python/JavaScript program, visit `/app/saved`, sign out,
   and repeat using a second account. Each account should see only its own runs.

The implementation checks used the already configured public project values
without changing them. Read-only checks confirmed Google is enabled and the
existing table has `id`, `user_id`, `title`, `language`, `code`, `stdin`, and
`created_at`, but no `inputs`. Apply the migration before using Save Run. No
live migration or real Google account login was performed during implementation.

## Data flow and important lines

| File | What the important lines do, and why |
| --- | --- |
| `src/lib/supabase/config.ts` | Reads the two named `NEXT_PUBLIC_` variables directly so Next can include them in browser code. Missing or malformed URLs return `null` instead of preventing local execution. |
| `src/lib/supabase/client.ts` | `createBrowserClient<Database>` provides the browser singleton and cookie-backed PKCE/session storage. This matches the callback's server cookies. |
| `src/lib/supabase/server.ts` | `await cookies()` uses Next 16's asynchronous request API. `getAll` reads every cookie chunk; `setAll` writes exchanged/refreshed tokens. Read-only Server Components rely on the proxy for writes. A new client is created per request, never shared between users. |
| `src/proxy.ts` | `auth.getUser()` verifies/refreshes sessions before app/API requests. Cookie writes update both the incoming request and outgoing response. Earlier cookie chunks and cache headers survive additional writes. `private, no-store` prevents shared caching. The matcher excludes workers, static assets, landing pages, and the callback, which writes its own cookies. |
| `src/lib/supabase/redirect.ts` | Only `/app` and `/app/saved` can be redirect destinations. Other paths, external URLs, query strings and fragments fall back to `/app`. |
| `src/app/auth/callback/route.ts` | Reads the OAuth `code`, calls `exchangeCodeForSession`, then returns a 303 on the same request origin. Awaited cookie writes are attached by Next to the redirect. No `x-forwarded-host`, provider error description or token is copied into it. Failures redirect with one fixed error flag. |
| `src/app/app/layout.tsx` | Mounts the auth provider for workspace, interview and saved pages while leaving the landing page and existing PostHog provider unchanged. |
| `src/components/auth/AuthProvider.tsx` | Subscribes to auth changes and initially verifies the browser user with `getUser`. Google login supplies a fixed callback without the current query/hash. Sign out clears this browser's session. Pending actions are deduplicated; generic UI errors do not expose SDK errors. UI session state never authorizes database operations. |
| `src/lib/supabase/oauth-draft.ts` | Uses `sessionStorage` only for a one-time editor draft across the full-page Google redirect; source never appears in the OAuth URL. The draft is removed when consumed or when starting OAuth fails. |
| `src/components/auth/RunAccountControls.tsx` | Adds auth buttons, a titled Save Run dialog and the library link. Save explicitly selects code/language/stdin/inputs from the store. It sends no results or client owner ID. Account-keyed UI drops old save state on account changes. |
| `src/components/Workspace.tsx` | Places account/save controls in a wrapping header, retaining the existing share link and execution UI. |
| `src/components/interview/InterviewWorkspace.tsx` | Reuses the same account/save controls beside the timer; the engine and grading path stay the same. |
| `src/app/api/saved-runs/route.ts` | Both methods call `getUser` before database access. Reads add `.eq('user_id', user.id)`; inserts assign `user_id: user.id` after parsing. Caller-supplied owner IDs are ignored. POST also checks same-origin JSON. Responses cannot be cached and errors contain fixed text. |
| `src/lib/supabase/saved-runs.ts` | Rebuilds the saved payload using only approved fields. Limits title to 120 characters, source to 100 KB, stdin to 16 KB, and serialized string inputs to 32 KB. The streamed body cap includes JSON-escaping overhead. |
| `src/lib/supabase/database.types.ts` | Types the database row, inserts, summaries and restorable drafts. List summaries omit source and input contents. Regenerate/update this contract if the schema changes. |
| `src/components/saved-runs/SavedRuns.tsx` | Loads the latest 50 metadata rows, fetches full source only on Open, cancels obsolete requests, and remounts the private list when the account changes. Open restores the store and navigates to `/app`; it never executes automatically. |
| `src/app/app/saved/page.tsx` | Registers `/app/saved` under the shared auth layout. |
| `src/lib/store/execution-store.ts` | `restoreRun` pauses playback and atomically restores language/source/stdin/inputs, detects the entry point, clears the old trace and reconnects the engine. It refuses to replace an in-flight execution. Existing `code_executed` tracking stays in the Run action. |
| `supabase/migrations/20261223000000_saved_runs.sql` | Creates/adds the schema inside a transaction and indexes owner/date. SELECT uses `auth.uid() = user_id`, INSERT uses the same `WITH CHECK`, and a restrictive guard prevents older permissive policies from widening access. New payload constraints are `NOT VALID` on existing tables to preserve legacy rows while enforcing new writes. The database JSONB bound allows its whitespace overhead; the API's compact inputs limit remains 32 KB. |
| `.env.example` | Documents the public Supabase URL/anon key separately from PostHog settings. |
| `package.json`, `package-lock.json` | Add and lock the requested Supabase SSR/client dependencies. |
| `.github/workflows/build.yml` | Runs CI on Node 22 to match the Supabase SDK and declared Node minimum. |
| `src/app/api/saved-runs/route.test.ts` | Checks verified ownership, forged client IDs, private cache headers, rejected cross-site writes and fixed error messages. |
| `src/app/auth/callback/route.test.ts` | Checks code exchange, allowed redirects, cancellation, failures, and ignored forwarded hosts. |
| `src/lib/supabase/clients.test.ts` | Checks public configuration, new server clients per request, cookie chunks, refreshed request/response cookies and auth outages. |
| `src/lib/supabase/saved-runs.test.ts` | Checks data limits, Unicode, payload allowlisting, bounded body reads and rejected unsafe destinations. |
| `src/lib/supabase/oauth-draft.test.ts` | Checks one-time draft restoration and safe handling of corrupt/unavailable browser storage. |
| `src/lib/store/execution-store.test.ts` | Adds restore tests proving that code/inputs move together, playback stops, and loading a save sends no execution event. |
| `supabase/tests/saved_runs.sql` | Exercises real PostgreSQL RLS with two test identities and anonymous access, rolling back fixtures and the test policy afterwards. |
| `README.md` | Adds the optional-account setup link and updates the Node requirement. |
| `src/lib/supabase/README.md` | Replaces the old future-feature scaffold with the implemented helper map. |
| `docs/TESTING.md` | Links the new auth and SQL test instructions. |
| `docs/SUPABASE.md` | Provides setup, this file walkthrough, key-line explanations and verification limits. |

## Analytics and privacy

The existing `code_executed` and `visualizer_opened` event paths and the PostHog
allowlist remain unchanged. Auth does not call PostHog `identify`, set person
properties or send emails, IDs, titles, source, inputs or OAuth URLs to analytics.
Saving source to Supabase happens only after an explicit Save Run submission.

The API uses the user's cookie session and anon project key, so RLS still applies
inside the database. There is no service-role bypass. Source is restored as editor
text and executed only through the existing isolated worker when Run is pressed.

## Verification

- `npm test`: API authorization/ownership, body limits, redirect allowlisting,
  callback failures, cookie chunk propagation, draft consumption and atomic
  restore tests are alongside their implementation (`*.test.ts`). Existing
  PostHog privacy/event tests run in the same suite.
- `npm run lint`, `npm run build` and the TypeScript check cover the app.
- `supabase/tests/saved_runs.sql`: transaction/rollback SQL tests for own reads,
  forged-owner rejection, cross-user reads, denied updates and anonymous denial,
  including an intentionally broad older policy. Run after migration on a
  disposable local Supabase database with an admin connection:

  ```sh
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/saved_runs.sql
  ```

During implementation the SQL tests ran against isolated local PostgreSQL 16
with a small `auth.users`/`auth.uid()` fixture, for both a new table and a legacy
table lacking `inputs`. This verifies SQL/RLS behavior, not hosted Google OAuth.
The temporary server was stopped and removed afterwards.

Production HTTP checks returned 200 for the three app pages, 401 for an
unauthenticated saved-runs request, 403 for a cross-origin POST and a fixed 303
failure redirect for a callback without a code. Browser automation was
unavailable due to an expired connection, so interactive sign-in and actual
two-account saves still need a browser check after the hosted migration.
