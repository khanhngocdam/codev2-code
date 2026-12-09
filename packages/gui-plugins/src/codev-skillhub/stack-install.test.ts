import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import type { SkillStackOutcome, SkillStackPrepared } from "@opencode/client/promise"
import { createStackInstall, type StackInstallDeps, type StackInstallTarget } from "./stack-install"

// Ported from Codev v1's stack-install-model.test.ts: the flow asks before it overwrites, frees a staging the user
// walks away from, and never reports a finished install as failed.

const target: StackInstallTarget = { slug: "data-eng", scope: "project", agents: ["codev"], directory: "/proj" }

function prepared(conflicts: string[]): SkillStackPrepared {
  return {
    stagingID: "staging_1",
    slug: "data-eng",
    name: "Data Engineering",
    skills: [
      { name: "dbt-helper", files: 1, bytes: 10, destinations: ["/proj/.claude/skills/dbt-helper"], conflict: false },
      { name: "pg-tuner", files: 2, bytes: 20, destinations: ["/proj/.claude/skills/pg-tuner"], conflict: true },
    ],
    conflicts,
    skipped: [],
    totalBytes: 30,
    expiresAt: Date.now() + 600_000,
  }
}

const outcome: SkillStackOutcome = {
  slug: "data-eng",
  mode: "skip-existing",
  installed: [{ name: "dbt-helper", dir: "/proj/.claude/skills/dbt-helper", placements: [] }],
  skipped: [{ name: "pg-tuner", reason: "already installed" }],
  failed: [],
}

type Calls = {
  install: Parameters<StackInstallDeps["install"]>[0][]
  discard: Parameters<StackInstallDeps["discard"]>[0][]
  refresh: (string | undefined)[]
}

function harness(overrides: Partial<StackInstallDeps> = {}) {
  const calls: Calls = { install: [], discard: [], refresh: [] }

  const deps: StackInstallDeps = {
    prepare: async () => ({ ok: true, value: prepared([]) }),
    install: async (input) => {
      calls.install.push(input)

      return { ok: true, value: outcome }
    },
    discard: async (input) => {
      calls.discard.push(input)
    },
    refresh: async (directory) => {
      calls.refresh.push(directory)
    },
    ...overrides,
  }

  return { calls, flow: createRoot(() => createStackInstall(deps)) }
}

describe("stack install", () => {
  test("installs straight through when nothing collides, then refreshes the location", async () => {
    const { flow, calls } = harness()

    await flow.prepare(target)
    expect(flow.state.phase).toBe("done")
    expect(calls.install).toEqual([{ stagingID: "staging_1", mode: "skip-existing", directory: "/proj" }])
    expect(calls.refresh).toEqual(["/proj"])
    expect(flow.state.outcome?.installed.map((skill) => skill.name)).toEqual(["dbt-helper"])
  })

  test("stops to ask when the server reports collisions, and installs with the chosen mode", async () => {
    const { flow, calls } = harness({ prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }) })

    await flow.prepare(target)
    expect(flow.state.phase).toBe("conflicts")
    expect(calls.install).toEqual([])
    await flow.install("overwrite")
    expect(flow.state.phase).toBe("done")
    expect(calls.install).toEqual([{ stagingID: "staging_1", mode: "overwrite", directory: "/proj" }])
  })

  test("cancelling at the conflict question discards the staging and installs nothing", async () => {
    const { flow, calls } = harness({ prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }) })

    await flow.prepare(target)
    await flow.cancel()
    expect(flow.state.phase).toBe("form")
    expect(calls.discard).toEqual([{ stagingID: "staging_1", directory: "/proj" }])
    expect(calls.install).toEqual([])
    expect(calls.refresh).toEqual([])
  })

  test("a failed prepare returns to the form with the server's code", async () => {
    const { flow } = harness({ prepare: async () => ({ ok: false, code: "auth", message: "sign in" }) })

    await flow.prepare(target)
    expect(flow.state.phase).toBe("form")
    expect(flow.state.error).toEqual({ code: "auth", message: "sign in" })
  })

  test("a failed install drops the consumed staging so a retry prepares again", async () => {
    const { flow, calls } = harness({
      prepare: async () => ({ ok: true, value: prepared(["pg-tuner"]) }),
      install: async () => ({ ok: false, code: "expired", message: "expired" }),
    })

    await flow.prepare(target)
    await flow.install("skip-existing")
    expect(flow.state.phase).toBe("form")
    expect(flow.state.prepared).toBeUndefined()
    expect(flow.state.error?.code).toBe("expired")
    expect(calls.refresh).toEqual([])
  })

  test("a refresh failure never hides a completed install", async () => {
    const { flow } = harness({
      refresh: async () => {
        throw new Error("location gone")
      },
    })

    await flow.prepare(target)
    expect(flow.state.phase).toBe("done")
  })
})
