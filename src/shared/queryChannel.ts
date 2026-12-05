/**
 * Cancellable queries. A caller (a chart, the drivers panel) names a "channel" and sends its requests on it. A new
 * request on a channel replaces the one still running there: the old query is interrupted in DuckDB and its promise
 * rejects with a message containing SUPERSEDED_MARKER, which callers treat as "not an error, just out of date".
 * Across Electron IPC only the message text survives, hence the marker.
 */
export const SUPERSEDED_MARKER = '[superseded]'

export function isSuperseded(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e)
  return message.includes(SUPERSEDED_MARKER)
}
