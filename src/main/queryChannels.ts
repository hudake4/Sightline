import { AsyncLocalStorage } from 'node:async_hooks'
import type { DuckDBConnection } from '@duckdb/node-api'
import { SUPERSEDED_MARKER } from '../shared/queryChannel.ts'

// Cancellable queries.
//
// The app's normal connection runs one statement at a time, so a stale chart query makes every newer one wait, and
// `interrupt()` on it would also kill whatever else is running there (a profile, another dashboard chart). So a
// request that names a channel runs on a connection of its own, borrowed from a small pool for the duration of the
// request. A newer request on the same channel interrupts the older one, which affects only that connection.
//
// Inside `withChannel` every `db.run()` goes to the leased connection (found through AsyncLocalStorage, so the query
// modules need no changes). A superseded request fails with SupersededError at its next statement, or when it
// finishes, so it can never deliver a result.

export class SupersededError extends Error {
  constructor() {
    super(`${SUPERSEDED_MARKER} A newer request replaced this one`)
    this.name = 'SupersededError'
  }
}

/** Connections kept for reuse. More can be open at once; the extra ones are closed when released. */
const MAX_IDLE = 4

export class Lease {
  superseded = false
  conn: DuckDBConnection | null = null
  private pending = new Set<Promise<unknown>>()

  /** Runs one statement on the leased connection; fails with SupersededError once the lease has been replaced. */
  async exec<T>(fn: (c: DuckDBConnection) => Promise<T>): Promise<T> {
    if (this.superseded || !this.conn) throw new SupersededError()
    const p = fn(this.conn)
    this.pending.add(p)
    try {
      return await p
    } catch (e) {
      // An interrupted statement reports "INTERRUPT Error"; whatever it was, the request is moot now.
      throw this.superseded ? new SupersededError() : e
    } finally {
      this.pending.delete(p)
    }
  }

  /** Resolves once no statement of this lease is running, so the connection is safe to hand to someone else. */
  async drain(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending])
  }
}

const store = new AsyncLocalStorage<Lease>()
const active = new Map<string, Lease>()
const live = new Set<Lease>()
const idle: DuckDBConnection[] = []

/** The lease of the request being served, if it named a channel. */
export const currentLease = (): Lease | undefined => store.getStore()

/** Runs `fn` outside the current request's lease, e.g. for work worth caching that a newer request should not discard. */
export const outsideLease = <T>(fn: () => T): T => store.exit(fn)

/** Requests that have started and not yet settled, superseded ones included (for tests: must return to 0). */
export const inFlight = (): number => live.size
/** Channels with a request that has not been replaced or cancelled. */
export const activeChannels = (): number => active.size
/** Connections waiting in the pool. */
export const idleConnections = (): number => idle.length

/** Interrupts the request running on `key`, if any. Its promise rejects with SupersededError. */
export function cancelChannel(key: string): void {
  const lease = active.get(key)
  if (!lease) return
  active.delete(key)
  lease.superseded = true
  // Only the statement running on this connection is affected; with none running it does nothing.
  lease.conn?.interrupt()
}

function release(conn: DuckDBConnection): void {
  if (idle.length < MAX_IDLE) idle.push(conn)
  else conn.closeSync()
}

/**
 * Runs `fn` as the current request of channel `key`. Any request still running on `key` is interrupted first.
 * `open` makes a new connection to the same database when the pool is empty.
 */
export async function withChannel<T>(key: string, open: () => Promise<DuckDBConnection>, fn: () => Promise<T>): Promise<T> {
  cancelChannel(key)
  const lease = new Lease()
  active.set(key, lease)
  live.add(lease)
  try {
    lease.conn = idle.pop() ?? (await open())
    if (lease.superseded) throw new SupersededError()
    const result = await store.run(lease, fn)
    if (lease.superseded) throw new SupersededError()
    return result
  } finally {
    await lease.drain()
    if (active.get(key) === lease) active.delete(key)
    live.delete(lease)
    if (lease.conn) release(lease.conn)
  }
}
