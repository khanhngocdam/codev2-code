import { describe, expect, test } from "bun:test"
import { errorInfo } from "./errors"

// Codev: the server's answer to AIGW refusing a dead API key (packages/codev-gateway, client-ref.ts).
const message = "Your AIGW API key has expired. Please log in again."

const aigw = JSON.stringify({ error: { message, type: "aigw_key_expired", code: "401" } })

const openai = JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error" } })

describe("errorInfo", () => {
  test.each([
    {
      case: "AIGW refusing a dead key",
      error: { type: "provider.auth", message, response: { body: aigw } },
      kind: "aigw-key",
    },
    {
      case: "another provider refusing its key",
      error: { type: "provider.auth", message, response: { body: openai } },
    },
    { case: "an auth failure without a body", error: { type: "provider.auth", message } },
    { case: "the marker on another failure", error: { type: "provider.internal", message, response: { body: aigw } } },
  ])("$case", (row) => {
    const info = errorInfo({ time: { created: 1 }, error: { ...row.error, status: 401 } })

    expect(info.kind).toBe(row.kind)
    expect(info.text).toBe(message)
  })
})
