import { net, shell } from "electron"
import { Global } from "@opencode/util/global"
import { MenubarItem, type Plugin } from "@opencode/plugin/gui/main"
import { CodevAccount } from "./contract"
import { createAccountController } from "./controller"

const setup: Plugin.MainSetup = (ctx) => {
  const log = ctx.log

  // Chromium's fetch, so system proxies, PAC files and enterprise roots apply; the gateway passes string URLs. The
  // gateway never calls `preconnect`, which Bun's type of `fetch` asks for and Node's does not.
  const fetchImpl: typeof fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => net.fetch(input instanceof URL ? input.href : input, init),
    { preconnect: () => undefined },
  )

  const controller = createAccountController({
    openUrl: (url) => shell.openExternal(url),
    fetchImpl,
    // The directory the CLI service the desktop runs reads its global config from.
    configDir: process.env.OPENCODE_CONFIG_DIR ?? Global.Path.config,
  })

  const provider = ctx.provide(CodevAccount, {
    state: () => controller.state(),
    signIn: () => controller.signIn(),
    complete: (model) => controller.complete(model),
    submitCode: (pasted) => controller.submitCode(pasted),
    cancel: () => controller.cancel(),
    useKey: (apiKey) => controller.useKey(apiKey),
    addProvider: (input) => controller.addProvider(input),
    signOut: () => controller.signOut(),
    check: () => controller.check(),
    usage: () => controller.usage(),
  })

  ctx.onCleanup(controller.subscribe(() => provider.changed()))
  ctx.onCleanup(() => controller.cancel())
  void controller
    .refreshAccount()
    .catch((error: Error) => log.write("warn", "codev account read failed", { error: error.message }))
  void controller
    .refreshCosts()
    .catch((error: Error) => log.write("warn", "codev model prices not updated", { error: error.message }))

  // Codev v1's "Log in/Configure": in the macOS app menu and the Windows File menu, right under Settings. Linux has no
  // Settings item in File, so the item goes at the end there.
  ctx.add(
    MenubarItem,
    (): MenubarItem => ({
      menu: process.platform === "darwin" ? "app" : "file",
      id: "sign-in",
      label: ctx.t("menu.signIn"),
      after: "settings.open",
      run(window) {
        if (window) provider.emit("signIn", null, window.id)
      },
    }),
  )
}

export default setup
