// Shared helper for the two export routes that embed evidence/site-layout
// photos into a generated Word document by fetching their stored URL
// server-side (export/lots/[lotId] and export/prestarts/.../full).
//
// That URL comes straight from a database column (itp_activity_evidence /
// notice_evidence / prestarts.site_layout_url) that's set at upload time -
// normally to this project's own Supabase Storage bucket, but nothing
// stops an org member inserting an arbitrary URL there directly via the
// API, and a plain `fetch(url)` with no checks would then have the
// server reach whatever that URL points to: an internal/cloud-metadata
// address (SSRF), or a huge file with no timeout or size limit to stop it
// tying up the export function.
//
// This restricts fetches to the project's own Supabase Storage host,
// bounds how long the request can run, and bounds how many bytes are
// read even if the server lies about (or omits) Content-Length.
const ALLOWED_HOST = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host
  } catch {
    return null
  }
})()

const MAX_BYTES = 15 * 1024 * 1024 // 15MB - generous for a site photo, nowhere near enough to be a useful DoS vector
const TIMEOUT_MS = 10_000

export async function safeFetchImageBuffer(url: string): Promise<Buffer | null> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (!ALLOWED_HOST || parsed.host !== ALLOWED_HOST) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(parsed.toString(), { signal: controller.signal })
    if (!res.ok || !res.body) return null

    const declaredLength = Number(res.headers.get('content-length') ?? '0')
    if (declaredLength > MAX_BYTES) return null

    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > MAX_BYTES) {
          await reader.cancel()
          return null
        }
        chunks.push(value)
      }
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)))
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
