import { fetchUsageLimits, loadAccount, silentSso, type UsageLimits } from "@codev/gateway"
import { USAGE_WARNING_PERCENT, usedPercent } from "@codev/gateway/usage"
import { createSignal } from "solid-js"

// Ends with the last work that may refresh the SSO tokens; see `withSession`.
let session: Promise<unknown> = Promise.resolve()

/**
 * Runs work that may refresh the SSO tokens one at a time. A refresh may replace the refresh token, so a second one sent
 * with the old token would end the session, and the startup key check and a usage request can meet.
 */
export function withSession<T>(run: () => Promise<T>): Promise<T> {
  const next = session.then(run)
  session = next.catch(() => undefined)
  return next
}

/** The limits as last read, which a failed request leaves alone. It is undefined until then and while signed out. */
export const [lastUsage, setLastUsage] = createSignal<UsageLimits | null>()

/**
 * The limit the line under the prompt stands for, as on the desktop app's ring: the team's (weekly), or the key's for an
 * account without one.
 */
export function shownLimit() {
  return lastUsage()?.weekly ?? lastUsage()?.fiveHour ?? undefined
}

/** What the line under the prompt says, and whether that limit runs low. Without a limit to show it is the name alone. */
export function usageLabel() {
  const limit = shownLimit()
  if (!limit) return { text: "Usage", warning: false }
  const percent = usedPercent(limit)
  return { text: `Usage ${percent}%`, warning: percent > USAGE_WARNING_PERCENT }
}

/**
 * The signed-in user's AIGW limits, as the desktop app's usage ring shows them, also kept as `lastUsage`. Throws when the
 * session or the CoDev backend does not answer.
 *
 * @param opts - The fetch to use, for tests.
 * @returns The limits, null when the backend reports none, and undefined when nobody is signed in.
 */
export async function readUsage(opts?: { fetchImpl?: typeof fetch }): Promise<UsageLimits | null | undefined> {
  const limits = loadAccount() ? await requestUsage(opts) : undefined
  setLastUsage(limits)
  return limits
}

async function requestUsage(opts?: { fetchImpl?: typeof fetch }) {
  const auth = await withSession(() => silentSso())
  if (!auth) throw new Error("No live SSO session")
  return fetchUsageLimits(auth.access_token, opts)
}

export type ReadUsage = () => ReturnType<typeof readUsage>
