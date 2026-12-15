import { createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import type { IntegrationID } from "@opencode/schema/integration-id"
import { usePlugin, type IpcClient } from "@opencode/plugin/gui"
import type { CodevAccount, SignInResult } from "./contract"
import type definition from "./index"

export type SignInDialogProps = {
  /** Opened by the configure gate (nothing set up, or the SSO session expired): it has no close button, and closing it
   * any other way only brings it back. */
  readonly held: boolean
  /** The gate holds because the SSO session expired: the menu says so. */
  readonly expired: boolean
  /** Main's side of the sign-in. */
  readonly account: IpcClient<typeof CodevAccount.spec>
  /** Stores a key as the provider's credential on the local server and waits until it lists models; lives in the window entry. */
  readonly storeKey: (providerID: IntegrationID, apiKey: string, label: string) => Promise<void>
  /** Opens the app's own provider connect flow; true once its dialog replaced this one. */
  readonly connect: (replaced: () => boolean) => Promise<boolean>
  /** Closes this dialog. */
  readonly close: () => void
  /** Runs once the dialog is gone, however it closed. */
  readonly onClosed?: () => void
}

type Step =
  | { readonly kind: "menu" }
  | { readonly kind: "sso" }
  | { readonly kind: "apikey"; readonly refused?: string }
  | { readonly kind: "models"; readonly models: readonly string[] }
  | { readonly kind: "custom" }
  | { readonly kind: "busy"; readonly text: string }

/**
 * The CoDev setup dialog, after Codev v1's: one dialog whose steps run the whole flow. The menu offers SSO, a custom
 * OpenAI-compatible provider and the app's own provider connect flow; SSO goes on to a gateway key typed by hand when
 * the gateway refuses one, and then to the default model.
 */
export default function SignInDialog(props: SignInDialogProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [step, setStep] = createSignal<Step>({ kind: "menu" })
  const [pasted, setPasted] = createSignal("")
  const [pasteError, setPasteError] = createSignal<string>()
  const [pasteBusy, setPasteBusy] = createSignal(false)
  const [copied, setCopied] = createSignal(false)
  const [key, setKey] = createSignal("")
  const [custom, setCustom] = createSignal({ name: "", baseUrl: "", apiKey: "" })

  const mounted = { current: true }

  onCleanup(() => {
    mounted.current = false
    props.onClosed?.()
  })

  // Main runs one sign-in for every window, so the browser step reads its state, not this dialog's.
  const browserUrl = () => {
    const current = props.account.state()?.signIn

    return current?.phase === "browser" ? current.url : undefined
  }

  const configuring = () => props.account.state()?.signIn.phase === "configuring"

  // v1: a failed step says why and closes the dialog; the gate reopens it on a fresh menu, so a failure never traps the
  // user mid-flow.
  const fail = (error: Error) => {
    ctx.toast.show({ variant: "error", title: ctx.t("error.title"), description: error.message })
    props.close()
  }

  const handle = async (result: SignInResult, model?: string) => {
    if (result.status === "cancelled") return void setStep({ kind: "menu" })

    if (result.status === "needs-key") return void setStep({ kind: "apikey", refused: result.reason })

    if (result.status === "models") return void setStep({ kind: "models", models: result.models })

    if (result.status === "no-models") return fail(new Error(ctx.t("error.noModels")))

    if (result.status === "reserved") return fail(new Error(ctx.t("custom.reserved", { id: result.providerID })))
    await props.storeKey(result.providerID, result.apiKey, result.name ?? ctx.t("credential.label"))
    ctx.toast.show({
      variant: "success",
      title: result.name ? ctx.t("custom.success", { name: result.name }) : ctx.t("success.title"),
      description: model ? ctx.t("success.description", { model }) : undefined,
    })
    props.close()
  }

  const run = (text: string, call: () => Promise<SignInResult>, model?: string) => {
    setStep({ kind: "busy", text })
    void call()
      .then((result) => handle(result, model))
      .catch(fail)
  }

  const startSso = () => {
    setStep({ kind: "sso" })
    setPasted("")
    setPasteError(undefined)
    setPasteBusy(false)
    void props.account
      .signIn()
      .then((result) => handle(result))
      .catch(fail)
  }

  const cancelSso = () => {
    void props.account.cancel().catch(() => undefined)
    setStep({ kind: "menu" })
  }

  const submitPaste = (value: string) => {
    if (!value.trim() || pasteBusy()) return
    void props.account.submitCode(value.trim()).then((error) => {
      setPasteError(error ?? undefined)

      if (error === null) setPasteBusy(true)
    }, fail)
  }

  const submitKey = (value: string) => {
    if (!value.trim()) return
    run(ctx.t("status.models"), () => props.account.useKey(value.trim()))
  }

  const submitCustom = () => {
    const input = custom()

    if (!input.name.trim() || !input.baseUrl.trim() || !input.apiKey.trim()) return
    run(ctx.t("status.models"), () =>
      props.account.addProvider({
        name: input.name.trim(),
        baseUrl: input.baseUrl.trim(),
        apiKey: input.apiKey.trim(),
      }),
    )
  }

  const choose = (model: string) =>
    run(ctx.t("status.configuring", { model }), () => props.account.complete(model), model)

  const openConnect = () => {
    setStep({ kind: "busy", text: ctx.t("status.connect") })
    void props.connect(() => !mounted.current).then((replaced) => {
      if (!replaced && mounted.current) setStep({ kind: "menu" })
    })
  }

  const copy = (link: string) =>
    void ctx.system.copy(link).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })

  const title = () => {
    const current = step()

    if (current.kind === "sso") return ctx.t("option.sso.title")

    if (current.kind === "apikey") return ctx.t("key.title")

    if (current.kind === "models") return ctx.t("model.title")

    if (current.kind === "custom") return ctx.t("option.custom.title")

    return ctx.t("dialog.title")
  }

  const description = () => {
    const current = step()

    if (current.kind === "apikey")
      return current.refused ? ctx.t("key.refused", { reason: current.refused }) : ctx.t("key.description")

    if (current.kind === "custom") return ctx.t("option.custom.description")

    if (current.kind !== "menu") return undefined

    return props.expired ? ctx.t("dialog.expired") : ctx.t("dialog.description")
  }

  const back = () => (
    <ui.Button variant="ghost" onClick={() => (step().kind === "sso" ? cancelSso() : setStep({ kind: "menu" }))}>
      {ctx.t("back")}
    </ui.Button>
  )

  const footer = () => (
    <Switch>
      <Match when={step().kind === "sso" || step().kind === "models"}>{back()}</Match>
      <Match when={step().kind === "apikey"}>
        {back()}
        <ui.Button variant="contrast" disabled={!key().trim()} onClick={() => submitKey(key())}>
          {ctx.t("submit")}
        </ui.Button>
      </Match>
      <Match when={step().kind === "custom"}>
        {back()}
        <ui.Button
          variant="contrast"
          disabled={!custom().name.trim() || !custom().baseUrl.trim() || !custom().apiKey.trim()}
          onClick={submitCustom}
        >
          {ctx.t("submit")}
        </ui.Button>
      </Match>
    </Switch>
  )

  return (
    <ui.Dialog title={title()} description={description()} closable={!props.held} footer={footer()}>
      <Switch>
        <Match when={step().kind === "menu"}>
          <div class="flex flex-col gap-2">
            <MenuOption
              title={ctx.t("option.sso.title")}
              description={ctx.t("option.sso.description")}
              onClick={startSso}
            />
            <MenuOption
              title={ctx.t("option.custom.title")}
              description={ctx.t("option.custom.description")}
              onClick={() => setStep({ kind: "custom" })}
            />
            <MenuOption
              title={ctx.t("option.connect.title")}
              description={ctx.t("option.connect.description")}
              onClick={openConnect}
            />
          </div>
        </Match>

        <Match when={step().kind === "sso"}>
          <Show when={!configuring()} fallback={<Busy text={ctx.t("status.setup")} />}>
            <div class="flex flex-col gap-3">
              <p class="text-13-regular text-v2-text-text-muted">
                {browserUrl() ? ctx.t("sso.pending") : ctx.t("sso.starting")}
              </p>
              <Show when={browserUrl()}>
                {(url) => (
                  <>
                    {/* The link itself, not only the buttons: when the browser never opened, or opened on another
                        machine, it is what the user copies across. Wrapped, since a clipped authorize URL is useless. */}
                    <p class="text-12-regular text-v2-text-text-muted break-all select-text rounded-md border border-v2-border-border-base px-3 py-2">
                      {url()}
                    </p>
                    <div class="flex gap-2">
                      <ui.Button
                        size="small"
                        icon="square-arrow-top-right"
                        onClick={() => ctx.system.openExternal(url())}
                      >
                        {ctx.t("sso.open")}
                      </ui.Button>
                      <ui.Button size="small" variant="ghost" icon="copy" onClick={() => copy(url())}>
                        {copied() ? ctx.t("sso.copied") : ctx.t("sso.copy")}
                      </ui.Button>
                    </div>
                    <div class="flex gap-2">
                      <ui.TextInput
                        class="flex-1"
                        size="large"
                        label={ctx.t("sso.paste.label")}
                        placeholder={ctx.t("sso.paste.placeholder")}
                        value={pasted()}
                        disabled={pasteBusy()}
                        invalid={pasteError() !== undefined}
                        onInput={setPasted}
                        onSubmit={submitPaste}
                      />
                      <ui.Button disabled={!pasted().trim() || pasteBusy()} onClick={() => submitPaste(pasted())}>
                        {ctx.t("submit")}
                      </ui.Button>
                    </div>
                    <Show when={pasteError()}>
                      {(error) => (
                        <p class="text-12-regular text-text-danger-base" role="alert">
                          {error()}
                        </p>
                      )}
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </Show>
        </Match>

        <Match when={step().kind === "apikey"}>
          <ui.TextInput
            type="password"
            size="large"
            autofocus
            label={ctx.t("key.label")}
            placeholder="sk-..."
            value={key()}
            onInput={setKey}
            onSubmit={submitKey}
          />
        </Match>

        <Match when={step().kind === "models"}>
          <div class="flex flex-col gap-1 overflow-y-auto max-h-[50vh]">
            <For each={modelsOf(step())}>
              {(model) => (
                <ui.Button variant="ghost" onClick={() => choose(model)}>
                  {model}
                </ui.Button>
              )}
            </For>
          </div>
        </Match>

        <Match when={step().kind === "custom"}>
          <div class="flex flex-col gap-3">
            <ui.TextInput
              size="large"
              autofocus
              label={ctx.t("custom.name")}
              placeholder={ctx.t("custom.name.placeholder")}
              value={custom().name}
              onInput={(name) => setCustom((current) => ({ ...current, name }))}
            />
            <ui.TextInput
              type="url"
              size="large"
              label={ctx.t("custom.url")}
              placeholder="https://gateway.example.com"
              value={custom().baseUrl}
              onInput={(baseUrl) => setCustom((current) => ({ ...current, baseUrl }))}
            />
            <ui.TextInput
              type="password"
              size="large"
              label={ctx.t("key.label")}
              placeholder="sk-..."
              value={custom().apiKey}
              onInput={(apiKey) => setCustom((current) => ({ ...current, apiKey }))}
              onSubmit={submitCustom}
            />
          </div>
        </Match>

        <Match when={busyText(step())}>{(text) => <Busy text={text()} />}</Match>
      </Switch>
    </ui.Dialog>
  )

  function MenuOption(option: { title: string; description: string; onClick: () => void }) {
    return (
      <button
        type="button"
        class="flex flex-col items-start gap-0.5 rounded-md border border-v2-border-border-base px-4 py-3 text-left hover:bg-v2-overlay-simple-overlay-hover"
        onClick={() => option.onClick()}
      >
        <span class="text-14-medium text-v2-text-text-strong">{option.title}</span>
        <span class="text-13-regular text-v2-text-text-muted">{option.description}</span>
      </button>
    )
  }

  function Busy(busy: { text: string }) {
    return (
      <div class="flex items-center gap-2">
        <ui.Loader size="small" />
        <span class="text-13-regular text-v2-text-text-muted">{busy.text}</span>
      </div>
    )
  }
}

function modelsOf(step: Step) {
  return step.kind === "models" ? step.models : []
}

function busyText(step: Step) {
  return step.kind === "busy" ? step.text : undefined
}
