import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { OpenCodeClient, SkillHubInstallOutcome, SkillStackCard } from "@opencode/client/promise"
import { usePlugin } from "@opencode/plugin/gui"
import { settle, type HubFailure } from "./hub-error"
import { createStackInstall, type StackResult } from "./stack-install"
import type definition from "./index"
import type { Agent } from "./index"

// v1's AGENT_ROWS: fixed order and labels, mirroring @codev/skillhub's SKILL_AGENTS without importing the Node package.
// Codev Code is shown locked; the server adds it whatever the client sends, so the lock holds against any client.
const AGENT_ROWS: readonly { agent: Agent; label: string }[] = [
  { agent: "codev", label: "Codev Code 2.0" },
  { agent: "claude", label: "Claude Code" },
  { agent: "codex", label: "Codex" },
  { agent: "opencode", label: "OpenCode" },
]

// The scope choice that is not a project directory; directories are absolute paths, so it never collides.
const GLOBAL = "global"

/** A project of the hub's server, as the scope choice lists it. */
export type ProjectChoice = { directory: string; name: string }

export type InstallProps = {
  /** The client of the server the hub calls go to; undefined while it is not connected. */
  client: () => OpenCodeClient | undefined
  /** The server's projects, for "This project". */
  projects: readonly ProjectChoice[]
  /** The project to preselect: the routed session's, else the first. */
  directory?: string
  /** The agents the last install chose. */
  agents: readonly Agent[]
  /** Remembers the agents this install chose. */
  remember: (agents: readonly Agent[]) => void
  /** Opens the Codev sign-in; undefined where the app offers none (the web). */
  signIn?: () => void
  /** Closes the dialog. */
  close: () => void
}

/** The scope and agents form both installs share, as v1's two dialogs did. */
function InstallForm(props: {
  scope: string
  agents: readonly Agent[]
  projects: readonly ProjectChoice[]
  onScope: (scope: string) => void
  onAgent: (agent: Agent, checked: boolean) => void
  prefix: "skillhub" | "skillstack"
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-2">
        <span class="text-13-medium text-v2-text-text-strong">{ctx.t(`${props.prefix}.install.scope.label`)}</span>
        <ui.Select
          label={ctx.t(`${props.prefix}.install.scope.label`)}
          placement="bottom-start"
          value={props.scope}
          onChange={(value) => props.onScope(value)}
          options={[
            ...props.projects.map((project) => ({
              value: project.directory,
              label: `${ctx.t(`${props.prefix}.install.scope.project`)}: ${project.name}`,
            })),
            { value: GLOBAL, label: ctx.t(`${props.prefix}.install.scope.global`) },
          ]}
        />
      </div>
      <div class="flex flex-col gap-2">
        <span class="text-13-medium text-v2-text-text-strong">{ctx.t(`${props.prefix}.install.agents.label`)}</span>
        <For each={AGENT_ROWS}>
          {(row) => (
            <ui.Switch
              label={row.label}
              description={row.agent === "codev" ? ctx.t(`${props.prefix}.install.agents.locked`) : undefined}
              checked={props.agents.includes(row.agent)}
              disabled={row.agent === "codev"}
              onChange={(checked) => props.onAgent(row.agent, checked)}
            />
          )}
        </For>
      </div>
    </div>
  )
}

const toggled = (agents: readonly Agent[], agent: Agent, checked: boolean) =>
  agent === "codev" ? [...agents] : [...agents.filter((item) => item !== agent), ...(checked ? [agent] : [])]

const scopeOf = (props: InstallProps) => props.directory ?? props.projects[0]?.directory ?? GLOBAL

/**
 * v1's DialogSkillInstall: installs one skill through the server's SkillHub routes, so it lands where the agent runs.
 * "This project" is resolved by the server from the directory the request is scoped to, never from a path it is sent.
 */
export function SkillInstallDialog(props: InstallProps & { skill: { id: string; name: string; version?: string } }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const [state, setState] = createStore<{
    scope: string
    agents: Agent[]
    phase: "form" | "installing" | "overwrite" | "done"
    needsAuth: boolean
    error?: string
    existingPath?: string
    outcome?: SkillHubInstallOutcome
  }>({ scope: scopeOf(props), agents: [...props.agents], phase: "form", needsAuth: false })

  const failed = (failure: HubFailure) => {
    if (failure.code === "already-installed") {
      const match = /^Already installed at (.+)\. Pass --force/.exec(failure.message)

      return setState({ phase: "overwrite", existingPath: match?.[1] ?? failure.message })
    }

    if (failure.code === "auth")
      return setState({ phase: "form", needsAuth: true, error: ctx.t("skillhub.install.error.auth") })
    const key = failure.code === "network" ? "skillhub.error.network" : "skillhub.install.error.failed"

    setState({ phase: "form", error: `${ctx.t(key)} (${failure.message})` })
  }

  const install = async (force: boolean) => {
    const client = props.client()
    const directory = state.scope === GLOBAL ? undefined : state.scope

    if (!client) return failed({ code: "network", message: ctx.t("skillhub.error.unknown") })
    props.remember([...state.agents])
    setState({ phase: "installing", needsAuth: false, error: undefined })

    const result = await settle(
      client.experimental.skillhub.skill
        .install({
          id: props.skill.id,
          location: directory ? { directory } : undefined,
          scope: directory ? "project" : "global",
          agents: [...state.agents],
          force,
        })
        .then((response) => response.data),
    )

    if (!result.ok) return failed(result.failure)
    // The server discovers skills once per location; reloading is what makes the new one visible, as v1's dispose did.
    await client.location.reload().catch(() => undefined)
    setState({ phase: "done", outcome: result.value })
    ctx.toast.show({ variant: "success", title: ctx.t("skillhub.install.success.title", { name: props.skill.name }) })
  }

  const footer = () => (
    <>
      <Show when={state.phase === "form" || state.phase === "installing"}>
        <ui.Button variant="ghost" onClick={() => props.close()}>
          {ctx.t("skillhub.install.cancel")}
        </ui.Button>
        <Show
          when={state.needsAuth && props.signIn}
          fallback={
            <ui.Button variant="contrast" busy={state.phase === "installing"} onClick={() => void install(false)}>
              {state.phase === "installing" ? ctx.t("skillhub.install.installing") : ctx.t("skillhub.install.confirm")}
            </ui.Button>
          }
        >
          {(signIn) => (
            <ui.Button variant="contrast" onClick={() => signIn()()}>
              {ctx.t("skillhub.install.signin")}
            </ui.Button>
          )}
        </Show>
      </Show>
      <Show when={state.phase === "overwrite"}>
        <ui.Button variant="ghost" onClick={() => props.close()}>
          {ctx.t("skillhub.install.cancel")}
        </ui.Button>
        <ui.Button variant="danger" onClick={() => void install(true)}>
          {ctx.t("skillhub.install.overwrite.confirm")}
        </ui.Button>
      </Show>
      <Show when={state.phase === "done"}>
        <ui.Button variant="contrast" onClick={() => props.close()}>
          {ctx.t("skillhub.install.done")}
        </ui.Button>
      </Show>
    </>
  )

  return (
    <ui.Dialog title={ctx.t("skillhub.install.title", { name: props.skill.name })} footer={footer()}>
      <div class="flex flex-col gap-5">
        <Show when={state.phase === "form" || state.phase === "installing"}>
          <InstallForm
            prefix="skillhub"
            scope={state.scope}
            agents={state.agents}
            projects={props.projects}
            onScope={(scope) => setState("scope", scope)}
            onAgent={(agent, checked) => setState("agents", toggled(state.agents, agent, checked))}
          />
          <Show when={state.error}>
            {(error) => (
              <p class="text-13-regular text-text-danger-base" role="alert">
                {error()}
              </p>
            )}
          </Show>
        </Show>
        <Show when={state.phase === "overwrite"}>
          <div class="flex flex-col gap-2">
            <span class="text-13-medium text-v2-text-text-strong">{ctx.t("skillhub.install.overwrite.title")}</span>
            <span class="break-all text-13-regular text-v2-text-text-muted">
              {ctx.t("skillhub.install.overwrite.description", { path: state.existingPath ?? "" })}
            </span>
          </div>
        </Show>
        <Show when={state.phase === "done" && state.outcome}>
          {(outcome) => (
            <div class="flex flex-col gap-2">
              <span class="text-13-medium text-v2-text-text-strong">
                {ctx.t("skillhub.install.success.title", { name: outcome().name })}
              </span>
              <For each={outcome().placements}>
                {(placement) => (
                  <code class="break-all text-12-regular text-v2-text-text-muted">
                    {placement.mode === "store" ? placement.path : `${placement.path} (${placement.mode})`}
                  </code>
                )}
              </For>
            </div>
          )}
        </Show>
      </div>
    </ui.Dialog>
  )
}

/**
 * v1's DialogStackInstall: installs a Skill Stack in two steps through the server's SkillHub routes, asking before it
 * overwrites skills already in place.
 */
export function StackInstallDialog(props: InstallProps & { stack: SkillStackCard }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const [form, setForm] = createStore<{ scope: string; agents: Agent[] }>({
    scope: scopeOf(props),
    agents: [...props.agents],
  })

  // Binds the flow to the hub's server. A request scoped to a directory is how the server knows which project
  // "project" means; global installs and stagings without one go to the server as it is.
  const call = async <T,>(run: (client: OpenCodeClient) => Promise<T>): Promise<StackResult<T>> => {
    const client = props.client()

    if (!client) return { ok: false, code: "network", message: ctx.t("skillhub.error.unknown") }

    const result = await settle(run(client))

    return result.ok ? result : { ok: false, ...result.failure }
  }

  const flow = createStackInstall({
    prepare: (target) =>
      call((client) =>
        client.experimental.skillhub.stack
          .prepare({
            slug: target.slug,
            location: target.directory ? { directory: target.directory } : undefined,
            scope: target.scope,
            agents: target.agents,
          })
          .then((response) => response.data),
      ),
    install: (input) =>
      call((client) =>
        client.experimental.skillhub.stack
          .install({
            location: input.directory ? { directory: input.directory } : undefined,
            stagingID: input.stagingID,
            mode: input.mode,
          })
          .then((response) => response.data),
      ),
    discard: async (input) => {
      await props.client()?.experimental.skillhub.stack.discard({
        stagingID: input.stagingID,
        location: input.directory ? { directory: input.directory } : undefined,
      })
    },
    // What v1's dispose did: the next request rebuilds the location with the new skills discovered.
    refresh: async () => {
      await props.client()?.location.reload()
    },
  })

  const succeeded = () => {
    const outcome = flow.state.outcome

    if (flow.state.phase !== "done" || !outcome) return
    ctx.toast.show({
      variant: "success",
      title: ctx.t("skillstack.install.success.title", {
        installed: String(outcome.installed.length),
        total: String(flow.state.prepared?.skills.length ?? outcome.installed.length),
        name: props.stack.name,
      }),
    })
  }

  const start = async () => {
    const directory = form.scope === GLOBAL ? undefined : form.scope

    props.remember([...form.agents])
    await flow.prepare({
      slug: props.stack.slug,
      scope: directory ? "project" : "global",
      agents: [...form.agents],
      directory,
    })
    succeeded()
  }

  const finish = async (mode: "skip-existing" | "overwrite") => {
    await flow.install(mode)
    succeeded()
  }

  const errorText = () => {
    const error = flow.state.error

    return error ? `${ctx.t(errorKey(error.code))} (${error.message})` : undefined
  }

  const busy = () => flow.state.phase === "preparing" || flow.state.phase === "installing"

  const footer = () => (
    <>
      <Show when={flow.state.phase === "form" || busy()}>
        <ui.Button variant="ghost" onClick={() => props.close()}>
          {ctx.t("skillstack.install.cancel")}
        </ui.Button>
        <Show
          when={flow.state.error?.code === "auth" && props.signIn}
          fallback={
            <ui.Button variant="contrast" busy={busy()} onClick={() => void start()}>
              {ctx.t("skillstack.install.confirm")}
            </ui.Button>
          }
        >
          {(signIn) => (
            <ui.Button variant="contrast" onClick={() => signIn()()}>
              {ctx.t("skillhub.install.signin")}
            </ui.Button>
          )}
        </Show>
      </Show>
      <Show when={flow.state.phase === "conflicts"}>
        <ui.Button variant="ghost" onClick={() => void flow.cancel()}>
          {ctx.t("skillstack.install.cancel")}
        </ui.Button>
        <ui.Button onClick={() => void finish("skip-existing")}>{ctx.t("skillstack.install.conflicts.skip")}</ui.Button>
        <ui.Button variant="danger" onClick={() => void finish("overwrite")}>
          {ctx.t("skillstack.install.conflicts.overwrite")}
        </ui.Button>
      </Show>
      <Show when={flow.state.phase === "done"}>
        <ui.Button variant="contrast" onClick={() => props.close()}>
          {ctx.t("skillstack.install.done")}
        </ui.Button>
      </Show>
    </>
  )

  return (
    <ui.Dialog title={ctx.t("skillstack.install.title", { name: props.stack.name })} footer={footer()}>
      <div class="flex flex-col gap-5">
        <Show when={flow.state.phase === "form" || busy()}>
          <InstallForm
            prefix="skillstack"
            scope={form.scope}
            agents={form.agents}
            projects={props.projects}
            onScope={(scope) => setForm("scope", scope)}
            onAgent={(agent, checked) => setForm("agents", toggled(form.agents, agent, checked))}
          />
          <Show when={busy()}>
            <div class="flex items-center gap-2 text-13-regular text-v2-text-text-muted">
              <ui.Loader size="small" />
              {ctx.t(
                flow.state.phase === "preparing" ? "skillstack.install.preparing" : "skillstack.install.installing",
              )}
            </div>
          </Show>
          <Show when={errorText()}>
            {(error) => (
              <p class="text-13-regular text-text-danger-base" role="alert">
                {error()}
              </p>
            )}
          </Show>
        </Show>
        <Show when={flow.state.phase === "conflicts" && flow.state.prepared}>
          {(prepared) => (
            <div class="flex flex-col gap-2">
              <span class="text-13-medium text-v2-text-text-strong">
                {ctx.t("skillstack.install.conflicts.title", { count: String(prepared().conflicts.length) })}
              </span>
              <span class="break-words text-13-regular text-v2-text-text-muted">
                {ctx.t("skillstack.install.conflicts.description", { names: prepared().conflicts.join(", ") })}
              </span>
            </div>
          )}
        </Show>
        <Show when={flow.state.phase === "done" && flow.state.outcome}>
          {(outcome) => (
            <div class="flex flex-col gap-3">
              <ResultList
                label={ctx.t("skillstack.install.result.installed")}
                items={outcome().installed.map((skill) => skill.name)}
              />
              <ResultList
                label={ctx.t("skillstack.install.result.skipped")}
                items={outcome().skipped.map((skill) => `${skill.name} (${skill.reason})`)}
              />
              <ResultList
                label={ctx.t("skillstack.install.result.failed")}
                items={outcome().failed.map((skill) => `${skill.name}: ${skill.message}`)}
                danger
              />
            </div>
          )}
        </Show>
      </div>
    </ui.Dialog>
  )
}

function ResultList(props: { label: string; items: readonly string[]; danger?: boolean }) {
  return (
    <Show when={props.items.length > 0}>
      <div class="flex flex-col gap-1">
        <span class="text-13-medium text-v2-text-text-strong">{props.label}</span>
        <For each={props.items}>
          {(item) => (
            <code
              class="break-all text-12-regular"
              classList={{ "text-text-danger-base": props.danger, "text-v2-text-text-muted": !props.danger }}
            >
              {item}
            </code>
          )}
        </For>
      </div>
    </Show>
  )
}

function errorKey(code: HubFailure["code"]) {
  if (code === "auth") return "skillstack.error.auth"

  if (code === "network") return "skillhub.error.network"

  if (code === "not-found") return "skillstack.error.notFound"

  if (code === "expired") return "skillstack.error.expired"

  return "skillstack.error.unknown"
}
