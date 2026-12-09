import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import {
  browseHubSkills,
  browseStacks,
  describeNetworkError,
  downloadStack,
  findStack,
  getSkillDetail,
  installSkill,
  installStack,
  planStackInstall,
  readStackArchive,
  SKILL_AGENTS,
  SkillhubAuthError,
  type InstallTarget,
  type StackInstallMode,
} from "@codev/skillhub"
import { Location } from "@opencode/core/location"
import { SkillHubError, type SkillHub, type SkillStack } from "@opencode/protocol/groups/skillhub"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"

// Fork-only, ported from Codev v1: the SkillHub routes over @codev/skillhub, the same package `codev2 skill` uses, so a
// skill or stack installed from the app lands exactly where one installed from the CLI would. Hub auth is the server
// host's shared ~/.codev-hub session, which is the user's own machine for every local server.
//
// A stack installs in two steps, so the client can show what is already installed and ask before anything is
// overwritten without downloading the archive twice: prepare parks the ZIP on disk under a stagingID, install consumes
// it.

// On disk rather than in memory: a stack can run to hundreds of megabytes, and holding a few at once would let a handful
// of prepares exhaust the server.
const STAGING_DIR = path.join(Global.Path.cache, "skillhub", "stacks")

// Long enough to read a conflict list and decide; short enough that an abandoned dialog leaves no archives for the day.
const STAGING_TTL_MS = 10 * 60_000

interface Staging {
  slug: string
  file: string
  target: InstallTarget
  expiresAt: number
}

export const SkillHubHandler = HttpApiBuilder.group(Api, "server.skillhub", (handlers) =>
  Effect.sync(() => {
    // Prepared stacks waiting for their install, by stagingID; one map per server.
    const stagings = new Map<string, Staging>()

    // Claims a staging exactly once. Missing and expired look the same to the client: the archive is gone either way,
    // and the fix is the same, prepare again.
    const take = (stagingID: string) => {
      const staging = stagings.get(stagingID)

      stagings.delete(stagingID)

      if (!staging || staging.expiresAt <= Date.now()) {
        if (staging) void rm(staging.file, { force: true })
        throw new SkillHubError({ code: "expired", message: "This stack preparation has expired. Prepare it again." })
      }

      return staging
    }

    const sweep = async () => {
      const now = Date.now()
      const expired = [...stagings].filter(([, staging]) => staging.expiresAt <= now)

      expired.forEach(([id]) => stagings.delete(id))
      await Promise.all(expired.map(([, staging]) => rm(staging.file, { force: true })))
    }

    const prepare = async (slug: string, target: InstallTarget): Promise<SkillStack.Prepared> => {
      await sweep()
      // The card only lends the stack its display name; a private stack the user can see is absent from the public
      // listing but still downloads.
      const [card, zip] = await Promise.all([findStack(slug), downloadStack(slug)])
      const archive = readStackArchive(zip, slug)
      const plan = await planStackInstall(archive, target)
      const stagingID = randomUUID()
      const file = path.join(STAGING_DIR, `${stagingID}.zip`)

      await mkdir(STAGING_DIR, { recursive: true })
      await writeFile(file, zip)
      const expiresAt = Date.now() + STAGING_TTL_MS

      stagings.set(stagingID, { slug, file, target, expiresAt })
      const planned = new Map(plan.entries.map((entry) => [entry.name, entry]))

      return {
        stagingID,
        slug: archive.slug,
        name: card?.name,
        skills: archive.skills.map((skill) => ({
          name: skill.name,
          files: skill.files,
          bytes: skill.bytes,
          destinations: planned.get(skill.name)?.destinations ?? [],
          conflict: planned.get(skill.name)?.conflict ?? false,
        })),
        conflicts: plan.conflicts,
        skipped: archive.skipped,
        totalBytes: archive.totalBytes,
        expiresAt,
      }
    }

    const install = async (stagingID: string, mode: StackInstallMode): Promise<SkillStack.Outcome> => {
      const staging = take(stagingID)
      const archive = readStackArchive(await readFile(staging.file), staging.slug)
      // installStack plans against the disk as it is now, not as it was at prepare time, so a skill that appeared in
      // between is still honored by skip-existing rather than clobbered.
      const result = await installStack(archive, { target: staging.target, mode })

      await rm(staging.file, { force: true })

      return result
    }

    const discard = async (stagingID: string) => {
      const staging = take(stagingID)

      await rm(staging.file, { force: true })
    }

    return handlers
      .handle("skillhub.stack.list", (ctx) =>
        response(hub(() => browseStacks({ search: ctx.query.search, page: ctx.query.page, limit: ctx.query.limit }))),
      )
      .handle("skillhub.stack.prepare", (ctx) =>
        response(
          Effect.gen(function* () {
            const location = yield* Location.Service

            return yield* hub(() => prepare(ctx.params.slug, targetFor(ctx.payload, location.project.directory)))
          }),
        ),
      )
      .handle("skillhub.stack.install", (ctx) => response(hub(() => install(ctx.payload.stagingID, ctx.payload.mode))))
      .handle("skillhub.stack.discard", (ctx) =>
        hub(() => discard(ctx.params.stagingID)).pipe(Effect.as(HttpApiSchema.NoContent.make())),
      )
      .handle("skillhub.skill.list", (ctx) =>
        response(
          hub(() =>
            browseHubSkills({
              search: ctx.query.search,
              page: ctx.query.page,
              limit: ctx.query.limit,
              sort: ctx.query.sort,
              domain: ctx.query.domain,
            }),
          ),
        ),
      )
      .handle("skillhub.skill.get", (ctx) => response(hub(() => getSkillDetail(ctx.params.idOrName))))
      .handle("skillhub.skill.install", (ctx) =>
        response(
          Effect.gen(function* () {
            const location = yield* Location.Service

            return yield* hub(() =>
              installOne(ctx.params.id, targetFor(ctx.payload, location.project.directory), ctx.payload.force),
            )
          }),
        ),
      )
  }),
)

// One skill, by the same rules as a stack: resolved name, one real copy plus links. The package refuses an existing
// install unless forced, and that refusal reaches the client as `already-installed` so it can ask first.
async function installOne(id: string, target: InstallTarget, force: boolean): Promise<SkillHub.InstallOutcome> {
  const result = await installSkill(id, { target, force })

  return { id: result.id, name: result.name, version: result.version, dir: result.dir, placements: result.placements }
}

// "project" is the request location's project root, resolved here and never taken from the client, so an install
// cannot be pointed off-project. Codev Code is folded in whatever the client sent.
function targetFor(
  input: { scope: SkillStack.Scope; agents: readonly SkillStack.Agent[] },
  projectDirectory: string,
): InstallTarget {
  const chosen = new Set<string>([...input.agents, "codev"])
  const agents = SKILL_AGENTS.filter((agent) => chosen.has(agent))

  if (input.scope === "global") return { kind: "agents", agents, scope: "global" }

  return { kind: "agents-at", agents, root: projectDirectory }
}

function hub<A>(work: () => Promise<A>) {
  return Effect.tryPromise({ try: work, catch: toError })
}

// Normalizes @codev/skillhub failures into the wire codes the clients key off.
function toError(err: unknown): SkillHubError {
  if (err instanceof SkillHubError) return err

  if (err instanceof SkillhubAuthError) return new SkillHubError({ code: "auth", message: err.message })
  const message = err instanceof Error ? err.message : String(err)

  if (message.startsWith("Already installed at ")) return new SkillHubError({ code: "already-installed", message })

  if (message.includes("is private")) return new SkillHubError({ code: "auth", message })

  if (message.includes("not found")) return new SkillHubError({ code: "not-found", message })

  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError" || message === "fetch failed"))
    return new SkillHubError({ code: "network", message: describeNetworkError(err) })

  return new SkillHubError({ code: "unknown", message })
}
