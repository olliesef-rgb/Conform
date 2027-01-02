// Supabase returns at most 1,000 rows per request by default (PostgREST's
// max-rows setting) with NO error or warning when a query matches more than
// that - the extra rows are just silently missing from `data`. For a query
// whose result can realistically grow past 1,000 rows over the life of a
// project (daily labour/plant/materials entries, org-wide ITP activities),
// that silently understates totals, completion percentages, and exports
// with nothing in the UI indicating anything was cut off.
//
// This walks a query in pages using `.range()` until a page comes back
// shorter than the page size, and concatenates every row. Use it for any
// query that isn't already bounded by a small, known-safe filter (a single
// day, a single record's children, etc).
//
// Usage: build the query exactly as you would normally, ending with
// `.range(from, to)` (supplied by this helper) instead of no range at all:
//
//   const rows = await fetchAllRows<DailyLabourRow>(({ from, to }) =>
//     supabase.from('daily_labour').select('*').eq('allocation_id', id).order('sort_order').range(from, to)
//   )
//
// Always keep an `.order(...)` in the query - without one, Postgres doesn't
// guarantee the same row ordering across separate `.range()` calls, so two
// pages could overlap or skip rows instead of forming one consistent set.
export async function fetchAllRows<T>(
  queryFn: (range: { from: number; to: number }) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = []
  let page = 0
  while (true) {
    const from = page * pageSize
    const to = from + pageSize - 1
    const { data, error } = await queryFn({ from, to })
    if (error) throw new Error(error.message)
    const rows = data ?? []
    all.push(...rows)
    if (rows.length < pageSize) break
    page += 1
  }
  return all
}
