export * as SkillStack from "./skill-stack.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

// Fork-only: the wire shapes for CoDev SkillHub Skill Stacks — a public hub
// namespace whose skills install as one bundle. They mirror @codev/skillhub's
// StackCard / StackPlan / StackInstallResult, restated here so the protocol
// depends only on Schema (the node-only package stays behind the server).

export const Agent = Schema.Literals(["claude", "codex", "opencode", "codev"]).annotate({
  identifier: "SkillStack.Agent",
})
export type Agent = typeof Agent.Type

// "project" resolves server-side to the request location's project root; the
// client never names a directory, so it cannot point an install off-project.
export const Scope = Schema.Literals(["project", "global"]).annotate({ identifier: "SkillStack.Scope" })
export type Scope = typeof Scope.Type

export const InstallMode = Schema.Literals(["skip-existing", "overwrite"]).annotate({
  identifier: "SkillStack.InstallMode",
})
export type InstallMode = typeof InstallMode.Type

export const ErrorCode = Schema.Literals([
  "auth",
  "not-found",
  "already-installed",
  "network",
  "expired",
  "unknown",
]).annotate({ identifier: "SkillStack.ErrorCode" })
export type ErrorCode = typeof ErrorCode.Type

export const SkillPreview = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  version: Schema.String,
  stars: Schema.Number,
  downloadCount: Schema.Number,
}).annotate({ identifier: "SkillStack.SkillPreview" })
export interface SkillPreview extends Schema.Schema.Type<typeof SkillPreview> {}

export const Card = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  owner: Schema.Struct({
    username: optional(Schema.String),
    firstName: optional(Schema.String),
    lastName: optional(Schema.String),
    avatarUrl: optional(Schema.Union([Schema.String, Schema.Null])),
  }),
  memberCount: Schema.Number,
  skillCount: Schema.Number,
  updatedAt: Schema.Union([Schema.String, Schema.Null]),
  // At most six per stack whatever skillCount says — a preview, not the contents.
  skills: Schema.Array(SkillPreview),
  previewTruncated: Schema.Boolean,
}).annotate({ identifier: "SkillStack.Card" })
export interface Card extends Schema.Schema.Type<typeof Card> {}

export const BrowseResult = Schema.Struct({
  items: Schema.Array(Card),
  pagination: Schema.Struct({
    page: Schema.Number,
    limit: Schema.Number,
    total: Schema.Number,
    totalPages: Schema.Number,
  }),
  totalStacks: Schema.Number,
}).annotate({ identifier: "SkillStack.BrowseResult" })
export interface BrowseResult extends Schema.Schema.Type<typeof BrowseResult> {}

export const PrepareInput = Schema.Struct({
  scope: Scope,
  // CoDev Code is folded in server-side whatever the client sends.
  agents: Schema.Array(Agent),
}).annotate({ identifier: "SkillStack.PrepareInput" })
export interface PrepareInput extends Schema.Schema.Type<typeof PrepareInput> {}

export const Skipped = Schema.Struct({
  name: Schema.String,
  reason: Schema.String,
}).annotate({ identifier: "SkillStack.Skipped" })
export interface Skipped extends Schema.Schema.Type<typeof Skipped> {}

export const PreparedSkill = Schema.Struct({
  name: Schema.String,
  files: Schema.Number,
  bytes: Schema.Number,
  // Everything this skill would write: the real copy plus any agent links.
  destinations: Schema.Array(Schema.String),
  // True when any destination already exists on disk.
  conflict: Schema.Boolean,
}).annotate({ identifier: "SkillStack.PreparedSkill" })
export interface PreparedSkill extends Schema.Schema.Type<typeof PreparedSkill> {}

// What prepare hands back: the archive is downloaded, parsed, and planned
// against the target, but nothing has been written. The client shows the
// conflicts, asks the user, then installs by stagingID within the TTL.
export const Prepared = Schema.Struct({
  stagingID: Schema.String,
  slug: Schema.String,
  name: optional(Schema.String),
  skills: Schema.Array(PreparedSkill),
  conflicts: Schema.Array(Schema.String),
  skipped: Schema.Array(Skipped),
  totalBytes: Schema.Number,
  // Epoch milliseconds after which the staging is gone.
  expiresAt: Schema.Number,
}).annotate({ identifier: "SkillStack.Prepared" })
export interface Prepared extends Schema.Schema.Type<typeof Prepared> {}

export const InstallInput = Schema.Struct({
  stagingID: Schema.String,
  mode: InstallMode,
}).annotate({ identifier: "SkillStack.InstallInput" })
export interface InstallInput extends Schema.Schema.Type<typeof InstallInput> {}

export const Placement = Schema.Struct({
  path: Schema.String,
  // A fallback copy is never reported as a link.
  mode: Schema.Literals(["store", "symlink", "junction", "copy"]),
  agents: Schema.Array(Agent),
}).annotate({ identifier: "SkillStack.Placement" })
export interface Placement extends Schema.Schema.Type<typeof Placement> {}

export const Installed = Schema.Struct({
  name: Schema.String,
  dir: Schema.String,
  placements: Schema.Array(Placement),
}).annotate({ identifier: "SkillStack.Installed" })
export interface Installed extends Schema.Schema.Type<typeof Installed> {}

export const Outcome = Schema.Struct({
  slug: Schema.String,
  mode: InstallMode,
  installed: Schema.Array(Installed),
  skipped: Schema.Array(Skipped),
  failed: Schema.Array(Schema.Struct({ name: Schema.String, message: Schema.String })),
}).annotate({ identifier: "SkillStack.Outcome" })
export interface Outcome extends Schema.Schema.Type<typeof Outcome> {}
