import { defineConfig } from "electron-vite"
import type { Plugin } from "vite"
import createConfig from "./electron.vite.config"

// Fork-only: the app bundle for script/release.ts. electron.vite.config.ts bundles the node-pty of one architecture;
// a release shares one bundle between x64 and ARM64, so this one picks node-pty when it runs.
const id = "\0codev2:node-pty"

const nodePty: Plugin = {
  name: "codev2:node-pty",
  enforce: "pre",
  resolveId(source) {
    return source === "@lydell/node-pty" ? id : undefined
  },
  load(source) {
    if (source !== id) return

    return [
      `import { createRequire } from "node:module"`,
      "export const { spawn } = createRequire(import.meta.url)(`@lydell/node-pty-${process.platform}-${process.arch}`)",
    ].join("\n")
  },
}

export default defineConfig(async (env) => {
  const config = await createConfig(env)

  // First, so that it resolves node-pty before the plugin that narrows it to one architecture.
  return { ...config, main: { ...config.main, plugins: [nodePty, ...(config.main?.plugins ?? [])] } }
})
