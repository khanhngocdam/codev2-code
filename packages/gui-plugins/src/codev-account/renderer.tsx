import { createSignal, lazy, onCleanup, Suspense } from "solid-js"
import type { IntegrationID } from "@opencode/schema/integration-id"
import { Command, createKeyed, TitlebarItem, type Plugin } from "@opencode/plugin/gui"
import { onIdle } from "@opencode/plugin/gui/builtin"
import { CodevAccount, type SignInResult } from "./contract"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  // Signing in reads and writes the shared auth file, so it needs the desktop's main process.
  if (!ctx.desktop) return
  const account = ctx.main(CodevAccount)
  const live = ctx.use(CodevAccount)
  const state = () => account.state()
  const SignInDialog = lazy(() => import("./dialog"))
  // Load the dialog while idle, so a window held by an expired session never opens on a blank dialog.
  onCleanup(onIdle(() => void SignInDialog.preload()))

  // The desktop's own server. Its ref is already authenticated in this window, so the key never passes through main.
  const local = () =>
    ctx.servers
      .list()
      .map((id) => ctx.servers.get(id))
      .find((server) => server?.builtin)

  const fail = (error: Error) =>
    ctx.toast.show({ variant: "error", title: ctx.t("error.title"), description: error.message })

  // The key becomes the provider's only credential, so a new key never piles up accounts beside the old ones.
  const storeKey = async (providerID: IntegrationID, apiKey: string) => {
    const server = local()

    if (!server) throw new Error(ctx.t("error.server"))
    const credentials = server.client.credential

    const created = await credentials.create({
      integrationID: providerID,
      label: ctx.t("credential.label"),
      value: { type: "key", key: apiKey },
    })

    const entries = await credentials.list()

    await Promise.all(
      entries
        .filter((entry) => entry.integrationID === providerID && entry.id !== created.id)
        .map((entry) => credentials.remove({ credentialID: entry.id })),
    )
  }

  const finish = async (result: SignInResult) => {
    if (result.status === "cancelled") return

    if (result.status === "needs-key") return void open({ expired: false, needsKey: { reason: result.reason } })
    await storeKey(result.providerID, result.apiKey)
    const email = state()?.account?.email

    ctx.toast.show({
      variant: "success",
      title: ctx.t("success.title"),
      description: email ? ctx.t("success.description", { email }) : undefined,
    })
  }

  function open(input: { expired: boolean; needsKey?: { reason?: string }; onClosed?: () => void }) {
    return ctx.dialogs.open((dialog) => (
      <Suspense>
        <SignInDialog
          expired={input.expired}
          needsKey={input.needsKey}
          account={account}
          finish={finish}
          close={dialog.close}
          onClosed={input.onClosed}
        />
      </Suspense>
    ))
  }

  const signOut = async () => {
    const email = state()?.account?.email ?? ""

    const confirmed = await ctx.dialogs.confirm({
      title: ctx.t("signOut.title"),
      description: ctx.t("signOut.description", { email }),
      confirm: ctx.t("signOut"),
      danger: true,
    })

    if (confirmed) await account.signOut().catch(fail)
  }

  // An expired SSO session holds the window: the dialog reopens each time it closes (Escape, a click outside) until
  // main reports a live session, which ends this run and closes it. Each dismissal is a new key, so a new run.
  const [dismissals, setDismissals] = createSignal(0)

  createKeyed(
    () => state()?.expired === true && dismissals() + 1,
    () => void open({ expired: true, onClosed: () => queueMicrotask(() => setDismissals((count) => count + 1)) }),
  )

  // The launch check of the stored key, once main and the local server are both up. A rejected key that the SSO
  // session replaced is stored on the server; one it could not replace asks for a sign-in. Network trouble never acts.
  createKeyed(
    () => live().status === "active" && local()?.connected === true,
    () =>
      void account
        .check({ signal: ctx.signal })
        .then((result) => {
          if (ctx.signal.aborted) return

          if (result.status === "refreshed") return storeKey(result.providerID, result.apiKey)

          if (result.status === "rejected" && !ctx.dialogs.active()) open({ expired: false })
        })
        .catch(fail),
  )

  account.on("signIn", () => open({ expired: false }))

  ctx.add(TitlebarItem, (): TitlebarItem | undefined => {
    const current = state()

    if (!current) return
    const signedIn = current.account

    if (!signedIn)
      return {
        id: "account",
        label: ctx.t("signIn"),
        icon: "enter",
        busy: current.signIn.phase !== "idle",
        run: () => void open({ expired: false }),
      }

    return {
      id: "account",
      label: signedIn.displayName || signedIn.email,
      title: ctx.t("account.signedIn", { email: signedIn.email }),
      icon: "shield",
      run: () => void signOut(),
    }
  })

  ctx.add(
    Command,
    (): Command => ({
      id: "sign-in",
      title: ctx.t("command.signIn"),
      group: ctx.t("command.group"),
      run: () => void open({ expired: false }),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "sign-out",
      title: ctx.t("command.signOut"),
      group: ctx.t("command.group"),
      enabled: !!state()?.account,
      run: () => signOut(),
    }),
  )
}

export default setup
