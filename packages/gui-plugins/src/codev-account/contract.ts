import { Schema } from "effect"
import { IntegrationID } from "@opencode/schema/integration-id"
import { Ipc } from "@opencode/plugin/gui"

/** The signed-in CoDev identity, read from the SSO auth file Codev v1 and CodevHub share. */
export const Account = Schema.Struct({ email: Schema.String, displayName: Schema.String })

export type Account = typeof Account.Type

/** Where the one sign-in that main runs for every window stands. */
export const SignIn = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("idle") }),
  /** The browser sign-in runs; `url` is the authorize page, for a browser that did not open or cannot call back. */
  Schema.Struct({ phase: Schema.Literal("browser"), url: Schema.optional(Schema.String) }),
  /** Signed in; main fetches the gateway configuration, its key and models, and writes the provider block. */
  Schema.Struct({ phase: Schema.Literal("configuring") }),
])

export type SignIn = typeof SignIn.Type

export const AccountState = Schema.Struct({
  /** Null while signed out, and once the IdP has rejected the session. */
  account: Schema.NullOr(Account),
  /**
   * The launch check found the SSO session behind an SSO-issued gateway key dead: the IdP rejected its refresh token
   * (sessions last about 30 days), or the user signed out. CoDev must not be used until the user signs in again.
   */
  expired: Schema.Boolean,
  signIn: SignIn,
})

export type AccountState = typeof AccountState.Type

/** What a sign-in or a new provider leaves for the window, which alone writes to the local server. */
export const SignInResult = Schema.Union([
  /**
   * The provider block is written; the window stores `apiKey` as the `providerID` credential, labelled `name` (a
   * custom provider's own name; the gateway's credential has none and takes the window's label).
   */
  Schema.Struct({
    status: Schema.Literal("configured"),
    providerID: IntegrationID,
    apiKey: Schema.String,
    name: Schema.optional(Schema.String),
  }),
  /** The gateway key works and lists these models; the window asks for the default one and calls `complete`. */
  Schema.Struct({ status: Schema.Literal("models"), models: Schema.Array(Schema.String) }),
  /** Signed in, but the gateway issued no key; `reason` is its refusal, when it gave one. The window asks for a key. */
  Schema.Struct({ status: Schema.Literal("needs-key"), reason: Schema.optional(Schema.String) }),
  /** The endpoint answered with no models, so nothing was written. */
  Schema.Struct({ status: Schema.Literal("no-models") }),
  /** A custom provider's name maps to the id of the gateway or a hidden provider; nothing was written. */
  Schema.Struct({ status: Schema.Literal("reserved"), providerID: Schema.String }),
  /** The user cancelled, or a sign-out ended the sign-in. */
  Schema.Struct({ status: Schema.Literal("cancelled") }),
])

export type SignInResult = typeof SignInResult.Type

/** The launch check of the stored gateway key. An expired SSO session is reported through `AccountState.expired`. */
export const KeyCheck = Schema.Union([
  /** Nothing to do: the key works, nothing is stored, or the gateway could not be reached to say otherwise. */
  Schema.Struct({ status: Schema.Literal("ok") }),
  /** The gateway rejected the key and the SSO session minted a new one; the window stores it. */
  Schema.Struct({ status: Schema.Literal("refreshed"), providerID: IntegrationID, apiKey: Schema.String }),
  /** The gateway rejected the key and no new one could be minted without signing in. */
  Schema.Struct({ status: Schema.Literal("rejected") }),
])

export type KeyCheck = typeof KeyCheck.Type

/** One usage limit AIGW enforces for the user, in dollars. */
export const UsageLimit = Schema.Struct({
  spent: Schema.Finite,
  limit: Schema.Finite,
  /** When the spend returns to zero, as an ISO 8601 time; null when AIGW names none. */
  resetsAt: Schema.NullOr(Schema.String),
  /** How long the limit runs before it resets, as AIGW writes it, such as `5h` or `1w`. */
  duration: Schema.String,
})

export type UsageLimit = typeof UsageLimit.Type

/** The signed-in user's usage limits. A limit is null when the backend reports none. */
export const Usage = Schema.Struct({
  /** Whose limits these are, so a window never shows them to the next account. */
  email: Schema.String,
  /** The limit on the user's key: 5 hours at first, now whatever its `duration` says. */
  fiveHour: Schema.NullOr(UsageLimit),
  /** The limit on the user's team membership: a week at first, now whatever its `duration` says. */
  weekly: Schema.NullOr(UsageLimit),
})

export type Usage = typeof Usage.Type

/** CoDev sign-in, sign-out and the gateway key, which need Node and the shared auth file in main. */
export const CodevAccount = Ipc.define({
  id: "codev-account",
  state: AccountState,
  methods: {
    /** Signs in with SSO in the browser, or joins the sign-in that runs, and lists the gateway's models. */
    signIn: { output: SignInResult },
    /** Writes the gateway's provider block with this default model and keeps its key, after a `models` result. */
    complete: { input: Schema.String, output: SignInResult },
    /** Hands main the callback URL or code pasted by hand; resolves an error to show, or null once accepted. */
    submitCode: { input: Schema.String, output: Schema.NullOr(Schema.String) },
    /** Cancels the sign-in that runs. */
    cancel: {},
    /** Lists the gateway's models with a key the user entered, after a sign-in that ended in `needs-key`. */
    useKey: { input: Schema.String, output: SignInResult },
    /** Adds a user-named OpenAI-compatible provider: lists its models with the key, then writes its keyless block. */
    addProvider: {
      input: Schema.Struct({ name: Schema.String, baseUrl: Schema.String, apiKey: Schema.String }),
      output: SignInResult,
    },
    /** Ends the SSO session, as `codevhub logout` does; an SSO-issued gateway key then holds every window until a sign-in. */
    signOut: {},
    /** Checks the stored gateway key once per launch. Later calls answer `ok`. */
    check: { output: KeyCheck },
    /**
     * Reads the user's usage limits. Null when the CoDev backend cannot report any; rejects while it cannot be
     * reached or nobody is signed in.
     */
    usage: { output: Schema.NullOr(Usage) },
  },
  events: {
    /** The app menu asks this window to open the sign-in dialog. */
    signIn: Schema.Null,
  },
})
