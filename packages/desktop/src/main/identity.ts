import path from "node:path"

export type Channel = "local" | "dev" | "beta" | "prod"

const appNames: Record<Channel, string> = {
  local: "Codev Code 2.0 Dev",
  dev: "Codev Code 2.0 Dev",
  beta: "Codev Code 2.0 Beta",
  prod: "Codev Code 2.0",
}

// Codev v1's app IDs, so that each channel updates its v1 counterpart in place. App IDs never name codev2.
const appIDs: Record<Channel, string> = {
  local: "ai.codev.desktop.dev",
  dev: "ai.codev.desktop.dev",
  beta: "ai.codev.desktop.beta",
  prod: "ai.codev.desktop",
}

// v1 names its userData folder after the app ID: keep ours apart so that neither version reads the other's window
// state, stores or single-instance lock.
const userDataDirs: Record<Channel, string> = {
  local: "ai.codev2.desktop.dev",
  dev: "ai.codev2.desktop.dev",
  beta: "ai.codev2.desktop.beta",
  prod: "ai.codev2.desktop",
}

// Unpackaged dev runs keep the dev profile directory, but use a separate Windows
// AppUserModelID: Electron writes a Start Menu `Electron.lnk` with the active AUMID on the first
// toast, which would otherwise shadow the installed OpenCode Dev shortcut and route its toast
// clicks to bare `electron.exe`.
const LOCAL_APP_USER_MODEL_ID = "ai.codev.desktop.local"

export function resolveIdentity(channel: Channel, packaged: boolean) {
  return {
    appName: packaged ? appNames[channel] : "Codev Code 2.0 Dev",
    appID: packaged ? appIDs[channel] : appIDs.dev,
    appUserModelID: packaged ? appIDs[channel] : LOCAL_APP_USER_MODEL_ID,
    userDataDir: packaged ? userDataDirs[channel] : userDataDirs.dev,
  }
}

export function isCollidingDevShortcut(
  shortcut: { readonly appUserModelId?: string; readonly target: string },
  appUserModelID: string,
  execPath: string,
) {
  if (!shortcut.appUserModelId) return false

  if (shortcut.appUserModelId.toLowerCase() !== appUserModelID.toLowerCase()) return false

  return path.win32.normalize(shortcut.target).toLowerCase() !== path.win32.normalize(execPath).toLowerCase()
}
