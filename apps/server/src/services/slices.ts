/**
 * D1 allows 100 bound parameters a query, so a long `IN (...)` list goes in slices, leaving room for
 * the query's other parameters.
 */
export const IN_LIST_SLICE = 90

/** Runs `query` once per slice of `values` and joins the results, in slice order. */
export async function inSlices<Value, Row>(
  values: readonly Value[],
  query: (slice: Value[]) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = []
  for (let start = 0; start < values.length; start += IN_LIST_SLICE) {
    rows.push(...(await query(values.slice(start, start + IN_LIST_SLICE))))
  }
  return rows
}
