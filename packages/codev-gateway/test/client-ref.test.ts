import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { saveApiKey, saveCodevConfig } from "../src/auth-file"
import { clientRef, clientRefKeyDefine, parseClientRefKey, signedGatewayFetch } from "../src/client-ref"

const KEY = { version: "1", secret: "test-secret" }
const API_KEY = "sk-vi-du-0001"
const CHAT_URL = "https://gw.test/v1/chat/completions"

let tempDir: string
let originalTestHome: string | undefined
let originalKey: string | undefined

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "codev-gateway-client-ref-"))
  originalTestHome = process.env.CODEV_TEST_HOME
  originalKey = process.env.CODEV_CLIENT_REF_KEY
  process.env.CODEV_TEST_HOME = tempDir
  process.env.CODEV_CLIENT_REF_KEY = "1:test-secret"
  saveCodevConfig({ supabaseUrl: "https://sb.test", supabaseAnonKey: "anon", gatewayUrl: "https://gw.test" })
})

afterEach(() => {
  restore("CODEV_TEST_HOME", originalTestHome)
  restore("CODEV_CLIENT_REF_KEY", originalKey)
  rmSync(tempDir, { recursive: true, force: true })
})

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  if (value !== undefined) process.env[name] = value
}

// Sends one request through the signing fetch and returns what reached the network.
async function send(url: string | URL, init?: RequestInit, response = new Response()) {
  const sent: { init?: RequestInit } = {}
  await signedGatewayFetch(async (_input, outgoing) => {
    sent.init = outgoing
    return response
  }, "1.2.3")(url, init)
  return { init: sent.init, headers: new Headers(sent.init?.headers) }
}

const request = (body: RequestInit["body"] = "{}", key = API_KEY): RequestInit => ({
  method: "POST",
  headers: { Authorization: `Bearer ${key}` },
  body,
})

const expectedRef = (headers: Headers, contentLength: string) =>
  clientRef(KEY, {
    ts: headers.get("x-client-ts")!,
    contentLength,
    clientId: headers.get("x-client-id")!,
    apiKey: API_KEY,
    source: "user",
  })

describe("clientRef", () => {
  // Expected value computed independently with
  // `openssl dgst -sha256 -hmac test-secret -binary | base64 | tr '+/' '-_' | tr -d '='`
  // over the gateway team's worked example.
  test("matches an independent HMAC of the gateway's example", () => {
    expect(
      clientRef(KEY, {
        ts: "1765000000",
        contentLength: "57",
        clientId: "0123456789abcdef0123456789abcdef",
        apiKey: API_KEY,
        source: "user",
      }),
    ).toBe("1.fb1UiA3kXx8Nyrp5FAN0DenrxWbobHvmWHqJ5Bdnn0Q")
  })
})

describe("parseClientRefKey", () => {
  test("splits version from secret at the first colon", () => {
    expect(parseClientRefKey("2:ab:cd")).toEqual({ version: "2", secret: "ab:cd" })
  })

  test("ignores surrounding whitespace from a pasted secret", () => {
    expect(parseClientRefKey("  1:abc\n")).toEqual({ version: "1", secret: "abc" })
  })

  test("rejects malformed values", () => {
    expect([undefined, "abc", "v1:abc", "1:"].map(parseClientRefKey)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })
})

describe("clientRefKeyDefine", () => {
  test("a build without a secret ships unsigned", () => {
    expect(clientRefKeyDefine("")).toBe('""')
  })

  test("a malformed secret fails the build", () => {
    expect(() => clientRefKeyDefine("not-a-key")).toThrow("CODEV_CLIENT_REF_KEY")
  })

  test("a valid secret becomes a string literal", () => {
    expect(clientRefKeyDefine("1:abc\n")).toBe('"1:abc"')
  })
})

describe("signedGatewayFetch", () => {
  test("signs the UTF-8 byte length of the body, not its character count", async () => {
    // "xin chào" is 8 characters but 9 bytes: à takes two.
    const { headers } = await send(CHAT_URL, request("xin chào"))
    expect(headers.get("x-client-app")).toBe("codev2-code")
    expect(headers.get("x-client-version")).toBe("1.2.3")
    expect(headers.get("x-request-source")).toBe("user")
    expect(headers.get("x-client-ts")).toMatch(/^\d{10}$/)
    expect(headers.get("x-client-ref")).toBe(expectedRef(headers, "9"))
  })

  test("signs a byte body sent to a URL object, as the native routes send it", async () => {
    const { headers } = await send(new URL(CHAT_URL), request(new TextEncoder().encode("chào")))
    expect(headers.get("x-client-ref")).toBe(expectedRef(headers, "5"))
  })

  test("buffers a streamed body so its length can be signed", async () => {
    const { init, headers } = await send(CHAT_URL, request(new Response("abcd").body))
    expect(init?.body).toEqual(new TextEncoder().encode("abcd"))
    expect(headers.get("x-client-ref")).toBe(expectedRef(headers, "4"))
  })

  test("mints one client id and keeps it", async () => {
    const first = (await send(CHAT_URL, request())).headers.get("x-client-id")
    const second = (await send(CHAT_URL, request())).headers.get("x-client-id")
    expect(first).toMatch(/^[0-9a-f]{32}$/)
    expect(second).toBe(first)
    expect(readFileSync(join(tempDir, ".codev", "client-id"), "utf8")).toBe(first!)
  })

  test("hands other traffic through unchanged", async () => {
    const other = request("{}", "sk-other")
    expect((await send("https://openrouter.ai/api/v1/chat/completions", other)).init).toBe(other)
    expect((await send("https://example.com/page")).init).toBeUndefined()
    const anonymous = { method: "GET" }
    expect((await send("https://gw.test/health", anonymous)).init).toBe(anonymous)
  })

  test("recognizes the gateway by its stored key when no login recorded its URL", async () => {
    saveApiKey({ apiKey: API_KEY })
    const { headers } = await send("https://typed-by-hand.test/v1/chat/completions", request())
    expect(headers.get("x-client-ref")).toBe(expectedRef(headers, "2"))

    saveApiKey({ apiKey: API_KEY, providerId: "my-provider" })
    const named = request()
    expect((await send("https://typed-by-hand.test/v1/chat/completions", named)).init).toBe(named)
  })

  test("without a signing key the request goes out unsigned", async () => {
    delete process.env.CODEV_CLIENT_REF_KEY
    const init = request()
    expect((await send(CHAT_URL, init)).init).toBe(init)
  })

  test("stamps the retry after a 408 on the gateway's clock", async () => {
    const answer = (offsetSeconds: number) =>
      new Response(null, {
        status: 408,
        headers: { date: new Date(Date.now() + offsetSeconds * 1000).toUTCString() },
      })
    const first = await send(CHAT_URL, request(), answer(3600))
    // The second answer puts the module's clock back for the tests that follow.
    const retry = await send(CHAT_URL, request(), answer(0))
    expect(Number(retry.headers.get("x-client-ts")) - Number(first.headers.get("x-client-ts"))).toBeGreaterThan(3590)
  })
})
