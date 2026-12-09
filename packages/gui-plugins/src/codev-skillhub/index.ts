import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import en from "./i18n/en"

export const Agent = Schema.Literals(["claude", "codex", "opencode", "codev"])

export type Agent = typeof Agent.Type

// Codev fork: Codev v1's Skill Hub (browse, detail and install of skills; Skill Stacks) over the server's experimental
// SkillHub routes, so it works wherever the app reaches a server.
export default Plugin.define({
  stores: {
    // The agents the last install chose; one choice serves both skills and stacks, as in v1.
    agents: Store.global(Schema.Array(Agent), ["codev"]),
  },
  i18n: builtinCatalog({ en, vi: () => import("./i18n/vi") }),
})
