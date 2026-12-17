import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect } from "effect"

import { V1History } from "./v1-history"

// The copy must never replace a Codev2 database (that is someone's Codev2 history) and must leave v1's untouched.
describe("V1History.importOnce", () => {
  test.each([
    { name: "copies v1's chats on first start", v1: true, v2: false, leftover: false, expected: "v1" },
    { name: "replaces an interrupted copy", v1: true, v2: false, leftover: true, expected: "v1" },
    { name: "keeps an existing Codev2 database", v1: true, v2: true, leftover: false, expected: "v2" },
    { name: "starts empty without v1", v1: false, v2: false, leftover: false, expected: undefined },
  ])("$name", async (input) => {
    const root = mkdtempSync(path.join(tmpdir(), "codev-v1-history-"))
    const v1 = path.join(root, "codev", "opencode.db")
    const v2 = path.join(root, "codev2", "opencode.db")

    try {
      if (input.v1) database(v1, "v1")

      if (input.v2) database(v2, "v2")

      if (input.leftover) {
        mkdirSync(path.dirname(v2), { recursive: true })
        writeFileSync(`${v2}.v1-import`, "half a copy")
      }

      await Effect.runPromise(V1History.importOnce(root))

      expect(existsSync(v2) ? owner(v2) : undefined).toBe(input.expected)

      if (input.v1) expect(owner(v1)).toBe("v1")

      if (existsSync(path.dirname(v2)))
        expect(readdirSync(path.dirname(v2)).filter((file) => file.includes("v1-import"))).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

function database(file: string, name: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE owner (name TEXT)")
  db.prepare("INSERT INTO owner VALUES (?)").run(name)
  db.close()
}

function owner(file: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  const row = db.prepare("SELECT name FROM owner").get()
  db.close()

  return row?.name
}
