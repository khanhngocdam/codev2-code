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

const appIDs = {
  local: "ai.codev2.desktop.dev",
  dev: "ai.codev2.desktop.dev",
  beta: "ai.codev2.desktop.beta",
  prod: "ai.codev.desktop",
} satisfies Record<Channel, string>

// Local renderer/server mode keeps the dev application identity.
export const APP_NAME = app.isPackaged ? appNames[CHANNEL] : "Codev Code 2.0 Dev"

export const APP_ID = app.isPackaged ? appIDs[CHANNEL] : "ai.codev2.desktop.dev"

// Prod shares v1's app ID so that it updates v1 in place, but v1's userData folder is named after that ID too: keep
// this one separate so that neither version reads the other's window state, stores or single-instance lock.
export const USER_DATA_DIR = app.isPackaged && CHANNEL === "prod" ? "ai.codev2.desktop" : APP_ID
