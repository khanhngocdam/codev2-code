import { afterAll, describe, expect, test } from "bun:test"
import {
  BackendError,
  fetchApiKey,
  fetchModels,
  fetchModelCosts,
  fetchModelWindows,
  fetchUsageLimits,
  isKeyRefusal,
  validateApiKey,
} from "../src/backend"

// A real loopback server (not a mock) that records the path + auth header of the
// last request, so tests assert the exact endpoint fetchModels/validateApiKey
// build from a user-pasted base URL. Each test installs its own handler.
let handler: (req: Request, url: URL) => Response = () => new Response("unset", { status: 500 })
const seen: { path: string; auth: string | null }[] = []
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const url = new URL(req.url)
    seen.push({ path: url.pathname, auth: req.headers.get("authorization") })
    return handler(req, url)
  },
})
const base = `http://127.0.0.1:${server.port}`

afterAll(() => server.stop(true))

describe("fetchApiKey", () => {
  // fetchApiKey targets the baked-in BACKEND_URL, so these go through the
  // fetchImpl seam rather than the loopback server.
  const respond = (res: Response) => ({ fetchImpl: (async () => res) as unknown as typeof fetch })

  test("returns the api_key on a 2xx", async () => {
    expect(await fetchApiKey("t", respond(Response.json({ api_key: "sk-1" })))).toBe("sk-1")
  })

  test("a 403 key_refused becomes a BackendError carrying the code and reason", async () => {
    const reason = "The gateway declined to issue a key for u@os.example.com: Only @example.com emails are supported"
    const err = await fetchApiKey("t", respond(Response.json({ error: reason, code: "key_refused" }, { status: 403 })))
      .then(() => undefined)
      .catch((e: unknown) => e)
    if (!(err instanceof BackendError)) throw new Error("expected a BackendError")
    expect(err.status).toBe(403)
    expect(err.code).toBe("key_refused")
    expect(err.reason).toBe(reason)
    expect(err.message).toBe(`Backend /auth/exchange failed (403): ${reason}`)
    expect(isKeyRefusal(err)).toBe(true)
  })

  test("a plain 502 is a BackendError but not a refusal", async () => {
    const err = await fetchApiKey("t", respond(Response.json({ error: "upstream" }, { status: 502 })))
      .then(() => undefined)
      .catch((e: unknown) => e)
    if (!(err instanceof BackendError)) throw new Error("expected a BackendError")
    expect(err.code).toBeUndefined()
    expect(isKeyRefusal(err)).toBe(false)
    expect(isKeyRefusal(new Error("x"))).toBe(false)
  })
})

describe("fetchUsageLimits", () => {
  const respond = (res: Response) => ({ fetchImpl: (async () => res) as unknown as typeof fetch })
  const weekly = { spent: 3.6, limit: 30, resetsAt: "2026-12-21T00:00:00.000Z", duration: "1mo" }

  test("returns both limits with their durations, and an unset one as null", async () => {
    expect(await fetchUsageLimits("t", respond(Response.json({ fiveHour: null, weekly })))).toEqual({
      fiveHour: null,
      weekly,
    })
  })

  test("takes the limits of a backend before 0.1.8, which names no duration, as 5 hours and a week", async () => {
    const old = { spent: 1, limit: 5, resetsAt: null }
    expect(await fetchUsageLimits("t", respond(Response.json({ fiveHour: old, weekly: old })))).toEqual({
      fiveHour: { ...old, duration: "5h" },
      weekly: { ...old, duration: "1w" },
    })
  })

  // Both mean this backend has no limits to report, so the app hides the feature instead of showing an error.
  test.each([
    ["an older backend without the route", Response.json({ error: "Not found" }, { status: 404 })],
    ["a backend without AIGW", Response.json({ error: "off", code: "usage_unconfigured" }, { status: 503 })],
  ])("returns null for %s", async (_name, res) => {
    expect(await fetchUsageLimits("t", respond(res))).toBeNull()
  })

  test("throws on any other failure, and on a limit it cannot read", async () => {
    await expect(
      fetchUsageLimits("t", respond(Response.json({ error: "upstream" }, { status: 503 }))),
    ).rejects.toBeInstanceOf(BackendError)
    await expect(fetchUsageLimits("t", respond(Response.json({ weekly: { limit: "30" } })))).rejects.toThrow(
      "unreadable limit",
    )
  })
})

describe("fetchModels", () => {
  test("returns the model ids from an OpenAI-shaped /v1/models response", async () => {
    handler = () => Response.json({ data: [{ id: "a" }, { id: "b" }] })
    seen.length = 0
    const ids = await fetchModels("sk-test", base)
    expect(ids).toEqual(["a", "b"])
    // Hits <base>/v1/models with a bearer token; base carried no /v1 suffix.
    expect(seen.at(-1)).toEqual({ path: "/v1/models", auth: "Bearer sk-test" })
  })

  test("does not double the /v1 segment when the base already has one", async () => {
    handler = () => Response.json({ data: [{ id: "a" }] })
    seen.length = 0
    await fetchModels("k", `${base}/v1`)
    expect(seen.at(-1)?.path).toBe("/v1/models")
  })

  test("drops empty and non-string ids", async () => {
    handler = () => Response.json({ data: [{ id: "a" }, { id: "" }, {}, { id: "b" }] })
    const ids = await fetchModels("k", base)
    expect(ids).toEqual(["a", "b"])
  })

  test("throws on a non-2xx response, surfacing the backend error", async () => {
    handler = () => Response.json({ error: "bad key" }, { status: 401 })
    await expect(fetchModels("k", base)).rejects.toThrow(/401.*bad key/)
  })

  test("throws when the gateway returns no models", async () => {
    handler = () => Response.json({ data: [] })
    await expect(fetchModels("k", base)).rejects.toThrow(/no models/)
  })
})

describe("fetchModelWindows", () => {
  test("reads windows from /model_group/info at the gateway root", async () => {
    handler = () =>
      Response.json({
        data: [
          { model_group: "big", max_input_tokens: 1000000, max_output_tokens: 65536 },
          { model_group: "small", max_input_tokens: 200000 },
        ],
      })
    seen.length = 0
    const windows = await fetchModelWindows("sk-test", `${base}/v1`)
    expect(windows).toEqual({ big: { context: 1000000, output: 65536 }, small: { context: 200000 } })
    // The endpoint lives at the root — the /v1 the base carried is stripped.
    expect(seen.at(-1)).toEqual({ path: "/model_group/info", auth: "Bearer sk-test" })
  })

  // LiteLLM's max_input_tokens is nullable and unset until an admin fills it
  // in — those entries carry no information and must not shadow the table.
  test("skips entries without a positive max_input_tokens", async () => {
    handler = () =>
      Response.json({
        data: [{ model_group: "a", max_input_tokens: null }, { model_group: "b" }, { max_input_tokens: 5 }],
      })
    expect(await fetchModelWindows("k", base)).toEqual({})
  })

  // A window is an optimization over a sane default: a gateway build without
  // the endpoint (404) or an unreachable one must not fail the configure flow.
  test("returns {} instead of throwing on errors", async () => {
    handler = () => new Response("nope", { status: 404 })
    expect(await fetchModelWindows("k", base)).toEqual({})
    expect(await fetchModelWindows("k", "http://127.0.0.1:9")).toEqual({})
  })
})

describe("fetchModelCosts", () => {
  // The answer of the live gateway (LiteLLM 1.92.0): per-token prices, and one entry per deployment of a model.
  test("reads prices from /v1/model/info per million tokens, the highest one for a model with several", async () => {
    const entry = (model_name: string, input: number, output: number, read: number | null) => ({
      model_name,
      model_info: {
        input_cost_per_token: input,
        output_cost_per_token: output,
        cache_read_input_token_cost: read,
        cache_creation_input_token_cost: null,
      },
    })
    handler = () =>
      Response.json({
        data: [
          entry("MiniMax/MiniMax-M3", 1.5e-7, 5e-7, 3e-8),
          entry("MiniMax/MiniMax-M3", 3e-7, 0.0000012, 6e-8),
          entry("MiniMax/MiniMax-M3", 1.5e-7, 5e-7, 3e-8),
          entry("zai-org/GLM-5.3-Flash", 1.5e-7, 5e-7, 3e-8),
          entry("no-cache", 1e-6, 2e-6, null),
        ],
      })
    seen.length = 0
    expect(await fetchModelCosts("sk-test", base)).toEqual({
      "MiniMax/MiniMax-M3": { input: 0.3, output: 1.2, cache: { read: 0.06 } },
      "zai-org/GLM-5.3-Flash": { input: 0.15, output: 0.5, cache: { read: 0.03 } },
      "no-cache": { input: 1, output: 2 },
    })
    expect(seen.at(-1)).toEqual({ path: "/v1/model/info", auth: "Bearer sk-test" })
  })

  test("skips a model without prices", async () => {
    handler = () =>
      Response.json({
        data: [
          { model_name: "a", model_info: { input_cost_per_token: null, output_cost_per_token: null } },
          { model_name: "b" },
          { model_info: { input_cost_per_token: 1, output_cost_per_token: 1 } },
        ],
      })
    expect(await fetchModelCosts("k", base)).toEqual({})
  })

  test("returns {} instead of throwing on errors", async () => {
    handler = () => new Response("nope", { status: 404 })
    expect(await fetchModelCosts("k", base)).toEqual({})
    expect(await fetchModelCosts("k", "http://127.0.0.1:9")).toEqual({})
  })
})

describe("validateApiKey", () => {
  test("asks /v1/models with the key, whether or not the base URL ends in /v1", async () => {
    handler = () => Response.json({ data: [{ id: "glm" }] })
    seen.length = 0
    expect(await validateApiKey("sk-test", base)).toBe(true)
    expect(await validateApiKey("sk-test", `${base}/v1`)).toBe(true)
    expect(seen).toEqual([
      { path: "/v1/models", auth: "Bearer sk-test" },
      { path: "/v1/models", auth: "Bearer sk-test" },
    ])
  })

  // AIGW deletes a key once it expires and answers token_not_found_in_db; an older LiteLLM answers an expired key with
  // 400. Anything else means the gateway could not say, which callers must not act on.
  test.each([
    { answer: "401 for a deleted key", status: 401, type: "token_not_found_in_db", valid: false },
    { answer: "401 without a body", status: 401, type: undefined, valid: false },
    { answer: "403", status: 403, type: undefined, valid: false },
    { answer: "400 for an expired key", status: 400, type: "expired_key", valid: false },
    { answer: "400 for another reason", status: 400, type: "bad_request_error", valid: "throws" },
    { answer: "404", status: 404, type: undefined, valid: "throws" },
    { answer: "500", status: 500, type: undefined, valid: "throws" },
  ])("$answer: $valid", async (row) => {
    handler = () =>
      row.type === undefined
        ? new Response("nope", { status: row.status })
        : Response.json({ error: { message: "m", type: row.type, code: String(row.status) } }, { status: row.status })
    const result = await validateApiKey("k", base).catch(() => "throws")
    expect(result).toBe(row.valid)
  })
})
