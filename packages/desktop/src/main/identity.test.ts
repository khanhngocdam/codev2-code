import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev.desktop.dev",
    appUserModelID: "ai.codev.desktop.dev",
    userDataDir: "ai.codev2.desktop.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Codev Code 2.0 Beta",
    appID: "ai.codev.desktop.beta",
    appUserModelID: "ai.codev.desktop.beta",
    userDataDir: "ai.codev2.desktop.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Codev Code 2.0",
    appID: "ai.codev.desktop",
    appUserModelID: "ai.codev.desktop",
    userDataDir: "ai.codev2.desktop",
  },
  {
    channel: "local",
    packaged: false,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev.desktop.dev",
    appUserModelID: "ai.codev.desktop.local",
    userDataDir: "ai.codev2.desktop.dev",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Codev Code 2.0 Dev",
    appID: "ai.codev.desktop.dev",
    appUserModelID: "ai.codev.desktop.local",
    userDataDir: "ai.codev2.desktop.dev",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID, userDataDir }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID, userDataDir })
  },
)

test.each(["local", "dev", "beta", "prod"] as const)(
  "%s takes v1's app ID but never v1's data folder (v1 names it after the app ID)",
  (channel) => {
    const identity = resolveIdentity(channel, channel !== "local")
    expect(identity.appID).not.toContain("codev2")
    expect(identity.appUserModelID).not.toContain("codev2")
    expect(identity.userDataDir).not.toBe(identity.appID)
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.codev.desktop.dev\\Codev Code 2.0 Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "ai.codev.desktop.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "AI.Codev.Desktop.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "ai.codev.desktop.local", target: devElectron },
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
    shortcut: { appUserModelId: "ai.codev.desktop.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "ai.codev.desktop.dev", installedExe)).toBe(expected)
})
