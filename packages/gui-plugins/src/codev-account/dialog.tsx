import { createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import { usePlugin, type IpcClient } from "@opencode/plugin/gui"
import type { CodevAccount, SignIn, SignInResult } from "./contract"
import type definition from "./index"

export type SignInDialogProps = {
  /** Opened by the hold on an expired SSO session: says why, and offers no way to close it. */
  readonly expired: boolean
  /** Opens on the key step, after a sign-in that ended in `needs-key`; `reason` is the gateway's refusal. */
  readonly needsKey?: { readonly reason?: string }
  /** Main's side of the sign-in. */
  readonly account: IpcClient<typeof CodevAccount.spec>
  /** Stores what a sign-in configured; lives in the window entry, so it finishes after this dialog closes. */
  readonly finish: (result: SignInResult) => Promise<void>
  /** Closes this dialog. */
  readonly close: () => void
  /** Runs once the dialog is gone, however it closed. */
  readonly onClosed?: () => void
}

const idle: SignIn = { phase: "idle" }

/** The CoDev sign-in: SSO in the browser with a paste-back fallback, or a gateway key entered by hand. */
export default function SignInDialog(props: SignInDialogProps) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [pasted, setPasted] = createSignal("")
  const [pasteError, setPasteError] = createSignal<string>()
  const [key, setKey] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [copied, setCopied] = createSignal(false)

  onCleanup(() => props.onClosed?.())

  // Main runs one sign-in for every window, so the step comes from its state, not from this dialog.
  const signIn = () => props.account.state()?.signIn ?? idle

  const url = () => {
    const current = signIn()

    return current.phase === "browser" ? current.url : undefined
  }

  const fail = (error: Error) =>
    ctx.toast.show({ variant: "error", title: ctx.t("error.title"), description: error.message })

  // A held window closes its dialog once main reports a live session, so only an optional dialog closes itself.
  const done = (result: SignInResult) =>
    props.finish(result).then(() => {
      if (result.status !== "cancelled" && !props.expired) props.close()
    })

  const startSso = () => {
    setBusy(true)
    void props.account
      .signIn()
      .then(done)
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const submitCode = (value: string) => {
    if (!value.trim()) return
    void props.account.submitCode(value.trim()).then((error) => setPasteError(error ?? undefined), fail)
  }

  const saveKey = (value: string) => {
    if (!value.trim() || busy()) return
    setBusy(true)
    void props.account
      .useKey(value.trim())
      .then(done)
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const copy = (link: string) => void ctx.system.copy(link).then(() => setCopied(true))

  const description = () => {
    if (props.needsKey)
      return props.needsKey.reason ? ctx.t("key.refused", { reason: props.needsKey.reason }) : ctx.t("key.description")

    return props.expired ? ctx.t("dialog.expired") : ctx.t("dialog.description")
  }

  const footer = () => (
    <Switch>
      <Match when={props.needsKey}>
        <ui.Button onClick={() => props.close()}>{ctx.t("common.cancel")}</ui.Button>
        <ui.Button variant="contrast" busy={busy()} disabled={!key().trim()} onClick={() => saveKey(key())}>
          {ctx.t("key.submit")}
        </ui.Button>
      </Match>
      <Match when={signIn().phase === "idle"}>
        <Show when={!props.expired}>
          <ui.Button onClick={() => props.close()}>{ctx.t("common.cancel")}</ui.Button>
        </Show>
        <ui.Button variant="contrast" icon="enter" busy={busy()} onClick={startSso}>
          {ctx.t("dialog.sso")}
        </ui.Button>
      </Match>
      <Match when={signIn().phase === "browser"}>
        <ui.Button onClick={() => void props.account.cancel().catch(fail)}>{ctx.t("common.cancel")}</ui.Button>
      </Match>
    </Switch>
  )

  return (
    <ui.Dialog
      title={props.needsKey ? ctx.t("key.title") : ctx.t("dialog.title")}
      description={description()}
      closable={!props.expired}
      footer={footer()}
    >
      <Switch>
        <Match when={props.needsKey}>
          <ui.TextInput
            type="password"
            size="large"
            autofocus
            label={ctx.t("key.label")}
            placeholder="sk-..."
            value={key()}
            onInput={setKey}
            onSubmit={saveKey}
          />
        </Match>
        <Match when={signIn().phase === "browser"}>
          <div class="flex flex-col gap-3">
            <span class="text-13-regular text-v2-text-text-muted">{ctx.t("dialog.pending")}</span>
            <Show when={url()}>
              {(link) => (
                <div class="flex flex-wrap gap-2">
                  <ui.Button icon="square-arrow-top-right" onClick={() => ctx.system.openExternal(link())}>
                    {ctx.t("dialog.open")}
                  </ui.Button>
                  <ui.Button icon="copy" onClick={() => copy(link())}>
                    {copied() ? ctx.t("dialog.copied") : ctx.t("dialog.copy")}
                  </ui.Button>
                </div>
              )}
            </Show>
            <div class="flex gap-2">
              <ui.TextInput
                class="flex-1"
                size="large"
                label={ctx.t("dialog.paste.label")}
                placeholder={ctx.t("dialog.paste.placeholder")}
                value={pasted()}
                invalid={pasteError() !== undefined}
                onInput={setPasted}
                onSubmit={submitCode}
              />
              <ui.Button disabled={!pasted().trim()} onClick={() => submitCode(pasted())}>
                {ctx.t("dialog.paste.submit")}
              </ui.Button>
            </div>
            <Show when={pasteError()}>
              {(error) => <p class="text-12-regular text-text-danger-base" role="alert">{error()}</p>}
            </Show>
          </div>
        </Match>
        <Match when={signIn().phase === "configuring"}>
          <div class="flex items-center gap-2">
            <ui.Loader size="small" />
            <span class="text-13-regular text-v2-text-text-muted">{ctx.t("dialog.configuring")}</span>
          </div>
        </Match>
      </Switch>
    </ui.Dialog>
  )
}
