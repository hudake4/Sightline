// The passwords of database connections (#64), for this run of the app and nothing longer.
//
// A password lives in this map, in the main process, from the moment a connection succeeds until the app closes. It is never
// written to disk (not to a workspace, not to the autosaved session, not to a log), never sent back to the window, and never
// part of an error message. Refresh and "read this table again" use it, so the user is asked once per session and connection;
// a workspace that is opened later asks again.
//
// Why not the OS keychain (Electron `safeStorage`): not storing a secret is the one way to be sure it cannot leak. If persisting
// passwords is wanted later, this module is the only place that has to change: `passwordFor` would look in the encrypted store
// when the map has nothing.
const passwords = new Map<string, string>()

/** Remembers the password of a connection (`connectionKey`, shared/database.ts) for the rest of this session. */
export function rememberPassword(key: string, password: string): void {
  passwords.set(key, password)
}

export function passwordFor(key: string): string | undefined {
  return passwords.get(key)
}

export const hasPassword = (key: string): boolean => passwords.has(key)

/** Forgets one connection's password (a rejected password must not be tried again), or all of them. */
export function forgetPassword(key?: string): void {
  if (key === undefined) passwords.clear()
  else passwords.delete(key)
}
