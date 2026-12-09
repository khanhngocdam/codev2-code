import { isSkillHubError, type SkillHubError } from "@opencode/client/promise"

/** A failed hub call as the views key off it: the server's code, and its own words. */
export type HubFailure = Pick<SkillHubError, "code" | "message">

/** A hub call's outcome, with its failure already read. */
export type HubResult<T> = { ok: true; value: T } | { ok: false; failure: HubFailure }

// v1's hubError. The server answers hub failures with a SkillHubError carrying a machine-readable code
// (`already-installed` drives the overwrite offer, `auth` the sign-in prompt, `network` the unreachable state); a
// transport failure or a bad response is a ClientError that still carries a message.
export function hubFailure(error: Error | SkillHubError): HubFailure {
  if (isSkillHubError(error)) return { code: error.code, message: error.message }

  return { code: "unknown", message: error.message }
}

/** Settles a hub call, reading its failure where the client throws it. */
export function settle<T>(call: Promise<T>): Promise<HubResult<T>> {
  return call.then(
    (value) => ({ ok: true, value }),
    (error: Error | SkillHubError) => ({ ok: false, failure: hubFailure(error) }),
  )
}
