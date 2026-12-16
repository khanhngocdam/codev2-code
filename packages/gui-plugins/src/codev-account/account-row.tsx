import { Show } from "solid-js"
import { usePlugin, type IconName } from "@opencode/plugin/gui"
import type { Account } from "./contract"
import type definition from "./index"
import { UsageRing, type UsageRingProps } from "./usage-ring"

export type AccountRowProps = {
  /** The signed-in account; null while signed out. */
  readonly account: Account | null
  /** The account's usage limits; undefined while there are none to show, which hides the ring. */
  readonly usage?: UsageRingProps
  /** Opens the Skill Hub; undefined while the Skill Hub plugin is not active, which hides its row. */
  readonly onSkillHub?: () => void
  /** Settings is the open page. */
  readonly settingsOpen: boolean
  /** Opens Settings. */
  readonly onSettings: () => void
  /** Opens the setup dialog. */
  readonly onSignIn: () => void
  /** Opens the Codev docs. */
  readonly onHelp: () => void
  /** Signs out. */
  readonly onSignOut: () => void
}

/**
 * Codev v1's bottom of the sidebar (`app-sidebar.tsx`): Skill Hub and Settings rows above the account entry
 * (`account-nav.tsx`).
 * Signed out, a Log in row opens the setup dialog; signed in, the initials avatar with the name, and a menu that holds
 * the email, Help and Log out. v1 opened that menu from the avatar itself; the SDK's menu opens from its own button,
 * so it sits beside the name, after the usage ring, which v1 did not have. The rows take the look of the sidebar's own actions.
 */
export function AccountRow(props: AccountRowProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const row = (input: { icon: IconName; label: string; current?: boolean; onClick: () => void }) => (
    <button
      type="button"
      data-titlebar-tab-action
      data-state={input.current ? "pressed" : undefined}
      class="group flex h-7 w-full shrink-0 items-center gap-2 rounded-[6px] px-2 text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-faint hover:text-v2-text-text-base data-[state=pressed]:text-v2-text-text-base"
      aria-current={input.current ? "page" : undefined}
      onClick={() => input.onClick()}
    >
      <ui.Icon name={input.icon} class="shrink-0" />
      <span class="min-w-0 truncate">{input.label}</span>
    </button>
  )

  return (
    <div class="mt-2 flex w-full shrink-0 flex-col gap-1 border-t border-v2-border-border-muted pt-2">
      <Show when={props.onSkillHub}>
        {(open) => row({ icon: "grid-plus", label: ctx.t("skillHub"), onClick: open() })}
      </Show>
      {row({ icon: "settings-gear", label: ctx.t("settings"), current: props.settingsOpen, onClick: props.onSettings })}
      <Show when={props.account} fallback={row({ icon: "enter", label: ctx.t("signIn"), onClick: props.onSignIn })}>
        {(account) => (
          <div class="flex w-full items-center gap-2 ps-1">
            <span
              aria-hidden="true"
              title={account().email}
              class="flex size-8 shrink-0 items-center justify-center rounded-full bg-v2-background-bg-layer-03 text-12-medium text-v2-text-text-base"
            >
              {initials(account())}
            </span>
            <span class="min-w-0 flex-1 truncate text-13-medium text-v2-text-text-strong" title={account().email}>
              {account().displayName || account().email}
            </span>
            <Show when={props.usage}>
              {(usage) => (
                <UsageRing
                  usage={usage().usage}
                  stale={usage().stale}
                  onOpen={usage().onOpen}
                  onSeeAll={usage().onSeeAll}
                />
              )}
            </Show>
            <ui.Menu
              label={ctx.t("account")}
              placement="top-start"
              items={[
                {
                  type: "group",
                  label: account().email,
                  items: [{ label: ctx.t("help"), icon: "help", onSelect: () => props.onHelp() }],
                },
                { type: "separator" },
                { label: ctx.t("signOut"), onSelect: () => props.onSignOut() },
              ]}
            />
          </div>
        )}
      </Show>
    </div>
  )
}

// v1's initials: the first letters of the first and last words, so a family-name-first name such as "Đàm Ngọc
// Khánh" gives ĐK; one word gives its first two characters; the email's local part stands in for a missing name.
// Array.from splits by code point, so letters outside the BMP survive.
function initials(account: Account) {
  const words = (account.displayName.trim() || account.email.split("@")[0] || "").split(/\s+/).filter(Boolean)
  const first = words[0]
  const last = words[words.length - 1]

  if (first && last && words.length >= 2) return `${Array.from(first)[0]}${Array.from(last)[0]}`.toUpperCase()

  return Array.from(first ?? "?")
    .slice(0, 2)
    .join("")
    .toUpperCase()
}
