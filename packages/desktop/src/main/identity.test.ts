import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev2.desktop.dev",
    appUserModelID: "ai.codev2.desktop.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Codev Code 2.0 Beta",
    appID: "ai.codev2.desktop.beta",
    appUserModelID: "ai.codev2.desktop.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Codev Code 2.0",
    appID: "ai.codev.desktop",
    appUserModelID: "ai.codev.desktop",
  },
  {
    channel: "local",
    packaged: false,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev2.desktop.dev",
    appUserModelID: "ai.codev2.desktop.local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev2.desktop.dev",
    appUserModelID: "ai.codev2.desktop.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.codev2.desktop.dev\\Codev Code 2.0 Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "ai.codev2.desktop.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "AI.Codev2.Desktop.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "ai.codev2.desktop.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "ai.codev2.desktop.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "ai.codev2.desktop.dev", installedExe)).toBe(expected)
})
