import { lazy, onCleanup, Suspense } from "solid-js"
import type { SkillStackCard } from "@opencode/client/promise"
import { Command, type Plugin } from "@opencode/plugin/gui"
import { onIdle } from "@opencode/plugin/gui/builtin"
import { createBrowse } from "./browse"
import { SkillHub } from "./contract"
import type { ProjectChoice } from "./install"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const Hub = lazy(() => import("./hub"))
  const SkillInstallDialog = lazy(() => import("./install").then((module) => ({ default: module.SkillInstallDialog })))
  const StackInstallDialog = lazy(() => import("./install").then((module) => ({ default: module.StackInstallDialog })))

  // The hub opens from the sidebar; compile it while the app idles so it never opens blank.
  onCleanup(onIdle(() => void Hub.preload()))

  // The server the hub calls go to: the desktop's own, else the first one listed (the web app's).
  const server = () => {
    const refs = ctx.servers.list().map((id) => ctx.servers.get(id))

    return refs.find((ref) => ref?.builtin) ?? refs.find((ref) => ref?.connected)
  }

  const client = () => server()?.client

  // Kept for the plugin's lifetime, so a search survives closing the hub, as v1's survived its routes.
  const skills = createBrowse()
  const stacks = createBrowse()

  // The server's projects, read when an install opens, so "This project" lists what the server knows now.
  const projects = async (): Promise<ProjectChoice[]> => {
    const list = await client()
      ?.project.list()
      .catch(() => undefined)

    return (list ?? []).map((project) => ({
      directory: project.canonical,
      name: project.name || project.canonical.split(/[\\/]/).filter(Boolean).at(-1) || project.canonical,
    }))
  }

  const installProps = async () => {
    const list = await projects()
    const routed = ctx.sessions.current()?.directory

    return {
      client,
      projects: list,
      directory: list.find((project) => project.directory === routed)?.directory,
      agents: ctx.stores.agents.value,
      remember: (agents: readonly ("claude" | "codex" | "opencode" | "codev")[]) => ctx.stores.agents.set([...agents]),
      // The Codev sign-in lives in the desktop's account plugin; the web app has none.
      signIn: ctx.desktop ? () => void ctx.commands.run("codev-account.sign-in") : undefined,
    }
  }

  const installSkill = async (skill: { id: string; name: string; version?: string }) => {
    const props = await installProps()

    if (ctx.signal.aborted) return
    ctx.dialogs.open((dialog) => (
      <Suspense>
        <SkillInstallDialog {...props} skill={skill} close={dialog.close} />
      </Suspense>
    ))
  }

  const installStack = async (stack: SkillStackCard) => {
    const props = await installProps()

    if (ctx.signal.aborted) return
    ctx.dialogs.open((dialog) => (
      <Suspense>
        <StackInstallDialog {...props} stack={stack} close={dialog.close} />
      </Suspense>
    ))
  }

  const open = () =>
    void ctx.dialogs.open(() => (
      <Suspense>
        <Hub
          client={client}
          skills={skills}
          stacks={stacks}
          installSkill={(skill) => void installSkill(skill)}
          installStack={(stack) => void installStack(stack)}
        />
      </Suspense>
    ))

  // The Codev account footer of the sidebar lists the hub above Settings while this is provided, as in v1.
  ctx.provide(SkillHub, { open })

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: ctx.t("skillhub.title"),
      keywords: "skill hub stack install",
      run: open,
    }),
  )
}

export default setup
