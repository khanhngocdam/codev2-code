/** @jsxImportSource @opentui/solid */
import { afterEach, expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import { authFilePath, type UsageLimits } from "@codev/gateway"
import type { Context } from "@opencode/plugin/tui/context"
import { RGBA, TextRenderable, type Renderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { DialogCodevUsage, useCodevUsage } from "../../src/component/codev-usage"
import { ConfigProvider } from "../../src/config"
import { ClientProvider } from "../../src/context/client"
import { DataProvider, useData } from "../../src/context/data"
import { Keymap } from "../../src/context/keymap"
import { RouteProvider } from "../../src/context/route"
import { TuiAppProvider } from "../../src/context/runtime"
import { StorageProvider } from "../../src/context/storage"
import { ThemeProvider } from "../../src/context/theme"
import { PromptFooter } from "../../src/feature-plugins/prompt/footer"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { Toast, ToastProvider } from "../../src/ui/toast"
import { lastUsage, readUsage, setLastUsage, type ReadUsage } from "../../src/util/codev-usage"
import { createAppFixture } from "../fixture/app"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { session } from "../fixture/local"
import { createApi, createEventStream, createFetch, json } from "../fixture/tui-client"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const sessionID = "ses_usage"
const limits: UsageLimits = {
  fiveHour: { spent: 0.09, limit: 5, resetsAt: "2030-01-07T05:00:00.000Z", duration: "5h" },
  weekly: { spent: 24, limit: 30, resetsAt: "2030-01-13T00:00:00.000Z", duration: "1w" },
}

// The line under the prompt reads it for the whole process, so one test's limits must not reach the next.
afterEach(() => setLastUsage(undefined))

async function setup(input: { width?: number; read: ReadUsage; view: "dialog" | "warning" }) {
  const temporary = await tmpdir()
  const events = createEventStream()
  const api = createApi(
    createFetch(
      (url) =>
        url.pathname === `/api/session/${sessionID}`
          ? json({ data: { ...session(sessionID), cost: 0.00057 } })
          : undefined,
      events,
    ).fetch,
  )

  function View() {
    const data = useData()
    const dialog = useDialog()
    if (input.view === "warning") useCodevUsage({ read: input.read, delay: 0 })
    onMount(() => {
      void data.session.sync(sessionID)
      if (input.view === "dialog") dialog.replace(() => <DialogCodevUsage read={input.read} />)
    })
    return <text>ready</text>
  }

  const app = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ state: temporary.path }}>
        <TuiAppProvider value={{ name: "test", version: "test", channel: "test" }}>
          <StorageProvider>
            <ConfigProvider config={createTuiResolvedConfig({})}>
              <RouteProvider initialRoute={{ type: "session", sessionID }}>
                <ClientProvider api={api}>
                  <DataProvider directory={temporary.path}>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <Keymap.Provider>
                        <ToastProvider>
                          <DialogProvider>
                            <View />
                            <Toast />
                          </DialogProvider>
                        </ToastProvider>
                      </Keymap.Provider>
                    </ThemeProvider>
                  </DataProvider>
                </ClientProvider>
              </RouteProvider>
            </ConfigProvider>
          </StorageProvider>
        </TuiAppProvider>
      </TestTuiContexts>
    ),
    { width: input.width ?? 100, height: 30, kittyKeyboard: true },
  )
  app.renderer.start()
  return {
    ...app,
    events,
    async [Symbol.asyncDispose]() {
      app.renderer.destroy()
      await temporary[Symbol.asyncDispose]()
    },
  }
}

test.each([100, 40])("shows both limits and the session's cost at %s columns", async (width) => {
  await using app = await setup({ width, view: "dialog", read: async () => limits })
  const frame = await app.waitForFrame((frame) => frame.includes("80%") && frame.includes("$0.0006"))
  expect(frame).toContain("5-hour limit")
  expect(frame).toMatch(/█░+ 1%/)
  expect(frame).toContain("$0.09 of $5 · Resets")
  expect(frame).toContain("Weekly · all models")
  expect(frame).toMatch(/█{10,}░+ 80%/)
  expect(frame).toContain("$24 of $30 · Resets")
  expect(frame).toContain("This session $0.0006")
})

test("the bars follow the dialog's width without a resize listener each", async () => {
  const listeners = async (read: ReadUsage, text: string) => {
    await using app = await setup({ view: "dialog", read })
    await app.waitForFrame((frame) => frame.includes(text))
    return app.renderer.listenerCount("resize")
  }
  // Node prints a warning over the screen past 15 listeners, and the home screen alone has 10 or more.
  expect(await listeners(async () => limits, "80%")).toBe(await listeners(async () => null, "No usage limits are set"))

  await using app = await setup({ view: "dialog", read: async () => limits })
  const bar = (frame: string) => /[█░]+(?= 80%)/.exec(frame)?.[0].length
  await app.waitForFrame((frame) => bar(frame) === 40)
  app.resize(36, 30)
  await app.waitForFrame((frame) => bar(frame) !== undefined && bar(frame)! < 30)
})

test("names each limit after the period AIGW sets", async () => {
  await using app = await setup({
    view: "dialog",
    read: async () => ({
      fiveHour: { ...limits.fiveHour!, duration: "4h" },
      weekly: { ...limits.weekly!, duration: "1mo" },
    }),
  })
  const frame = await app.waitForFrame((frame) => frame.includes("Monthly · all models"))
  expect(frame).toContain("4-hour limit")
})

test("opens with the last known numbers, then brings them up to date", async () => {
  setLastUsage(limits)
  const answer = Promise.withResolvers<UsageLimits>()
  await using app = await setup({ view: "dialog", read: () => answer.promise })
  const frame = await app.waitForFrame((frame) => frame.includes("80%"))
  expect(frame).not.toContain("Loading")

  answer.resolve({ ...limits, weekly: { ...limits.weekly!, spent: 27 } })
  await app.waitForFrame((frame) => frame.includes("90%"))
})

test("r asks again, and a failed request keeps the last numbers", async () => {
  const answers: (UsageLimits | Error)[] = [
    limits,
    { fiveHour: null, weekly: { ...limits.weekly!, spent: 30 } },
    new Error("offline"),
  ]
  await using app = await setup({
    view: "dialog",
    read: async () => {
      const next = answers.shift()
      if (next instanceof Error) throw next
      return next
    },
  })
  await app.waitForFrame((frame) => frame.includes("80%"))

  app.mockInput.pressKey("r")
  // A limit the user does not have has no row, and a full bar means used up.
  const full = await app.waitForFrame((frame) => frame.includes("100%"))
  expect(full).not.toContain("5-hour limit")
  expect(full).not.toContain("░")

  app.mockInput.pressKey("r")
  const stale = await app.waitForFrame((frame) => frame.includes("These are the last known numbers"))
  expect(stale).toContain("100%")
})

test.each<[string, ReadUsage, string]>([
  ["nobody is signed in", async () => undefined, "Sign in with /configure"],
  ["the account has no limits", async () => ({ fiveHour: null, weekly: null }), "No usage limits are set"],
  ["the backend reports none", async () => null, "No usage limits are set"],
  ["the request fails", () => Promise.reject(new Error("offline")), "Couldn't load your usage limits"],
])("says so when %s", async (_name, read, text) => {
  await using app = await setup({ view: "dialog", read })
  await app.waitForFrame((frame) => frame.includes(text))
})

test("warns once per window above 70%, and not below", async () => {
  const state = { spent: 21, resetsAt: "2030-01-13T00:00:00.000Z", duration: "1w", reads: 0 }
  await using app = await setup({
    view: "warning",
    read: async () => {
      state.reads++
      return {
        fiveHour: null,
        weekly: { spent: state.spent, limit: 30, resetsAt: state.resetsAt, duration: state.duration },
      }
    },
  })
  await app.waitForFrame((frame) => frame.includes("ready"))

  const answer = async () => {
    const before = state.reads
    app.events.emit({
      id: `evt_${before}`,
      created: before,
      type: "session.execution.succeeded",
      durable: { aggregateID: sessionID, seq: before + 1, version: 1 },
      data: { sessionID },
    })
    await app.waitFor(() => state.reads > before, { maxPasses: 100 })
    await app.renderOnce()
  }

  await answer()
  expect(app.captureCharFrame()).not.toContain("weekly limit")

  state.spent = 21.6
  await answer()
  await app.waitForFrame(
    (frame) => frame.includes("72% of your weekly limit used") && frame.includes("$21.60 of $30 · Resets"),
  )

  state.spent = 24
  await answer()
  expect(app.captureCharFrame()).not.toContain("80% of your weekly limit used")

  // The next window, which AIGW has since made a day long.
  state.resetsAt = "2030-01-14T00:00:00.000Z"
  state.duration = "1d"
  await answer()
  await app.waitForFrame((frame) => frame.includes("80% of your daily limit used"))
})

test("/usage opens the AIGW limits for a user without OpenCode Console", async () => {
  await using app = await createAppFixture()
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/usage")
  app.mockInput.pressEnter()
  // The test preload points the auth file at an empty home, so nobody is signed in and nothing is requested.
  const frame = await app.waitForFrame((frame) => frame.includes("Sign in with /configure to see your usage limits"))
  expect(frame).not.toContain("OpenCode Console")
})

test("a click on Usage under the prompt opens /usage", async () => {
  await using app = await createAppFixture()
  await app.ready
  const frame = await app.waitForFrame((frame) => frame.includes("Usage"))
  const lines = frame.split("\n")
  const y = lines.findIndex((line) => line.includes("Usage"))
  await app.mockMouse.click(lines[y]!.indexOf("Usage") + 1, y)
  await app.waitForFrame((frame) => frame.includes("Sign in with /configure to see your usage limits"))
})

const muted = RGBA.fromInts(100, 100, 100)
const warning = RGBA.fromInts(200, 200, 0)

async function footer(input: { width: number; sessionID?: string; subagent?: boolean }) {
  const context = {
    location: { directory: "/workspace" },
    theme: { text: { base: RGBA.fromInts(200, 200, 200), muted, feedback: { warning: { base: warning } } } },
    keymap: {
      shortcuts: (id: string) =>
        ({ "command.palette.show": ["ctrl+p"], "agent.cycle": ["shift+tab"], "session.child.first": ["ctrl+j"] })[id] ??
        [],
    },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => [sessionID, "child"],
        status: () => (input.subagent ? "running" : "idle"),
        get: () => ({ id: sessionID, location: { directory: "/workspace" } }),
        cost: () => 0.03,
        message: {
          list: () => [
            {
              id: "message",
              type: "assistant",
              model: { providerID: "provider", id: "model" },
              tokens: { input: 72_600, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ],
        },
      },
      shell: { list: () => [] },
      job: { list: () => [] },
      location: { model: { list: () => [{ providerID: "provider", id: "model", limit: { context: 260_000 } }] } },
    },
  } as unknown as Context
  const app = await testRender(
    () => (
      <box width="100%" flexDirection="row" justifyContent="space-between" gap={2}>
        <PromptFooter context={context} sessionID={input.sessionID} mode="normal" showDetails={true} />
      </box>
    ),
    { width: input.width, height: 1 },
  )
  await app.renderOnce()
  return { ...app, [Symbol.dispose]: () => app.renderer.destroy() }
}

test("shows the team limit under the prompt, and the key's without one", async () => {
  using app = await footer({ width: 100, sessionID })
  // Nothing has been read yet.
  expect(app.captureCharFrame()).toMatch(/\$0\.03 +Usage +ctrl\+p commands/)

  setLastUsage({ ...limits, weekly: { ...limits.weekly!, spent: 21 } })
  await app.renderOnce()
  expect(app.captureCharFrame()).toMatch(/\$0\.03 +Usage 70% +ctrl\+p commands/)
  expect(findText(app.renderer.root, "Usage")?.fg.toInts()).toEqual(muted.toInts())

  setLastUsage({ ...limits, weekly: { ...limits.weekly!, spent: 21.3 } })
  await app.renderOnce()
  expect(app.captureCharFrame()).toContain("Usage 71%")
  expect(findText(app.renderer.root, "Usage")?.fg.toInts()).toEqual(warning.toInts())

  setLastUsage({ ...limits, weekly: null })
  await app.renderOnce()
  expect(app.captureCharFrame()).toContain("Usage 1%")
})

test.each([
  { name: "a session at 80 columns", width: 80, sessionID, shown: true },
  { name: "a session at 76 columns", width: 76, sessionID, shown: false },
  { name: "a running subagent at 80 columns", width: 80, sessionID, subagent: true, shown: false },
  { name: "a running subagent at 120 columns", width: 120, sessionID, subagent: true, shown: true },
  { name: "the home screen at 80 columns", width: 80, shown: true },
  { name: "the home screen at 60 columns", width: 60, shown: false },
])("Usage gives way to the path and the hints: $name", async (input) => {
  setLastUsage(limits)
  using app = await footer(input)
  expect(app.captureCharFrame().includes("Usage 80%")).toBe(input.shown)
  expect(app.captureCharFrame()).toContain("ctrl+p commands")
})

test("keeps the last limits when a request fails, and drops them on sign-out", async () => {
  await Bun.write(
    authFilePath(),
    JSON.stringify({ access_token: "a", id_token: "b", expires_at: Date.now() + 60_000, user: { email: "a@b.c" } }),
  )
  const answer = (response: Response) => ({ fetchImpl: (async () => response) as unknown as typeof fetch })
  try {
    await readUsage(answer(Response.json(limits)))
    expect(lastUsage()).toEqual(limits)

    expect(readUsage(answer(new Response("{}", { status: 500 })))).rejects.toThrow("500")
    expect(lastUsage()).toEqual(limits)
  } finally {
    await rm(authFilePath())
  }

  await readUsage()
  expect(lastUsage()).toBeUndefined()
})

test("asks again once the limit under the prompt has reset", async () => {
  const state = { reads: 0 }
  await using app = await setup({
    view: "warning",
    read: async () => {
      state.reads++
      return limits
    },
  })
  await app.waitForFrame((frame) => frame.includes("ready"))
  // A limit a month away is longer than a timer can wait, and must not be asked for at once.
  setLastUsage({
    fiveHour: null,
    weekly: { ...limits.weekly!, resetsAt: new Date(Date.now() + 40 * 86400_000).toISOString() },
  })
  await app.renderOnce()
  expect(state.reads).toBe(0)

  const passed = { ...limits.weekly!, resetsAt: new Date(Date.now() - 1000).toISOString() }
  setLastUsage({ fiveHour: null, weekly: passed })
  await app.waitFor(() => state.reads === 1, { maxPasses: 100 })

  // A backend that repeats the reset that has passed is not asked over and over.
  setLastUsage({ fiveHour: null, weekly: { ...passed } })
  await Bun.sleep(50)
  expect(state.reads).toBe(1)
})

function findText(node: Renderable, text: string): TextRenderable | undefined {
  if (node instanceof TextRenderable && node.plainText.includes(text)) return node
  return node
    .getChildren()
    .map((child) => findText(child, text))
    .find((found) => found !== undefined)
}
