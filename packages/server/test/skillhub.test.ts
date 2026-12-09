import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

// Fork-only: the SkillHub routes ported from Codev v1 answer under /api/experimental/skillhub. Discarding a staging is
// the one route that never reaches the hub, so it proves the group, its location middleware and the handler's error
// mapping without network: a staging that was never prepared, or whose TTL ran out, is `expired` to the client, which
// then prepares the stack again.
it.live("reports a stack staging that was never prepared as expired", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("codev-skillhub-endpoint-")))
    const global = path.join(tmp.path, "global")

    yield* Effect.promise(() => fs.mkdir(global))
    const handler = yield* ServerFetch.make({
      database: { path: ":memory:" },
      config: { directory: global },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const url = new URL("/api/experimental/skillhub/stack/staging/never-prepared", "http://opencode.local")

    url.searchParams.set("location[directory]", tmp.path)
    const response = yield* Effect.promise(() => handler(new Request(url, { method: "DELETE" })))
    const body = yield* Effect.promise(() => response.json())

    expect(response.status).toBe(400)
    expect(body).toMatchObject({ _tag: "SkillHubError", code: "expired" })
  }),
)
