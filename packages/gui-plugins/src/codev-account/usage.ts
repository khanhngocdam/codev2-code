import { createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { debounce, throttle } from "@solid-primitives/scheduled"
import { createKeyed, createLatest, type Context, type ServerRef } from "@opencode/plugin/gui"
import { limitPeriod, USAGE_WARNING_PERCENT, usedPercent } from "@codev/gateway/usage"
import type { Usage, UsageLimit } from "./contract"

// Catches spending this window cannot see: another machine, another server, another app on the same account.
const POLL_MS = 5 * 60_000

// How often the numbers move while the agent works through many steps.
const RUNNING_MS = 30_000

// After an answer, ask twice: soon, and again once a gateway that books spending in batches has booked it.
const SETTLED_MS = 3_000

const BOOKED_MS = 20_000

// How long after a reset to ask: the CoDev backend may repeat its last answer for 10 seconds.
const RESET_MS = 15_000

export type UsageModel = ReturnType<typeof createUsage>

/**
 * The signed-in user's usage limits, kept current while the app is open: on sign-in, while the agent works, after each
 * answer, when a limit resets, every few minutes, and whenever `refresh` is called. The numbers always come from AIGW,
 * which also enforces them; nothing is added up here.
 *
 * @param input - The signed-in email, the server whose sessions spend, and the request itself.
 */
export function createUsage(input: {
  readonly email: Accessor<string | undefined>
  readonly server: Accessor<ServerRef | undefined>
  readonly read: (signal: AbortSignal) => Promise<Usage | null>
}) {
  const email = createMemo(input.email)
  const [attempt, setAttempt] = createSignal(0)
  const refresh = () => void setAttempt((count) => count + 1)

  const result = createLatest(
    () => (email() ? `${attempt()} ${email()}` : undefined),
    (_key, signal) => input.read(signal),
  )

  // `latest` outlives a sign-out, so the next account must not see it.
  const value = createMemo(() => {
    const latest = result.latest

    return latest && latest.email === email() ? latest : undefined
  })

  createKeyed(email, () => {
    const timer = setInterval(refresh, POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  createKeyed(
    () => (email() ? input.server()?.data : undefined),
    (data) => {
      const running = throttle(refresh, RUNNING_MS)
      const settled = debounce(refresh, SETTLED_MS)
      const booked = debounce(refresh, BOOKED_MS)

      const finished = () => {
        running.clear()
        settled()
        booked()
      }

      onCleanup(data.on("session.step.ended", () => running()))
      onCleanup(data.on("session.execution.succeeded", finished))
      onCleanup(data.on("session.execution.failed", finished))
      onCleanup(data.on("session.execution.interrupted", finished))
    },
  )

  createKeyed(
    () => nextReset(value()),
    (at) => {
      const timer = setTimeout(refresh, Math.max(0, at - Date.now()) + RESET_MS)
      onCleanup(() => clearTimeout(timer))
    },
  )

  return {
    /** The limits; undefined until the first answer, while signed out, and when the backend reports none. */
    value,
    /** The last request failed, so `value` is older than it looks. */
    stale: () => result.error !== undefined,
    /** Asks for the numbers now. */
    refresh,
  }
}

const SINGLE_PERIOD = {
  day: "usage.period.daily",
  week: "usage.period.weekly",
  month: "usage.period.monthly",
} as const

/**
 * A limit's name, after the period AIGW gives it: "5-hour limit" or "Weekly · all models".
 *
 * @param ctx - The plugin context, for the language.
 * @param scope - Whether the limit is on the user's key or on their team membership.
 * @param limit - The limit.
 */
export function limitTitle(
  ctx: Pick<Context, "t"> & { readonly locale: Pick<Context["locale"], "locale"> },
  scope: "key" | "team",
  limit: UsageLimit,
) {
  const period = limitPeriod(limit.duration)

  const name = () => {
    // A period this version cannot read still tells the limits apart.
    if (!period) return limit.duration

    if (period.count === 1 && period.unit !== "hour") return ctx.t(SINGLE_PERIOD[period.unit])

    return ctx.t(`usage.period.${period.unit}`, { count: period.count })
  }

  const title = ctx.t(`usage.limit.${scope}`, { period: name() })

  return title.charAt(0).toLocaleUpperCase(ctx.locale.locale()) + title.slice(1)
}

/**
 * What the ring shows: how much of the team limit (weekly) is used, and whether that calls for the warning color. An
 * account without one gets its key's limit instead, so the ring never looks empty while a limit is filling up.
 *
 * @param usage - The user's limits.
 */
export function ringState(usage: Usage) {
  const limit = usage.weekly ?? usage.fiveHour
  const percent = limit ? usedPercent(limit) : 0

  return {
    limit,
    scope: usage.weekly ? ("team" as const) : ("key" as const),
    percent,
    warning: percent > USAGE_WARNING_PERCENT,
  }
}

function nextReset(usage: Usage | undefined) {
  if (!usage) return
  const times = limitsOf(usage).flatMap((limit) => (limit.resetsAt ? [Date.parse(limit.resetsAt)] : []))

  return times.length > 0 ? Math.min(...times) : undefined
}

function limitsOf(usage: Usage) {
  return [usage.fiveHour, usage.weekly].filter((limit) => limit !== null)
}
