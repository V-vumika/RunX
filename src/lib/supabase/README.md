# Supabase

Google OAuth and private saved runs use `@supabase/ssr` and
`@supabase/supabase-js`. There is no service-role client or ORM.

- `client.ts`: cookie-backed browser client, including the OAuth PKCE verifier.
- `server.ts`: request-scoped server/Route Handler client using async `cookies()`.
- `config.ts`: optional public project URL and anon key.
- `database.types.ts`: types matching the saved-runs migration.
- `saved-runs.ts`: allowlisted payload validation and a bounded JSON reader.
- `redirect.ts`: fixed OAuth return-path allowlist.
- `oauth-draft.ts`: one-time, tab-local editor restoration across Google redirects.

See [setup, data flow and key-line walkthrough](../../../docs/SUPABASE.md).
