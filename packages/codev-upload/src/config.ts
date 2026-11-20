import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { loadApiKey } from "@codev/gateway"
import { parse as parseJsonc } from "jsonc-parser"

// Reads the gateway base URL back out of the agent's config so stats and uploads carry the same base_url tag the hub
// stamps. Codev2 writes `providers.<id>.settings.baseURL` into its own config document (`~/.config/codev2`,
// `opencode.json` then `opencode.jsonc`, the last existing one wins); Codev v1 wrote `provider.<id>.options.baseURL`
// into `~/.config/codev/codev.json(c)`, which stays the fallback.

function home() {
  return process.env.CODEV_TEST_HOME ?? homedir()
}

function codev2ConfigPath(): string | null {
  const dir = process.env.OPENCODE_CONFIG_DIR ?? join(home(), ".config", "codev2")
  return (
    ["opencode.json", "opencode.jsonc"]
      .map((name) => join(dir, name))
      .filter(existsSync)
      .at(-1) ?? null
  )
}

function v1ConfigPath(): string | null {
  const dir = join(home(), ".config", "codev")
  return [join(dir, "codev.jsonc"), join(dir, "codev.json")].find(existsSync) ?? null
}

// Saved provider id first (a manually-named provider), then the built-in
// identities, then the pre-rename legacy ids (hub codevProviderIds parity).
function providerCandidates(): string[] {
  const ids = ["aigw", "netgate", "ai-gateway", "aigateway"]
  const saved = loadApiKey()?.providerId
  if (saved && !ids.includes(saved)) ids.unshift(saved)
  return ids
}

export function readCodevCodeBaseUrl(): string | undefined {
  return baseUrlFrom(codev2ConfigPath(), "providers", "settings") ?? baseUrlFrom(v1ConfigPath(), "provider", "options")
}

function baseUrlFrom(path: string | null, providersKey: string, settingsKey: string): string | undefined {
  if (!path) return undefined
  try {
    const raw = parseJsonc(readFileSync(path, "utf-8")) as unknown
    if (!raw || typeof raw !== "object") return undefined
    const providers = (raw as Record<string, unknown>)[providersKey]
    if (!providers || typeof providers !== "object") return undefined
    for (const id of providerCandidates()) {
      const entry = (providers as Record<string, unknown>)[id]
      if (!entry || typeof entry !== "object") continue
      const settings = (entry as Record<string, unknown>)[settingsKey]
      if (!settings || typeof settings !== "object") continue
      const baseURL = (settings as Record<string, unknown>).baseURL
      if (typeof baseURL === "string" && baseURL) return baseURL
    }
    return undefined
  } catch {
    // A config we can't parse is a config we don't read a base URL from —
    // the export still proceeds, just without the base_url tag.
    return undefined
  }
}
