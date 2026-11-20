import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readCodevCodeBaseUrl } from "../src/config"

let home: string
const previous = { home: process.env.CODEV_TEST_HOME, config: process.env.OPENCODE_CONFIG_DIR }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "codev-upload-config-"))
  process.env.CODEV_TEST_HOME = home
  delete process.env.OPENCODE_CONFIG_DIR
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  if (previous.home === undefined) delete process.env.CODEV_TEST_HOME
  if (previous.home !== undefined) process.env.CODEV_TEST_HOME = previous.home
  if (previous.config !== undefined) process.env.OPENCODE_CONFIG_DIR = previous.config
})

function write(path: string, value: unknown) {
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

test("stats carry the gateway base URL from the Codev2 config document", () => {
  write(join(home, ".config", "codev2", "opencode.jsonc"), {
    providers: { aigw: { settings: { baseURL: "https://gw.test/v1" } } },
  })
  expect(readCodevCodeBaseUrl()).toBe("https://gw.test/v1")
})

test("the Codev v1 config stays the fallback", () => {
  write(join(home, ".config", "codev", "codev.json"), {
    provider: { aigw: { options: { baseURL: "https://v1.test/v1" } } },
  })
  expect(readCodevCodeBaseUrl()).toBe("https://v1.test/v1")
})
