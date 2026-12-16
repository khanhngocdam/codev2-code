import { createSignal, lazy, onCleanup, Show, Suspense } from "solid-js"
import { DOCS_URL } from "@codev/brand"
import type { IntegrationID } from "@opencode/schema/integration-id"
import { Command, createKeyed, SettingsPage, type Plugin } from "@opencode/plugin/gui"
import { BuiltinSlot, onIdle } from "@opencode/plugin/gui/builtin"
import { SkillHub } from "../codev-skillhub/contract"
import { AccountRow } from "./account-row"
import { CodevAccount } from "./contract"
import type definition from "./index"
import { createUsage, limitTitle } from "./usage"

// v1's waitForModel: how long a finished setup waits for the local server to list the new models, and how often it
// looks.
const MODELS_WAIT_MS = 15_000

const MODELS_POLL_MS = 250

// How long Connect provider waits for Settings to open when there is no connect command.
const DIALOG_SETTLE_MS = 2_000

// How long the setup dialog waits for the app's connect dialog to replace it. The command loads that dialog lazily, and
// a cold load (the first one in a dev session, or on a slow disk) takes seconds.
const CONNECT_OPEN_MS = 15_000

/**
 * Codev v1's gateway configure gate (`gateway-configure-gate.tsx`), account entry (`account-nav.tsx`) and Log
 * in/Configure command, on the GUI plugin SDK. Desktop only: signing in needs main's access to the shared auth file.
 */
const setup: Plugin.Setup<typeof definition> = (ctx) => {
  if (!ctx.desktop) return
  const account = ctx.main(CodevAccount)
  const live = ctx.use(CodevAccount)
  const skillHub = ctx.use(SkillHub)

  // The Skill Hub row shows only while the hub plugin answers, so it never offers a hub that cannot open.
  const openSkillHub = () => {
    const hub = skillHub()

    return hub.status === "active" ? () => hub.value.open() : undefined
  }

  const state = () => account.state()
  const SignInDialog = lazy(() => import("./dialog"))
  // Load the dialog while idle, so a held window never opens on a blank dialog.
  onCleanup(onIdle(() => void SignInDialog.preload()))
  const UsagePage = lazy(() => import("./usage-page"))
  // The page is small; load it while idle so Settings opens on it without a blank.
  onCleanup(onIdle(() => void UsagePage.preload()))

  // The desktop's own server. Its ref is already authenticated in this window, so the key never passes through main.
  const local = () =>
    ctx.servers
      .list()
      .map((id) => ctx.servers.get(id))
      .find((server) => server?.builtin)

  // The models the local server offers at its default location; undefined until loaded. OpenCode's free hosted models
  // are hidden in Codev2, so none means no provider is set up: v1's `provider.connected.length === 0`, as the TUI's
  // gate reads it.
  const models = () => local()?.data.location.model.list()?.length

  // Loads the model list once per server connection, so the gate below has an answer to wait for.
  createKeyed(
    () => (local()?.connected ? local() : undefined),
    (server) => void server.data.location.model.sync().catch(() => undefined),
  )

  const fail = (error: Error) =>
    ctx.toast.show({ variant: "error", title: ctx.t("error.title"), description: error.message })

  // The key becomes the provider's only credential, so a new key never piles up accounts beside the old ones.
  const storeKey = async (providerID: IntegrationID, apiKey: string, label: string) => {
    const server = local()

    if (!server) throw new Error(ctx.t("error.server"))
    const credentials = server.client.credential

    const created = await credentials.create({ integrationID: providerID, label, value: { type: "key", key: apiKey } })

    const entries = await credentials.list()

    await Promise.all(
      entries
        .filter((entry) => entry.integrationID === providerID && entry.id !== created.id)
        .map((entry) => credentials.remove({ credentialID: entry.id })),
    )
  }

  // The server loads the new provider block on its own; closing before it lists models would show the gate again for
  // the moment the list is still empty.
  const waitForModels = async () => {
    const deadline = Date.now() + MODELS_WAIT_MS

    while (Date.now() < deadline && !ctx.signal.aborted) {
      const server = local()

      server?.data.location.model.invalidate()
      await server?.data.location.model.sync().catch(() => undefined)

      if ((models() ?? 0) > 0) return
      await new Promise((resolve) => setTimeout(resolve, MODELS_POLL_MS))
    }
  }

  const configure = async (providerID: IntegrationID, apiKey: string, label: string) => {
    await storeKey(providerID, apiKey, label)
    await waitForModels()
  }

  const settle = async (ready: () => boolean, ms: number) => {
    const deadline = Date.now() + ms

    while (!ready() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 16))
  }

  // The setup dialog stays up, busy, until the app's connect dialog replaces it, and returns to its menu if that never
  // happens. The gate pauses meanwhile; once the connect dialog closes with nothing set up, the setup dialog comes back,
  // as v1's did. Without a mounted composer there is no connect command: the setup dialog closes and Settings ›
  // Providers stands in, opened before the gate resumes so the dialog does not come back over it.
  const connect = async (setup: { replaced: () => boolean; close: () => void }) => {
    hold.paused = true
    const opened = ctx.commands.run("provider.connect")

    if (opened) await settle(setup.replaced, CONNECT_OPEN_MS)

    if (!opened) {
      setup.close()
      ctx.layout.settings("providers")
      await settle(() => ctx.router.path().startsWith("/settings"), DIALOG_SETTLE_MS)
    }

    hold.paused = false
    queueMicrotask(holdWindow)

    return opened && setup.replaced()
  }

  function open(held: boolean, onClosed?: () => void) {
    return ctx.dialogs.open((dialog) => (
      <Suspense>
        <SignInDialog
          held={held}
          expired={held && state()?.expired === true}
          account={account}
          storeKey={configure}
          connect={(replaced) => connect({ replaced, close: dialog.close })}
          close={dialog.close}
          onClosed={onClosed}
        />
      </Suspense>
    ))
  }

  // v1's gate. CoDev cannot be used while no provider is set up or while the SSO session behind the gateway key is
  // expired: whenever no dialog is open then, the setup dialog opens without a way to dismiss it, so closing it
  // (Escape, a click outside) brings it back. Settings stays usable, since Connect provider can lead there; leaving it
  // with nothing set up brings the dialog back. The dialog opens outside any run, so it stays through the model step
  // once a sign-in ends the hold.
  const held = () => (state()?.expired === true || models() === 0) && !ctx.router.path().startsWith("/settings")

  const hold = { open: false, paused: false }

  const [gate, setGate] = createSignal<{ close: () => void; setup: boolean }>()

  const holdWindow = () => {
    if (hold.open || hold.paused || !held() || ctx.dialogs.active()) return
    hold.open = true
    const setup = state()?.expired !== true

    const handle = open(true, () => {
      hold.open = false
      setGate(undefined)
    })

    setGate({ close: handle.close, setup })
  }

  createKeyed(
    () => held() && !ctx.dialogs.active(),
    () => queueMicrotask(holdWindow),
  )

  // v1: setup finished elsewhere (another window, the CLI) reaches this window through the model list, and drops the
  // gate's dialog. A gate held by an expired session waits for this window's sign-in instead.
  createKeyed(
    () => {
      const current = gate()

      return current?.setup && (models() ?? 0) > 0 ? current : undefined
    },
    (current) => current.close(),
  )

  // The launch check of the stored key, once main and the local server are both up. A rejected key that the SSO
  // session replaced is stored on the server; one it could not replace opens the setup dialog. Network trouble never
  // acts.
  createKeyed(
    () => live().status === "active" && local()?.connected === true,
    () =>
      void account
        .check({ signal: ctx.signal })
        .then((result) => {
          if (ctx.signal.aborted) return

          if (result.status === "refreshed")
            return storeKey(result.providerID, result.apiKey, ctx.t("credential.label"))

          if (result.status === "rejected" && !ctx.dialogs.active()) open(false)
        })
        .catch(fail),
  )

  account.on("signIn", () => void open(false))

  const usage = createUsage({
    email: () => state()?.account?.email,
    server: local,
    read: (signal) => account.usage({ signal }),
  })

  const openUsage = () => ctx.layout.settings("usage")

  // The usage page and its command exist only while there are limits to show, as the ring does.
  createKeyed(
    () => usage.value() !== undefined,
    () => {
      ctx.add(SettingsPage, {
        id: "usage",
        group: "top",
        icon: "gauge",
        get title() {
          return ctx.t("usage.page.title")
        },
        get entries() {
          const limits = usage.value()

          return [
            { id: "usage", title: ctx.t("usage.page.title"), keywords: "limit quota rate hạn mức" },
            ...(limits?.fiveHour ? [{ id: "usage-key", title: limitTitle(ctx, "key", limits.fiveHour) }] : []),
            ...(limits?.weekly ? [{ id: "usage-team", title: limitTitle(ctx, "team", limits.weekly) }] : []),
          ]
        },
        render: () => (
          <Suspense>
            <Show when={usage.value()}>
              {(value) => <UsagePage usage={value()} stale={usage.stale()} onOpen={usage.refresh} />}
            </Show>
          </Suspense>
        ),
      })
      ctx.add(
        Command,
        (): Command => ({
          id: "usage",
          title: ctx.t("command.usage"),
          group: ctx.t("command.group"),
          run: openUsage,
        }),
      )
    },
  )

  const ring = () => {
    const value = usage.value()

    return value && { usage: value, stale: usage.stale(), onOpen: usage.refresh, onSeeAll: openUsage }
  }

  // v1's account entry at the bottom of the left sidebar. Nothing shows until main has sent its state.
  ctx.add(BuiltinSlot, {
    at: "sidebar.footer",
    render: () => (
      <Show when={state()}>
        {(current) => (
          <AccountRow
            account={current().account}
            usage={ring()}
            onSkillHub={openSkillHub()}
            settingsOpen={ctx.router.path().startsWith("/settings")}
            onSettings={() => ctx.layout.settings()}
            onSignIn={() => void open(false)}
            onHelp={() => ctx.system.openExternal(DOCS_URL)}
            onSignOut={() => void account.signOut().catch(fail)}
          />
        )}
      </Show>
    ),
  })

  ctx.add(
    Command,
    (): Command => ({
      id: "sign-in",
      title: ctx.t("command.signIn"),
      group: ctx.t("command.group"),
      run: () => void open(false),
    }),
  )
}

export default setup
