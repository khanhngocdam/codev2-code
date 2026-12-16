import type { UsageLimit, UsageLimits } from "@codev/gateway"
import { formatSessionCost, limitPeriod, USAGE_WARNING_PERCENT, usedPercent } from "@codev/gateway/usage"
import type { Plugin } from "@opencode/plugin/tui"
import { TextAttributes, type BoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { useRoute } from "../context/route"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout } from "../ui/dialog"
import { useToast } from "../ui/toast"
import { lastUsage, readUsage, shownLimit, usageLabel, type ReadUsage } from "../util/codev-usage"
import { formatDollars, formatReset } from "../util/usage-limits"

// AIGW books an answer's cost a little after the answer ends. The desktop app waits as long.
const BOOKED_MS = 20_000

// How long after a reset to ask: the CoDev backend may repeat its last answer for 10 seconds.
const RESET_MS = 15_000

// The longest wait setTimeout takes, about 24 days. A longer one would fire at once.
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** `/usage` for Codev users: what is used of the AIGW limits on their key and team, and what this session cost. */
export function DialogCodevUsage(props: { read?: ReadUsage }) {
  const theme = useTheme().surface("dialog")
  const data = useData()
  const route = useRoute()
  // The last known numbers show at once, as on the desktop app's ring, and the request below brings them up to date.
  const [usage, setUsage] = createSignal<UsageLimits | null | undefined>(lastUsage())
  const [status, setStatus] = createSignal<"loading" | "ready" | "failed" | "signed-out">("loading")

  const load = () => {
    setStatus("loading")
    void (props.read ?? readUsage)().then(
      (value) => {
        setUsage(value)
        setStatus(value === undefined ? "signed-out" : "ready")
      },
      () => setStatus("failed"),
    )
  }
  onMount(load)

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [{ bind: "r", title: "Refresh usage", group: "Dialog", run: load }],
  }))

  const limits = () => [
    ...(usage()?.fiveHour ? [{ suffix: " limit", limit: usage()!.fiveHour! }] : []),
    ...(usage()?.weekly ? [{ suffix: " · all models", limit: usage()!.weekly! }] : []),
  ]
  const cost = () => (route.data.type === "session" ? data.session.cost(route.data.sessionID) : undefined)

  return (
    <DialogLayout
      header={<DialogHeader title="Usage" />}
      footer={{ actions: { primary: [{ title: "refresh", key: "r", onTrigger: load }] } }}
    >
      <box gap={1}>
        <Switch>
          <Match when={limits().length > 0}>
            <For each={limits()}>
              {(item) => <LimitRow title={capitalize(period(item.limit)) + item.suffix} limit={item.limit} />}
            </For>
            <Show when={status() === "failed"}>
              <text fg={theme.text.feedback.warning.base} wrapMode="word">
                Couldn't update. These are the last known numbers.
              </text>
            </Show>
          </Match>
          <Match when={status() === "loading"}>
            <text fg={theme.text.muted}>Loading…</text>
          </Match>
          <Match when={status() === "signed-out"}>
            <text fg={theme.text.muted} wrapMode="word">
              Sign in with /configure to see your usage limits.
            </text>
          </Match>
          <Match when={status() === "failed"}>
            <text fg={theme.text.muted} wrapMode="word">
              Couldn't load your usage limits. Press r to try again, or sign in again with /configure.
            </text>
          </Match>
          <Match when={true}>
            <text fg={theme.text.muted}>No usage limits are set for your account.</text>
          </Match>
        </Switch>
        <Show when={cost() !== undefined}>
          <text fg={theme.text.muted}>
            This session <span style={{ fg: theme.text.base }}>{formatSessionCost("en-US", cost()!)}</span>
          </text>
        </Show>
      </box>
    </DialogLayout>
  )
}

function LimitRow(props: { title: string; limit: UsageLimit }) {
  const theme = useTheme().surface("dialog")
  const percent = () => usedPercent(props.limit)
  // The row's own width: useTerminalDimensions() adds a resize listener per row, and past 15 Node prints a warning over
  // the screen. 5 columns stay free for " 100%".
  const [space, setSpace] = createSignal(45)
  const width = () => Math.max(10, Math.min(40, space() - 5))
  // One cell as soon as a percent is used, and every cell only once the limit is used up.
  const filled = () => (percent() === 0 ? 0 : Math.max(1, Math.floor((percent() / 100) * width())))

  return (
    <box
      onSizeChange={function (this: BoxRenderable) {
        const width = this.width
        queueMicrotask(() => setSpace(width))
      }}
    >
      <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
        {props.title}
      </text>
      <text wrapMode="none">
        <span
          style={{
            fg: percent() > USAGE_WARNING_PERCENT ? theme.text.feedback.warning.base : theme.text.feedback.info.base,
          }}
        >
          {"█".repeat(filled())}
        </span>
        <span style={{ fg: theme.text.muted }}>{"░".repeat(width() - filled())}</span>
        <span style={{ fg: theme.text.base }}> {percent()}%</span>
      </text>
      <text fg={theme.text.muted} wrapMode="word">
        {spent(props.limit)}
      </text>
    </box>
  )
}

/** How much of the limit is used, under the prompt. A click opens `/usage`. */
export function CodevUsageLink(props: { context: Plugin.Context }) {
  const [hovered, setHovered] = createSignal(false)
  const color = () => {
    if (hovered()) return props.context.theme.text.base
    if (usageLabel().warning) return props.context.theme.text.feedback.warning.base
    return props.context.theme.text.muted
  }

  return (
    <box
      flexShrink={0}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseUp={() => props.context.keymap.dispatch("usage.show")}
    >
      <text fg={color()} wrapMode="none">
        {usageLabel().text}
      </text>
    </box>
  )
}

/**
 * Keeps the limits current while the TUI is open: some time after an answer, once AIGW has booked it, and when the limit
 * under the prompt resets. After an answer it also warns, once per window, that the team limit (weekly) runs low.
 *
 * @param input - The request and the wait before it, for tests.
 */
export function useCodevUsage(input: { read?: ReadUsage; delay?: number } = {}) {
  const data = useData()
  const toast = useToast()
  const keymap = Keymap.use()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The window the user has been warned about, by its reset time.
  let warned: string | null | undefined

  const check = async () => {
    const limit = (await (input.read ?? readUsage)().catch(() => undefined))?.weekly
    if (!limit || usedPercent(limit) <= USAGE_WARNING_PERCENT || warned === limit.resetsAt) return
    warned = limit.resetsAt
    toast.show({
      title: `${usedPercent(limit)}% of your ${period(limit)} limit used`,
      message: spent(limit),
      variant: "warning",
      action: { label: "View usage", run: () => keymap.dispatch("usage.show") },
    })
  }

  onCleanup(
    data.on("session.execution.succeeded", () => {
      clearTimeout(timer)
      timer = setTimeout(() => void check(), input.delay ?? BOOKED_MS)
    }),
  )
  onCleanup(() => clearTimeout(timer))

  // A memo, so an answer that repeats a reset that has passed does not ask again.
  const resetsAt = createMemo(() => shownLimit()?.resetsAt)
  createEffect(() => {
    const at = resetsAt()
    if (!at) return
    const wait = Math.max(0, Date.parse(at) - Date.now()) + (input.delay ?? RESET_MS)
    const reset = setTimeout(
      () => void (input.read ?? readUsage)().catch(() => undefined),
      Math.min(wait, MAX_TIMEOUT_MS),
    )
    onCleanup(() => clearTimeout(reset))
  })
}

const SINGLE_PERIOD = { day: "daily", week: "weekly", month: "monthly" }

/** How long the limit runs, as AIGW sets it: "5-hour", "daily", "weekly". */
function period(limit: UsageLimit) {
  const value = limitPeriod(limit.duration)
  // A period this version cannot read still tells the limits apart.
  if (!value) return limit.duration
  if (value.count === 1 && value.unit !== "hour") return SINGLE_PERIOD[value.unit]
  return `${value.count}-${value.unit}`
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function spent(limit: UsageLimit) {
  const used = `${formatDollars(limit.spent)} of ${formatDollars(limit.limit)}`
  return limit.resetsAt ? `${used} · Resets ${formatReset(Date.parse(limit.resetsAt))}` : used
}
