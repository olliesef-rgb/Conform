import { createClient } from '@supabase/supabase-js'

function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

// Simple per-user sliding-window rate limit backed by a Postgres table
// (api_rate_limit_hits). Each call to a Claude-backed route logs a hit here
// first; if the user has already hit `limit` calls to this `route` within
// the last `windowMinutes`, the call is rejected with a 429 before any
// Anthropic credit is spent.
//
// This intentionally fails OPEN: if the rate-limit check itself errors
// (e.g. a transient DB issue), we let the request through rather than
// blocking real work because of a logging failure.
export async function checkRateLimit(
  userId: string,
  route: string,
  limit: number,
  windowMinutes: number
): Promise<{ allowed: boolean; remaining: number }> {
  const supabase = createServiceClient()
  const windowStart = new Date(Date.now() - windowMinutes * 60_000).toISOString()

  const { count, error } = await supabase
    .from('api_rate_limit_hits')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('route', route)
    .gte('created_at', windowStart)

  if (error) {
    return { allowed: true, remaining: limit }
  }

  const used = count ?? 0
  if (used >= limit) {
    return { allowed: false, remaining: 0 }
  }

  // Record this call. Best-effort - if the insert fails we still allowed
  // the request above, so we don't throw here either.
  await supabase.from('api_rate_limit_hits').insert({ user_id: userId, route })

  return { allowed: true, remaining: limit - used - 1 }
}

export function rateLimitResponse(windowMinutes: number) {
  return {
    error: `You've hit the limit for this feature for now. Please try again in ${
      windowMinutes >= 60 ? `${Math.round(windowMinutes / 60)} hour${windowMinutes > 60 ? 's' : ''}` : `${windowMinutes} minutes`
    }.`,
  }
}
