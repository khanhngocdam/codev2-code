import { Location } from "@opencode/schema/location"
import { SkillHub } from "@opencode/schema/skill-hub"
import { SkillStack } from "@opencode/schema/skill-stack"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

// The server reaches schema types only through protocol, so the wire shapes this group speaks are re-exported here for
// its handler.
export { SkillHub, SkillStack }

// Fork-only, ported from Codev v1's `server.skillhub` group: the CoDev SkillHub skill and Skill Stack routes. All hub
// HTTP happens in the server, so every client shares one implementation, and an install lands on the host that runs
// the agent. New to v2, so the routes are experimental: /api/experimental/skillhub, `experimental.skillhub.*`.

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."

// One error shape with a machine-readable code: the clients key their UI off it (`already-installed` drives an
// overwrite offer, `network` the hub-unreachable state, `auth` a sign-in prompt) instead of parsing English.
export class SkillHubError extends Schema.TaggedError<SkillHubError>()(
  "SkillHubError",
  { code: SkillStack.ErrorCode, message: Schema.String },
  { httpApiStatus: 400 },
) {}

const BrowseQuery = Schema.Struct({
  ...LocationQuery.fields,
  search: Schema.optional(Schema.String),
  page: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  // The hub clamps to 1-50; refusing above that here saves a round trip.
  limit: Schema.optional(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
  ),
}).annotate({ identifier: "SkillStack.BrowseQuery" })

const SkillBrowseQuery = Schema.Struct({
  ...BrowseQuery.fields,
  sort: Schema.optional(SkillHub.Sort),
  domain: Schema.optional(SkillHub.Domain),
}).annotate({ identifier: "SkillHub.BrowseQuery" })

const root = "/api/experimental/skillhub/stack"
const skillRoot = "/api/experimental/skillhub/skill"

export const SkillHubGroup = HttpApiGroup.make("server.skillhub")
  .add(
    HttpApiEndpoint.get("skillhub.stack.list", root, {
      query: BrowseQuery,
      success: Location.response(SkillStack.BrowseResult),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.stack.list",
          summary: "List Skill Stacks",
          description: `${EXPERIMENTAL} Browse the public Skill Stacks on the CoDev SkillHub.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.stack.prepare", `${root}/:slug/prepare`, {
      params: { slug: Schema.String },
      query: LocationQuery,
      payload: SkillStack.PrepareInput,
      success: Location.response(SkillStack.Prepared),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.stack.prepare",
          summary: "Prepare a Skill Stack install",
          description: `${EXPERIMENTAL} Download and plan a Skill Stack against the location without writing anything. Returns the skills it holds, which are already installed, and a stagingID to install with.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.stack.install", `${root}/install`, {
      query: LocationQuery,
      payload: SkillStack.InstallInput,
      success: Location.response(SkillStack.Outcome),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.stack.install",
          summary: "Install a prepared Skill Stack",
          description: `${EXPERIMENTAL} Install every skill from a prepared staging, skipping or overwriting the ones already installed.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.delete("skillhub.stack.discard", `${root}/staging/:stagingID`, {
      params: { stagingID: Schema.String },
      query: LocationQuery,
      success: HttpApiSchema.NoContent,
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.stack.discard",
          summary: "Discard a prepared Skill Stack",
          description: `${EXPERIMENTAL} Drop a staging without installing it.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("skillhub.skill.list", skillRoot, {
      query: SkillBrowseQuery,
      success: Location.response(SkillHub.BrowseResult),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.skill.list",
          summary: "List skills",
          description: `${EXPERIMENTAL} Browse the public skills on the CoDev SkillHub.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("skillhub.skill.get", `${skillRoot}/:idOrName`, {
      params: { idOrName: Schema.String },
      query: LocationQuery,
      success: Location.response(SkillHub.Detail),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.skill.get",
          summary: "Get a skill",
          description: `${EXPERIMENTAL} A skill's full detail by id or name, with its text files inlined.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("skillhub.skill.install", `${skillRoot}/:id/install`, {
      params: { id: Schema.String },
      query: LocationQuery,
      payload: SkillHub.InstallInput,
      success: Location.response(SkillHub.InstallOutcome),
      error: SkillHubError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skillhub.skill.install",
          summary: "Install a skill",
          description: `${EXPERIMENTAL} Download and install one skill into the location's project (or globally). Refuses an existing install with \`already-installed\` unless force is set.`,
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "skillhub",
      description: "Experimental CoDev SkillHub routes: skills and Skill Stacks.",
    }),
  )
