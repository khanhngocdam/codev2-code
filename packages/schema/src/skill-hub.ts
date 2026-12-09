export * as SkillHub from "./skill-hub.js"

import { Schema } from "effect"
import { optional } from "./schema.js"
import { SkillStack } from "./skill-stack.js"

// Fork-only: the wire shapes for single CoDev SkillHub skills — browse, detail,
// install — restated from @codev/skillhub's HubSkillCard / HubSkillDetail /
// InstallResult so the protocol depends only on Schema. Scope, agents, and
// placements are the Skill Stack ones: a single skill and a stack land in the
// same directories by the same rules.

export const Sort = Schema.Literals(["featured", "newest", "downloads", "rating"]).annotate({
  identifier: "SkillHub.Sort",
})
export type Sort = typeof Sort.Type

export const Domain = Schema.Literals(["developer", "personal-assistant", "workflow-builder"]).annotate({
  identifier: "SkillHub.Domain",
})
export type Domain = typeof Domain.Type

export const Card = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  provider: Schema.String,
  description: Schema.String,
  version: Schema.String,
  publishedAt: Schema.Union([Schema.String, Schema.Null]),
  downloadCount: Schema.Number,
  stars: Schema.Number,
  totalRatings: Schema.Number,
  targetRole: optional(Schema.String),
  author: optional(
    Schema.Struct({
      name: optional(Schema.String),
      avatar: optional(Schema.Union([Schema.String, Schema.Null])),
      username: optional(Schema.String),
    }),
  ),
  metadata: optional(
    Schema.Struct({
      tags: optional(Schema.Array(Schema.String)),
      category: optional(Schema.String),
      domain: optional(Schema.String),
      publisher: optional(Schema.String),
    }),
  ),
  runtimes: optional(Schema.Array(Schema.Struct({ name: Schema.String, color: optional(Schema.String) }))),
}).annotate({ identifier: "SkillHub.Card" })
export interface Card extends Schema.Schema.Type<typeof Card> {}

export const BrowseResult = Schema.Struct({
  items: Schema.Array(Card),
  pagination: Schema.Struct({
    page: Schema.Number,
    limit: Schema.Number,
    total: Schema.Number,
    totalPages: Schema.Number,
  }),
}).annotate({ identifier: "SkillHub.BrowseResult" })
export interface BrowseResult extends Schema.Schema.Type<typeof BrowseResult> {}

export const Detail = Schema.Struct({
  ...Card.fields,
  slug: optional(Schema.String),
  displayName: optional(Schema.String),
  summary: optional(Schema.String),
  changelog: optional(Schema.String),
  // SKILL.md (and every other text file) arrives inlined — no second call.
  files: Schema.Array(Schema.Struct({ filePath: Schema.String, content: Schema.String })),
}).annotate({ identifier: "SkillHub.Detail" })
export interface Detail extends Schema.Schema.Type<typeof Detail> {}

export const InstallInput = Schema.Struct({
  scope: SkillStack.Scope,
  // CoDev Code is folded in server-side whatever the client sends.
  agents: Schema.Array(SkillStack.Agent),
  // Replace an existing install. Without it a collision is refused with the
  // `already-installed` code so the client can ask first.
  force: Schema.Boolean,
}).annotate({ identifier: "SkillHub.InstallInput" })
export interface InstallInput extends Schema.Schema.Type<typeof InstallInput> {}

export const InstallOutcome = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: optional(Schema.String),
  dir: Schema.String,
  placements: Schema.Array(SkillStack.Placement),
}).annotate({ identifier: "SkillHub.InstallOutcome" })
export interface InstallOutcome extends Schema.Schema.Type<typeof InstallOutcome> {}
