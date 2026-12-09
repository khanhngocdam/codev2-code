import { createStore } from "solid-js/store"
import type {
  SkillStackAgent,
  SkillStackInstallMode,
  SkillStackOutcome,
  SkillStackPrepared,
} from "@opencode/client/promise"
import type { HubFailure } from "./hub-error"

// v1's stack-install-model: the Skill Stack install flow over the server calls it is given, so the dialog is a view and
// the transitions (prepare, stop to ask about conflicts, install, refresh) are testable without rendering or a server.
//
// Two steps rather than one, because a stack can collide with skills already on disk and the user must be asked before
// anything is overwritten; the server keeps the downloaded archive between them under a stagingID.

export type StackResult<T> = { ok: true; value: T } | ({ ok: false } & HubFailure)

export type StackInstallTarget = {
  slug: string
  scope: "project" | "global"
  agents: SkillStackAgent[]
  /** The project root when scope is "project"; the server resolves the install there. Absent for a global install. */
  directory?: string
}

export type StackInstallDeps = {
  prepare(target: StackInstallTarget): Promise<StackResult<SkillStackPrepared>>
  install(input: {
    stagingID: string
    mode: SkillStackInstallMode
    directory?: string
  }): Promise<StackResult<SkillStackOutcome>>
  discard(input: { stagingID: string; directory?: string }): Promise<void>
  /** Makes the new skills visible to a running session: the server discovers skills once per location. */
  refresh(directory?: string): Promise<void>
}

export type StackInstallPhase = "form" | "preparing" | "conflicts" | "installing" | "done"

type StackInstallState = {
  phase: StackInstallPhase
  target?: StackInstallTarget
  prepared?: SkillStackPrepared
  outcome?: SkillStackOutcome
  error?: HubFailure
}

export function createStackInstall(deps: StackInstallDeps) {
  const [state, setState] = createStore<StackInstallState>({ phase: "form" })

  const install = async (mode: SkillStackInstallMode) => {
    const prepared = state.prepared
    const target = state.target

    if (!prepared || !target) return
    setState({ phase: "installing", error: undefined })
    const result = await deps.install({ stagingID: prepared.stagingID, mode, directory: target.directory })

    if (!result.ok) {
      // The staging is consumed either way; a retry has to prepare again.
      setState({ phase: "form", prepared: undefined, error: { code: result.code, message: result.message } })

      return
    }

    await deps.refresh(target.directory).catch(() => undefined)
    setState({ phase: "done", outcome: result.value })
  }

  return {
    state,
    async prepare(target: StackInstallTarget) {
      setState({ phase: "preparing", target, prepared: undefined, outcome: undefined, error: undefined })
      const result = await deps.prepare(target)

      if (!result.ok) {
        setState({ phase: "form", error: { code: result.code, message: result.message } })

        return
      }

      setState("prepared", result.value)

      // Nothing to ask about: install straight away, skipping nothing.
      if (result.value.conflicts.length === 0) return install("skip-existing")
      setState("phase", "conflicts")
    },
    install,
    // Walking away from the conflict question frees the server's staging now instead of leaving it to the TTL. Best
    // effort: the TTL is the backstop.
    async cancel() {
      const prepared = state.prepared

      if (state.phase === "conflicts" && prepared)
        void deps.discard({ stagingID: prepared.stagingID, directory: state.target?.directory }).catch(() => undefined)
      setState({ phase: "form", prepared: undefined })
    },
  }
}

export type StackInstall = ReturnType<typeof createStackInstall>
