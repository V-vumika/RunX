/** These are public project credentials; never use a service-role key here. */
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return null;
  try {
    if (!["https:", "http:"].includes(new URL(url).protocol)) return null;
    return { url, key };
  } catch {
    return null;
  }
}
