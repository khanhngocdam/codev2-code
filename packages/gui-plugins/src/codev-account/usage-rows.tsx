import { createMemo, type Accessor } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { usedPercent } from "@codev/gateway/usage"
import type { Usage, UsageLimit } from "./contract"
import type definition from "./index"
import { limitTitle } from "./usage"

// The limits are set and announced in US dollars, so they read the same in every language.
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  trailingZeroDisplay: "stripIfInteger",
})

const WEEK_MS = 7 * 86_400_000

/**
 * The limits the user has, as both the popover and the usage page show them. A limit the backend does not report has
 * no row.
 *
 * @param usage - The user's limits.
 */
export function createUsageRows(usage: Accessor<Usage>) {
  const ctx = usePlugin<typeof definition>()

  const resets = (limit: UsageLimit) => {
    if (!limit.resetsAt) return ""
    const at = new Date(limit.resetsAt)
    const today = at.toDateString() === new Date().toDateString()
    // A weekday names a day only within the next week. A monthly limit resets later, and then the date alone will do.
    const far = at.getTime() - Date.now() > WEEK_MS

    const time = new Intl.DateTimeFormat(
      ctx.locale.locale(),
      far
        ? { day: "numeric", month: "short" }
        : { hour: "numeric", minute: "2-digit", weekday: today ? undefined : "short" },
    ).format(at)

    return ctx.t(today ? "usage.resetsAt" : "usage.resetsOn", { time })
  }

  const row = (id: string, scope: "key" | "team", limit: UsageLimit | null) =>
    limit
      ? [
          {
            id,
            title: limitTitle(ctx, scope, limit),
            resets: resets(limit),
            percent: usedPercent(limit),
            spent: `${dollars.format(limit.spent)} / ${dollars.format(limit.limit)}`,
          },
        ]
      : []

  return createMemo(() => [
    ...row("usage-key", "key", usage().fiveHour),
    ...row("usage-team", "team", usage().weekly),
  ])
}

/** The thin bar under a limit. */
export function UsageBar(props: {
  /** The limit's name, for screen readers. */
  readonly title: string
  /** How much of it is used, from 0 to 100. */
  readonly percent: number
}) {
  return (
    <div
      role="meter"
      aria-label={props.title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={props.percent}
      class="h-1 w-full overflow-hidden rounded-full bg-v2-background-bg-layer-03"
    >
      <div class="h-full rounded-full bg-v2-background-bg-accent" style={{ width: `${props.percent}%` }} />
    </div>
  )
}
