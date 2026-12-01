import { net, shell } from "electron"
import { Global } from "@opencode/util/global"
import { MenubarItem, type Plugin } from "@opencode/plugin/gui/main"
import { CodevAccount } from "./contract"
import { createAccountController } from "./controller"

// How often a window left open checks that the SSO session is still alive.
const RECHECK_INTERVAL_MS = 60 * 60 * 1000

const setup: Plugin.MainSetup = (ctx) => {
  const log = ctx.log

  // Chromium's fetch, so system proxies, PAC files and enterprise roots apply; the gateway passes string URLs. The
  // gateway never calls `preconnect`, which Bun's type of `fetch` asks for and Node's does not.
  const fetchImpl: typeof fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) =>
      net.fetch(input instanceof URL ? input.href : input, init),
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
    submitCode: (pasted) => controller.submitCode(pasted),
    cancel: () => controller.cancel(),
    useKey: (apiKey) => controller.useKey(apiKey),
    signOut: () => controller.signOut(),
    check: () => controller.check(),
  })

  ctx.onCleanup(controller.subscribe(() => provider.changed()))
  ctx.onCleanup(() => controller.cancel())

  const recheck = () =>
    void controller.recheck().catch((error: Error) => log.write("warn", "codev session check failed", { error: error.message }))

  const timer = setInterval(recheck, RECHECK_INTERVAL_MS)

  ctx.onCleanup(() => clearInterval(timer))
  void controller
    .refreshAccount()
    .catch((error: Error) => log.write("warn", "codev account read failed", { error: error.message }))

  ctx.add(
    MenubarItem,
    (): MenubarItem => ({
      // macOS keeps account items in the app menu; Windows and Linux render no app menu, so File holds it there.
      menu: process.platform === "darwin" ? "app" : "file",
      id: "sign-in",
      label: ctx.t("menu.signIn"),
      run(window) {
        if (window) provider.emit("signIn", null, window.id)
      },
    }),
  )
}

export default setup
