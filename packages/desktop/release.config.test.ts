import { expect, test } from "bun:test"
import { createRequire } from "node:module"
import { statSync } from "node:fs"
import path from "node:path"
import { MainConfigFactory } from "electron-vite"
import { build } from "vite"
import { getReleaseConfig } from "./electron-builder.release.config"
import createConfig from "./electron.vite.release.config"
import { previewBinding } from "./script/preview-binding"
import { CLI_BINARIES, nodePtyPackage } from "./script/utils"

// Use electron-builder's matcher so the test also covers its glob and directory traversal semantics.
const { FileMatcher } = createRequire(import.meta.resolve("electron-builder"))("app-builder-lib/out/fileMatcher")

test.each(["darwin", "win32", "linux"])("a %s release packages node-pty and ffi-rs for both of its architectures only", (os) => {
  const previous = process.env.OPENCODE_TARGET

  try {
    const config = getReleaseConfig(os)
    const files = [config.files ?? []].flat().map(String)
    const unpack = [config.asarUnpack ?? []].flat().map(String)

    const filter = new FileMatcher(import.meta.dirname, "", (value: string) => value, [
      "**/*",
      ...files.filter((item) => item.startsWith("!")),
    ]).createFilter()

    const unpackFilter = new FileMatcher(import.meta.dirname, "", (value: string) => value, unpack).createFilter()

    for (const item of CLI_BINARIES) {
      const binding = previewBinding(item.os, item.cpu)

      const addon = path.join(
        import.meta.dirname,
        "node_modules",
        `@yuuang/ffi-rs-${binding}`,
        `ffi-rs.${binding}.node`,
      )

      expect(
        filter(
          path.join(import.meta.dirname, "node_modules", nodePtyPackage(item.target), "lib/index.js"),
          statSync(import.meta.filename),
        ),
      ).toBe(item.os === os)
      expect(filter(addon, statSync(import.meta.filename))).toBe(item.os === os)

      if (item.os === os) expect(unpackFilter(addon, statSync(import.meta.filename))).toBe(true)
    }

    expect(
      unpackFilter(
        path.join(import.meta.dirname, "node_modules/ffi-rs/index.js"),
        statSync(import.meta.filename),
      ),
    ).toBe(true)
  } finally {
    delete process.env.OPENCODE_TARGET

    if (previous !== undefined) process.env.OPENCODE_TARGET = previous
  }
})

test("the shared app bundle picks node-pty for the architecture it runs on", async () => {
  const main = (await createConfig({ command: "build", mode: "production" })).main

  if (!main) throw new Error("Missing main-process build configuration")

  const config = await new MainConfigFactory(
    main,
    { configFile: false, mode: "production" },
    { root: import.meta.dirname },
  ).build()

  config.build = { ...config.build, minify: false, write: false }
  config.logLevel = "silent"
  const output = await build(config)

  const chunks = (Array.isArray(output) ? output : [output]).flatMap((item) =>
    "output" in item ? item.output.filter((entry) => entry.type === "chunk") : [],
  )

  expect(chunks.flatMap((chunk) => [...chunk.imports, ...chunk.dynamicImports])).not.toContainEqual(
    expect.stringContaining("@lydell/node-pty"),
  )
  expect(
    chunks.filter((chunk) => chunk.code.includes("`@lydell/node-pty-${process.platform}-${process.arch}`")),
  ).toHaveLength(1)
}, 30_000)
