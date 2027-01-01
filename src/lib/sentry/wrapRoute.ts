import { NextResponse } from 'next/server'
import * as Sentry from '@sentry/nextjs'

// Wraps a Next.js route handler so any thrown error is reported to Sentry
// and the caller gets a proper JSON 500 instead of an unhandled crash.
export function withErrorReporting<Args extends any[]>(
  handler: (...args: Args) => Promise<Response>,
  errorMessage = 'Something went wrong. This has been logged for review.'
) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args)
    } catch (error) {
      Sentry.captureException(error)
      return NextResponse.json({ error: errorMessage }, { status: 500 })
    }
  }
}
