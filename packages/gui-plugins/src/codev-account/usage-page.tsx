import { Index, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { Usage } from "./contract"
import type definition from "./index"
import { createUsageRows, UsageBar } from "./usage-rows"

export type UsagePageProps = {
  readonly usage: Usage
  /** The last refresh failed, so the numbers may be old. */
  readonly stale: boolean
  /** The page opened; asks for current numbers. */
  readonly onOpen: () => void
}

/** Settings › Usage, where the popover's See all leads: both limits again, with the dollars behind them. */
export default function UsagePage(props: UsagePageProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const rows = createUsageRows(() => props.usage)

  onMount(() => props.onOpen())

  return (
    <ui.SettingsLayout title={ctx.t("usage.page.title")} description={ctx.t("usage.page.description")}>
      <ui.SettingsSection
        footer={
          <Show when={props.stale}>
            <p class="m-0 pt-2 text-12-regular text-v2-text-text-muted">{ctx.t("usage.stale")}</p>
          </Show>
        }
      >
        <Index each={rows()} fallback={<ui.SettingsRow title={ctx.t("usage.none")} />}>
          {(row) => (
            <ui.SettingsRow id={row().id} title={row().title} description={row().resets}>
              <div class="flex w-[200px] max-w-full flex-col gap-1.5 text-[13px] leading-[var(--line-height-compact)] tabular-nums">
                <div class="flex items-center justify-between gap-3">
                  <span class="text-v2-text-text-base">{row().spent}</span>
                  <span class="text-v2-text-text-muted">{row().percent}%</span>
                </div>
                <UsageBar title={row().title} percent={row().percent} />
              </div>
            </ui.SettingsRow>
          )}
        </Index>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
