import { expect, test } from "bun:test"
import { rebrand } from "../src/index"

test("brands product prose and executable instructions without changing contracts", () => {
  expect(rebrand("OpenCode: opencode run")).toBe("Codev Code 2.0: codev2 run")
  const contracts = "@opencode/plugin @opencode-ai/sdk opencode.json opencode.jsonc .opencode opencode.db https://opencode.ai/config.json opencode-gemini-auth"
  expect(rebrand(contracts)).toBe(contracts)
})

test("keeps actual external services and routes issue reports to the fork", () => {
  expect(rebrand("https://opencode.ai/zen https://opencode.ai/go")).toBe("https://opencode.ai/zen https://opencode.ai/go")
  expect(rebrand("https://github.com/anomalyco/opencode/issues")).toBe("https://github.com/khanhngocdam/codev2-code/issues")
  const services = "OpenCode Go, OpenCode Console, OpenCode Zen, OpenCode Free and OpenCode Web Search"
  expect(rebrand(services)).toBe(services)
})

test("brands UI copy: every CLI command hint and the versioned product name", () => {
  expect(rebrand("Run opencode pair, then opencode service get password.")).toBe(
    "Run codev2 pair, then codev2 service get password.",
  )
  expect(rebrand("Upgrade it to OpenCode V2 to continue.")).toBe("Upgrade it to Codev Code 2.0 to continue.")
})
