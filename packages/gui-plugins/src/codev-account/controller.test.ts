import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createAccountController } from "./controller"

const original = process.env.CODEV_TEST_HOME

const home = { path: "" }

// CODEV_TEST_HOME rather than HOME: Bun's homedir() ignores runtime HOME changes, so HOME would hit the real ~/.codev.
beforeEach(() => {
  home.path = mkdtempSync(join(tmpdir(), "codev-account-"))
  process.env.CODEV_TEST_HOME = home.path
  mkdirSync(join(home.path, ".codev"))
  writeFileSync(
    join(home.path, ".codev", "auth.json"),
    JSON.stringify({
      access_token: "expired",
      id_token: "id",
      refresh_token: "refresh-0",
      expires_at: 1,
      user: { sub: "1", email: "an@example.com", displayName: "An" },
      api_key: "sk-1",
      gateway_url: "https://gateway.test",
    }),
  )
})

afterEach(() => {
  if (original === undefined) delete process.env.CODEV_TEST_HOME

  if (original !== undefined) process.env.CODEV_TEST_HOME = original
  rmSync(home.path, { recursive: true, force: true })
})

// An IdP that replaces the refresh token on every refresh and rejects one it has replaced, and a backend and gateway
// that answer the current session.
function services() {
  const tokens = { current: 0, rejected: 0 }

  const answer = async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    await new Promise((resolve) => setTimeout(resolve, 5))

    if (url.endsWith("/token")) {
      const sent = new URLSearchParams(String(init?.body)).get("refresh_token")

      if (sent !== `refresh-${tokens.current}`) {
        tokens.rejected++

        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }

      tokens.current++

      return Response.json({
        access_token: `access-${tokens.current}`,
        id_token: "id",
        refresh_token: `refresh-${tokens.current}`,
        expires_in: 300,
      })
    }

    if (url.endsWith("/userinfo")) return Response.json({ sub: "1", email: "an@example.com", name: "An" })

    if (url.endsWith("/v1/models")) return Response.json({ data: [] })

    if (url === "https://gateway.test/v1/model/info" && new Headers(init?.headers).get("authorization") === "Bearer sk-1")
      return Response.json({
        data: [{ model_name: "glm", model_info: { input_cost_per_token: 1.5e-7, output_cost_per_token: 5e-7 } }],
      })

    if (url.endsWith("/usage/limits") && new Headers(init?.headers).get("authorization") === "Bearer access-1")
      return Response.json({ fiveHour: null, weekly: { spent: 3.6, limit: 30, resetsAt: null, duration: "1d" } })

    return new Response(null, { status: 401 })
  }

  return { tokens, fetchImpl: Object.assign(answer, { preconnect: () => undefined }) }
}

test("reading usage at launch never refreshes the SSO session a second time, which would end it", async () => {
  const { tokens, fetchImpl } = services()
  const controller = createAccountController({ openUrl: async () => undefined, fetchImpl, configDir: home.path })

  const [, usage, check] = await Promise.all([controller.refreshAccount(), controller.usage(), controller.check()])

  expect(tokens).toEqual({ current: 1, rejected: 0 })
  expect(usage).toEqual({
    email: "an@example.com",
    fiveHour: null,
    weekly: { spent: 3.6, limit: 30, resetsAt: null, duration: "1d" },
  })
  expect(check).toEqual({ status: "ok" })
  expect(controller.state()).toMatchObject({ account: { email: "an@example.com" }, expired: false })
})

test("the launch gives prices to a user who signed in before the app knew them", async () => {
  const file = join(home.path, "opencode.jsonc")

  writeFileSync(file, JSON.stringify({ providers: { aigw: { name: "AIGW", models: { glm: { name: "glm" } } } } }))
  const { fetchImpl } = services()

  await createAccountController({ openUrl: async () => undefined, fetchImpl, configDir: home.path }).refreshCosts()

  expect(JSON.parse(readFileSync(file, "utf8")).providers.aigw.models.glm).toEqual({
    name: "glm",
    cost: { input: 0.15, output: 0.5 },
  })
})
