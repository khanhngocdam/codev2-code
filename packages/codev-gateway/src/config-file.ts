import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { applyEdits, modify, parse } from "jsonc-parser"
import type { ModelCost } from "./backend"
import { GATEWAY_PROVIDER } from "./provider"

// v2 config documents, lowest to highest priority; the last existing one wins writes
// (same rule as Config.update in @opencode/core).
const NAMES = ["opencode.json", "opencode.jsonc"]

const FORMAT = { formattingOptions: { tabSize: 2, insertSpaces: true } }

/**
 * Merge a config fragment (see buildGatewayConfig) into the global v2 config document while
 * preserving unrelated JSONC content. Each provider entry is replaced as a whole; other
 * top-level objects merge one level deep so user settings such as `compaction.reserved` survive.
 * v2's `config.update` API only patches `shell`, so provider config has to be written to the file;
 * the server's config watcher reloads it. Returns the file written.
 */
export function mergeConfigFragment(directory: string, fragment: Record<string, unknown>) {
  const file = configFile(directory)
  const original = existsSync(file) ? readFileSync(file, "utf8") : "{}\n"
  const updated = Object.entries(fragment).reduce((text, [key, value]) => {
    const entries = isRecord(value) ? Object.entries(value) : []
    if (entries.length === 0) return edit(text, [key], value)
    return entries.reduce((text, [child, childValue]) => edit(text, [key, child], childValue), text)
  }, original)
  mkdirSync(directory, { recursive: true })
  write(file, updated)
  return file
}

/**
 * Brings the prices of the gateway's models in the config up to date, so a user who signed in before the prices were
 * known, or before they changed, need not sign in again. Only models the block already lists are touched, and nothing
 * is written when the prices are the same, so the server does not reload its config for nothing.
 *
 * @param directory - The global config directory.
 * @param costs - Prices per model id (see fetchModelCosts).
 * @returns Whether the file changed.
 */
export function updateModelCosts(directory: string, costs: Record<string, ModelCost>) {
  const file = configFile(directory)
  if (!existsSync(file)) return false
  const original = readFileSync(file, "utf8")
  const models: unknown = parse(original)?.providers?.[GATEWAY_PROVIDER.id]?.models
  if (!isRecord(models)) return false
  const changed = Object.entries(costs).filter(([id, cost]) => {
    const model = models[id]
    return isRecord(model) && !isDeepStrictEqual(model.cost, cost)
  })
  if (changed.length === 0) return false
  write(
    file,
    changed.reduce(
      (text, [id, cost]) => edit(text, ["providers", GATEWAY_PROVIDER.id, "models", id, "cost"], cost),
      original,
    ),
  )
  return true
}

function configFile(directory: string) {
  return (
    NAMES.map((name) => join(directory, name))
      .filter(existsSync)
      .at(-1) ?? join(directory, "opencode.jsonc")
  )
}

function write(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text.endsWith("\n") ? text : `${text}\n`)
  renameSync(tmp, file)
}

function edit(text: string, path: string[], value: unknown) {
  return applyEdits(text, modify(text, path, value, FORMAT))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
