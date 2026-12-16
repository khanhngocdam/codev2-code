import { afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { ServerRef } from "@opencode/plugin/gui"
import type { Usage } from "../../gui-plugins/src/codev-account/contract"
import { resolveTemplate } from "@opencode/ui/context/i18n"
import en from "../../gui-plugins/src/codev-account/i18n/en"
import vi from "../../gui-plugins/src/codev-account/i18n/vi"
import { createUsage, limitTitle, ringState } from "../../gui-plugins/src/codev-account/usage"

const NOW = Date.parse("2026-12-16T03:00:00Z")

beforeEach(() => {
  jest.useFakeTimers()
  setSystemTime(NOW)
})

afterEach(() => {
  jest.useRealTimers()
  setSystemTime()
})

const usageOf = (email: string, spent: number, resetsAt = "2026-12-21T00:00:00Z"): Usage => ({
  email,
  fiveHour: null,
  weekly: { spent, limit: 30, resetsAt, duration: "1w" },
})

// The real model, with the request to main and the server's events faked at their boundary.
function fixture(read: (email: string, call: number) => Usage | null | Error) {
  const listeners = new Map<string, () => void>()
  const [email, setEmail] = createSignal<string | undefined>("an@example.com")
  const calls: string[] = []

  const data = {
    on: (type: string, listener: () => void) => {
      listeners.set(type, listener)

      return () => void listeners.delete(type)
    },
  }

  // SAFETY: the model reads only `data.on` of the server, and its listeners take nothing from the event.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
  const server = { data } as unknown as ServerRef

  const owned = createRoot((dispose) => ({
    dispose,
    usage: createUsage({
      email,
      server: () => server,
      read: async () => {
        const current = email() ?? ""
        calls.push(current)
        const result = read(current, calls.length)

        if (result instanceof Error) throw result

        return result
      },
    }),
  }))

  const flush = async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  }

  return {
    ...owned,
    calls,
    setEmail,
    flush,
    emit: (type: string) => listeners.get(type)?.(),
    advance: async (ms: number) => {
      jest.advanceTimersByTime(ms)
      await flush()
    },
  }
}

test("the numbers follow the work: at sign-in, while it runs, after it ends, and every few minutes", async () => {
  const model = fixture((email, call) => usageOf(email, call))
  await model.flush()
  expect(model.usage.value()?.weekly?.spent).toBe(1)

  // A long run of quick steps asks once per 30 seconds, not once per step.
  for (let step = 0; step < 29; step++) {
    model.emit("session.step.ended")
    await model.advance(1_000)
  }

  expect(model.calls).toHaveLength(1)
  await model.advance(1_000)
  expect(model.usage.value()?.weekly?.spent).toBe(2)

  // The end of the run asks soon, and again once the gateway has booked the spending. A pending step request is
  // dropped, since these two replace it.
  model.emit("session.step.ended")
  model.emit("session.execution.succeeded")
  await model.advance(3_000)
  expect(model.usage.value()?.weekly?.spent).toBe(3)
  await model.advance(17_000)
  expect(model.usage.value()?.weekly?.spent).toBe(4)
  await model.advance(60_000)
  expect(model.calls).toHaveLength(4)

  await model.advance(300_000 - 110_000)
  expect(model.calls).toHaveLength(5)
  model.dispose()
})

test("the numbers refresh once a limit has reset", async () => {
  const model = fixture((email, call) =>
    call === 1 ? usageOf(email, 29, "2026-12-16T03:01:00Z") : usageOf(email, 0, "2026-12-23T03:01:00Z"),
  )

  await model.flush()
  await model.advance(60_000)
  expect(model.calls).toHaveLength(1)
  await model.advance(15_000)
  expect(model.usage.value()?.weekly?.spent).toBe(0)
  model.dispose()
})

test("one account's numbers never show for another, or after signing out", async () => {
  const model = fixture((email) => (email.startsWith("an") ? usageOf(email, 12) : new Error("offline")))
  await model.flush()
  expect(model.usage.value()?.email).toBe("an@example.com")

  model.setEmail("binh@example.com")
  await model.flush()
  expect(model.usage.value()).toBeUndefined()

  model.setEmail(undefined)
  await model.flush()
  expect(model.usage.value()).toBeUndefined()
  await model.advance(600_000)
  expect(model.calls).toHaveLength(2)
  model.dispose()
})

test("a failed refresh keeps the last numbers and says they are old until one succeeds", async () => {
  const model = fixture((email, call) => (call === 2 ? new Error("offline") : usageOf(email, call)))
  await model.flush()
  model.usage.refresh()
  await model.flush()
  expect(model.usage.value()?.weekly?.spent).toBe(1)
  expect(model.usage.stale()).toBe(true)

  model.usage.refresh()
  await model.flush()
  expect(model.usage.value()?.weekly?.spent).toBe(3)
  expect(model.usage.stale()).toBe(false)
  model.dispose()
})

test("a backend without limits to report leaves nothing to show", async () => {
  const model = fixture(() => null)
  await model.flush()
  expect(model.usage.value()).toBeUndefined()
  expect(model.usage.stale()).toBe(false)
  model.dispose()
})

const limitOf = (spent: number, limit: number, duration: string) => ({ spent, limit, resetsAt: null, duration })

test("the ring follows the team limit, and the key's only without one", () => {
  const fiveHour = limitOf(5.82, 5, "5h")
  const weekly = limitOf(5.81, 30, "1w")
  expect(ringState({ email: "", fiveHour, weekly })).toEqual({
    limit: weekly,
    scope: "team",
    percent: 19,
    warning: false,
  })
  expect(ringState({ email: "", fiveHour, weekly: null })).toEqual({
    limit: fiveHour,
    scope: "key",
    percent: 100,
    warning: true,
  })
  expect(ringState({ email: "", fiveHour: null, weekly: null })).toMatchObject({ limit: null, percent: 0 })
})

test.each([
  [21, 70, false],
  [21.3, 71, true],
  [30, 100, true],
])("at $%p of $30 the ring shows %p% and its warning is %p", (spent, percent, warning) => {
  expect(ringState({ email: "", fiveHour: null, weekly: limitOf(spent, 30, "1w") })).toMatchObject({ percent, warning })
})

test.each([
  ["5h", "5-hour limit", "Hạn mức 5 giờ", "5-hour · all models", "5 giờ · mọi model"],
  ["4h", "4-hour limit", "Hạn mức 4 giờ", "4-hour · all models", "4 giờ · mọi model"],
  ["1d", "Daily limit", "Hạn mức hằng ngày", "Daily · all models", "Hằng ngày · mọi model"],
  ["3d", "3-day limit", "Hạn mức 3 ngày", "3-day · all models", "3 ngày · mọi model"],
  ["1w", "Weekly limit", "Hạn mức hằng tuần", "Weekly · all models", "Hằng tuần · mọi model"],
  ["1mo", "Monthly limit", "Hạn mức hằng tháng", "Monthly · all models", "Hằng tháng · mọi model"],
])("a limit of %s is named after that period", (duration, enKey, viKey, enTeam, viTeam) => {
  const name = (locale: string, messages: Record<string, string>, scope: "key" | "team") =>
    limitTitle(
      { t: (key, params) => resolveTemplate(messages[key] ?? key, params), locale: { locale: () => locale } },
      scope,
      limitOf(1, 5, duration),
    )

  expect([name("en", en, "key"), name("vi", vi, "key"), name("en", en, "team"), name("vi", vi, "team")]).toEqual([
    enKey,
    viKey,
    enTeam,
    viTeam,
  ])
})
