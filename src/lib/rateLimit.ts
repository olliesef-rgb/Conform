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
// The count-then-insert used to be two separate round-trips from here,
// which meant a burst of simultaneous requests could all read the same
// under-limit count and all proceed - bypassing the cap entirely. The
// check and the insert now happen atomically in a single DB function
// (check_and_record_rate_limit), serialized per user+route via an
// advisory lock, so that race is closed.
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

  const { data, error } = await supabase
    .rpc('check_and_record_rate_limit', {
      p_user_id: userId,
      p_route: route,
      p_limit: limit,
      p_window_minutes: windowMinutes,
    })
    .single()

  if (error || !data) {
    return { allowed: true, remaining: limit }
  }

  return { allowed: (data as any).allowed, remaining: (data as any).remaining }
}

export function rateLimitResponse(windowMinutes: number) {
  return {
    error: `You've hit the limit for this feature for now. Please try again in ${
      windowMinutes >= 60 ? `${Math.round(windowMinutes / 60)} hour${windowMinutes > 60 ? 's' : ''}` : `${windowMinutes} minutes`
    }.`,
  }
}
