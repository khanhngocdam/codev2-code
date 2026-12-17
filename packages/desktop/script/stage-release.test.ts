import { expect, test } from "bun:test"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { stageRelease } from "./stage-release"

const manifest = (name: string) =>
  [
    "version: 2.3.0-6",
    "files:",
    `  - url: ${name}`,
    "    sha512: abc/def==",
    "    size: 3",
    `path: ${name}`,
    "sha512: abc/def==",
    "releaseDate: '2026-12-17T00:00:00.000Z'",
    "",
  ].join("\n")

async function dist(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codev2-stage-release-"))
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(path.join(dir, name), text)))

  return dir
}

test("a release holds the installers under their version and manifests that point there", async () => {
  const dir = await dist({
    "latest.yml": manifest("codev-code-desktop-win.exe"),
    "codev-code-desktop-win.exe": "exe",
    "codev-code-desktop-win.exe.blockmap": "map",
    "builder-debug.yml": "debug",
    "win-unpacked/app.exe": "app",
  })

  try {
    await stageRelease(dir, "2.3.0-6")
    expect(
      (await readdir(path.join(dir, "release"), { recursive: true })).map((name) => name.replaceAll("\\", "/")).sort(),
    ).toEqual([
      "2.3.0-6",
      "2.3.0-6/codev-code-desktop-win.exe",
      "2.3.0-6/codev-code-desktop-win.exe.blockmap",
      "latest.yml",
    ])
    expect(await Bun.file(path.join(dir, "release/latest.yml")).text()).toBe(
      manifest("2.3.0-6/codev-code-desktop-win.exe"),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a manifest that names a missing installer stops the release", async () => {
  const dir = await dist({ "latest.yml": manifest("other.exe"), "codev-code-desktop-win.exe": "exe" })

  try {
    await expect(stageRelease(dir, "2.3.0-6")).rejects.toThrow("other.exe")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
