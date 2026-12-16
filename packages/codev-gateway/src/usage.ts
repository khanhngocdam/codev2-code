import type { UsageLimit } from "./backend"

// What the desktop app and the TUI share about limits and costs, so both show the same numbers. It stays free of Node
// imports: the desktop window loads it through `@codev/gateway/usage`.

/** A limit counts as running low once more than this percent of it is used. */
export const USAGE_WARNING_PERCENT = 70

/**
 * The share of a limit that is used, in whole percent from 0 to 100. It rounds down, so 100 always means used up.
 *
 * @param limit - The limit. One of $0 lets nothing through, so it counts as used up.
 */
export function usedPercent(limit: UsageLimit) {
  if (limit.limit <= 0) return 100

  // The small addition keeps an exact share such as 8.7 of 30 from landing a hair under its whole percent.
  return Math.max(0, Math.min(100, Math.floor((limit.spent / limit.limit) * 100 + 1e-6)))
}

const UNITS = { h: "hour", d: "day", w: "week", mo: "month" } as const

/**
 * How long a limit runs before it resets, for naming it. AIGW resets 7 days on Mondays and 30 days on the first of the
 * month, so those are a week and a month.
 *
 * @param duration - The duration as AIGW writes it, such as `5h`, `1d`, `1w` or `1mo`.
 * @returns The count and its unit, or undefined for a duration this version cannot read.
 */
export function limitPeriod(duration: string) {
  if (duration === "7d") return { count: 1, unit: "week" } as const
  if (duration === "30d") return { count: 1, unit: "month" } as const
  const match = /^(\d+)(h|d|w|mo)$/.exec(duration)
  if (!match) return undefined
  return { count: Number(match[1]), unit: UNITS[match[2] as keyof typeof UNITS] }
}

/**
 * A session's cost in US dollars. One below a cent gets four decimals, because the gateway's models are cheap enough
 * that a short session would otherwise read $0.00, as if it were free.
 *
 * @param locale - The language the number is written in.
 * @param amount - The cost in dollars.
 */
export function formatSessionCost(locale: string, amount: number) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: amount < 0.01 ? 4 : 2,
  }).format(amount)
}
