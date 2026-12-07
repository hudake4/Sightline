// Open from URL (#49), D-16a: a host name is judged by what it resolves to, not by how it is spelled.
//
// `vettedLookup` is handed to the HTTP client as its DNS `lookup`: the name is resolved here (all addresses), the connection
// is refused when ANY of them is loopback, private, link-local (incl. cloud metadata 169.254.169.254), carrier-grade NAT,
// unspecified, multicast or reserved, and otherwise the client connects to exactly the addresses that were vetted. Nothing
// is resolved a second time, so there is no window for DNS to change its answer between the check and the connection (DNS
// rebinding). Host header, TLS server name and certificate verification still use the host name of the address.
// IP literals never reach a DNS lookup; validateImportUrl (src/shared/importUrl.ts) judges those.
import { lookup as dnsLookup } from 'node:dns/promises'
import type { LookupFunction } from 'node:net'
import { isLoopbackAddress, isNonPublicAddress } from '../shared/importUrl.ts'

export interface ResolvedAddress {
  address: string
  family: number
}

/** Resolves a host name to all of its addresses. Replaceable so tests need no real DNS. */
export type ResolveHost = (host: string) => Promise<ResolvedAddress[]>

export const systemResolve: ResolveHost = (host) => dnsLookup(host, { all: true, verbatim: true })

/** `error.code` of a connection that was refused because the name resolves to a non-public address. */
export const BLOCKED_HOST_CODE = 'SIGHTLINE_BLOCKED_HOST'

export function isBlockedHostError(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === BLOCKED_HOST_CODE
}

/**
 * Resolves `host`. Throws (code BLOCKED_HOST_CODE) when any address is non-public. `allowLoopback` (the test policy, which lets a
 * loopback server stand in for a real one) excuses loopback addresses only: a name that resolves to a private network is still refused.
 */
export async function resolveVetted(host: string, resolve: ResolveHost = systemResolve, allowLoopback = false): Promise<ResolvedAddress[]> {
  const found = await resolve(host)
  if (found.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', hostname: host })
  const bad = found.find((a) => isNonPublicAddress(a.address) && !(allowLoopback && isLoopbackAddress(a.address)))
  if (bad) throw Object.assign(new Error(`${host} resolves to ${bad.address}, a non-public address`), { code: BLOCKED_HOST_CODE, hostname: host, address: bad.address })
  return found
}

/** A `lookup` for http(s).request / net.connect that only ever answers with vetted addresses. */
export function vettedLookup(resolve: ResolveHost = systemResolve, allowLoopback = false): LookupFunction {
  return (hostname, options, callback) => {
    const want = typeof options === 'number' ? options : options?.family
    const all = typeof options === 'object' && options !== null && options.all === true
    resolveVetted(hostname, resolve, allowLoopback).then(
      (found) => {
        const family = want === 'IPv4' ? 4 : want === 'IPv6' ? 6 : Number(want) || 0
        const usable = found.filter((a) => !family || a.family === family)
        if (usable.length === 0) return callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname }) as NodeJS.ErrnoException, '', 4)
        if (all) (callback as unknown as (e: null, a: ResolvedAddress[]) => void)(null, usable)
        else callback(null, usable[0].address, usable[0].family)
      },
      (e: NodeJS.ErrnoException) => callback(e, '', 4)
    )
  }
}
