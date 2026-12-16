import { expect, test } from "bun:test"
import { formatSessionCost, limitPeriod, usedPercent } from "../src/usage"

test.each([
  [0, "$0.00"],
  [0.00057, "$0.0006"],
  [0.005, "$0.005"],
  [0.01, "$0.01"],
  [1.2345, "$1.23"],
])("a session that cost %p dollars shows %p", (amount, text) => {
  expect(formatSessionCost("en", amount)).toBe(text)
})

test.each([
  [1.65, 5, 33],
  [8.7, 30, 29],
  // 100% is kept for a limit that is really used up.
  [4.999, 5, 99],
  [5.2, 5, 100],
  [0, 0, 100],
])("$%p of $%p is %p%", (spent, limit, percent) => {
  expect(usedPercent({ spent, limit, resetsAt: null, duration: "1w" })).toBe(percent)
})

test.each([
  ["4h", { count: 4, unit: "hour" }],
  ["1d", { count: 1, unit: "day" }],
  ["2w", { count: 2, unit: "week" }],
  ["1mo", { count: 1, unit: "month" }],
  // AIGW resets these on Mondays and on the first of the month.
  ["7d", { count: 1, unit: "week" }],
  ["30d", { count: 1, unit: "month" }],
  ["soon", undefined],
] as const)("AIGW's %p is read as %p", (duration, period) => {
  expect(limitPeriod(duration)).toEqual(period)
})
