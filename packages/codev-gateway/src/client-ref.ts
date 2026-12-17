import { createHash, createHmac, randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { loadApiKey, loadGatewayUrl } from "./auth-file"
import { deadKeyType } from "./backend"

// "<key version>:<secret>", baked in by packages/cli/script/build.ts (see clientRefKeyDefine). Absent when running from
// source, where the CODEV_CLIENT_REF_KEY environment variable takes its place.
declare const CODEV_CLIENT_REF_KEY: string

// AIGW's request-provenance check, as in Codev v1: every inference request carries an HMAC-SHA256 over five facts about
// that request, keyed by a secret only this app and the gateway hold, so the gateway can tell Codev traffic from a
// copied API key used in another tool. Not a hard boundary (the secret ships inside the binary), but a bar against
// casual key sharing. The wire format is the gateway team's: change nothing here without them.
export const CLIENT_APP = "codev2-code"
const REQUEST_SOURCE = "user"

// What a session shows when the gateway refuses the key. The TUI shows this text; the desktop recognizes the error type
// and says the same in the app's language (packages/session-ui/src/timeline-next/errors.ts).
const DEAD_KEY_MESSAGE = "Your AIGW API key has expired. Please log in again."
const DEAD_KEY_TYPE = "aigw_key_expired"

export type ClientRefKey = { version: string; secret: string }

type Fetch = (input: Request | string | URL, init?: RequestInit) => Promise<Response>

// Gateway clock minus ours. The gateway answers a correctly signed request whose timestamp is more than 600s off with
// 408 and its own Date header; the retry that follows has to be stamped on the gateway's clock or it fails the same way.
let clockOffset = 0
let cachedClientId: { path: string; id: string } | undefined

/**
 * Wraps the server's one outbound fetch: signs the requests that go to the gateway, learns its clock from a 408 and
 * rewords its answer to a dead key. Model requests share that fetch with web fetch, MCP and other providers, which pass
 * through untouched: the headers carry the install id, which no third party should see.
 */
export function signedGatewayFetch(fetchFn: Fetch, version: string): Fetch {
  return async (input, init) => {
    const apiKey = new Headers(init?.headers).get("authorization")?.match(/^Bearer (.+)$/)?.[1]
    if (!init || !apiKey || !isGatewayRequest(input, apiKey)) return fetchFn(input, init)
    const key = clientRefKey()
    const response = await fetchFn(input, key ? await signRequest(init, { key, apiKey, version }) : init)
    const date = Date.parse(response.headers.get("date") ?? "")
    if (response.status === 408 && !Number.isNaN(date)) clockOffset = date - Date.now()
    if (response.ok) return response
    return explainDeadKey(response)
  }
}

/**
 * LiteLLM words a dead key for gateway admins ("Invalid proxy server token passed", with the key's tail and hash), and
 * the session shows that message as is. The answer becomes a 401 that says what to do; 401 also where an older LiteLLM
 * answers an expired key with 400, so the session reads it as an authentication failure.
 */
async function explainDeadKey(response: Response) {
  if (!(await deadKeyType(response))) return response
  return Response.json({ error: { message: DEAD_KEY_MESSAGE, type: DEAD_KEY_TYPE, code: "401" } }, { status: 401 })
}

/**
 * "<key version>.<base64url HMAC-SHA256>" over the five facts, newline-joined in this exact order with no trailing
 * newline. The gateway recomputes it from the headers it receives, so every value must be the exact string sent. The
 * secret is used as its UTF-8 bytes.
 */
export function clientRef(
  key: ClientRefKey,
  facts: { ts: string; contentLength: string; clientId: string; apiKey: string; source: string },
) {
  const keyHash = createHash("sha256").update(facts.apiKey).digest("hex")
  const mac = createHmac("sha256", key.secret)
    .update([facts.ts, facts.contentLength, facts.clientId, keyHash, facts.source].join("\n"))
    .digest("base64url")
  return `${key.version}.${mac}`
}

/** Undefined for anything malformed: at runtime a bad key must cost the signature, never the request. */
export function parseClientRefKey(raw: string | undefined): ClientRefKey | undefined {
  const match = raw?.trim().match(/^(\d+):(.+)$/)
  if (!match?.[1] || !match[2]) return undefined
  return { version: match[1], secret: match[2] }
}

/**
 * The key as a JS string literal for the build's `define`. Unset gives "", a build that signs nothing; set but malformed
 * fails the build, since a release that silently stopped signing would be refused on every request.
 */
export function clientRefKeyDefine(raw = process.env.CODEV_CLIENT_REF_KEY) {
  if (!raw) return JSON.stringify("")
  if (!parseClientRefKey(raw)) throw new Error("CODEV_CLIENT_REF_KEY must be <key version>:<secret>, e.g. 1:9f2c...")
  return JSON.stringify(raw.trim())
}

function clientRefKey() {
  const baked = typeof CODEV_CLIENT_REF_KEY === "string" ? CODEV_CLIENT_REF_KEY : ""
  return parseClientRefKey(baked || process.env.CODEV_CLIENT_REF_KEY)
}

// The gateway the SSO login recorded, or the gateway key itself: an install configured by typing the gateway URL and a
// key records no URL. A stored key with a provider id belongs to a provider the user named, not to the gateway.
function isGatewayRequest(input: Request | string | URL, apiKey: string) {
  const gateway = hostOf(loadGatewayUrl())
  if (gateway !== undefined && gateway === hostOf(input instanceof Request ? input.url : String(input))) return true
  const stored = loadApiKey()
  return stored?.apiKey === apiKey && !stored.providerId
}

async function signRequest(init: RequestInit, input: { key: ClientRefKey; apiKey: string; version: string }) {
  // The signature covers Content-Length, and a streamed body has none until it is read: buffer it so the length signed
  // is the length sent.
  const body =
    init.body instanceof ReadableStream ? new Uint8Array(await new Response(init.body).arrayBuffer()) : init.body
  const facts = {
    ts: String(Math.floor((Date.now() + clockOffset) / 1000)),
    contentLength: bodyLength(body),
    clientId: loadClientId(),
    apiKey: input.apiKey,
    source: REQUEST_SOURCE,
  }
  const headers = new Headers(init.headers)
  headers.set("x-client-app", CLIENT_APP)
  headers.set("x-client-version", input.version)
  headers.set("x-request-source", facts.source)
  headers.set("x-client-id", facts.clientId)
  headers.set("x-client-ts", facts.ts)
  headers.set("x-client-ref", clientRef(input.key, facts))
  return { ...init, headers, body }
}

// The byte length fetch puts in Content-Length; "" where it sends none.
function bodyLength(body: RequestInit["body"]) {
  if (typeof body === "string") return String(Buffer.byteLength(body))
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return String(body.byteLength)
  return ""
}

function hostOf(url: string | null) {
  if (!url || !URL.canParse(url)) return undefined
  return new URL(url).host
}

// X-Client-Id: one random 32-hex id per machine, minted on first use, so the gateway can count how many installs share
// one API key. Nothing about the machine or the user is in it. It sits beside the auth file Codev v1 and the hub already
// share, so someone running v1 and v2 side by side does not look like two people on one key.
function loadClientId() {
  const path = join(process.env.CODEV_TEST_HOME ?? homedir(), ".codev", "client-id")
  if (cachedClientId?.path === path) return cachedClientId.id
  const id = readClientId(path) ?? mintClientId(path)
  cachedClientId = { path, id }
  return id
}

function readClientId(path: string) {
  try {
    const value = readFileSync(path, "utf8").trim()
    return /^[0-9a-f]{32}$/.test(value) ? value : undefined
  } catch {
    return undefined
  }
}

function mintClientId(path: string) {
  const id = randomUUID().replaceAll("-", "")
  // Best effort: with an unwritable home the id lasts for this process only.
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, id, { mode: 0o600 })
  } catch {}
  return id
}
