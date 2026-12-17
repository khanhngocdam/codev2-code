import { app } from "electron"
import { resolveIdentity, type Channel } from "./identity"

const raw = import.meta.env.OPENCODE_CHANNEL

export const CHANNEL: Channel = raw === "local" || raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

export const VERSION = app.isPackaged ? app.getVersion() : (process.env.OPENCODE_VERSION ?? app.getVersion())

const identity = resolveIdentity(CHANNEL, app.isPackaged)

export const APP_NAME = identity.appName

export const APP_ID = identity.appID

export const APP_USER_MODEL_ID = identity.appUserModelID

// Prod shares v1's app ID so that it updates v1 in place, but v1's userData folder is named after that ID too: keep
// this one separate so that neither version reads the other's window state, stores or single-instance lock.
export const USER_DATA_DIR = app.isPackaged && CHANNEL === "prod" ? "ai.codev2.desktop" : APP_ID
