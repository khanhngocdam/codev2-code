import {
  buildCustomProviderConfig,
  buildGatewayConfig,
  cacheModelLimits,
  clearSkillhubCookie,
  ensureGatewayKey,
  fetchApiKey,
  fetchCodevConfig,
  fetchModelCosts,
  fetchModels,
  fetchModelWindows,
  fetchUsageLimits,
  GATEWAY_PROVIDER,
  isKeyRefusal,
  isLoginCancelled,
  loadAccount,
  loadApiKey,
  loadAuth,
  loadGatewayUrl,
  login,
  logout,
  mergeConfigFragment,
  providerFromName,
  probeSession,
  refreshModelCosts,
  saveApiKey,
  saveCodevConfig,
  silentSso,
  type ModelCost,
} from "@codev/gateway"
import { IntegrationID } from "@opencode/schema/integration-id"
import type { AccountState, KeyCheck, SignIn, SignInResult, Usage } from "./contract"

const RETRIES = 3

// A slow or unreachable gateway never decides anything: past this cap the key counts as fine.
const KEY_CHECK_TIMEOUT_MS = 2_500

// The same for the IdP: past this cap the SSO session counts as alive.
const PROBE_TIMEOUT_MS = 2_500

const idle: SignIn = { phase: "idle" }

const cancelled: SignInResult = { status: "cancelled" }

const gatewayProvider = IntegrationID.make(GATEWAY_PROVIDER.id)

// Ids a custom provider must not take: the gateway's, and OpenCode's hosted providers the fork hides.
const RESERVED_PROVIDERS: readonly string[] = [GATEWAY_PROVIDER.id, "opencode", "opencode-go"]

const gateway = {
  buildCustomProviderConfig,
  buildGatewayConfig,
  cacheModelLimits,
  clearSkillhubCookie,
  fetchApiKey,
  fetchCodevConfig,
  fetchModelCosts,
  fetchModels,
  fetchModelWindows,
  fetchUsageLimits,
  loadAccount,
  loadApiKey,
  loadAuth,
  loadGatewayUrl,
  login,
  logout,
  mergeConfigFragment,
  probeSession,
  providerFromName,
  refreshModelCosts,
  saveApiKey,
  saveCodevConfig,
  silentSso,
}

export type ControllerDeps = {
  /** Opens the IdP's authorize page in the user's browser. */
  openUrl: (url: string) => Promise<void>
  /** Electron's `net.fetch`, so system proxies and PAC files apply. */
  fetchImpl?: typeof fetch
  /** The global config directory the local server reads, where the gateway's provider block goes. */
  configDir: string
}

export type AccountController = ReturnType<typeof createAccountController>

type Flow = {
  state: AccountState
  /** Bumped by cancel and sign-out, so a sign-in that was already running drops its result. */
  generation: number
  abort?: AbortController
  running?: Promise<SignInResult>
  submit?: (pasted: string) => string | null
  /** The gateway URL of the last sign-in, for a key the user enters after it. */
  gatewayUrl?: string
  /** A working gateway key and its models, kept until the user picks the default model. */
  pending?: {
    apiKey: string
    baseUrl: string
    manual: boolean
    models: readonly string[]
    costs: Record<string, ModelCost>
  }
  checked: boolean
  /** Ends with the last work that may refresh the SSO tokens; see `exclusive`. */
  session: Promise<unknown>
}

/**
 * Main's side of CoDev sign-in, the desktop twin of the TUI's `/configure` and the Codev v1 desktop controller. One
 * sign-in runs at a time for every window. Every write lands in the shared auth file and the global config; the window
 * stores the gateway key on the local server, which only it can reach.
 */
export function createAccountController(deps: ControllerDeps) {
  const fetchOpts = { fetchImpl: deps.fetchImpl }
  const listeners = new Set<() => void>()

  const flow: Flow = {
    state: { account: null, expired: false, signIn: idle },
    generation: 0,
    checked: false,
    session: Promise.resolve(),
  }

  const set = (next: Partial<AccountState>) => {
    flow.state = { ...flow.state, ...next }
    listeners.forEach((listener) => listener())
  }

  // Runs work that may refresh the SSO tokens one at a time. A refresh may replace the refresh token, so a second one
  // sent with the old token would end the session. Usage asks every few minutes, so it meets the launch checks.
  const exclusive = <T>(run: () => Promise<T>): Promise<T> => {
    const next = flow.session.then(run)

    flow.session = next.catch(() => undefined)

    return next
  }

  // The disk answer, hardened against a refresh token the IdP has since rejected. Only a definite rejection hides
  // the account: an IdP that cannot be reached must never sign anyone out.
  const refreshAccount = async () => {
    const account = gateway.loadAccount()

    if (!account) return set({ account: null })

    if (gateway.loadAuth()) return set({ account })

    set({ account: (await probe()) === "dead" ? null : account })
  }

  const probe = () =>
    Promise.race([
      gateway.probeSession(fetchOpts).catch(() => "unknown" as const),
      new Promise<"unknown">((resolve) => setTimeout(resolve, PROBE_TIMEOUT_MS, "unknown")),
    ])

  const withRetries = async <T>(run: () => Promise<T>) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run()
      } catch (error) {
        // A refusal is a policy answer: asking again gets the same one.
        if (attempt >= RETRIES || isKeyRefusal(error)) throw error
      }
    }
  }

  // Lists the models the key may use and keeps the key until the user picks the default one (v1's model step).
  const prepare = async (apiKey: string, baseUrl: string, manual: boolean): Promise<SignInResult> => {
    const models = await withRetries(() => gateway.fetchModels(apiKey, baseUrl, fetchOpts))

    if (models.length === 0) return { status: "no-models" }

    // Gateway-reported context windows override the static table in the provider block, and the prices give sessions
    // their cost. Neither blocks sign-in.
    const [windows, costs] = await Promise.all([
      gateway.fetchModelWindows(apiKey, baseUrl, fetchOpts),
      gateway.fetchModelCosts(apiKey, baseUrl, fetchOpts),
    ])

    gateway.cacheModelLimits(windows)
    flow.pending = { apiKey, baseUrl, manual, models, costs }

    return { status: "models", models }
  }

  const complete = (model: string): SignInResult => {
    const pending = flow.pending

    if (!pending) throw new Error("No gateway key is waiting for a model")
    // The block is keyless; the server's config watcher loads it. The key goes to the server as a credential.
    gateway.mergeConfigFragment(
      deps.configDir,
      gateway.buildGatewayConfig({
        baseUrl: pending.baseUrl,
        model,
        models: [...pending.models],
        costs: pending.costs,
      }),
    )
    // The shared auth file keeps the key for the stats push and CodevHub. Only a key entered by hand records its URL.
    gateway.saveApiKey({ apiKey: pending.apiKey, baseUrl: pending.manual ? pending.baseUrl : undefined, model })
    flow.pending = undefined

    return { status: "configured", providerID: gatewayProvider, apiKey: pending.apiKey }
  }

  const run = async (generation: number, abort: AbortController): Promise<SignInResult> => {
    const auth =
      (await exclusive(() => gateway.silentSso(fetchOpts))) ??
      (await gateway.login({
        onLog: () => undefined,
        onReady: (openBrowser, url, submit) => {
          if (generation !== flow.generation) return
          flow.submit = submit
          set({ signIn: { phase: "browser", url } })
          openBrowser()
        },
        openUrl: deps.openUrl,
        fetchImpl: deps.fetchImpl,
        signal: abort.signal,
      }))

    if (generation !== flow.generation) return cancelled
    // A live session ends the hold on every window, before the gateway calls that may still fail.
    set({ signIn: { phase: "configuring" }, expired: false })
    await refreshAccount()
    const config = await withRetries(() => gateway.fetchCodevConfig(auth.access_token, fetchOpts))

    gateway.saveCodevConfig(config)
    flow.gatewayUrl = config.gatewayUrl

    // A refusal (an email domain outside the gateway's allowlist, for example) is not retried and not fatal: a key
    // issued by hand still works, so the window asks for one and shows why.
    const minted = await withRetries(() => gateway.fetchApiKey(auth.access_token, fetchOpts)).then(
      (key) => ({ key, reason: undefined }),
      (error: Error) => {
        if (!isKeyRefusal(error)) throw error

        return { key: "", reason: error.reason }
      },
    )

    if (generation !== flow.generation) return cancelled

    if (!minted.key) return { status: "needs-key", reason: minted.reason }

    return prepare(minted.key, config.gatewayUrl, false)
  }

  const signIn = () => {
    // A second window joins the sign-in that runs instead of racing a second loopback server.
    if (flow.running) return flow.running
    const generation = ++flow.generation
    const abort = new AbortController()

    flow.abort = abort
    set({ signIn: { phase: "browser" } })

    const running = run(generation, abort)
      .catch((error: Error) => {
        if (isLoginCancelled(error) || generation !== flow.generation) return cancelled
        throw error
      })
      .finally(() => {
        if (generation !== flow.generation) return
        flow.running = undefined
        flow.abort = undefined
        flow.submit = undefined
        set({ signIn: idle })
      })

    flow.running = running

    return running
  }

  // Ends the sign-in that runs. Aborting closes login's loopback server, so a browser callback that lands later cannot
  // write a session the user backed out of.
  const stop = () => {
    flow.generation++
    flow.abort?.abort()
    flow.abort = undefined
    flow.running = undefined
    flow.submit = undefined
    flow.pending = undefined
  }

  return {
    state: () => flow.state,
    /**
     * Listens to every change of the state.
     * @returns Removes the listener.
     */
    subscribe(listener: () => void) {
      listeners.add(listener)

      return () => void listeners.delete(listener)
    },
    /** Reads the signed-in account; main calls it at startup and again on every check. */
    refreshAccount: () => exclusive(refreshAccount),
    signIn,
    complete,
    submitCode(pasted: string) {
      if (!flow.submit) return "No sign-in is waiting for a code"

      return flow.submit(pasted)
    },
    cancel() {
      stop()
      set({ signIn: idle })
    },
    async useKey(apiKey: string): Promise<SignInResult> {
      const baseUrl = flow.gatewayUrl ?? gateway.loadGatewayUrl()

      if (!baseUrl) throw new Error("Sign in with SSO first")

      return prepare(apiKey, baseUrl, true)
    },
    // v1 parity: a user-named OpenAI-compatible provider. Its block is keyless like the gateway's; the window stores
    // the key as the credential of the integration the block creates. Reserved ids would overwrite the gateway or a
    // provider the fork hides.
    async addProvider(input: { name: string; baseUrl: string; apiKey: string }): Promise<SignInResult> {
      const provider = gateway.providerFromName(input.name)

      if (RESERVED_PROVIDERS.includes(provider.id)) return { status: "reserved", providerID: provider.id }
      const models = await withRetries(() => gateway.fetchModels(input.apiKey, input.baseUrl, fetchOpts))

      if (models.length === 0) return { status: "no-models" }
      gateway.mergeConfigFragment(
        deps.configDir,
        gateway.buildCustomProviderConfig({
          providerID: provider.id,
          name: provider.name,
          baseUrl: input.baseUrl,
          models,
        }),
      )

      return {
        status: "configured",
        providerID: IntegrationID.make(provider.id),
        apiKey: input.apiKey,
        name: provider.name,
      }
    },
    // The desktop face of `codevhub logout`, as in Codev v1: the SSO block leaves the shared auth file, the IdP's tokens
    // are revoked best-effort and the next sign-in asks for credentials again. Unlike v1, which held the window only at
    // the next launch, an SSO-issued key holds it at once: it needs a live session, so CoDev waits for a new sign-in. A
    // key entered by hand has no session behind it and keeps working.
    async signOut() {
      stop()
      await gateway.logout(fetchOpts)
      gateway.clearSkillhubCookie()
      const creds = gateway.loadApiKey()

      set({ account: null, signIn: idle, expired: !!creds?.apiKey && !creds.baseUrl })
    },
    // The stored gateway key, once per launch: a rejected key is replaced silently while the SSO session allows it,
    // and a dead session (the IdP rejected its refresh token) holds every window until the user signs in again. Later
    // calls answer `ok`, so the one window that asked first stores a refreshed key.
    async check(): Promise<KeyCheck> {
      if (flow.checked) return { status: "ok" }
      flow.checked = true

      const result = await exclusive(async () => {
        const checked = await ensureGatewayKey({ fetchImpl: deps.fetchImpl, timeoutMs: KEY_CHECK_TIMEOUT_MS })

        await refreshAccount()

        return checked
      })

      if (result.status === "refreshed")
        return { status: "refreshed", providerID: gatewayProvider, apiKey: result.apiKey }

      if (result.status === "ok" || result.reason === "no-key") return { status: "ok" }

      if (result.reason === "rejected") return { status: "rejected" }
      set({ expired: true })

      return { status: "ok" }
    },
    /** Writes the gateway's current prices into the provider block; main calls it at startup. */
    refreshCosts: () => gateway.refreshModelCosts(deps.configDir, fetchOpts),
    async usage(): Promise<Usage | null> {
      const auth = await exclusive(() => gateway.silentSso(fetchOpts))

      // Signed out, or the IdP could not be reached; the window keeps the numbers it has.
      if (!auth) throw new Error("No SSO session")
      const limits = await gateway.fetchUsageLimits(auth.access_token, fetchOpts)

      return limits && { email: auth.user.email, ...limits }
    },
  }
}
