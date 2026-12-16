import { createMemo, createSignal, Index, Show } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { ProgressCircle } from "@opencode/ui/progress-circle"
import { Tooltip } from "@opencode/ui/tooltip"
import { usePlugin } from "@opencode/plugin/gui"
import type { Usage } from "./contract"
import type definition from "./index"
import { limitTitle, ringState } from "./usage"
import { createUsageRows, UsageBar } from "./usage-rows"

export type UsageRingProps = {
  readonly usage: Usage
  /** The last refresh failed, so the numbers may be old. */
  readonly stale: boolean
  /** The popover opened; asks for current numbers. */
  readonly onOpen: () => void
  /** Opens the usage page. */
  readonly onSeeAll: () => void
}

/** The ring beside the account name. It fills with the team limit, turns yellow when that runs low, and opens both limits. */
export function UsageRing(props: UsageRingProps) {
  const ctx = usePlugin<typeof definition>()
  const [open, setOpen] = createSignal(false)
  const rows = createUsageRows(() => props.usage)
  let content: HTMLDivElement | undefined

  const ring = createMemo(() => ringState(props.usage))

  const label = () => {
    const { limit, scope, percent } = ring()

    return limit ? ctx.t("usage.ring", { limit: limitTitle(ctx, scope, limit), percent }) : ctx.t("usage.none")
  }

  return (
    <Popover
      placement="top-start"
      gutter={8}
      overflowPadding={8}
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)

        if (next) props.onOpen()
      }}
    >
      <Tooltip placement="top" value={label()}>
        <Popover.Trigger
          as={IconButton}
          variant="ghost-muted"
          state={open() ? "pressed" : undefined}
          aria-label={label()}
          icon={
            <ProgressCircle
              appearance="indicator"
              size={16}
              strokeWidth={2}
              percentage={ring().percent}
              style={{
                "--progress-circle-progress": ring().warning
                  ? "var(--v2-state-fg-warning)"
                  : "var(--v2-background-bg-accent)",
              }}
            />
          }
        />
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          ref={content}
          class="z-50 flex w-[360px] max-w-[calc(100vw-16px)] flex-col gap-3 rounded-[10px] bg-v2-background-bg-layer-01 px-4 py-3.5 text-[13px] leading-[var(--line-height-compact)] shadow-[var(--v2-elevation-floating)] outline-none"
          // Keys pressed in the popover, Escape included, stay out of the session view's shortcuts.
          data-prevent-autofocus
          // Focus the popover itself, so See all shows no focus ring beside the pointer that opened it; Tab still
          // reaches it. Deferred like Kobalte's own autofocus, which runs once the content is in the document.
          onOpenAutoFocus={(event: Event) => {
            event.preventDefault()
            setTimeout(() => content?.focus({ preventScroll: true }))
          }}
        >
          <div class="flex items-center justify-between gap-3">
            <Popover.Title class="m-0 min-w-0 truncate text-[13px] font-[440] leading-[var(--line-height-compact)] text-v2-text-text-muted">
              {ctx.t("usage.title")}
            </Popover.Title>
            <button
              type="button"
              class="flex shrink-0 items-center gap-1 rounded-[4px] text-v2-text-text-base hover:text-v2-text-text-strong"
              onClick={() => {
                setOpen(false)
                props.onSeeAll()
              }}
            >
              {ctx.t("usage.seeAll")}
              <Icon name="arrow-right" size="small" class="rtl:-scale-x-100" />
            </button>
          </div>
          <Index each={rows()} fallback={<p class="m-0 text-v2-text-text-muted">{ctx.t("usage.none")}</p>}>
            {(row) => (
              <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between gap-3">
                  <span class="min-w-0 truncate font-medium text-v2-text-text-base">{row().title}</span>
                  <span class="flex shrink-0 gap-2.5 tabular-nums text-v2-text-text-muted">
                    <span>{row().resets}</span>
                    <span>{row().percent}%</span>
                  </span>
                </div>
                <UsageBar title={row().title} percent={row().percent} />
              </div>
            )}
          </Index>
          <Show when={props.stale}>
            <p class="m-0 text-v2-text-text-muted">{ctx.t("usage.stale")}</p>
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}
