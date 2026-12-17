#!/usr/bin/env bun
import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"
import pkg from "../package.json"
import { stageRelease } from "./stage-release"
import { CLI_BINARIES, copyBuiltCliToResources, resolveChannel, windowsify } from "./utils"
import { verifyBundles } from "./verify-bundles"

// Fork-only: builds the installers of the current system for x64 and ARM64, the same files as Codev v1, and lays them
// out in dist/release as v1's stage-release does, ready to upload to the feed folder of electron-builder.release.config.ts:
//   latest*.yml   what an installed app reads to find a new version (prod only)
//   <version>/    the installers those files name, with their blockmaps
// Both CLIs must already be built in packages/cli/dist.
const dir = path.resolve(import.meta.dir, "..")

const flags = new Map([
  ["darwin", ["--mac", "--universal"]],
  ["win32", ["--win", "--x64", "--arm64"]],
  ["linux", ["--linux", "--x64", "--arm64"]],
]).get(process.platform)

if (!flags) throw new Error(`Unsupported platform: ${process.platform}`)

const channel = resolveChannel()

process.chdir(dir)

await rm("dist", { recursive: true, force: true })

await $`bun ./script/copy-icons.ts ${channel}`

await $`bun ./script/copy-metainfo.ts ${channel}`

for (const item of CLI_BINARIES.filter((item) => item.os === process.platform)) {
  const out = path.join("dist/cli", item.cpu)
  await mkdir(out, { recursive: true })
  // copyBuiltCliToResources reads the architecture from here.
  process.env.OPENCODE_TARGET = item.target
  await copyBuiltCliToResources(path.resolve(dir, "../cli/dist"), windowsify(path.join(out, "opencode-cli")))
}

await $`bunx electron-vite build --config electron.vite.release.config.ts`

await verifyBundles(path.join(dir, "out"))

await $`bunx electron-builder ${flags} --publish never --config electron-builder.release.config.ts`

const manifests = await stageRelease("dist", process.env.OPENCODE_VERSION ?? pkg.version)

// Without one, installed apps would never hear of this release.
if (channel === "prod" && manifests.length === 0) throw new Error("electron-builder wrote no latest*.yml")
