import { app } from "electron"

type Channel = "local" | "dev" | "beta" | "prod"

const raw = import.meta.env.OPENCODE_CHANNEL

export const CHANNEL: Channel = raw === "local" || raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

export const VERSION = app.isPackaged ? app.getVersion() : (process.env.OPENCODE_VERSION ?? app.getVersion())

const appNames = {
  local: "Codev Code 2.0 Dev",
  dev: "Codev Code 2.0 Dev",
  beta: "Codev Code 2.0 Beta",
  prod: "Codev Code 2.0",
} satisfies Record<Channel, string>

// Codev v1's app IDs, so that each channel updates its v1 counterpart in place. App IDs never name codev2.
const appIDs = {
  local: "ai.codev.desktop.dev",
  dev: "ai.codev.desktop.dev",
  beta: "ai.codev.desktop.beta",
  prod: "ai.codev.desktop",
} satisfies Record<Channel, string>

// v1 names its userData folder after the app ID: keep ours apart so that neither version reads the other's window
// state, stores or single-instance lock. These are the folders earlier Codev2 builds already use.
const userDataDirs = {
  local: "ai.codev2.desktop.dev",
  dev: "ai.codev2.desktop.dev",
  beta: "ai.codev2.desktop.beta",
  prod: "ai.codev2.desktop",
} satisfies Record<Channel, string>

// Local renderer/server mode keeps the dev application identity.
export const APP_NAME = app.isPackaged ? appNames[CHANNEL] : "Codev Code 2.0 Dev"

export const APP_ID = app.isPackaged ? appIDs[CHANNEL] : appIDs.dev

export const USER_DATA_DIR = app.isPackaged ? userDataDirs[CHANNEL] : userDataDirs.dev
