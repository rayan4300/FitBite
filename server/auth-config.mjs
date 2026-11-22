export function readPublicAuthConfig(env = process.env) {
  const url = env.SUPABASE_URL?.trim()
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url?.match(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i)) return null
  // Never expose legacy service-role keys or sb_secret keys through this endpoint.
  if (!publishableKey?.startsWith('sb_publishable_')) return null
  return { url, publishableKey }
}
