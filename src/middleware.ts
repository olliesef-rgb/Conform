import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// Without this, nothing ever proactively refreshes the Supabase session
// server-side - the browser client only refreshes the access token on its
// own timer while a tab is actually open, so reopening the app after it's
// been closed/backgrounded for a while (extremely common on a phone) can
// mean the cookie holds an expired access token with no refresh triggered
// yet, forcing a re-login that shouldn't be necessary. This runs on every
// request, calls getUser() (which transparently refreshes the token via the
// refresh token if needed), and writes the refreshed cookies back onto the
// response - the standard Supabase + Next.js App Router pattern.
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: { headers: request.headers },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({ name, value, ...options })
          response = NextResponse.next({ request: { headers: request.headers } })
          response.cookies.set({ name, value, ...options })
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({ name, value: '', ...options })
          response = NextResponse.next({ request: { headers: request.headers } })
          response.cookies.set({ name, value: '', ...options })
        },
      },
    }
  )

  await supabase.auth.getUser()

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|icon-|apple-touch-icon).*)',
  ],
}
