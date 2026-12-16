import { createMemo, Show } from "solid-js"
import { SettingsPanel } from "../../../stories/mocks/gui-plugins/settings-page"
import { AccountRow } from "./account-row"
import type { Usage } from "./contract"
import UsagePage from "./usage-page"

type Args = {
  view: "sidebar" | "settings"
  fiveHourSpent: number
  weeklySpent: number
  limits: "both" | "weekly" | "none"
  keyDuration: string
  teamDuration: string
  /** Hours until the team limit resets. */
  teamResetHours: number
  stale: boolean
}

const HOUR_MS = 3_600_000

function UsageStory(args: Args) {
  const usage = createMemo(
    (): Usage => ({
      email: "khanh@example.com",
      fiveHour:
        args.limits === "both"
          ? {
              spent: args.fiveHourSpent,
              limit: 5,
              resetsAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(),
              duration: args.keyDuration,
            }
          : null,
      weekly:
        args.limits === "none"
          ? null
          : {
              spent: args.weeklySpent,
              limit: 30,
              resetsAt: new Date(Date.now() + args.teamResetHours * HOUR_MS).toISOString(),
              duration: args.teamDuration,
            },
    }),
  )

  const ignore = () => undefined

  return (
    <Show
      when={args.view === "sidebar"}
      fallback={
        <SettingsPanel>
          <UsagePage usage={usage()} stale={args.stale} onOpen={ignore} />
        </SettingsPanel>
      }
    >
      <div class="flex h-[420px] w-[260px] flex-col justify-end bg-v2-background-bg-deep p-2">
        <AccountRow
          account={{ email: "khanh@example.com", displayName: "Đàm Ngọc Khánh" }}
          usage={{ usage: usage(), stale: args.stale, onOpen: ignore, onSeeAll: ignore }}
          settingsOpen={false}
          onSettings={ignore}
          onSignIn={ignore}
          onHelp={ignore}
          onSignOut={ignore}
        />
      </div>
    </Show>
  )
}

const story = (args: Partial<Args> = {}) => ({
  args,
  render: (props: Args) => <UsageStory {...props} />,
})

export default {
  title: "App/Plugins/Codev Usage",
  id: "plugins-codev-usage",
  args: {
    view: "sidebar",
    fiveHourSpent: 1.65,
    weeklySpent: 20.4,
    limits: "both",
    keyDuration: "5h",
    teamDuration: "1w",
    teamResetHours: 80,
    stale: false,
  } satisfies Args,
  argTypes: {
    view: { control: "select", options: ["sidebar", "settings"] satisfies Args["view"][] },
    fiveHourSpent: { control: { type: "range", min: 0, max: 6, step: 0.05 } },
    weeklySpent: { control: { type: "range", min: 0, max: 35, step: 0.1 } },
    limits: { control: "select", options: ["both", "weekly", "none"] satisfies Args["limits"][] },
    keyDuration: { control: "select", options: ["1h", "4h", "5h", "1d"] },
    teamDuration: { control: "select", options: ["1d", "1w", "30d", "1mo"] },
    teamResetHours: { control: { type: "range", min: 1, max: 740, step: 1 } },
  },
  parameters: {
    docs: {
      description: {
        component: "The usage ring beside the account name, its popover, and the Settings page behind See all.",
      },
    },
  },
}

export const Sidebar = story()

export const RunningLow = story({ weeklySpent: 24 })

export const UsedUp = story({ fiveHourSpent: 5, weeklySpent: 29.9 })

export const WeeklyOnly = story({ limits: "weekly" })

export const OtherPeriods = story({ keyDuration: "4h", teamDuration: "1mo", teamResetHours: 360 })

export const NoLimits = story({ limits: "none" })

export const Stale = story({ stale: true })

export const Settings = story({ view: "settings" })
