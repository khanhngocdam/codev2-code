import { describe, expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { signedWithCertificate, stageMacUpdate, swapMacUpdate } from "./mac-update"

test("only a certificate lets Squirrel.Mac install updates", () => {
  expect(
    signedWithCertificate(
      ["Identifier=ai.codev2.desktop", "Authority=Developer ID Application: Example (ABCDE12345)"].join("\n"),
    ),
  ).toBe(true)
  expect(
    signedWithCertificate(["Identifier=ai.codev2.desktop", "Signature=adhoc", "TeamIdentifier=not set"].join("\n")),
  ).toBe(false)
})

// Real ditto, mv and /bin/sh on throwaway apps; the running app the swap waits for is a short-lived process.
describe.skipIf(process.platform !== "darwin")("an update without Squirrel.Mac", () => {
  const app = async (root: string, version: string) => {
    const bundle = join(root, "Codev.app")
    await mkdir(join(bundle, "Contents"), { recursive: true })
    await writeFile(join(bundle, "Contents", "version"), version)

    return bundle
  }

  test("replaces the app once it has exited", async () => {
    const root = await mkdtemp(join(tmpdir(), "codev2-mac-update-"))

    try {
      const zip = join(root, "update.zip")
      await mkdir(join(root, "next"))
      await once(spawn("ditto", ["-c", "-k", "--keepParent", await app(join(root, "next"), "new"), zip]), "close")
      await mkdir(join(root, "installed"))
      const installed = await app(join(root, "installed"), "old")
      const staged = await stageMacUpdate({ zip, app: installed })
      const running = spawn("cat", { stdio: ["pipe", "ignore", "ignore"] })

      if (!running.pid) throw new Error("The stand-in app did not start")

      const swap = swapMacUpdate({
        app: installed,
        staged,
        zip,
        pid: running.pid,
        log: join(root, "swap.log"),
        relaunch: false,
      })

      expect(await readFile(join(installed, "Contents", "version"), "utf8")).toBe("old")

      running.stdin.end()
      await once(swap, "close")
      expect(await readFile(join(installed, "Contents", "version"), "utf8")).toBe("new")
      expect(await readdir(join(root, "installed"))).toEqual(["Codev.app"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
