import { existsSync } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
import path from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { Effect } from "effect"

export * as V1History from "./v1-history"

// Codev2: prod installs over Codev v1 but keeps its own data folder, because v1's `codev` CLI stays on the machine
// and still uses v1's. So v1's chats are copied once: the first time there is no Codev2 database yet, it starts as a
// snapshot of v1's, and the server's built-in V1 migration turns that copy into Codev2 sessions. v1's file is only
// read.
export const importOnce = Effect.fn("V1History.importOnce")(function* (dataHome: string) {
  const source = path.join(dataHome, "codev", "opencode.db")
  const target = path.join(dataHome, "codev2", "opencode.db")

  if (existsSync(target) || !existsSync(source)) return

  // Built beside the target and renamed into place, so an interrupted copy never looks like a database.
  const partial = `${target}.v1-import`
  const started = Date.now()
  yield* Effect.tryPromise(async () => {
    await mkdir(path.dirname(target), { recursive: true })
    await rm(partial, { force: true })
    // The backup API takes a consistent snapshot even while v1's CLI is writing to its database.
    const db = new DatabaseSync(source, { readOnly: true })
    await backup(db, partial).finally(() => db.close())
    await rename(partial, target)
  }).pipe(
    Effect.andThen(() => Effect.logInfo("copied Codev v1 chat history", { durationMs: Date.now() - started })),
    // Without the copy, Codev2 starts with no history rather than not at all.
    Effect.catch((error) =>
      Effect.logError("failed to copy Codev v1 chat history", { error }).pipe(
        Effect.andThen(Effect.promise(() => rm(partial, { force: true }))),
      ),
    ),
  )
})
